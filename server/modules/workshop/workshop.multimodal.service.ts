import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { CapabilityService } from '@lark-apaas/fullstack-nestjs-core';
import { WorkshopMediaService } from './workshop.media.service';
import { WorkshopProvidersService } from './workshop.providers.service';
import type { MaterialFile, WorkshopProjectBody } from './workshop.types';
import {
  buildImageCreationPlannerPrompt,
  parseImageCreationPlan,
  type ImageCreationPlan,
} from './image-creation-plan';

const PLUGIN_INSTANCE_ID = 'main_chat_multimodal_image_analysis_1';
const ACTION_KEY = 'imageUnderstanding';
/** 上传资料的文件类型是扩展名小写，图片即这几个 */
const IMAGE_TYPES = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);
/** 豆包视频理解通过 URL 传入时支持 mp4 / mov，m4v 通常为 mp4 容器 */
const VIDEO_TYPES = new Set(['mp4', 'mov', 'm4v', 'webm']);
/** 单次最多送几张图：插件支持多图，数量再多只会拖慢响应 */
const MAX_IMAGES = 6;
/** 视频理解 token 与时延都更高，单次最多分析 3 个视频 */
const MAX_VIDEOS = 3;
/** 豆包视频理解 URL 传入方式的单文件上限 */
const MAX_VIDEO_URL_BYTES = 50 * 1024 * 1024;
/** 签名直链只在本次调用内使用 */
const MEDIA_URL_TTL_SECONDS = 900;

type StreamChunk = Record<string, unknown>;

export interface CollectedMedia {
  images: string[];
  videos: string[];
  oversizedVideos: { name: string; sizeMb: number }[];
}

interface MediaName {
  projectId: string;
  storedAs: string;
  label: string;
}

function isAsyncIterable(value: unknown): value is AsyncIterable<StreamChunk> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as AsyncIterable<StreamChunk>)[Symbol.asyncIterator] === 'function'
  );
}

/** callStream 可能直接返回流，也可能包在 { output } 里 */
function normalizeStream(result: unknown): AsyncIterable<StreamChunk> {
  if (isAsyncIterable(result)) return result;
  const output = (result as { output?: unknown } | null)?.output;
  if (isAsyncIterable(output)) return output;
  throw new Error('图片理解插件没有返回可读取的流');
}

