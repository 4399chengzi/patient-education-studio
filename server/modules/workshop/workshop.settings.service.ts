import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { eq } from 'drizzle-orm';
import { appSettingTable } from '@server/database/schema';
import type {
  ProviderSecretConfig,
  WorkshopSettings,
} from './workshop.types';

const DEFAULTS = {
  deepseekBaseUrl: 'https://api.deepseek.com',
  deepseekModel: 'deepseek-flash',
  arkBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
  arkImageModel: 'doubao-seedream-5-5-261028',
  arkVideoModel: 'doubao-seedance-2-0-fast-260128',
  arkVisionModel: 'doubao-seed-2-1-lite-260915',
};

interface StoredSettings {
  mode?: { auto?: boolean };
  deepseek?: { model?: string; baseUrl?: string };
  ark?: { baseUrl?: string; imageModel?: string; videoModel?: string; visionModel?: string };
}

/** 全局默认设置：个人记录里没有的字段回落到这里，老数据也继续作为默认值生效。 */
const GLOBAL_KEY = 'settings';
const personalKey = (userId: string): string => `settings:user:${userId}`;

@Injectable()
export class WorkshopSettingsService {
  private readonly logger = new Logger(WorkshopSettingsService.name);

  constructor(@Inject(PG_DATABASE) private readonly db: PostgresJsDatabase) {}

  private async read(key: string): Promise<StoredSettings> {
    const rows = await this.db
      .select({ value: appSettingTable.value })
      .from(appSettingTable)
      .where(eq(appSettingTable.key, key))
      .limit(1);
    if (!rows.length) return {};
    const value = rows[0].value as StoredSettings | null;
    return value && typeof value === 'object' ? value : {};
  }

  /** 个人设置覆盖全局默认；两者都缺的字段保持为空，由调用方回落到内置默认。 */
  private merge(base: StoredSettings, override: StoredSettings): StoredSettings {
    return {
      mode: override.mode ?? base.mode,
      deepseek: { ...base.deepseek, ...override.deepseek },
      ark: { ...base.ark, ...override.ark },
    };
  }

  secrets(): ProviderSecretConfig {
    const env = process.env;
    return {
      deepseek: {
        apiKey: env.DEEPSEEK_API_KEY || '',
        baseUrl: env.DEEPSEEK_BASE_URL || DEFAULTS.deepseekBaseUrl,
        model: env.DEEPSEEK_MODEL || DEFAULTS.deepseekModel,
      },
      ark: {
        imageApiKey: env.ARK_IMAGE_API_KEY || env.ARK_API_KEY || '',
        videoApiKey: env.ARK_VIDEO_API_KEY || env.ARK_API_KEY || '',
        visionApiKey:
          env.ARK_VISION_API_KEY ||
          env.ARK_IMAGE_API_KEY ||
          env.ARK_VIDEO_API_KEY ||
          env.ARK_API_KEY ||
          '',
        baseUrl: env.ARK_BASE_URL || DEFAULTS.arkBaseUrl,
        imageModel: env.ARK_IMAGE_MODEL || DEFAULTS.arkImageModel,
        videoModel: env.ARK_VIDEO_MODEL || DEFAULTS.arkVideoModel,
        visionModel: env.ARK_VISION_MODEL || DEFAULTS.arkVisionModel,
      },
    };
  }

