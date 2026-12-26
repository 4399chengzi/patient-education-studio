import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { appSettingTable } from '@server/database/schema';
import {
  GEO_CACHE_TTL_MAX_SECONDS,
  GEO_CACHE_TTL_MIN_SECONDS,
  GEO_CONNECTION_STATE_LABELS,
  GEO_DEFAULT_CACHE_TTL_SECONDS,
  isGeoAuthType,
  isGeoConnectionMode,
  isGeoSyncMode,
  type GeoAdminConfigUpdate,
  type GeoAdminConfigView,
  type GeoAdminSyncResult,
  type GeoAuthType,
  type GeoCategoryListResult,
  type GeoConnectionMode,
  type GeoConnectionState,
  type GeoConnectionStatus,
  type GeoCredentialStatus,
  type GeoDashboardOverview,
  type GeoDashboardQuery,
  type GeoProduct,
  type GeoProductListResult,
  type GeoProductMapping,
} from '../../../shared/geo';
import {
  GEO_QUESTION_CATEGORY_OPTIONS,
  type GeoQuestion,
  type GeoQuestionChange,
  type GeoQuestionChangesResult,
  type GeoQuestionDetailResult,
  type GeoQuestionListResult,
  type GeoQuestionQuery,
  type GeoTestResult,
} from '../../../shared/geo';
import { DatabaseGeoDataProvider } from './geo/geo.database.provider';
import { HttpGeoDataProvider } from './geo/geo.http.provider';
import type {
  GeoDataProvider,
  GeoProviderConnection,
  GeoProviderTestResult,
} from './geo/geo.provider';

const CONFIG_KEY = 'workshop:geo:config';
const RUNTIME_KEY = 'workshop:geo:runtime';
const CACHE_KEY = 'workshop:geo:cache:v1';
const MAX_SYNC_PRODUCTS = 30;
const MAX_PROVIDER_PAGES = 5;
const PROVIDER_PAGE_SIZE = 100;
const CACHE_ITEM_LIMIT = 500;

const ENV_BASE_URL = ['WORKSHOP_GEO_API_BASE_URL', 'GEO_API_BASE_URL', 'WORKSHOP_GEO_API_URL'];
const ENV_API_KEY = ['WORKSHOP_GEO_API_KEY', 'GEO_API_KEY'];
const ENV_DATABASE_URL = ['WORKSHOP_GEO_DATABASE_URL', 'GEO_DATABASE_URL'];
const ENV_DATABASE_SCHEMA = 'WORKSHOP_GEO_DATABASE_SCHEMA';
const ENV_CONNECTION_MODE = ['WORKSHOP_GEO_CONNECTION_MODE', 'GEO_CONNECTION_MODE'];
const ENV_AUTH_TYPE = ['WORKSHOP_GEO_AUTH_TYPE', 'GEO_AUTH_TYPE'];
const ENV_AUTH_HEADER = 'WORKSHOP_GEO_AUTH_HEADER';
const ENV_AUTH_SCHEME = 'WORKSHOP_GEO_AUTH_SCHEME';
const ENV_SYNC_MODE = ['WORKSHOP_GEO_SYNC_MODE', 'GEO_SYNC_MODE'];
const ENV_CACHE_TTL = 'WORKSHOP_GEO_CACHE_TTL_SECONDS';
const ENV_MAPPINGS = 'WORKSHOP_GEO_PRODUCT_MAPPINGS';

interface StoredGeoConfig {
  connectionMode?: GeoConnectionMode;
  baseUrl?: string;
  authType?: GeoAuthType;
  authHeader?: string;
  authScheme?: string;
  syncMode?: 'realtime' | 'manual';
  cacheTtlSeconds?: number;
  productMappings?: GeoProductMapping[];
  updatedAt?: string;
  updatedBy?: string;
}

interface GeoRuntimeDoc {
  lastTestAt?: string;
  lastTestOk?: boolean;
  lastSuccessAt?: string;
  lastError?: string;
  lastErrorAt?: string;
  lastSyncAttemptAt?: string;
  lastSyncOk?: boolean;
  cacheSyncedAt?: string;
  cacheFingerprint?: string;
  cacheCounts?: { products: number; categories: number; questions: number };
}

interface GeoCacheEntry {
  syncedAt: string;
  items: GeoQuestion[];
}

interface GeoCacheDoc {
  version: 1;
  configFingerprint: string;
  productsSyncedAt?: string;
  categoriesSyncedAt?: string;
  products: GeoProduct[];
  categories: string[];
  questions: Record<string, GeoCacheEntry>;
}

interface ResolvedGeoConfig {
  connectionMode: GeoConnectionMode;
  baseUrl: string;
  authType: GeoAuthType;
  authHeader: string;
  authScheme: string;
  syncMode: 'realtime' | 'manual';
  cacheTtlSeconds: number;
  productMappings: GeoProductMapping[];
  apiKey: string;
  apiKeyEnvVar: string;
  databaseUrl: string;
  databaseSchema: string;
}

interface QuestionLoadResult {
  status: GeoConnectionStatus;
  connected: boolean;
  message: string;
  updatedAt?: string;
  stale?: boolean;
  items: GeoQuestion[];
}

const textOf = (value: unknown, limit: number): string =>
  String(value ?? '').trim().slice(0, limit);

const envFirst = (names: string[]): string => {
  for (const name of names) {
    const value = String(process.env[name] || '').trim();
    if (value) return value;
  }
  return '';
};

const hostOf = (raw: string): string => {
  try {
    return new URL(raw).host;
  } catch {
    return '配置地址无效';
  }
};

const validHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
};

const maskSecret = (secret: string): string => {
  if (!secret) return '';
  return secret.length >= 8 ? `••••••••${secret.slice(-4)}` : '••••••••';
};

const cloneMappings = (value: unknown): GeoProductMapping[] => {
  if (!Array.isArray(value)) return [];
  const out: GeoProductMapping[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const localProductId = textOf(row.localProductId ?? row.local_product_id, 120);
    const geoProductId = textOf(row.geoProductId ?? row.geo_product_id, 120);
    if (!localProductId || !geoProductId || seen.has(localProductId)) continue;
    seen.add(localProductId);
    out.push({
      localProductId,
      localProductName: textOf(row.localProductName ?? row.local_product_name, 160),
      geoProductId,
      geoProductName: textOf(row.geoProductName ?? row.geo_product_name, 160),
    });
    if (out.length >= 200) break;
  }
  return out;
};

