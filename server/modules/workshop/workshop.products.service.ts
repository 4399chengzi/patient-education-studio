import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { appSettingTable } from '@server/database/schema';
import type {
  PreparationProduct,
  PreparationProductCatalog,
  PreparationProductStatus,
} from '../../../shared/preparation';
import type { GeoConnectionStatus, GeoProduct } from '../../../shared/geo';
import { productAliasList } from '../../../shared/product-identity';
import { WorkshopGeoService } from './workshop.geo.service';

const CATALOG_KEY = 'workshop:preparation:products';
const GEO_PRODUCT_URL = 'WORKSHOP_GEO_PRODUCT_LIST_URL';
const MASTER_PRODUCT_URL = 'WORKSHOP_PRODUCT_MASTER_URL';
const GEO_API_KEY = 'WORKSHOP_GEO_API_KEY';
const MASTER_API_KEY = 'WORKSHOP_PRODUCT_MASTER_API_KEY';
const FETCH_TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 60_000;
const ID_PATTERN = /^[A-Za-z0-9._:-]{2,80}$/u;

interface ManualCatalogDoc {
  items?: PreparationProduct[];
}

interface ExternalCache {
  signature: string;
  expiresAt: number;
  items: PreparationProduct[];
  errors: string[];
}

const text = (value: unknown, limit: number): string => String(value ?? '').trim().slice(0, limit);

const hostOf = (raw: string): string => {
  try {
    return new URL(raw).host;
  } catch {
    return '配置地址无效';
  }
};

function extractRows(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const record = payload as Record<string, unknown>;
  for (const key of ['items', 'products', 'list', 'data', 'catalog']) {
    const value = record[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const nested = value as Record<string, unknown>;
      for (const inner of ['items', 'products', 'list', 'data']) {
        if (Array.isArray(nested[inner])) return nested[inner] as unknown[];
      }
    }
  }
  return [];
}

function questionList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value) {
    const raw =
      typeof item === 'string'
        ? item
        : item && typeof item === 'object' && !Array.isArray(item)
          ? text(
              (item as Record<string, unknown>).question ??
                (item as Record<string, unknown>).text ??
                (item as Record<string, unknown>).title,
              300,
            )
          : '';
    if (raw && !out.includes(raw)) out.push(raw);
    if (out.length >= 80) break;
  }
  return out.length ? out : undefined;
}

function normalizeExternalProduct(
  raw: unknown,
  source: 'geo' | 'master',
  sourceLabel: string,
): PreparationProduct | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const name = text(
    row.name ?? row.productName ?? row.product_name ?? row.title ?? row.label,
    120,
  );
  if (!name) return null;
  const rawId = text(
    row.id ??
      row.productId ??
      row.product_id ??
      row.productCode ??
      row.product_code ??
      row.code ??
      row.identifier,
    80,
  );
  const id =
    rawId && ID_PATTERN.test(rawId)
      ? rawId
      : `auto-${createHash('sha1').update(`${source}:${name}`).digest('hex').slice(0, 10)}`;
  const diseaseArea = text(
    row.diseaseArea ??
      row.disease_area ??
      row.indication ??
      row.therapeuticArea ??
      row.therapeutic_area ??
      row.area ??
      row.disease,
    120,
  );
  const brandName = text(row.brandName ?? row.brand_name, 120);
  const commonName = text(row.commonName ?? row.common_name, 120);
  const activeName = text(row.activeName ?? row.active_name, 120);
  const identifier = text(
    row.identifier ??
      row.productCode ??
      row.product_code ??
      row.code ??
      row.specification ??
      row.spec ??
      row.brandName ??
      row.brand_name,
    120,
  );
  const patientQuestions = questionList(
    row.patientQuestions ?? row.patient_questions ?? row.geoQuestions ?? row.questions,
  );
  const aliases = productAliasList({ name, brandName, commonName, activeName, identifier });
  return {
    id,
    name,
    diseaseArea,
    ...(identifier ? { identifier } : {}),
    ...(brandName ? { brandName } : {}),
    ...(aliases.length ? { aliases } : {}),
    source,
    sourceLabel,
    ...(patientQuestions ? { patientQuestions } : {}),
  };
}