  async publicSettings(userId: string): Promise<WorkshopSettings> {
    const [global, personal] = await Promise.all([
      this.read(GLOBAL_KEY),
      this.read(personalKey(userId)),
    ]);
    const stored = this.merge(global, personal);
    const secrets = this.secrets();
    const deepseekBaseUrl = stored.deepseek?.baseUrl || secrets.deepseek.baseUrl;
    const deepseekModel = stored.deepseek?.model || secrets.deepseek.model;
    const arkBaseUrl = stored.ark?.baseUrl || secrets.ark.baseUrl;
    const imageModel = stored.ark?.imageModel || secrets.ark.imageModel;
    const videoModel = stored.ark?.videoModel || secrets.ark.videoModel;
    const visionModel = stored.ark?.visionModel || secrets.ark.visionModel;
    const imageConfigured = Boolean(secrets.ark.imageApiKey);
    const videoConfigured = Boolean(secrets.ark.videoApiKey);
    const visionConfigured = Boolean(secrets.ark.visionApiKey);
    return {
      mode: { auto: Boolean(stored.mode?.auto) },
      deepseek: {
        model: deepseekModel,
        baseUrl: deepseekBaseUrl,
        configured: Boolean(secrets.deepseek.apiKey),
        apiKey: '',
      },
      ark: {
        baseUrl: arkBaseUrl,
        imageModel,
        videoModel,
        visionModel,
        imageConfigured,
        videoConfigured,
        visionConfigured,
        configured: imageConfigured || videoConfigured || visionConfigured,
        imageApiKey: '',
        videoApiKey: '',
      },
      agents: {},
    };
  }

  async save(userId: string, input: unknown): Promise<WorkshopSettings> {
    if (!input || typeof input !== 'object') throw new BadRequestException('设置格式无效');
    const payload = input as Record<string, unknown>;
    const secretFields = [
      (payload.deepseek as Record<string, unknown> | undefined)?.apiKey,
      (payload.ark as Record<string, unknown> | undefined)?.imageApiKey,
      (payload.ark as Record<string, unknown> | undefined)?.videoApiKey,
      (payload.ark as Record<string, unknown> | undefined)?.visionApiKey,
      (payload.ark as Record<string, unknown> | undefined)?.apiKey,
    ].filter((value) => typeof value === 'string' && (value as string).trim());
    if (secretFields.length) {
      throw new BadRequestException(
        '为避免密钥落库，API Key 只能在平台环境变量中配置（DEEPSEEK_API_KEY / ARK_IMAGE_API_KEY / ARK_VIDEO_API_KEY / ARK_VISION_API_KEY），页面不会保存密钥',
      );
    }
    const key = personalKey(userId);
    const next = await this.read(key);
    const mode = payload.mode as { auto?: unknown } | undefined;
    if (mode && typeof mode.auto === 'boolean') next.mode = { auto: mode.auto };
    const deepseek = payload.deepseek as Record<string, unknown> | undefined;
    if (deepseek) {
      const model = this.text(deepseek.model, 120);
      const baseUrl = this.url(deepseek.baseUrl);
      next.deepseek = { ...next.deepseek, ...(model ? { model } : {}), ...(baseUrl ? { baseUrl } : {}) };
    }
    const ark = payload.ark as Record<string, unknown> | undefined;
    if (ark) {
      const baseUrl = this.url(ark.baseUrl);
      const imageModel = this.text(ark.imageModel, 120);
      const videoModel = this.text(ark.videoModel, 120);
      const visionModel = this.text(ark.visionModel, 120);
      next.ark = {
        ...next.ark,
        ...(baseUrl ? { baseUrl } : {}),
        ...(imageModel ? { imageModel } : {}),
        ...(videoModel ? { videoModel } : {}),
        ...(visionModel ? { visionModel } : {}),
      };
    }
    await this.db
      .insert(appSettingTable)
      .values({ key, value: next as never })
      .onConflictDoUpdate({
        target: appSettingTable.key,
        set: { value: next as never, updatedAt: new Date() },
      });
    this.logger.log(`个人设置已保存（${userId}，密钥仍由环境变量提供）`);
    return this.publicSettings(userId);
  }

  private text(value: unknown, max: number): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, max) : null;
  }

  private url(value: unknown): string | null {
    if (typeof value !== 'string' || !value.trim()) return null;
    const trimmed = value.trim();
    if (!/^https?:\/\//i.test(trimmed)) throw new BadRequestException('接口地址必须以 http(s) 开头');
    return trimmed.slice(0, 300);
  }
}
