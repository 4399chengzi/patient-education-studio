import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { deflateSync } from 'node:zlib';
import { WorkshopFfmpegService } from './workshop.ffmpeg.service';
import { WorkshopSettingsService } from './workshop.settings.service';
import { VIDEO_DURATION_RANGE } from '../../../shared/chat-intent';
import type { ProviderSecretConfig } from './workshop.types';

export interface ChatTurn {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface TextOptions {
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** 调用方（如客户端断开连接）可中止的 signal，与内部超时合并。 */
  signal?: AbortSignal;
}

export class ModelJsonParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelJsonParseError';
  }
}

export interface GeneratedImage {
  buffer: Buffer;
  mime: string;
  ext: string;
  provider: 'mock' | 'live';
  note?: string;
}

export interface GeneratedVideo {
  buffer: Buffer;
  mime: string;
  ext: string;
  provider: 'mock' | 'live';
  note?: string;
}

export type ImageProviderFailureKind = 'not_accepted' | 'failed' | 'unknown';

export class ImageProviderError extends Error {
  constructor(
    message: string,
    readonly kind: ImageProviderFailureKind,
    readonly status?: number,
    readonly causeCode?: string,
  ) {
    super(message);
    this.name = 'ImageProviderError';
  }
}

export class ImageDownloadError extends Error {
  constructor(
    message: string,
    readonly imageUrl: string,
    readonly mime: string,
    readonly causeError?: unknown,
  ) {
    super(message);
    this.name = 'ImageDownloadError';
  }
}

export interface ImageSubmission {
  provider: 'mock' | 'live';
  imageUrl?: string;
  buffer?: Buffer;
  mime: string;
  ext: string;
  note?: string;
}

export interface ImageRequestOptions {
  ratio?: string;
  referenceUrl?: string;
  referenceUrls?: string[];
  signal?: AbortSignal;
  /** 任务统一截止时间（epoch ms）：提交、下载与重试都不得超过剩余预算。 */
  deadlineAt?: number;
  submitTimeoutMs?: number;
  downloadTimeoutMs?: number;
}

const IMAGE_CONNECT_RETRY_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
]);

const imageConnectFailureCode = (error: unknown): string => {
  let current: unknown = error;
  for (let depth = 0; depth < 4; depth += 1) {
    if (!current || typeof current !== 'object') return '';
    const record = current as { code?: unknown; cause?: unknown };
    if (typeof record.code === 'string' && IMAGE_CONNECT_RETRY_CODES.has(record.code)) {
      return record.code;
    }
    current = record.cause;
  }
  return '';
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

export function mockPng(width: number, height: number, seed: number, label = 0): Buffer {
  const rowSize = width * 3 + 1;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * rowSize] = 0;
    for (let x = 0; x < width; x += 1) {
      const i = y * rowSize + 1 + x * 3;
      const t = (x / width + y / height) / 2;
      raw[i] = Math.round(60 + 140 * t + (seed % 30));
      raw[i + 1] = Math.round(80 + 110 * (1 - t));
      raw[i + 2] = Math.round(110 + 120 * t);
    }
  }
  const banner = Math.round(height * 0.06);
  for (let y = height - banner; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * rowSize + 1 + x * 3;
      raw[i] = 20 + (label % 5) * 20;
      raw[i + 1] = 24;
      raw[i + 2] = 32;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function requestJson<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // 外部 signal（客户端断开）只影响本次请求，和内部超时共用同一个 controller。
  const onAbort = (): void => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`上游返回 ${response.status}：${text.slice(0, 600)}`);
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`上游返回的不是 JSON：${text.slice(0, 300)}`);
    }
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

const IMAGE_SIZE: Record<string, string> = {
  '16:9': '2560x1440',
  '9:16': '1440x2560',
  '1:1': '2048x2048',
  '4:3': '2304x1728',
  '3:4': '1728x2304',
};

@Injectable()
export class WorkshopProvidersService {
  private readonly logger = new Logger(WorkshopProvidersService.name);

  constructor(
    private readonly settings: WorkshopSettingsService,
    private readonly ffmpeg: WorkshopFfmpegService,
  ) {}