const parseEnvMappings = (): GeoProductMapping[] => {
  const raw = String(process.env[ENV_MAPPINGS] || '').trim();
  if (!raw) return [];
  try {
    return cloneMappings(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
};

const cacheCounts = (cache: GeoCacheDoc | null): {
  products: number;
  categories: number;
  questions: number;
} => {
  if (!cache) return { products: 0, categories: 0, questions: 0 };
  let questions = 0;
  for (const entry of Object.values(cache.questions)) questions += entry.items.length;
  return {
    products: cache.products.length,
    categories: cache.categories.length,
    questions,
  };
};

@Injectable()
export class WorkshopGeoService {
  private readonly logger = new Logger(WorkshopGeoService.name);
  private syncing = false;

  constructor(@Inject(PG_DATABASE) private readonly db: PostgresJsDatabase) {}

  private async readSetting<T>(key: string): Promise<T | null> {
    const rows = await this.db
      .select({ value: appSettingTable.value })
      .from(appSettingTable)
      .where(eq(appSettingTable.key, key))
      .limit(1);
    if (!rows.length) return null;
    const value = rows[0].value as unknown;
    return value && typeof value === 'object' ? (value as T) : null;
  }

  private async writeSetting(key: string, value: unknown): Promise<void> {
    await this.db
      .insert(appSettingTable)
      .values({ key, value: value as never })
      .onConflictDoUpdate({
        target: appSettingTable.key,
        set: { value: value as never, updatedAt: new Date() },
      });
  }

  private async removeSetting(key: string): Promise<void> {
    await this.db.delete(appSettingTable).where(eq(appSettingTable.key, key));
  }

  private async readConfig(): Promise<StoredGeoConfig> {
    return (await this.readSetting<StoredGeoConfig>(CONFIG_KEY)) || {};
  }

  private async readRuntime(): Promise<GeoRuntimeDoc> {
    return (await this.readSetting<GeoRuntimeDoc>(RUNTIME_KEY)) || {};
  }

  private async writeRuntime(runtime: GeoRuntimeDoc): Promise<void> {
    await this.writeSetting(RUNTIME_KEY, runtime);
  }

  private async readCache(): Promise<GeoCacheDoc | null> {
    const raw = await this.readSetting<GeoCacheDoc>(CACHE_KEY);
    if (!raw || raw.version !== 1 || typeof raw !== 'object') return null;
    return {
      version: 1,
      configFingerprint: textOf(raw.configFingerprint, 80),
      ...(textOf(raw.productsSyncedAt, 60) ? { productsSyncedAt: textOf(raw.productsSyncedAt, 60) } : {}),
      ...(textOf(raw.categoriesSyncedAt, 60)
        ? { categoriesSyncedAt: textOf(raw.categoriesSyncedAt, 60) }
        : {}),
      products: Array.isArray(raw.products) ? raw.products : [],
      categories: Array.isArray(raw.categories)
        ? raw.categories.map((item: unknown) => textOf(item, 80)).filter(Boolean)
        : [],
      questions:
        raw.questions && typeof raw.questions === 'object' && !Array.isArray(raw.questions)
          ? raw.questions
          : {},
    };
  }

  private resolveConfig(stored: StoredGeoConfig): ResolvedGeoConfig {
    const envMode = envFirst(ENV_CONNECTION_MODE);
    const connectionMode: GeoConnectionMode = isGeoConnectionMode(stored.connectionMode)
      ? stored.connectionMode
      : isGeoConnectionMode(envMode)
        ? envMode
        : 'api';
    const envBaseUrl = envFirst(ENV_BASE_URL);
    const baseUrl = textOf(stored.baseUrl ?? envBaseUrl, 500).replace(/\/+$/u, '');
    let apiKey = '';
    let apiKeyEnvVar = ENV_API_KEY[0];
    for (const name of ENV_API_KEY) {
      const value = String(process.env[name] || '').trim();
      if (value) {
        apiKey = value;
        apiKeyEnvVar = name;
        break;
      }
    }
    const envAuthType = envFirst(ENV_AUTH_TYPE);
    const authType: GeoAuthType = isGeoAuthType(stored.authType)
      ? stored.authType
      : isGeoAuthType(envAuthType)
        ? envAuthType
        : apiKey
          ? 'bearer'
          : 'none';
    const envSyncMode = envFirst(ENV_SYNC_MODE);
    const syncMode = isGeoSyncMode(stored.syncMode)
      ? stored.syncMode
      : isGeoSyncMode(envSyncMode)
        ? envSyncMode
        : 'realtime';
    const envTtl = Number(process.env[ENV_CACHE_TTL]);
    const storedTtl =
      typeof stored.cacheTtlSeconds === 'number' && Number.isFinite(stored.cacheTtlSeconds)
        ? stored.cacheTtlSeconds
        : Number.NaN;
    const ttlValue = Number.isFinite(storedTtl)
      ? storedTtl
      : Number.isFinite(envTtl) && envTtl > 0
        ? envTtl
        : GEO_DEFAULT_CACHE_TTL_SECONDS;
    const cacheTtlSeconds = Math.min(
      GEO_CACHE_TTL_MAX_SECONDS,
      Math.max(GEO_CACHE_TTL_MIN_SECONDS, Math.floor(ttlValue)),
    );
    const databaseUrl = envFirst(ENV_DATABASE_URL);
    const databaseSchema = String(process.env[ENV_DATABASE_SCHEMA] || '').trim();
    return {
      connectionMode,
      baseUrl,
      authType,
      authHeader: textOf(stored.authHeader ?? process.env[ENV_AUTH_HEADER] ?? 'X-API-Key', 64) || 'X-API-Key',
      authScheme: textOf(stored.authScheme ?? process.env[ENV_AUTH_SCHEME] ?? '', 20),
      syncMode,
      cacheTtlSeconds,
      productMappings: Array.isArray(stored.productMappings)
        ? cloneMappings(stored.productMappings)
        : parseEnvMappings(),
      apiKey,
      apiKeyEnvVar,
      databaseUrl,
      databaseSchema,
    };
  }

  private configFingerprint(config: ResolvedGeoConfig): string {
    return createHash('sha256')
      .update(
        JSON.stringify({
          connectionMode: config.connectionMode,
          baseUrl: config.baseUrl,
          authType: config.authType,
          authHeader: config.authHeader,
          authScheme: config.authScheme,
          apiKey: config.apiKey ? createHash('sha256').update(config.apiKey).digest('hex') : '',
          databaseUrl: config.databaseUrl
            ? createHash('sha256').update(config.databaseUrl).digest('hex')
            : '',
        }),
      )
      .digest('hex')
      .slice(0, 24);
  }

  private configProblem(config: ResolvedGeoConfig): string {
    if (config.connectionMode === 'database') {
      if (!config.databaseUrl) {
        return '尚未配置 GEO 只读数据库连接（环境变量 WORKSHOP_GEO_DATABASE_URL）';
      }
      return '';
    }
    if (!config.baseUrl) return '尚未配置 GEO 服务地址';
    if (!validHttpUrl(config.baseUrl)) return 'GEO 服务地址格式无效，需为 http 或 https 地址';
    if (config.authType !== 'none' && !config.apiKey) {
      return `尚未配置 GEO 认证密钥（环境变量 ${config.apiKeyEnvVar}）`;
    }
    if (config.authType === 'header' && !config.authHeader.trim()) {
      return '请填写自定义认证 Header 名称';
    }
    return '';
  }

  private providerName(config: ResolvedGeoConfig): string {
    if (config.connectionMode === 'database') return 'GEO 只读数据库视图';
    return config.baseUrl ? hostOf(config.baseUrl) : '未配置';
  }

  private providerFor(config: ResolvedGeoConfig): GeoDataProvider {
    const connection: GeoProviderConnection = {
      connectionMode: config.connectionMode,
      baseUrl: config.baseUrl,
      authType: config.authType,
      authHeader: config.authHeader,
      authScheme: config.authScheme,
      apiKey: config.apiKey,
      databaseUrl: config.databaseUrl,
      databaseSchema: config.databaseSchema,
    };
    return config.connectionMode === 'database'
      ? new DatabaseGeoDataProvider(connection)
      : new HttpGeoDataProvider(connection);
  }

  private buildStatus(
    config: ResolvedGeoConfig,
    runtime: GeoRuntimeDoc,
    syncing: boolean,
  ): GeoConnectionStatus {
    const problem = this.configProblem(config);
    const provider = this.providerName(config);
    const fingerprint = this.configFingerprint(config);
    const cacheMatches = runtime.cacheFingerprint === fingerprint && Boolean(runtime.cacheSyncedAt);
    const cacheSyncedAt = cacheMatches ? runtime.cacheSyncedAt : undefined;
    const ttlMs = config.cacheTtlSeconds * 1000;
    const syncedMs = cacheSyncedAt ? new Date(cacheSyncedAt).getTime() : Number.NaN;
    const cacheAge = Number.isFinite(syncedMs) ? Date.now() - syncedMs : Number.POSITIVE_INFINITY;
    const cacheValid = Boolean(cacheSyncedAt) && cacheAge <= ttlMs;
    const base: GeoConnectionStatus = {
      state: 'unconfigured',
      label: GEO_CONNECTION_STATE_LABELS.unconfigured,
      connected: false,
      configured: !problem,
      provider,
      message: problem || 'GEO 监测系统尚未配置',
      ...(runtime.lastTestAt ? { lastCheckedAt: runtime.lastTestAt } : {}),
      ...(runtime.lastError ? { lastError: runtime.lastError } : {}),
      ...(cacheSyncedAt ? { updatedAt: cacheSyncedAt } : {}),
      cacheTtlSeconds: config.cacheTtlSeconds,
    };
    if (problem) return base;
    if (syncing) {
      return {
        ...base,
        state: 'syncing',
        label: GEO_CONNECTION_STATE_LABELS.syncing,
        connected: false,
        message: '正在同步 GEO 数据…',
        ...(cacheSyncedAt ? { stale: !cacheValid } : {}),
      };
    }
    const lastSuccessMs = Math.max(
      runtime.lastSuccessAt ? new Date(runtime.lastSuccessAt).getTime() : 0,
      syncedMs || 0,
    );
    const errorMs = runtime.lastErrorAt ? new Date(runtime.lastErrorAt).getTime() : 0;
    if (runtime.lastError && errorMs >= lastSuccessMs) {
      return {
        ...base,
        state: 'error',
        label: GEO_CONNECTION_STATE_LABELS.error,
        connected: false,
        message: runtime.lastError,
        ...(cacheSyncedAt ? { stale: !cacheValid } : {}),
      };
    }
    if (cacheValid) {
      const syncedAtText = cacheSyncedAt
        ? new Date(cacheSyncedAt).toLocaleString('zh-CN', {
            timeZone: 'Asia/Shanghai',
            hour12: false,
          })
        : '';
      return {
        ...base,
        state: 'connected',
        label: GEO_CONNECTION_STATE_LABELS.connected,
        connected: true,
        message: `GEO 监测系统连接正常（数据更新时间：${syncedAtText}）`,
        updatedAt: cacheSyncedAt,
        stale: false,
      };
    }
    if (cacheSyncedAt) {
      return {
        ...base,
        state: 'expired',
        label: GEO_CONNECTION_STATE_LABELS.expired,
        connected: false,
        message: 'GEO 缓存数据已过期，请刷新数据或手动同步',
        updatedAt: cacheSyncedAt,
        stale: true,
      };
    }
    if (runtime.lastTestOk === true) {
      return {
        ...base,
        state: 'connected',
        label: GEO_CONNECTION_STATE_LABELS.connected,
        connected: true,
        message: 'GEO 监测系统连接正常（尚未同步数据）',
      };
    }
    return {
      ...base,
      state: 'error',
      label: GEO_CONNECTION_STATE_LABELS.error,
      connected: false,
      message: '连接配置尚未验证，请点击「测试连接」验证配置',
    };
  }

  async status(): Promise<GeoConnectionStatus> {
    const [stored, runtime] = await Promise.all([this.readConfig(), this.readRuntime()]);
    const config = this.resolveConfig(stored);
    return this.buildStatus(config, runtime, this.syncing);
  }

  async publicStatus(): Promise<GeoConnectionStatus> {
    return this.status();
  }

  private credentialFor(config: ResolvedGeoConfig): GeoCredentialStatus {
    return {
      configured: Boolean(config.apiKey),
      masked: maskSecret(config.apiKey),
      envVar: config.apiKeyEnvVar,
      source: config.apiKey ? 'env' : 'none',
    };
  }

  async adminConfig(): Promise<GeoAdminConfigView> {
    const [stored, runtime] = await Promise.all([this.readConfig(), this.readRuntime()]);
    const config = this.resolveConfig(stored);
    const status = this.buildStatus(config, runtime, this.syncing);
    const fingerprint = this.configFingerprint(config);
    const cacheMatches = runtime.cacheFingerprint === fingerprint;
    const counts = cacheMatches && runtime.cacheCounts ? runtime.cacheCounts : { products: 0, categories: 0, questions: 0 };
    return {
      connectionMode: config.connectionMode,
      baseUrl: config.baseUrl,
      authType: config.authType,
      authHeader: config.authHeader,
      authScheme: config.authScheme,
      syncMode: config.syncMode,
      cacheTtlSeconds: config.cacheTtlSeconds,
      productMappings: config.productMappings,
      credential: this.credentialFor(config),
      databaseCredential: {
        configured: Boolean(config.databaseUrl),
        masked: config.databaseUrl ? '••••••••（只读连接）' : '',
        envVar: ENV_DATABASE_URL[0],
        source: config.databaseUrl ? 'env' : 'none',
      },
      status,
      ...(cacheMatches && runtime.cacheSyncedAt ? { lastSyncedAt: runtime.cacheSyncedAt } : {}),
      ...(runtime.lastTestAt ? { lastTestAt: runtime.lastTestAt } : {}),
      ...(runtime.lastError ? { lastSyncError: runtime.lastError } : {}),
      cache: {
        products: counts.products,
        categories: counts.categories,
        questions: counts.questions,
        ...(cacheMatches && runtime.cacheSyncedAt ? { updatedAt: runtime.cacheSyncedAt } : {}),
        ...(status.stale !== undefined ? { stale: status.stale } : {}),
      },
      env: {
        baseUrl: ENV_BASE_URL[0],
        apiKey: ENV_API_KEY[0],
        databaseUrl: ENV_DATABASE_URL[0],
        cacheTtlSeconds: ENV_CACHE_TTL,
      },
      ...(stored.updatedAt ? { updatedAt: stored.updatedAt } : {}),
      ...(stored.updatedBy ? { updatedBy: stored.updatedBy } : {}),
    };
  }

  async updateConfig(
    input: GeoAdminConfigUpdate,
    actor: { userId: string; displayName?: string },
  ): Promise<GeoAdminConfigView> {
    const body = input && typeof input === 'object' ? input : {};
    const stored = await this.readConfig();
    const next: StoredGeoConfig = { ...stored };
    if (body.connectionMode !== undefined) {
      if (!isGeoConnectionMode(body.connectionMode)) {
        throw new BadRequestException('不支持的 GEO 连接方式');
      }
      next.connectionMode = body.connectionMode;
    }
    if (body.baseUrl !== undefined) {
      const baseUrl = textOf(body.baseUrl, 500).replace(/\/+$/u, '');
      if (baseUrl && !validHttpUrl(baseUrl)) {
        throw new BadRequestException('GEO 服务地址需为 http 或 https 开头的完整地址');
      }
      if (baseUrl) next.baseUrl = baseUrl;
      else delete next.baseUrl;
    }
    if (body.authType !== undefined) {
      if (!isGeoAuthType(body.authType)) {
        throw new BadRequestException('不支持的 GEO 认证方式');
      }
      next.authType = body.authType;
    }
    if (body.authHeader !== undefined) {
      const header = textOf(body.authHeader, 64);
      if (header && !/^[A-Za-z0-9-]+$/u.test(header)) {
        throw new BadRequestException('认证 Header 名称仅支持字母、数字和短横线');
      }
      if (header) next.authHeader = header;
      else delete next.authHeader;
    }
    if (body.authScheme !== undefined) {
      const scheme = textOf(body.authScheme, 20);
      if (scheme) next.authScheme = scheme;
      else delete next.authScheme;
    }
    if (body.syncMode !== undefined) {
      if (!isGeoSyncMode(body.syncMode)) {
        throw new BadRequestException('不支持的数据同步方式');
      }
      next.syncMode = body.syncMode;
    }
    if (body.cacheTtlSeconds !== undefined) {
      const ttl = Number(body.cacheTtlSeconds);
      if (
        !Number.isFinite(ttl) ||
        ttl < GEO_CACHE_TTL_MIN_SECONDS ||
        ttl > GEO_CACHE_TTL_MAX_SECONDS
      ) {
        throw new BadRequestException(
          `数据缓存有效期需在 ${GEO_CACHE_TTL_MIN_SECONDS}～${GEO_CACHE_TTL_MAX_SECONDS} 秒之间`,
        );
      }
      next.cacheTtlSeconds = Math.floor(ttl);
    }
    if (body.productMappings !== undefined) {
      if (!Array.isArray(body.productMappings)) {
        throw new BadRequestException('产品映射格式无效');
      }
      const rows: GeoProductMapping[] = [];
      const seen = new Set<string>();
      for (const item of body.productMappings) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          throw new BadRequestException('产品映射条目格式无效');
        }
        const row = item as unknown as Record<string, unknown>;
        const localProductId = textOf(row.localProductId, 120);
        const geoProductId = textOf(row.geoProductId, 120);
        if (!localProductId || !geoProductId) {
          throw new BadRequestException('产品映射需要同时选择本应用产品与 GEO 产品');
        }
        if (seen.has(localProductId)) {
          throw new BadRequestException(`产品「${localProductId}」存在重复映射`);
        }
        seen.add(localProductId);
        rows.push({
          localProductId,
          localProductName: textOf(row.localProductName, 160),
          geoProductId,
          geoProductName: textOf(row.geoProductName, 160),
        });
        if (rows.length > 200) throw new BadRequestException('产品映射数量不能超过 200 条');
      }
      next.productMappings = rows;
    }
    const beforeConfig = this.resolveConfig(stored);
    const afterConfig = this.resolveConfig(next);
    next.updatedAt = new Date().toISOString();
    next.updatedBy = actor.displayName || actor.userId;
    await this.writeSetting(CONFIG_KEY, next);
    if (this.configFingerprint(beforeConfig) !== this.configFingerprint(afterConfig)) {
      const runtime = await this.readRuntime();
      await this.writeRuntime({
        ...runtime,
        lastTestAt: undefined,
        lastTestOk: undefined,
        lastError: undefined,
        lastErrorAt: undefined,
        cacheFingerprint: undefined,
        cacheSyncedAt: undefined,
        cacheCounts: undefined,
      });
    }
    return this.adminConfig();
  }

  private async recordError(runtime: GeoRuntimeDoc, message: string): Promise<GeoRuntimeDoc> {
    const next: GeoRuntimeDoc = {
      ...runtime,
      lastError: message.slice(0, 400),
      lastErrorAt: new Date().toISOString(),
    };
    await this.writeRuntime(next);
    return next;
  }

  async testConnection(): Promise<GeoTestResult> {
    const [stored, runtime] = await Promise.all([this.readConfig(), this.readRuntime()]);
    const config = this.resolveConfig(stored);
    const checkedAt = new Date().toISOString();
    const problem = this.configProblem(config);
    if (problem) {
      return {
        ok: false,
        state: 'unconfigured',
        label: GEO_CONNECTION_STATE_LABELS.unconfigured,
        message: problem,
        checkedAt,
      };
    }
    if (this.syncing) {
      return {
        ok: false,
        state: 'syncing',
        label: GEO_CONNECTION_STATE_LABELS.syncing,
        message: '正在同步 GEO 数据，请稍后再测试连接',
        checkedAt,
      };
    }
    const result: GeoProviderTestResult = await this.providerFor(config).testConnection();
    const nextRuntime: GeoRuntimeDoc = result.ok
      ? {
          ...runtime,
          lastTestAt: checkedAt,
          lastTestOk: true,
          lastSuccessAt: checkedAt,
          lastError: undefined,
          lastErrorAt: undefined,
        }
      : {
          ...runtime,
          lastTestAt: checkedAt,
          lastTestOk: false,
          lastError: result.message.slice(0, 400),
          lastErrorAt: checkedAt,
        };
    await this.writeRuntime(nextRuntime);
    const status = this.buildStatus(config, nextRuntime, false);
    return {
      ok: result.ok,
      state: status.state,
      label: GEO_CONNECTION_STATE_LABELS[status.state],
      message: result.ok ? result.message : result.message || status.message,
      ...(result.latencyMs !== undefined ? { latencyMs: result.latencyMs } : {}),
      checkedAt,
    };
  }

  private async writeCache(
    cache: GeoCacheDoc,
    runtime: GeoRuntimeDoc,
    now: string,
  ): Promise<GeoRuntimeDoc> {
    await this.writeSetting(CACHE_KEY, cache);
    const nextRuntime: GeoRuntimeDoc = {
      ...runtime,
      cacheSyncedAt: now,
      cacheFingerprint: cache.configFingerprint,
      cacheCounts: cacheCounts(cache),
    };
    await this.writeRuntime(nextRuntime);
    return nextRuntime;
  }

  private async fetchAllProviderQuestions(
    provider: GeoDataProvider,
    productId: string,
  ): Promise<GeoQuestion[]> {
    const items: GeoQuestion[] = [];
    for (let page = 1; page <= MAX_PROVIDER_PAGES; page += 1) {
      const result = await provider.getQuestionsByProduct(productId, {
        page,
        pageSize: PROVIDER_PAGE_SIZE,
      });
      if (!result.items.length) break;
      items.push(...result.items);
      if (items.length >= CACHE_ITEM_LIMIT) break;
      if (result.items.length < PROVIDER_PAGE_SIZE) break;
      if (result.total !== undefined && items.length >= result.total) break;
    }
    const seen = new Set<string>();
    return items
      .filter((item: GeoQuestion) => {
        if (seen.has(item.questionId)) return false;
        seen.add(item.questionId);
        return true;
      })
      .slice(0, CACHE_ITEM_LIMIT);
  }

  async syncAll(): Promise<GeoAdminSyncResult> {
    const [stored, runtime] = await Promise.all([this.readConfig(), this.readRuntime()]);
    const config = this.resolveConfig(stored);
    const problem = this.configProblem(config);
    if (problem) {
      return {
        ok: false,
        state: 'unconfigured',
        label: GEO_CONNECTION_STATE_LABELS.unconfigured,
        message: problem,
        products: 0,
        categories: 0,
        questions: 0,
        failures: [],
      };
    }
    if (this.syncing) {
      return {
        ok: false,
        state: 'syncing',
        label: GEO_CONNECTION_STATE_LABELS.syncing,
        message: '正在同步 GEO 数据，请稍候',
        products: 0,
        categories: 0,
        questions: 0,
        failures: [],
      };
    }
    this.syncing = true;
    const startedAt = new Date().toISOString();
    const beforeRuntime: GeoRuntimeDoc = { ...runtime, lastSyncAttemptAt: startedAt };
    await this.writeRuntime(beforeRuntime);
    const fingerprint = this.configFingerprint(config);
    const oldCache = await this.readCache();
    const usableOld = oldCache && oldCache.configFingerprint === fingerprint ? oldCache : null;
    const failures: string[] = [];
    const notes: string[] = [];
    try {
      const provider = this.providerFor(config);
      let products: GeoProduct[] = [];
      let categories: string[] = [];
      try {
        products = await provider.getProducts();
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'GEO 产品清单获取失败';
        const message = `GEO 数据同步失败：${detail}`;
        await this.recordError({ ...beforeRuntime, lastSyncOk: false }, message);
        this.syncing = false;
        return {
          ok: false,
          state: 'error',
          label: GEO_CONNECTION_STATE_LABELS.error,
          message,
          products: 0,
          categories: 0,
          questions: 0,
          failures: [detail],
        };
      }
      try {
        categories = await provider.getQuestionCategories();
      } catch (error) {
        const detail = error instanceof Error ? error.message : '问题分类获取失败';
        failures.push(`问题分类：${detail}`);
        categories = usableOld?.categories || [];
      }
      if (!categories.length) {
        const derived = new Set<string>();
        for (const entry of Object.values(usableOld?.questions || {})) {
          for (const item of entry.items) {
            if (item.category) derived.add(item.category);
          }
        }
        categories = derived.size ? [...derived] : [...GEO_QUESTION_CATEGORY_OPTIONS];
      }
      const targets = products.slice(0, MAX_SYNC_PRODUCTS);
      if (products.length > MAX_SYNC_PRODUCTS) {
        notes.push(`仅同步前 ${MAX_SYNC_PRODUCTS} 个产品的患者问题，其余产品可在使用时刷新`);
      }
      const syncedAt = new Date().toISOString();
      const questionEntries: Record<string, GeoCacheEntry> = {};
      let cursor = 0;
      const worker = async (): Promise<void> => {
        while (cursor < targets.length) {
          const index = cursor;
          cursor += 1;
          const product = targets[index];
          try {
            const items = await this.fetchAllProviderQuestions(provider, product.productId);
            questionEntries[product.productId] = { syncedAt, items };
          } catch (error) {
            const detail = error instanceof Error ? error.message : '患者问题获取失败';
            failures.push(`产品「${product.productName}」：${detail}`);
            const previous = usableOld?.questions?.[product.productId];
            if (previous) questionEntries[product.productId] = previous;
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(4, Math.max(1, targets.length)) }, () => worker()),
      );
      const cache: GeoCacheDoc = {
        version: 1,
        configFingerprint: fingerprint,
        productsSyncedAt: syncedAt,
        categoriesSyncedAt: syncedAt,
        products,
        categories,
        questions: questionEntries,
      };
      const totalQuestions = Object.values(questionEntries).reduce(
        (sum: number, entry: GeoCacheEntry) => sum + entry.items.length,
        0,
      );
      const failureMessage = failures.length
        ? `部分同步失败：${failures.join('；')}`
        : undefined;
      const nextRuntime = await this.writeCache(
        cache,
        {
          ...beforeRuntime,
          lastSyncOk: failures.length === 0,
          ...(failureMessage
            ? { lastError: failureMessage.slice(0, 400), lastErrorAt: syncedAt }
            : { lastError: undefined, lastErrorAt: undefined, lastSuccessAt: syncedAt }),
        },
        syncedAt,
      );
      const status = this.buildStatus(config, nextRuntime, false);
      this.syncing = false;
      return {
        ok: failures.length === 0,
        state: status.state,
        label: GEO_CONNECTION_STATE_LABELS[status.state],
        message: failures.length
          ? `同步完成，但有 ${failures.length} 项失败：${failures[0]}${notes.length ? `；${notes.join('；')}` : ''}`
          : `同步完成：${products.length} 个产品、${categories.length} 个分类、${totalQuestions} 条患者问题${notes.length ? `；${notes.join('；')}` : ''}`,
        syncedAt,
        products: products.length,
        categories: categories.length,
        questions: totalQuestions,
        failures,
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'GEO 数据同步失败';
      const message = `GEO 数据同步失败：${detail}`;
      const failedRuntime: GeoRuntimeDoc = {
        ...beforeRuntime,
        lastSyncOk: false,
        lastError: message.slice(0, 400),
        lastErrorAt: new Date().toISOString(),
      };
      await this.writeRuntime(failedRuntime);
      this.syncing = false;
      const status = this.buildStatus(config, failedRuntime, false);
      return {
        ok: false,
        state: status.state,
        label: GEO_CONNECTION_STATE_LABELS[status.state],
        message,
        products: 0,
        categories: 0,
        questions: 0,
        failures: [detail],
      };
    } finally {
      this.syncing = false;
    }
  }

  private withinTtl(at: string | undefined, ttlSeconds: number): boolean {
    if (!at) return false;
    const time = new Date(at).getTime();
    if (!Number.isFinite(time)) return false;
    return Date.now() - time <= ttlSeconds * 1000;
  }

  async getProducts(options?: { refresh?: boolean }): Promise<GeoProductListResult> {
    const [stored, runtime] = await Promise.all([this.readConfig(), this.readRuntime()]);
    const config = this.resolveConfig(stored);
    const fp = this.configFingerprint(config);
    let status = this.buildStatus(config, runtime, this.syncing);
    if (!status.configured) {
      return {
        status,
        connected: false,
        message: status.message,
        items: [],
      };
    }
    const rawCache = await this.readCache();
    const cache = rawCache && rawCache.configFingerprint === fp ? rawCache : null;
    const productsFresh =
      Boolean(cache?.productsSyncedAt) && this.withinTtl(cache?.productsSyncedAt, config.cacheTtlSeconds);
    if (!options?.refresh && productsFresh && cache) {
      const degraded = status.state === 'error';
      return {
        status,
        connected: true,
        message: degraded ? '暂时无法获取GEO产品清单，请稍后重试' : '',
        updatedAt: cache.productsSyncedAt,
        stale: degraded,
        items: cache.products,
      };
    }
    const manualMessage = 'GEO 数据尚未同步，请先在开发管理 › 外部系统集成点击手动同步';
    if (config.syncMode === 'manual') {
      if (cache && cache.productsSyncedAt) {
        const stale = !productsFresh;
        const resultStatus = stale
          ? { ...status, state: 'expired' as GeoConnectionState, label: GEO_CONNECTION_STATE_LABELS.expired, connected: false, stale: true }
          : { ...status, connected: true };
        return {
          status: resultStatus,
          connected: !stale,
          message: stale ? 'GEO 缓存数据已过期，请手动同步刷新' : status.message,
          updatedAt: cache.productsSyncedAt,
          stale,
          items: cache.products,
        };
      }
      const errorStatus: GeoConnectionStatus = {
        ...status,
        state: 'error',
        label: GEO_CONNECTION_STATE_LABELS.error,
        connected: false,
        message: manualMessage,
      };
      return { status: errorStatus, connected: false, message: manualMessage, items: [] };
    }
    try {
      const items = await this.providerFor(config).getProducts();
      const now = new Date().toISOString();
      const nextCache: GeoCacheDoc = {
        version: 1,
        configFingerprint: fp,
        productsSyncedAt: now,
        ...(cache?.categoriesSyncedAt ? { categoriesSyncedAt: cache.categoriesSyncedAt } : {}),
        products: items,
        categories: cache?.categories || [],
        questions: cache?.questions || {},
      };
      const nextRuntime = await this.writeCache(
        nextCache,
        { ...runtime, lastError: undefined, lastErrorAt: undefined, lastSuccessAt: now },
        now,
      );
      status = this.buildStatus(config, nextRuntime, false);
      return {
        status,
        connected: true,
        message: '',
        updatedAt: now,
        stale: false,
        items,
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'GEO 产品清单获取失败';
      this.logger.warn(`GEO 产品清单获取失败：${detail}`);
      const nextRuntime = await this.recordError(runtime, detail);
      status = this.buildStatus(config, nextRuntime, false);
      const message = '暂时无法获取GEO产品清单，请稍后重试';
      if (cache && cache.productsSyncedAt) {
        return {
          status,
          connected: false,
          message,
          updatedAt: cache.productsSyncedAt,
          stale: true,
          items: cache.products,
        };
      }
      return { status, connected: false, message, items: [] };
    }
  }

  private async loadProductQuestions(
    productId: string,
    refresh: boolean,
  ): Promise<QuestionLoadResult> {
    const [stored, runtime] = await Promise.all([this.readConfig(), this.readRuntime()]);
    const config = this.resolveConfig(stored);
    const fp = this.configFingerprint(config);
    let status = this.buildStatus(config, runtime, this.syncing);
    if (!status.configured) {
      return {
        status,
        connected: false,
        message: status.message,
        items: [],
      };
    }
    const rawCache = await this.readCache();
    const cache = rawCache && rawCache.configFingerprint === fp ? rawCache : null;
    const entry = cache?.questions?.[productId];
    const entryFresh = Boolean(entry?.syncedAt) && this.withinTtl(entry?.syncedAt, config.cacheTtlSeconds);
    if (!refresh && entryFresh && entry) {
      const degraded = status.state === 'error';
      return {
        status,
        connected: true,
        message: degraded ? '暂时无法获取GEO问题，请稍后重试' : '',
        updatedAt: entry.syncedAt,
        stale: degraded,
        items: entry.items,
      };
    }
    if (config.syncMode === 'manual') {
      if (entry) {
        const stale = !entryFresh;
        const resultStatus = stale
          ? { ...status, state: 'expired' as GeoConnectionState, label: GEO_CONNECTION_STATE_LABELS.expired, connected: false, stale: true }
          : { ...status, connected: true };
        return {
          status: resultStatus,
          connected: !stale,
          message: stale ? 'GEO 缓存数据已过期，请手动同步刷新' : '',
          updatedAt: entry.syncedAt,
          stale,
          items: entry.items,
        };
      }
      const message = '当前产品暂无可用GEO问题（GEO 数据尚未同步）';
      return {
        status: {
          ...status,
          state: 'error',
          label: GEO_CONNECTION_STATE_LABELS.error,
          connected: false,
          message,
        },
        connected: false,
        message,
        items: [],
      };
    }
    try {
      const items = await this.fetchAllProviderQuestions(this.providerFor(config), productId);
      const now = new Date().toISOString();
      const nextCache: GeoCacheDoc = {
        version: 1,
        configFingerprint: fp,
        ...(cache?.productsSyncedAt ? { productsSyncedAt: cache.productsSyncedAt } : {}),
        ...(cache?.categoriesSyncedAt ? { categoriesSyncedAt: cache.categoriesSyncedAt } : {}),
        products: cache?.products || [],
        categories: cache?.categories || [],
        questions: {
          ...(cache?.questions || {}),
          [productId]: { syncedAt: now, items },
        },
      };
      const nextRuntime = await this.writeCache(
        nextCache,
        { ...runtime, lastError: undefined, lastErrorAt: undefined, lastSuccessAt: now },
        now,
      );
      status = this.buildStatus(config, nextRuntime, false);
      return {
        status,
        connected: true,
        message: '',
        updatedAt: now,
        stale: false,
        items,
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'GEO 患者问题获取失败';
      this.logger.warn(`GEO 患者问题获取失败：${detail}`);
      const nextRuntime = await this.recordError(runtime, detail);
      status = this.buildStatus(config, nextRuntime, false);
      const message = '暂时无法获取GEO问题，请稍后重试';
      if (entry) {
        return {
          status,
          connected: false,
          message,
          updatedAt: entry.syncedAt,
          stale: true,
          items: entry.items,
        };
      }
      return { status, connected: false, message, items: [] };
    }
  }

  async getQuestionsByProduct(
    productId: string,
    query?: GeoQuestionQuery,
    options?: { refresh?: boolean },
  ): Promise<GeoQuestionListResult> {
    const key = textOf(productId, 120);
    const page = Math.max(1, Math.floor(Number(query?.page) || 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(Number(query?.pageSize) || 20)));
    const loaded = await this.loadProductQuestions(key, options?.refresh === true);
    const keyword = textOf(query?.keyword, 100).toLowerCase();
    const category = textOf(query?.category, 80);
    const enabled = query?.enabled;
    const filtered = loaded.items.filter((item: GeoQuestion) => {
      if (typeof enabled === 'boolean' && item.enabled !== enabled) return false;
      if (category && item.category !== category) return false;
      if (
        keyword &&
        !`${item.questionText} ${item.category} ${item.diseaseArea} ${item.productName}`
          .toLowerCase()
          .includes(keyword)
      ) {
        return false;
      }
      return true;
    });
    const total = filtered.length;
    const items = filtered.slice((page - 1) * pageSize, page * pageSize);
    const baseMessage =
      loaded.message || (!loaded.items.length && loaded.connected ? '当前产品暂无可用GEO问题' : '');
    return {
      status: loaded.status,
      connected: loaded.connected,
      message: baseMessage,
      ...(loaded.updatedAt ? { updatedAt: loaded.updatedAt } : {}),
      ...(loaded.stale !== undefined ? { stale: loaded.stale } : {}),
      page,
      pageSize,
      total,
      items,
    };
  }

  async listAllQuestionsByProduct(
    productId: string,
    options?: { refresh?: boolean },
  ): Promise<GeoQuestionListResult> {
    const loaded = await this.loadProductQuestions(textOf(productId, 120), options?.refresh === true);
    const items = loaded.items.filter((item: GeoQuestion) => item.enabled !== false).slice(0, 300);
    return {
      status: loaded.status,
      connected: loaded.connected,
      message:
        loaded.message ||
        (!loaded.items.length && loaded.connected ? '当前产品暂无可用GEO问题' : ''),
      ...(loaded.updatedAt ? { updatedAt: loaded.updatedAt } : {}),
      ...(loaded.stale !== undefined ? { stale: loaded.stale } : {}),
      page: 1,
      pageSize: Math.max(1, items.length),
      total: items.length,
      items,
    };
  }

  async getQuestionCategories(): Promise<GeoCategoryListResult> {
    const [stored, runtime] = await Promise.all([this.readConfig(), this.readRuntime()]);
    const config = this.resolveConfig(stored);
    const fp = this.configFingerprint(config);
    let status = this.buildStatus(config, runtime, this.syncing);
    if (!status.configured) {
      return { status, connected: false, message: status.message, items: [] };
    }
    const rawCache = await this.readCache();
    const cache = rawCache && rawCache.configFingerprint === fp ? rawCache : null;
    const fresh =
      Boolean(cache?.categoriesSyncedAt) && this.withinTtl(cache?.categoriesSyncedAt, config.cacheTtlSeconds);
    if (fresh && cache && cache.categories.length) {
      return {
        status,
        connected: true,
        message: '',
        updatedAt: cache.categoriesSyncedAt,
        stale: false,
        items: cache.categories,
      };
    }
    if (config.syncMode === 'manual') {
      if (cache && cache.categories.length) {
        return {
          status,
          connected: true,
          message: '',
          updatedAt: cache.categoriesSyncedAt,
          stale: !fresh,
          items: cache.categories,
        };
      }
      return {
        status,
        connected: false,
        message: 'GEO 数据尚未同步，请先手动同步',
        items: [],
      };
    }
    try {
      const items = await this.providerFor(config).getQuestionCategories();
      const now = new Date().toISOString();
      const nextCache: GeoCacheDoc = {
        version: 1,
        configFingerprint: fp,
        ...(cache?.productsSyncedAt ? { productsSyncedAt: cache.productsSyncedAt } : {}),
        categoriesSyncedAt: now,
        products: cache?.products || [],
        categories: items,
        questions: cache?.questions || {},
      };
      const nextRuntime = await this.writeCache(
        nextCache,
        { ...runtime, lastError: undefined, lastErrorAt: undefined, lastSuccessAt: now },
        now,
      );
      status = this.buildStatus(config, nextRuntime, false);
      return {
        status,
        connected: true,
        message: '',
        updatedAt: now,
        stale: false,
        items,
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'GEO 问题分类获取失败';
      this.logger.warn(`GEO 问题分类获取失败：${detail}`);
      const nextRuntime = await this.recordError(runtime, detail);
      status = this.buildStatus(config, nextRuntime, false);
      const items = cache?.categories || [];
      return {
        status,
        connected: false,
        message: '暂时无法获取GEO问题分类，请稍后重试',
        ...(cache?.categoriesSyncedAt ? { updatedAt: cache.categoriesSyncedAt, stale: true } : {}),
        items,
      };
    }
  }

  async getQuestionById(questionId: string): Promise<GeoQuestionDetailResult> {
    const key = textOf(questionId, 120);
    const [stored, runtime] = await Promise.all([this.readConfig(), this.readRuntime()]);
    const config = this.resolveConfig(stored);
    const fp = this.configFingerprint(config);
    let status = this.buildStatus(config, runtime, this.syncing);
    if (!status.configured) {
      return { status, connected: false, message: status.message, item: null };
    }
    const rawCache = await this.readCache();
    const cache = rawCache && rawCache.configFingerprint === fp ? rawCache : null;
    let cachedQuestion: GeoQuestion | null = null;
    let cachedAt: string | undefined;
    if (cache) {
      for (const entry of Object.values(cache.questions)) {
        const found = entry.items.find((item: GeoQuestion) => item.questionId === key);
        if (found) {
          cachedQuestion = found;
          cachedAt = entry.syncedAt;
          break;
        }
      }
    }
    if (cachedQuestion && (config.syncMode === 'manual' || this.withinTtl(cachedAt, config.cacheTtlSeconds))) {
      return {
        status,
        connected: true,
        message: '',
        ...(cachedAt ? { updatedAt: cachedAt } : {}),
        stale: false,
        item: cachedQuestion,
      };
    }
    if (config.syncMode === 'manual') {
      if (cachedQuestion) {
        return {
          status,
          connected: false,
          message: 'GEO 缓存数据已过期，请手动同步刷新',
          ...(cachedAt ? { updatedAt: cachedAt } : {}),
          stale: true,
          item: cachedQuestion,
        };
      }
      return {
        status,
        connected: false,
        message: '未找到该 GEO 患者问题',
        item: null,
      };
    }
    try {
      const item = await this.providerFor(config).getQuestionById(key);
      if (!item) {
        return { status, connected: true, message: '未找到该 GEO 患者问题', item: null };
      }
      return { status, connected: true, message: '', item };
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'GEO 患者问题详情获取失败';
      this.logger.warn(`GEO 患者问题详情获取失败：${detail}`);
      const nextRuntime = await this.recordError(runtime, detail);
      status = this.buildStatus(config, nextRuntime, false);
      const message = '暂时无法获取GEO问题，请稍后重试';
      if (cachedQuestion) {
        return {
          status,
          connected: false,
          message,
          ...(cachedAt ? { updatedAt: cachedAt } : {}),
          stale: true,
          item: cachedQuestion,
        };
      }
      return { status, connected: false, message, item: null };
    }
  }

  async getQuestionChanges(since?: string): Promise<GeoQuestionChangesResult> {
    const [stored, runtime] = await Promise.all([this.readConfig(), this.readRuntime()]);
    const config = this.resolveConfig(stored);
    const fp = this.configFingerprint(config);
    let status = this.buildStatus(config, runtime, this.syncing);
    if (!status.configured) {
      return { status, connected: false, message: status.message, items: [] };
    }
    const rawCache = await this.readCache();
    const cache = rawCache && rawCache.configFingerprint === fp ? rawCache : null;
    const sinceTime = since ? new Date(since).getTime() : Number.NaN;
    if (config.syncMode !== 'manual') {
      try {
        const providerItems = await this.providerFor(config).getQuestionChanges(since);
        const items = providerItems.length
          ? providerItems
          : this.cachedChanges(cache, sinceTime);
        const now = new Date().toISOString();
        const nextRuntime: GeoRuntimeDoc = {
          ...runtime,
          lastError: undefined,
          lastErrorAt: undefined,
          lastSuccessAt: now,
        };
        await this.writeRuntime(nextRuntime);
        status = this.buildStatus(config, nextRuntime, false);
        return {
          status,
          connected: true,
          message: '',
          updatedAt: now,
          stale: false,
          items,
        };
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'GEO 增量更新获取失败';
        this.logger.warn(`GEO 增量更新获取失败：${detail}`);
        const nextRuntime = await this.recordError(runtime, detail);
        status = this.buildStatus(config, nextRuntime, false);
        const cachedChanges = this.cachedChanges(cache, sinceTime);
        if (cachedChanges.length) {
          return {
            status,
            connected: false,
            message: '暂时无法获取GEO问题增量更新，已基于本地缓存返回',
            ...(cache?.productsSyncedAt ? { updatedAt: cache.productsSyncedAt } : {}),
            stale: true,
            items: cachedChanges,
          };
        }
        return {
          status,
          connected: false,
          message: '暂时无法获取GEO问题，请稍后重试',
          items: [],
        };
      }
    }
    const cachedChanges = this.cachedChanges(cache, sinceTime);
    return {
      status,
      connected: Boolean(cache),
      message: cache ? '' : 'GEO 数据尚未同步，请先手动同步',
      ...(cache?.productsSyncedAt ? { updatedAt: cache.productsSyncedAt } : {}),
      stale: false,
      items: cachedChanges,
    };
  }

  private cachedChanges(cache: GeoCacheDoc | null, sinceTime: number): GeoQuestionChange[] {
    if (!cache) return [];
    const out: GeoQuestionChange[] = [];
    for (const entry of Object.values(cache.questions)) {
      for (const item of entry.items) {
        const updated = new Date(item.updatedAt || entry.syncedAt).getTime();
        if (Number.isFinite(sinceTime) && Number.isFinite(updated) && updated <= sinceTime) continue;
        out.push({
          questionId: item.questionId,
          productId: item.productId,
          changeType: 'upsert',
          question: item,
          questionText: item.questionText,
          category: item.category,
          enabled: item.enabled,
          updatedAt: item.updatedAt || entry.syncedAt,
        });
      }
    }
    return out.slice(0, 500);
  }

  async getDashboardOverview(query?: GeoDashboardQuery): Promise<GeoDashboardOverview> {
    const [stored, runtime] = await Promise.all([this.readConfig(), this.readRuntime()]);
    const config = this.resolveConfig(stored);
    const status = this.buildStatus(config, runtime, this.syncing);
    const empty: GeoDashboardOverview = {
      status,
      connected: false,
      configured: status.configured,
      message: status.message,
      platforms: [],
      groups: [],
    };
    if (!status.configured) return empty;
    if (config.connectionMode !== 'api') {
      return { ...empty, message: 'GEO 看板指标仅支持业务 API 连接方式' };
    }
    const provider = this.providerFor(config);
    if (
      !provider.getDashboardMeta ||
      !provider.getHomeDashboard ||
      !provider.getGroupSummary ||
      !provider.getGroupTrends
    ) {
      return { ...empty, message: '当前 GEO 接口未提供看板指标能力' };
    }
    try {
      const meta = await provider.getDashboardMeta();
      const groups = meta.groups;
      const requestedCategory = textOf(query?.category, 80);
      const selectedCategory = requestedCategory || groups[0]?.category || '';
      const baseQuery: GeoDashboardQuery = {
        ...(textOf(query?.start, 40) ? { start: textOf(query?.start, 40) } : {}),
        ...(textOf(query?.end, 40) ? { end: textOf(query?.end, 40) } : {}),
        ...(textOf(query?.platform, 80) ? { platform: textOf(query?.platform, 80) } : {}),
      };
      const productId = textOf(query?.productId, 120) || undefined;
      const [home, summary, trends] = await Promise.all([
        provider.getHomeDashboard(baseQuery),
        selectedCategory
          ? provider.getGroupSummary(selectedCategory, {
              ...baseQuery,
              ...(productId ? { productId } : {}),
            })
          : Promise.resolve(undefined),
        selectedCategory
          ? provider.getGroupTrends(selectedCategory, baseQuery)
          : Promise.resolve(undefined),
      ]);
      return {
        status,
        connected: true,
        configured: true,
        message: '',
        window: meta.window,
        platforms: meta.platforms,
        groups,
        home,
        ...(selectedCategory ? { selectedCategory } : {}),
        ...(summary ? { summary } : {}),
        ...(trends ? { trends } : {}),
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'GEO 看板数据获取失败';
      this.logger.warn(`GEO 看板数据获取失败：${detail}`);
      return { ...empty, message: '暂时无法获取GEO看板数据，请稍后重试' };
    }
  }

  async catalogProducts(): Promise<{ items: GeoProduct[]; status: GeoConnectionStatus; message: string }> {
    try {
      const result = await this.getProducts();
      const items = result.items.filter((item: GeoProduct) => item.enabled !== false);
      return { items, status: result.status, message: result.message };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'GEO 产品清单获取失败';
      const status = await this.status();
      return { items: [], status, message };
    }
  }

  async resolveGeoProductId(
    localProductId: string,
    localProduct?: { id: string; geoProductId?: string; source?: string },
  ): Promise<string | null> {
    const localId = textOf(localProductId || localProduct?.id, 120);
    if (!localId) return null;
    const stored = await this.readConfig();
    const config = this.resolveConfig(stored);
    if (localProduct?.geoProductId?.trim()) return localProduct.geoProductId.trim();
    const mapping = config.productMappings.find(
      (item: GeoProductMapping) => item.localProductId === localId,
    );
    if (mapping) return mapping.geoProductId;
    if (localProduct?.source === 'geo') return localId;
    const fp = this.configFingerprint(config);
    const cache = await this.readCache();
    if (cache && cache.configFingerprint === fp) {
      const known = cache.products.find((item: GeoProduct) => item.productId === localId);
      if (known) return known.productId;
    }
    return null;
  }
}