/** 从 `/api/media/<projectId>/<name>` 里取出来源项目与媒体名（归档旁聊仍指向来源项目） */
function mediaRefOf(url: string): { projectId: string; name: string } | null {
  const match = String(url || '').match(/(?:\/api)?\/media\/([^/]+)\/([^/?#]+)/u);
  if (!match) return null;
  return { projectId: match[1], name: match[2] };
}

function isImageFile(file: MaterialFile): boolean {
  return IMAGE_TYPES.has(String(file.type || '').toLowerCase());
}

function isVideoFile(file: MaterialFile): boolean {
  return VIDEO_TYPES.has(String(file.type || '').toLowerCase());
}

/**
 * 主聊天多模态：本次会话有可用图片时交给图片理解插件，有可用视频时交给豆包视频理解模型。
 * 纯文本会话不进入这里，仍由文案模型处理。
 */
@Injectable()
export class WorkshopMultimodalService {
  private readonly logger = new Logger(WorkshopMultimodalService.name);

  constructor(
    @Inject(CapabilityService) private readonly capabilityService: CapabilityService,
    private readonly media: WorkshopMediaService,
    private readonly providers: WorkshopProvidersService,
  ) {}

  /**
   * 收集本次可用的图片与视频签名地址：上传资料里的图片/视频；
   * includeRecent 为真时（用户明确要分析内容）额外带上对话内最近生成的图片和视频。
   * 拿不到记录或签名失败的文件跳过并记 warn，不构造假地址。
   */
  async collectMediaUrls(
    projectId: string,
    project: WorkshopProjectBody,
    includeRecent: boolean,
    currentAttachments: Array<{
      storedAs: string;
      displayName?: string;
      name?: string;
      kind: string;
    }> = [],
  ): Promise<CollectedMedia> {
    const imageNames: MediaName[] = [];
    const videoNames: MediaName[] = [];
    const seenImages = new Set<string>();
    const seenVideos = new Set<string>();
    const pushImage = (sourceProjectId: string, storedAs: string, label: string): void => {
      const key = `${sourceProjectId}/${storedAs}`;
      if (!sourceProjectId || !storedAs || seenImages.has(key) || imageNames.length >= MAX_IMAGES) return;
      seenImages.add(key);
      imageNames.push({ projectId: sourceProjectId, storedAs, label: label || storedAs });
    };
    const pushVideo = (sourceProjectId: string, storedAs: string, label: string): void => {
      const key = `${sourceProjectId}/${storedAs}`;
      if (!sourceProjectId || !storedAs || seenVideos.has(key) || videoNames.length >= MAX_VIDEOS) return;
      seenVideos.add(key);
      videoNames.push({ projectId: sourceProjectId, storedAs, label: label || storedAs });
    };

    if (currentAttachments.length > 0) {
      // 本轮有明确附件时只分析本轮附件，不把历史上传图片混进当前问题
      for (const item of currentAttachments) {
        if (item.kind === 'image') pushImage(projectId, item.storedAs, item.displayName || item.name || '');
        if (item.kind === 'video') pushVideo(projectId, item.storedAs, item.displayName || item.name || '');
      }
    } else {
      for (const source of project.sources || []) {
        const files = source.files || [];
        if (files.some(isImageFile)) pushImage(projectId, source.storedAs, source.name);
        if (files.some(isVideoFile)) pushVideo(projectId, source.storedAs, source.name);
      }
      if (includeRecent) {
        for (const message of [...(project.messages || [])].reverse()) {
          const asset = message.asset;
          if (!asset?.url) continue;
          const ref = mediaRefOf(asset.url);
          if (!ref) continue;
          if (asset.type === 'image') pushImage(ref.projectId, ref.name, asset.name || '');
          if (asset.type === 'video') pushVideo(ref.projectId, ref.name, asset.name || '');
        }
      }
    }

    const images: string[] = [];
    for (const item of imageNames) {
      const record = await this.media.find(item.projectId, item.storedAs);
      if (!record) {
        this.logger.warn(`图片记录不存在，已跳过 projectId=${item.projectId} name=${item.storedAs}`);
        continue;
      }
      try {
        images.push(await this.media.signedUrl(record, MEDIA_URL_TTL_SECONDS));
      } catch (error) {
        this.logger.warn(`图片签名失败，已跳过 name=${item.storedAs}：${this.describe(error)}`);
      }
    }

    const videos: string[] = [];
    const oversizedVideos: { name: string; sizeMb: number }[] = [];
    for (const item of videoNames) {
      const record = await this.media.find(item.projectId, item.storedAs);
      if (!record) {
        this.logger.warn(`视频记录不存在，已跳过 projectId=${item.projectId} name=${item.storedAs}`);
        continue;
      }
      if (Number(record.size || 0) > MAX_VIDEO_URL_BYTES) {
        oversizedVideos.push({
          name: item.label,
          sizeMb: Math.ceil(Number(record.size || 0) / 1024 / 1024),
        });
        continue;
      }
      try {
        videos.push(await this.media.signedUrl(record, MEDIA_URL_TTL_SECONDS));
      } catch (error) {
        this.logger.warn(`视频签名失败，已跳过 name=${item.storedAs}：${this.describe(error)}`);
      }
    }

    return { images, videos, oversizedVideos };
  }

  /** 多参考图创作策划：先看图逐张理解，再产出可交给图片生成模型的具体提示词。 */
  async planImageCreation(
    images: string[],
    instruction: string,
    signal?: AbortSignal,
  ): Promise<ImageCreationPlan> {
    if (!images.length) {
      throw new ServiceUnavailableException('没有可用于创作的参考图片');
    }
    const prompt = buildImageCreationPlannerPrompt(images.length, instruction);
    const raw = await this.analyze(images, prompt, signal);
    return parseImageCreationPlan(raw, images.length);
  }

  /** 调多模态插件看图回答：流式收集 content，失败必须让用户看到，不静默退回纯文本。 */
  async analyze(images: string[], prompt: string, signal?: AbortSignal): Promise<string> {
    let stream: AsyncIterable<StreamChunk>;
    try {
      stream = normalizeStream(
        this.capabilityService.load(PLUGIN_INSTANCE_ID).callStream(ACTION_KEY, { images, prompt }),
      );
    } catch (error) {
      this.logger.error(
        `图片理解插件调用失败 pluginInstanceId=${PLUGIN_INSTANCE_ID} actionKey=${ACTION_KEY} images=${images.length} error=${this.describe(error)}`,
      );
      throw new ServiceUnavailableException('噜噜暂时看不懂这些图片，请稍后重试');
    }

    let content = '';
    try {
      for await (const chunk of stream) {
        if (signal?.aborted) {
          const aborted = new Error('已停止生成');
          aborted.name = 'AbortError';
          throw aborted;
        }
        const delta = chunk.content;
        if (typeof delta === 'string') content += delta;
      }
    } catch (error) {
      if (signal?.aborted || (error as Error)?.name === 'AbortError') throw error;
      this.logger.error(
        `图片理解插件流式读取失败 pluginInstanceId=${PLUGIN_INSTANCE_ID} actionKey=${ACTION_KEY} images=${images.length} error=${this.describe(error)}`,
      );
      throw new ServiceUnavailableException('噜噜暂时看不懂这些图片，请稍后重试');
    }

    const text = content.trim();
    if (!text) {
      throw new ServiceUnavailableException('图片理解没有返回内容，请换一张图片或补充描述再试');
    }
    return text;
  }

  /** 调豆包视频理解模型：直接传视频（和可选图片）签名地址，失败必须明确告知用户。 */
  async analyzeVideo(
    videos: string[],
    images: string[],
    prompt: string,
    signal?: AbortSignal,
  ): Promise<string> {
    try {
      const text = await this.providers.videoAnalyze(videos, images, prompt, { signal });
      if (!text.trim()) {
        throw new ServiceUnavailableException('视频理解没有返回内容，请补充问题或换一个视频再试');
      }
      return text.trim();
    } catch (error) {
      if (signal?.aborted || (error as Error)?.name === 'AbortError') throw error;
      if (error instanceof ServiceUnavailableException) throw error;
      const reason = this.describe(error);
      this.logger.error(
        `豆包视频理解失败 videos=${videos.length} images=${images.length} error=${reason}`,
      );
      throw new ServiceUnavailableException(
        `噜噜暂时看不懂这个视频：${reason.slice(0, 200)}`,
      );
    }
  }

  private describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