  capabilities(): { text: boolean; image: boolean; video: boolean; vision: boolean } {
    const secrets = this.settings.secrets();
    return {
      text: Boolean(secrets.deepseek.apiKey),
      image: Boolean(secrets.ark.imageApiKey),
      // 真实视频模型不依赖 FFmpeg（只有占位视频与成片合成需要），不要让 FFmpeg 探测失败连带禁用付费视频
      video: Boolean(secrets.ark.videoApiKey),
      vision: Boolean(secrets.ark.visionApiKey),
    };
  }

  get mode(): 'mock' | 'live' {
    const caps = this.capabilities();
    return caps.text || caps.image || caps.video ? 'live' : 'mock';
  }

  private secrets(): ProviderSecretConfig {
    return this.settings.secrets();
  }

  private async completeText(
    turns: ChatTurn[],
    options: TextOptions = {},
  ): Promise<{ content: string; finishReason: string }> {
    const secrets = this.secrets();
    if (!secrets.deepseek.apiKey) {
      throw new Error('请先在环境变量配置 DEEPSEEK_API_KEY，才能调用文案智能体');
    }
    const timeoutMs = options.timeoutMs ?? 180000;
    const body: Record<string, unknown> = {
      model: secrets.deepseek.model,
      messages: turns,
      temperature: options.temperature ?? 0.3,
      max_tokens: options.maxTokens ?? 8000,
      stream: false,
    };
    if (options.json) body.response_format = { type: 'json_object' };
    const result = await requestJson<{
      choices?: { message?: { content?: string }; finish_reason?: string }[];
    }>(
      `${secrets.deepseek.baseUrl.replace(/\/$/, '')}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${secrets.deepseek.apiKey}`,
        },
        body: JSON.stringify(body),
      },
      timeoutMs,
      options.signal,
    );
    const content = result.choices?.[0]?.message?.content;
    if (!content) throw new Error('智能体没有返回内容');
    return {
      content,
      finishReason: String(result.choices?.[0]?.finish_reason || ''),
    };
  }

  async text(turns: ChatTurn[], options: TextOptions = {}): Promise<string> {
    const result = await this.completeText(turns, options);
    return result.content;
  }

  async textJson<T>(turns: ChatTurn[], options: TextOptions = {}): Promise<T> {
    const result = await this.completeText(turns, { ...options, json: true });
    if (result.finishReason === 'length') {
      throw new ModelJsonParseError('智能体返回内容达到长度上限，JSON 未完整结束');
    }
    return parseJsonLoose<T>(result.content);
  }

  /** 当前 Ark 图片模型可接受的参考图上限：Seedream 4/5 系列最多 14 张，3.0 文生图模型不支持参考图。 */
  imageReferenceLimit(): number {
    const override = Number(process.env.ARK_IMAGE_MAX_REFERENCE_IMAGES);
    if (Number.isInteger(override) && override >= 0 && override <= 14) return override;
    const model = String(this.secrets().ark.imageModel || '').toLowerCase();
    if (/seedream-(?:3[.-]0[.-])?t2i/u.test(model)) return 0;
    if (/seedream-(?:4|5)(?:[.-]|$)/u.test(model)) return 14;
    return 1;
  }

  private budgetMs(deadlineAt: number | undefined, fallbackMs: number): number {
    if (!deadlineAt) return fallbackMs;
    const remaining = deadlineAt - Date.now();
    return Math.max(0, Math.min(fallbackMs, remaining));
  }

  private async waitWithSignal(
    ms: number,
    signal?: AbortSignal,
    deadlineAt?: number,
  ): Promise<void> {
    const budget = this.budgetMs(deadlineAt, ms);
    if (budget <= 0) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        resolve();
      }, Math.min(ms, budget));
      const onAbort = (): void => {
        cleanup();
        reject(signal?.reason instanceof Error ? signal.reason : new Error('请求已取消'));
      };
      const cleanup = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      };
      if (signal?.aborted) {
        cleanup();
        reject(signal.reason instanceof Error ? signal.reason : new Error('请求已取消'));
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private async fetchConsumeWithBudget<T>(
    url: string,
    init: RequestInit,
    timeoutMs: number,
    signal: AbortSignal | undefined,
    deadlineAt: number | undefined,
    consume: (response: Response) => Promise<T>,
  ): Promise<{ ok: boolean; status: number; data: T }> {
    const budget = this.budgetMs(deadlineAt, timeoutMs);
    if (budget <= 0) {
      throw new ImageProviderError('任务已超过执行截止时间，未发起新的供应商请求', 'failed');
    }
    if (signal?.aborted) {
      throw new ImageProviderError('任务已取消，未发起新的供应商请求', 'not_accepted');
    }
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error('请求超时'));
    }, Math.max(1, budget));
    const onAbort = (): void => controller.abort(signal?.reason);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      const data = await consume(response);
      return { ok: response.ok, status: response.status, data };
    } catch (error) {
      if (error instanceof ImageProviderError) throw error;
      if (timedOut) throw new ImageProviderError('图片请求超时，供应商受理状态未知', 'unknown');
      if (signal?.aborted) throw new ImageProviderError('图片请求已取消，供应商受理状态未知', 'unknown');
      const connectCode = imageConnectFailureCode(error);
      if (connectCode) {
        throw new ImageProviderError(
          `图片请求建立连接失败（${connectCode}），供应商尚未受理`,
          'not_accepted',
          undefined,
          connectCode,
        );
      }
      throw new ImageProviderError('图片请求连接中断，供应商受理状态未知', 'unknown');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /** 阶段一：只提交并获取供应商生成结果（URL 或 base64），不在此阶段下载。 */
  async imageSubmit(
    prompt: string,
    options: ImageRequestOptions = {},
  ): Promise<ImageSubmission> {
    const secrets = this.secrets();
    const caps = this.capabilities();
    const referenceUrls = Array.from(
      new Set(
        (options.referenceUrls?.length
          ? options.referenceUrls
          : options.referenceUrl
            ? [options.referenceUrl]
            : []
        )
          .map((item) => String(item || '').trim())
          .filter(Boolean),
      ),
    );
    const limit = this.imageReferenceLimit();
    if (referenceUrls.length > limit) {
      throw new ImageProviderError(
        limit === 0
          ? `当前图片模型（${secrets.ark.imageModel}）不支持参考图，已阻止生成，未静默丢弃图片`
          : `当前图片模型（${secrets.ark.imageModel}）最多支持 ${limit} 张参考图，本次传入 ${referenceUrls.length} 张，已阻止生成，未静默丢弃图片`,
        'failed',
      );
    }
    if (!caps.image) {
      this.logger.warn(
        `图片供应商未配置，返回本地方案图（mock），参考图=${referenceUrls.length}`,
      );
      const seed = prompt.length + (options.ratio?.length || 0) + referenceUrls.length;
      return {
        buffer: mockPng(720, options.ratio === '9:16' ? 1280 : 405, seed),
        mime: 'image/png',
        ext: 'png',
        provider: 'mock',
        note: '模拟供应商生成的占位图，仅用于流程联调',
      };
    }
    const body: Record<string, unknown> = {
      model: secrets.ark.imageModel,
      prompt,
      size: IMAGE_SIZE[options.ratio || '16:9'] || '2K',
      response_format: 'url',
      watermark: false,
    };
    if (referenceUrls.length === 1) body.image = referenceUrls[0];
    else if (referenceUrls.length > 1) body.image = referenceUrls;
    this.logger.log(
      `图片供应商请求：model=${secrets.ark.imageModel} ratio=${options.ratio || 'auto'} referenceImages=${referenceUrls.length} promptChars=${prompt.length}`,
    );
    const submitTimeoutMs = options.submitTimeoutMs ?? 600000;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const remaining = this.budgetMs(options.deadlineAt, submitTimeoutMs);
      if (remaining <= 0) {
        throw new ImageProviderError('任务已超过执行截止时间，未提交供应商请求', 'failed');
      }
      let responseResult: { ok: boolean; status: number; data: string };
      try {
        responseResult = await this.fetchConsumeWithBudget(
          `${secrets.ark.baseUrl.replace(/\/$/, '')}/images/generations`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${secrets.ark.imageApiKey}`,
            },
            body: JSON.stringify(body),
          },
          submitTimeoutMs,
          options.signal,
          options.deadlineAt,
          (response) => response.text().catch(() => ''),
        );
      } catch (error) {
        if (error instanceof ImageProviderError) {
          if (
            attempt === 0 &&
            error.kind === 'not_accepted' &&
            error.causeCode &&
            IMAGE_CONNECT_RETRY_CODES.has(error.causeCode)
          ) {
            this.logger.warn(
              `图片请求建连失败（${error.causeCode}），800ms 后重试一次`,
            );
            await this.waitWithSignal(800, options.signal, options.deadlineAt).catch(
              () => undefined,
            );
            continue;
          }
          throw error;
        }
        throw new ImageProviderError('图片请求异常，供应商受理状态未知', 'unknown');
      }
      const text = responseResult.data;
      const httpStatus = responseResult.status;
      if (!responseResult.ok) {
        if (httpStatus === 429 && attempt === 0) {
          await this.waitWithSignal(500, options.signal, options.deadlineAt);
          continue;
        }
        if (httpStatus === 408 || httpStatus >= 500) {
          throw new ImageProviderError(
            `图片供应商响应异常（${httpStatus}），受理状态未知`,
            'unknown',
            httpStatus,
          );
        }
        throw new ImageProviderError(
          `图片供应商明确拒绝请求（${httpStatus}）：${text.slice(0, 300)}`,
          httpStatus === 429 ? 'not_accepted' : 'failed',
          httpStatus,
        );
      }
      let parsed: {
        data?: { url?: string; b64_json?: string }[];
        error?: { message?: string };
      };
      try {
        parsed = JSON.parse(text) as typeof parsed;
      } catch {
        throw new ImageProviderError('图片供应商返回无法解析，受理状态未知', 'unknown', httpStatus);
      }
      const first = parsed.data?.[0];
      if (first?.b64_json) {
        return {
          buffer: Buffer.from(first.b64_json, 'base64'),
          mime: 'image/png',
          ext: 'png',
          provider: 'live',
        };
      }
      if (first?.url) {
        return {
          imageUrl: first.url,
          mime: 'image/png',
          ext: 'png',
          provider: 'live',
        };
      }
      if (parsed.error?.message) {
        throw new ImageProviderError(`图片供应商返回失败：${parsed.error.message}`, 'failed');
      }
      throw new ImageProviderError('图片供应商没有返回图片结果，受理状态未知', 'unknown');
    }
    throw new ImageProviderError('图片供应商限流，未受理请求', 'not_accepted', 429);
  }

  /** 阶段二：只下载已生成结果；失败只重试下载，绝不重新提交生图模型。 */
  async imageDownload(
    submission: ImageSubmission,
    options: ImageRequestOptions = {},
  ): Promise<GeneratedImage> {
    if (submission.buffer) {
      return {
        buffer: submission.buffer,
        mime: submission.mime || 'image/png',
        ext: submission.ext || 'png',
        provider: submission.provider,
        ...(submission.note ? { note: submission.note } : {}),
      };
    }
    if (!submission.imageUrl) {
      throw new ImageProviderError('图片供应商返回缺少结果地址', 'failed');
    }
    const downloadTimeoutMs = options.downloadTimeoutMs ?? 180000;
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const remaining = this.budgetMs(options.deadlineAt, downloadTimeoutMs);
      if (remaining <= 0) {
        throw new ImageDownloadError(
          '图片下载超过任务截止时间',
          submission.imageUrl,
          submission.mime || 'image/png',
          lastError,
        );
      }
      try {
        if (options.signal?.aborted) {
          throw new Error('图片下载已取消');
        }
        const response = await this.fetchConsumeWithBudget(
          submission.imageUrl,
          { method: 'GET' },
          downloadTimeoutMs,
          options.signal,
          options.deadlineAt,
          async (result) => Buffer.from(await result.arrayBuffer()),
        );
        if (!response.ok) throw new Error(`下载图片失败：${response.status}`);
        const buffer = response.data;
        return {
          buffer,
          mime: submission.mime || 'image/png',
          ext: submission.ext || 'png',
          provider: 'live',
        };
      } catch (error) {
        lastError = error;
        if (options.signal?.aborted) break;
        if (this.budgetMs(options.deadlineAt, downloadTimeoutMs) <= 0) break;
        if (attempt < 2) {
          await this.waitWithSignal(400 * (attempt + 1), options.signal, options.deadlineAt).catch(
            () => undefined,
          );
        }
      }
    }
    throw new ImageDownloadError(
      `图片已生成但下载失败：${lastError instanceof Error ? lastError.message : '未知错误'}`,
      submission.imageUrl,
      submission.mime || 'image/png',
      lastError,
    );
  }

  /** 兼容入口：提交与下载严格分离；下载失败不会再调用生图模型。 */
  async image(
    prompt: string,
    options: ImageRequestOptions = {},
  ): Promise<GeneratedImage> {
    const submission = await this.imageSubmit(prompt, options);
    return this.imageDownload(submission, options);
  }

  async videoSubmit(
    prompt: string,
    options: {
      duration: number;
      ratio?: string;
      referenceUrl?: string;
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<string> {
    const seconds = Math.round(Number(options.duration));
    if (
      !Number.isFinite(seconds) ||
      seconds < VIDEO_DURATION_RANGE.min ||
      seconds > VIDEO_DURATION_RANGE.max
    ) {
      throw new Error(
        `视频时长需在 ${VIDEO_DURATION_RANGE.min}~${VIDEO_DURATION_RANGE.max} 秒之间，当前为 ${options.duration} 秒`,
      );
    }
    const secrets = this.secrets();
    const content: Record<string, unknown>[] = [{ type: 'text', text: prompt }];
    if (options.referenceUrl) {
      content.push({
        type: 'image_url',
        image_url: { url: options.referenceUrl },
        role: 'reference_image',
      });
    }
    const result = await requestJson<{ id?: string }>(
      `${secrets.ark.baseUrl.replace(/\/$/, '')}/contents/generations/tasks`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${secrets.ark.videoApiKey}`,
        },
        body: JSON.stringify({
          model: secrets.ark.videoModel,
          content,
          duration: seconds,
          ratio: options.ratio === '9:16' ? '9:16' : '16:9',
          generate_audio: true,
          watermark: false,
        }),
      },
      Math.max(1, Math.min(options.timeoutMs ?? 120000, 120000)),
      options.signal,
    );
    if (!result.id) throw new Error('视频提交结果不确定：供应商未返回任务 ID');
    return result.id;
  }

  async videoAnalyze(
    videos: string[],
    images: string[],
    prompt: string,
    options: { signal?: AbortSignal; fps?: number } = {},
  ): Promise<string> {
    const secrets = this.secrets();
    if (!secrets.ark.visionApiKey) {
      throw new Error(
        '请先在环境变量配置 ARK_VISION_API_KEY（或 ARK_IMAGE_API_KEY / ARK_VIDEO_API_KEY），才能调用视频理解模型',
      );
    }
    const fps = Math.min(5, Math.max(0.2, options.fps ?? 0.5));
    const content: Record<string, unknown>[] = [
      ...videos.map((url) => ({
        type: 'video_url',
        video_url: { url, fps },
      })),
      ...images.map((url) => ({
        type: 'image_url',
        image_url: { url },
      })),
      { type: 'text', text: prompt },
    ];
    const result = await requestJson<{
      choices?: { message?: { content?: string } }[];
    }>(
      `${secrets.ark.baseUrl.replace(/\/$/, '')}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${secrets.ark.visionApiKey}`,
        },
        body: JSON.stringify({
          model: secrets.ark.visionModel,
          messages: [{ role: 'user', content }],
          thinking: { type: 'disabled' },
          temperature: 0.3,
          max_tokens: 4000,
          stream: false,
        }),
      },
      180000,
      options.signal,
    );
    const text = result.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('视频理解模型没有返回内容');
    return text;
  }

  async videoPoll(
    taskId: string,
    options: { signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<{
    status: 'running' | 'succeeded' | 'failed';
    url?: string;
    reason?: string;
  }> {
    const secrets = this.secrets();
    const result = await requestJson<{
      status?: string;
      error?: { message?: string };
      content?: { video_url?: string };
    }>(
      `${secrets.ark.baseUrl.replace(/\/$/, '')}/contents/generations/tasks/${encodeURIComponent(taskId)}`,
      {
        headers: { Authorization: `Bearer ${secrets.ark.videoApiKey}` },
      },
      Math.max(1, Math.min(options.timeoutMs ?? 60000, 60000)),
      options.signal,
    );
    const status = (result.status || '').toLowerCase();
    if (status === 'succeeded') {
      if (!result.content?.video_url) return { status: 'failed', reason: '供应商未返回视频地址' };
      return { status: 'succeeded', url: result.content.video_url };
    }
    if (['failed', 'cancelled', 'expired'].includes(status)) {
      return { status: 'failed', reason: result.error?.message || `视频任务状态 ${status}` };
    }
    return { status: 'running' };
  }

  async download(
    url: string,
    options: { signal?: AbortSignal; timeoutMs?: number; deadlineAt?: number } = {},
  ): Promise<Buffer> {
    if (!/^https:\/\//i.test(url)) throw new Error('视频地址必须是 https');
    const remaining = options.deadlineAt
      ? options.deadlineAt - Date.now()
      : Number.POSITIVE_INFINITY;
    const budget = Math.max(
      0,
      Math.min(options.timeoutMs ?? 300000, Number.isFinite(remaining) ? remaining : 300000),
    );
    if (budget <= 0) throw new Error('视频下载超过任务截止时间');
    if (options.signal?.aborted) throw new Error('视频下载已取消');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('视频下载超时')), Math.max(1, budget));
    const onAbort = (): void => controller.abort(options.signal?.reason);
    options.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`下载视频失败：${response.status}`);
      const size = Number(response.headers.get('content-length') || 0);
      if (size > 512 * 1024 * 1024) throw new Error('视频超过 512MB，已拒绝下载');
      return Buffer.from(await response.arrayBuffer());
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    }
  }

  async mockVideo(duration: number, ratio?: string): Promise<GeneratedVideo> {
    if (!this.ffmpeg.available()) {
      throw new ServiceUnavailableException(
        '未配置视频模型密钥，且当前环境没有可用的 FFmpeg，无法生成占位视频',
      );
    }
    const size = ratio === '9:16' ? '432x768' : '768x432';
    const seconds = Math.min(
      VIDEO_DURATION_RANGE.max,
      Math.max(VIDEO_DURATION_RANGE.min, Math.round(duration || 10)),
    );
    return this.ffmpeg.withTempDir(async (dir) => {
      const file = `${dir}/mock.mp4`;
      await this.ffmpeg.run([
        '-f',
        'lavfi',
        '-i',
        `testsrc=size=${size}:rate=25`,
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=440:sample_rate=44100`,
        '-t',
        String(seconds),
        '-pix_fmt',
        'yuv420p',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-c:a',
        'aac',
        file,
      ]);
      const { readFile } = await import('node:fs/promises');
      return {
        buffer: await readFile(file),
        mime: 'video/mp4',
        ext: 'mp4',
        provider: 'mock' as const,
        note: '模拟供应商生成的占位视频，仅用于流程联调',
      };
    });
  }
}

export function parseJsonLoose<T>(raw: string): T {
  const text = String(raw ?? '').replace(/^\uFEFF/u, '').trim();
  if (!text) throw new ModelJsonParseError('智能体返回的 JSON 无法解析');
  try {
    return JSON.parse(text) as T;
  } catch {
    // 继续尝试从夹杂说明文字或代码围栏的输出中提取首个完整 JSON 对象。
  }
  const start = text.indexOf('{');
  if (start >= 0) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < text.length; index += 1) {
      const char = text[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') {
        inString = true;
      } else if (char === '{') {
        depth += 1;
      } else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(text.slice(start, index + 1)) as T;
          } catch {
            break;
          }
        }
      }
    }
  }
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(text.slice(start, end + 1)) as T;
    } catch {
      // 以下统一抛出解析异常。
    }
  }
  throw new ModelJsonParseError('智能体返回的 JSON 无法解析');
}