@Injectable()
export class WorkshopProductsService {
  private readonly logger = new Logger(WorkshopProductsService.name);
  private cache: ExternalCache | null = null;

  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly geo: WorkshopGeoService,
  ) {}

  private envConfig(): {
    geoUrl: string;
    masterUrl: string;
    geoKey: string;
    masterKey: string;
  } {
    return {
      geoUrl: String(process.env[GEO_PRODUCT_URL] || '').trim(),
      masterUrl: String(process.env[MASTER_PRODUCT_URL] || '').trim(),
      geoKey: String(process.env[GEO_API_KEY] || '').trim(),
      masterKey: String(
        process.env[MASTER_API_KEY] || process.env[GEO_API_KEY] || '',
      ).trim(),
    };
  }

  async status(
    geoOverride?: GeoConnectionStatus,
  ): Promise<PreparationProductStatus> {
    const env = this.envConfig();
    const geoStatus: GeoConnectionStatus = geoOverride ?? (await this.geo.status());
    const sources: string[] = [];
    const providers: string[] = [];
    if (geoStatus.configured) {
      sources.push('GEO 监测系统');
      providers.push(`GEO 监测系统（${geoStatus.provider}）`);
    }
    if (env.geoUrl) sources.push('GEO 产品清单');
    if (env.masterUrl) sources.push('企业产品主数据');
    if (env.geoUrl) providers.push(`GEO（${hostOf(env.geoUrl)}）`);
    if (env.masterUrl) providers.push(`产品主数据（${hostOf(env.masterUrl)}）`);
    const legacyConnected = Boolean(env.geoUrl || env.masterUrl);
    const connected = legacyConnected || geoStatus.state === 'connected';
    const parts: string[] = [];
    if (geoStatus.configured) {
      parts.push(`GEO 监测系统：${geoStatus.message}`);
    } else {
      parts.push(geoStatus.message);
    }
    if (legacyConnected) {
      parts.push(`已配置${[env.geoUrl ? 'GEO 产品清单' : '', env.masterUrl ? '企业产品主数据' : '']
        .filter(Boolean)
        .join('、')}`);
    }
    if (!geoStatus.configured && !legacyConnected) {
      parts.push(
        `尚未配置 GEO 产品清单（${GEO_PRODUCT_URL}）或企业产品主数据（${MASTER_PRODUCT_URL}）；可在开发管理 › 外部系统集成配置 GEO 监测系统，或手动登记本地产品`,
      );
    } else {
      parts.push('手动登记的产品作为补充来源');
    }
    return {
      connected,
      provider: providers.length ? providers.join(' + ') : '未连接',
      message: parts.join('；'),
      sources,
      env: { geoUrl: GEO_PRODUCT_URL, masterUrl: MASTER_PRODUCT_URL, apiKey: GEO_API_KEY },
      geo: geoStatus,
    };
  }

  private async geoCatalogItems(): Promise<{
    items: PreparationProduct[];
    status: GeoConnectionStatus;
    message: string;
  }> {
    const result = await this.geo.catalogProducts();
    const items: PreparationProduct[] = [];
    const seen = new Set<string>();
    for (const product of result.items) {
      if (!product.productId || seen.has(product.productId)) continue;
      seen.add(product.productId);
      const identifier = product.brandName || product.commonName || '';
      const aliases = productAliasList({
        name: product.productName,
        brandName: product.brandName,
        commonName: product.commonName,
        activeName: product.activeName,
        identifier,
      });
      items.push({
        id: product.productId,
        name: product.productName,
        diseaseArea: product.diseaseArea || '',
        ...(product.brandName ? { brandName: product.brandName } : {}),
        ...(identifier && identifier !== product.productName ? { identifier } : {}),
        ...(aliases.length ? { aliases } : {}),
        source: 'geo',
        sourceLabel: 'GEO 监测系统',
        geoProductId: product.productId,
      });
    }
    return { items, status: result.status, message: result.message };
  }

  private async fetchSource(
    url: string,
    apiKey: string,
    source: 'geo' | 'master',
    label: string,
  ): Promise<PreparationProduct[]> {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const payload = (await response.json()) as unknown;
    const out: PreparationProduct[] = [];
    const seen = new Set<string>();
    for (const row of extractRows(payload)) {
      const product = normalizeExternalProduct(row, source, label);
      if (!product || seen.has(product.id)) continue;
      seen.add(product.id);
      out.push(product);
      if (out.length >= 500) break;
    }
    return out;
  }

  private async externalItems(): Promise<{ items: PreparationProduct[]; errors: string[] }> {
    const env = this.envConfig();
    if (!env.geoUrl && !env.masterUrl) return { items: [], errors: [] };
    const signature = `${env.geoUrl}|${env.masterUrl}|${env.geoKey ? '1' : '0'}|${env.masterKey ? '1' : '0'}`;
    if (
      this.cache &&
      this.cache.signature === signature &&
      this.cache.expiresAt > Date.now()
    ) {
      return { items: this.cache.items, errors: this.cache.errors };
    }
    const tasks: Array<Promise<PreparationProduct[]>> = [];
    const errors: string[] = [];
    if (env.geoUrl) {
      tasks.push(
        this.fetchSource(env.geoUrl, env.geoKey, 'geo', 'GEO 产品清单').catch((error: unknown) => {
          const message = `GEO 产品清单获取失败：${error instanceof Error ? error.message : String(error)}`;
          errors.push(message);
          this.logger.warn(message);
          return [];
        }),
      );
    }
    if (env.masterUrl) {
      tasks.push(
        this.fetchSource(
          env.masterUrl,
          env.masterKey,
          'master',
          '企业产品主数据',
        ).catch((error: unknown) => {
          const message = `企业产品主数据获取失败：${error instanceof Error ? error.message : String(error)}`;
          errors.push(message);
          this.logger.warn(message);
          return [];
        }),
      );
    }
    const groups = await Promise.all(tasks);
    const merged: PreparationProduct[] = [];
    const seen = new Set<string>();
    for (const group of groups) {
      for (const product of group) {
        if (seen.has(product.id)) continue;
        seen.add(product.id);
        merged.push(product);
      }
    }
    this.cache = {
      signature,
      expiresAt: Date.now() + CACHE_TTL_MS,
      items: merged,
      errors,
    };
    return { items: merged, errors };
  }

  private async readManual(): Promise<PreparationProduct[]> {
    const rows = await this.db
      .select({ value: appSettingTable.value })
      .from(appSettingTable)
      .where(eq(appSettingTable.key, CATALOG_KEY))
      .limit(1);
    if (!rows.length) return [];
    const raw = rows[0].value as unknown as ManualCatalogDoc;
    const items = Array.isArray(raw?.items) ? raw.items : [];
    return items
      .filter(
        (item: PreparationProduct) =>
          item && typeof item.id === 'string' && typeof item.name === 'string',
      )
      .map((item: PreparationProduct) => {
        const aliases = productAliasList({
          name: item.name,
          brandName: item.brandName,
          identifier: item.identifier,
          aliases: item.aliases,
        });
        return {
          id: item.id,
          name: item.name,
          diseaseArea: item.diseaseArea || '',
          ...(item.identifier ? { identifier: item.identifier } : {}),
          ...(item.brandName ? { brandName: item.brandName } : {}),
          ...(aliases.length ? { aliases } : {}),
          source: 'manual' as const,
          sourceLabel: '手动登记产品',
          ...(item.patientQuestions?.length ? { patientQuestions: item.patientQuestions } : {}),
        };
      })
      .slice(0, 200);
  }

  async list(query = ''): Promise<PreparationProductCatalog> {
    const [external, manual, geoCatalog] = await Promise.all([
      this.externalItems(),
      this.readManual(),
      this.geoCatalogItems(),
    ]);
    const status = await this.status(geoCatalog.status);
    const merged: PreparationProduct[] = [];
    const seen = new Set<string>();
    for (const product of [...geoCatalog.items, ...external.items, ...manual]) {
      if (seen.has(product.id)) continue;
      seen.add(product.id);
      merged.push(product);
    }
    const keyword = query.trim().toLowerCase().slice(0, 100);
    const items = keyword
      ? merged.filter((product: PreparationProduct) => {
          const haystack = [
            product.name,
            product.id,
            product.diseaseArea,
            product.brandName || '',
            product.identifier || '',
            product.sourceLabel || '',
          ]
            .join(' ')
            .toLowerCase();
          return haystack.includes(keyword);
        })
      : merged;
    const messageParts = [status.message];
    if (
      geoCatalog.status.configured &&
      geoCatalog.message &&
      geoCatalog.status.state === 'error' &&
      !status.message.includes(geoCatalog.message)
    ) {
      messageParts.push(geoCatalog.message);
    }
    if (external.errors.length) messageParts.push(...external.errors);
    return {
      ...status,
      message: messageParts.join('；'),
      items: items.slice(0, 200),
    };
  }

  async findById(id: string): Promise<PreparationProduct | null> {
    const key = id.trim();
    if (!key) return null;
    const catalog = await this.list('');
    return catalog.items.find((item: PreparationProduct) => item.id === key) || null;
  }

  async findByName(name: string): Promise<PreparationProduct | null> {
    const key = name.trim().toLowerCase();
    if (!key) return null;
    const catalog = await this.list('');
    return (
      catalog.items.find(
        (item: PreparationProduct) => item.name.trim().toLowerCase() === key,
      ) || null
    );
  }

  async createManual(
    input: Record<string, unknown>,
  ): Promise<PreparationProduct> {
    const name = text(input.name ?? input.productName, 120);
    const diseaseArea = text(input.diseaseArea ?? input.disease_area, 120);
    if (!name) throw new BadRequestException('请填写产品名称');
    if (!diseaseArea) throw new BadRequestException('请填写产品对应的疾病领域');
    const existing = await this.readManual();
    const sameName = existing.find(
      (item: PreparationProduct) => item.name.trim().toLowerCase() === name.toLowerCase(),
    );
    if (sameName) return sameName;
    const rawId = text(input.productId ?? input.id, 80);
    if (rawId && !ID_PATTERN.test(rawId)) {
      throw new BadRequestException('产品 ID 仅支持 2-80 位字母、数字、点、下划线、冒号或短横线');
    }
    const id = rawId || `local-${randomUUID().slice(0, 8)}`;
    const catalog = await this.list('');
    const idConflict = catalog.items.find((item: PreparationProduct) => item.id === id);
    if (idConflict) {
      throw new ConflictException(`产品 ID「${id}」已被「${idConflict.name}」使用`);
    }
    const identifier = text(input.identifier, 120);
    const brandName = text(input.brandName, 120);
    const aliases = productAliasList({ name, brandName, identifier });
    const product: PreparationProduct = {
      id,
      name,
      diseaseArea,
      ...(identifier ? { identifier } : {}),
      ...(brandName ? { brandName } : {}),
      ...(aliases.length ? { aliases } : {}),
      source: 'manual',
      sourceLabel: '手动登记产品',
    };
    const next = [...existing, product].slice(0, 200);
    const doc: ManualCatalogDoc = { items: next };
    await this.db
      .insert(appSettingTable)
      .values({ key: CATALOG_KEY, value: doc as never })
      .onConflictDoUpdate({
        target: appSettingTable.key,
        set: { value: doc as never, updatedAt: new Date() },
      });
    return product;
  }
}
