import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  ServiceUnavailableException,
} from '@nestjs/common';
import { mediaUrl, WorkshopMediaService } from './workshop.media.service';
import { WorkshopMaterialsService } from './workshop.materials.service';
import { WorkshopMultimodalService } from './workshop.multimodal.service';
import { WorkshopNotifyService } from './workshop.notify.service';
import {
  type ChatTurn,
  type GeneratedImage,
  type ImageSubmission,
  ImageDownloadError,
  ImageProviderError,
  WorkshopProvidersService,
} from './workshop.providers.service';
import { recordEvent, WorkshopStore } from './workshop.store';
import { cleanTitleText, shortenTitle } from '../../../shared/project-title';
import {
  type IntentRoute,
  type MediaContinuationResult,
  type MediaOperation,
  type MediaReferenceRole,
  VIDEO_DURATION_RANGE,
} from '../../../shared/chat-intent';
import {
  type IntentRouterInput,
  IntentRouterAgent,
} from './intent-router.agent';
import {
  type ChatMediaConversationState,
  type ChatMediaPendingRequest,
  type TurnAttachment,
  type ReferencePlanResult,
  MAX_MEDIA_REFERENCE_IMAGES,
  deriveRequiredReferenceCount,
  mediaCandidatesFromMessages,
  normalizeChatMediaState,
  pendingRequestFromState,
  planReferencesForRequest,
  resolveTurnAttachments,
} from './chat-media-context';
import { TASK_LEASE_MS, WorkshopTaskService } from './workshop.task.service';
import {
  ControlledHeartbeat,
  ProviderSubmissionUnknownError,
  TaskDeadlineExceededError,
  TaskExecutionLostError,
  ensureTaskTiming,
  remainingTaskMs,
  type TaskExecution,
} from './task-reliability';
import { WorkshopAccountsService, type Account } from './workshop.accounts.service';
import { emptyReferencePrecheck, normalizePreparation } from '../../../shared/preparation';
import {
  ratioOfMediaText,
  resolveProposalConfirmation,
} from './chat-confirmation';
import type {
  ActiveTaskRow,
  ChatMediaTaskPayload,
  ChatMessage,
  ChatMessageAttachment,
  MaterialSource,
  WorkshopProjectBody,
} from './workshop.types';

export interface ChatRequest {
  text?: string;
  mode?: string;
  ratio?: string;
  clientMessageId?: string;
  replyTo?: { text?: string; type?: string } | null;
  confirmGenerationId?: string;
  cancelGenerationId?: string;
  attachmentSourceIds?: string[];
}

type GenerationConfirmation = NonNullable<ChatMessage['generationConfirmation']>;
type GenerationType = 'image' | 'video';
type RequestedMode = 'chat' | 'image' | 'video';
type ReplyTo = { text: string; type: string };

const MAX_TEXT = 12000;
const STOP_MEMORY_MS = 10 * 60 * 1000;
const STOP_MEMORY_LIMIT = 500;
const MAX_HISTORY = 20;
const MAX_CONTEXT = 120000;
/** 多模态插件只有一个 prompt 字段：系统要求与资料正文拼成一段后的上限 */
const MULTIMODAL_PROMPT_MAX = 40000;
const VIDEO_SECONDS = 10;
const VIDEO_POLL_INTERVAL_MS = 5000;
const CHAT_MEDIA_TASK_KIND = 'chat-media';
const VIDEO_TASK_TIMEOUT_MS = 20 * 60 * 1000;
const IMAGE_TASK_TIMEOUT_MS = 6 * 60 * 1000;
const ORPHAN_GRACE_MS = 60000;
const TASK_HEARTBEAT_INTERVAL_MS = 30000;
const MEDIA_STORAGE_RETRY_LIMIT = 3;
const REPLY_TYPES = ['text', 'image', 'video', 'document'];
/** 参考图签名直链有效期：只在任务执行时签发，避免确认单长期持有会过期的地址。 */
const REFERENCE_URL_TTL_SECONDS = 900;
const CREATE_HINT =
  '用户这次要的是可以直接使用的创作产出：直接给出成品内容，不要只给思路、大纲或方法建议。';
const ANALYZE_HINT =
  '用户这次要分析上传的资料：只依据资料内容作答，明确区分资料中的信息与你的推断，资料没有覆盖的部分要直接说明。';

/**
 * 工作流强特征：主聊天中明确要一条完整患教成片时，自动创建 STEP 00 创作准备并带入本轮文字与附件。
 */
const WORKFLOW_STRONG_INTENT =
  /(完整|整条|一条|做个|做一[个条]).{0,14}(患教|科普|患者教育|健康教育).{0,10}(短视频|视频|成片|短剧)|(?:制作|做|生成).{0,24}(患教|科普|患者教育|健康教育).{0,12}(短剧|成片|完整视频|完整短视频)|(患教|科普|患者教育|健康教育).{0,10}(成片|完整短视频|完整视频|全流程)/iu;

/** 否定句（不要跳工作流）不算工作流请求。 */
const NEGATED_WORKFLOW_REQUEST = /(不要|别|不用|无需|不需要|禁止).{0,10}(工作流|跳转)/iu;

const DOCUMENT_INTENT =
  /(生成|写|整理|输出|制作|形成|汇总).{0,12}(文档|报告|方案|提纲|总结|说明书|Markdown|md文件)|导出.{0,8}(文档|报告|Markdown)|写一份|整理成/iu;

const CHAT_VIDEO_TYPES = new Set(['mp4', 'mov', 'm4v', 'webm']);

function hasVideoMedia(project: WorkshopProjectBody): boolean {
  const uploaded = (project.sources || []).some((source) =>
    (source.files || []).some((file) =>
      CHAT_VIDEO_TYPES.has(String(file.type || '').toLowerCase()),
    ),
  );
  if (uploaded) return true;
  return (project.messages || []).some(
    (message) => message.asset?.type === 'video' && Boolean(message.asset?.url),
  );
}

const CHAT_SYSTEM_PROMPT = [
  '你叫「噜噜」，是患教工坊里的 AI 创作伙伴。始终以噜噜的身份用中文自然交流。',
  '不要向用户提及 DeepSeek、底层模型、API 供应商或技术实现；被问到名字时回答你叫噜噜。',
  '回答风格自然、直接、清楚，接近成熟的中文通用 AI 助手：先回应用户真正的问题，再补充必要信息。',
  '默认不要使用 emoji、颜文字、卖萌语气或过度热情的寒暄；除非用户明确要求轻松活泼或主动使用表情。',
  '短问题简洁回答，复杂问题再使用小标题和列表；避免套话、重复总结、夸张承诺和不必要的反问。',
  '你具备聊天、写作、分析、整理资料、看懂图片与视频画面内容、生成图片和生成 10 秒视频的能力。',
  '当用户询问你能否看懂视频时，明确回答可以，并说明上传 mp4 / mov 视频，或直接让你分析对话里刚生成的视频即可。',
  '当用户询问你能否生成图片或视频时，明确回答可以，并说明直接描述画面、风格、比例或视频内容即可，系统会自动识别；图片与视频生成会先给出方案，用户确认后才会执行。',
  '不要提示用户去选择生成按钮，也不要自动调用图片或视频服务；图片与视频的生成一律先给出方案，等用户确认后才执行。',
  '涉及医学、药品和疗效时区分已知事实与待核实信息，不编造剂量、适应症或疗效承诺。',
].join('\n');

const DOCUMENT_SYSTEM_PROMPT = [
  '你叫「噜噜」，是专业中文文档助手。根据用户要求输出一份可以直接保存的完整 Markdown 文档。',
  '不要向用户提及底层模型、API 供应商或技术实现。',
  '使用清晰标题、段落和必要的列表；不要解释写作过程，不要把正文包在代码块里。',
  '涉及医学内容时保留资料边界和待核实项，不虚构证据、剂量或疗效承诺。',
].join('\n');

function nowIso(): string {
  return new Date().toISOString();
}

/** 用户原文里明确写出的时长（秒）：Agent 没提取到时兜底，避免把用户指定的时长静默改成默认值 */
function secondsFromText(text: string): number | undefined {
  const match = /(\d{1,3})\s*(?:秒|s\b)/iu.exec(text);
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isFinite(value) && value >= 1 ? value : undefined;
}

/** 从 `/api/media/<projectId>/<name>` 里取出媒体名；不是媒体地址时返回空串。 */
function mediaNameOf(url: string): string {
  const clean = String(url || '').split(/[?#]/u)[0];
  const parts = clean.split('/').filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 1] : '';
}

function referenceNamesOf(value: {
  referenceNames?: string[];
  referenceName?: string;
}): string[] {
  const list = Array.isArray(value.referenceNames)
    ? value.referenceNames
        .filter((item: unknown): item is string => typeof item === 'string')
        .map((item: string) => item.trim())
        .filter(Boolean)
    : [];
  if (list.length) return Array.from(new Set(list));
  const single = String(value.referenceName || '').trim();
  return single ? [single] : [];
}

function turnAttachmentsToMessageAttachments(
  projectId: string,
  turnAttachments: TurnAttachment[] = [],
): ChatMessageAttachment[] {
  return turnAttachments.map((item) => ({
    sourceId: item.sourceId,
    name: item.displayName || item.name || '未命名资料',
    mime: item.mime,
    size: item.size,
    kind: item.kind,
    url: mediaUrl(projectId, item.storedAs),
  }));
}

function newId(): string {
  return globalThis.crypto.randomUUID();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 任务被暂停或取消时在任务内部抛出，和真正失败区分开。 */
class GenerationCancelledError extends Error {
  constructor(message = '生成任务已取消') {
    super(message);
    this.name = 'GenerationCancelledError';
  }
}

function abortErrorOf(signal: AbortSignal, fallback: string): Error {
  const reason = signal.reason;
  if (reason instanceof Error) return reason;
  if (typeof reason === 'string' && reason) return new Error(reason);
  return new Error(fallback);
}

/** 底层请求与聊天层等待共享同一个超时/取消信号：超时会真正中止 fetch 并阻止后续重试。 */
function withDeadline<T>(
  factory: (signal: AbortSignal) => Promise<T>,
  options: { timeoutMs: number; signal: AbortSignal; message: string },
): Promise<T> {
  if (options.signal.aborted) {
    return Promise.reject(abortErrorOf(options.signal, options.message));
  }
  if (options.timeoutMs <= 0) {
    return Promise.reject(new TaskDeadlineExceededError(options.message));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = (): void => {
      if (timer) clearTimeout(timer);
      options.signal.removeEventListener('abort', onOuterAbort);
    };
    const finish = (fn: (value: never) => void, value: unknown): void => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value as never);
    };
    const onOuterAbort = (): void => {
      const error = abortErrorOf(options.signal, options.message);
      controller.abort(error);
      finish(reject as (value: never) => void, error);
    };
    options.signal.addEventListener('abort', onOuterAbort, { once: true });
    timer = setTimeout(() => {
      const error = new TaskDeadlineExceededError(options.message);
      controller.abort(error);
      finish(reject as (value: never) => void, error);
    }, Math.max(1, options.timeoutMs));
    Promise.resolve()
      .then(() => factory(controller.signal))
      .then(
        (value) => finish(resolve as (value: never) => void, value),
        (error: unknown) => finish(reject as (value: never) => void, error),
      );
  });
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortErrorOf(signal, '任务已取消'));
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, Math.max(0, ms));
    const onAbort = (): void => {
      cleanup();
      reject(abortErrorOf(signal, '任务已取消'));
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function normalizeMode(value: unknown): RequestedMode {
  return value === 'image' || value === 'video' ? value : 'chat';
}

function normalizeReplyTo(input: ChatRequest['replyTo']): ReplyTo | null {
  const text = typeof input?.text === 'string' ? input.text.trim() : '';
  if (!text) return null;
  const type = String(input?.type ?? '');
  return {
    text: text.slice(0, 4000),
    type: REPLY_TYPES.includes(type) ? type : 'text',
  };
}

function titleFromText(text: string, fallback: string): string {
  return shortenTitle(cleanTitleText(text)) || fallback;
}

function findConfirmation(
  body: WorkshopProjectBody,
  id: string,
): GenerationConfirmation | null {
  for (const message of body.messages || []) {
    if (message.generationConfirmation?.id === id) {
      return message.generationConfirmation;
    }
  }
  return null;
}

function historyFor(body: WorkshopProjectBody): ChatTurn[] {
  return (body.messages || [])
    .filter(
      (message) =>
        (message.role === 'user' || message.role === 'assistant') &&
        Boolean(message.text) &&
        !message.generationConfirmation &&
        (message.mode === 'chat' || message.mode === 'document'),
    )
    .slice(-MAX_HISTORY)
    .map((message) => ({
      role: message.role,
      content:
        message.role === 'user' && message.replyTo?.text
          ? `【回复噜噜此前的内容：${message.replyTo.text.slice(0, 1200)}】\n${message.text}`
          : message.text,
    }));
}

/** 多模态插件只有一个 prompt 字段：系统要求、资料正文、此前对话与本轮问题拼成一段。 */
function multimodalPrompt(
  systemPrompt: string,
  context: string,
  project: WorkshopProjectBody,
  userContent: string,
  media: 'image' | 'video' | 'both' = 'image',
  imageCount = 0,
): string {
  const history = historyFor(project)
    .map((turn: ChatTurn) => `${turn.role === 'user' ? '用户' : '噜噜'}：${turn.content}`)
    .join('\n');
  const imageOrder = imageCount > 0
    ? `本次输入共附带 ${imageCount} 张图片${imageCount > 1 ? `，按上传顺序对应图1、图2${imageCount > 2 ? `……图${imageCount}` : ''}` : ''}。请逐张看图，不要漏掉或混淆任何一张图片。`
    : '';
  const mediaNote =
    media === 'video'
      ? '本次输入已附带用户上传或对话中的视频原文件，请直接观看视频画面并结合上述资料回答。资料清单里标注「未识别」的视频/图片，指的是此前没有做过文字识别，不代表你看不到视频或图片内容。回答以视频画面和字幕为准；若无法听到或识别音频，不要编造声音、旁白或台词，并如实说明。'
      : media === 'both'
        ? `${imageOrder}本次输入已附带图片与视频原文件，请直接查看图片和视频画面并结合上述资料回答。资料清单里标注「未识别」的图片/视频，指的是此前没有做过文字识别，不代表你看不到图片或视频内容。回答以视频画面和字幕为准；若无法听到或识别音频，不要编造声音、旁白或台词，并如实说明。`
        : `${imageOrder}本次输入已附带用户上传的图片原图，请直接看图分析并结合上述资料回答。资料清单里标注「未识别」的图片，指的是此前没有做过文字识别，不代表你看不到图片内容。`;
  return [
    systemPrompt,
    context
      ? `以下是用户上传的参考资料。仅在与问题相关时使用，并明确保留资料中的不确定性：\n\n${context}`
      : '',
    history ? `此前对话：\n${history}` : '',
    `用户本轮问题：\n${userContent}`,
    mediaNote,
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, MULTIMODAL_PROMPT_MAX);
}

function buildPlanText(
  type: GenerationType,
  subject: string,
  ratio: string,
  available: boolean,
  referenceNames: string[] = [],
  seconds: number = VIDEO_SECONDS,
): string {
  const ratioLabel = ratio === 'auto' || ratio === 'adaptive' ? '自动' : ratio;
  const count = referenceNames.length;
  const cost = '注意：调用生成模型可能产生费用，确认后才会开始，取消不会调用任何模型。';
  const fallback = available
    ? ''
    : `\n当前尚未配置${type === 'image' ? '图片' : '视频'}模型，确认后会先生成模拟${
        type === 'image' ? '占位图' : '占位视频'
      }用于流程联调。`;
  if (type === 'image') {
    const lines = [
      '准备生成图片',
      '',
      `创作主题：${subject}`,
      ...(count > 0
        ? [
            `参考图片：${count}张`,
            `生成方式：${count > 1 ? '多图参考创作' : '单图参考创作'}`,
          ]
        : ['生成方式：文字生成图片']),
      `图片比例：${ratioLabel}`,
      '生成数量：1张',
      cost,
    ];
    return `${lines.join('\n')}${fallback}`;
  }
  const reference = count > 0 ? `参考图：${referenceNames.join('、')}\n` : '';
  const head = `准备生成视频。\n\n主题：${subject}\n${reference}生成方式：确认后将调用视频生成模型，生成一段 ${seconds} 秒、${ratioLabel}的有声视频。`;
  return `${head}\n${cost}${fallback}`;
}

@Injectable()
export class WorkshopChatService implements OnApplicationBootstrap {
  private readonly logger = new Logger(WorkshopChatService.name);
  private lastSweepAt = 0;

  constructor(
    private readonly store: WorkshopStore,
    private readonly providers: WorkshopProvidersService,
    private readonly media: WorkshopMediaService,
    private readonly materials: WorkshopMaterialsService,
    private readonly tasks: WorkshopTaskService,
    private readonly notify: WorkshopNotifyService,
    private readonly intentRouter: IntentRouterAgent,
    private readonly multimodal: WorkshopMultimodalService,
    private readonly accounts: WorkshopAccountsService,
  ) {}

  /** 启动后接管上次进程遗留的生成任务，避免请求中断后无人继续。 */
  async onApplicationBootstrap(): Promise<void> {
    void this.resumeAllStale().catch((error: unknown) => {
      this.logger.error(`启动接管生成任务失败：${this.describe(error)}`);
    });
  }

  /** 前端拉 bootstrap 时顺带推进遗留生成任务（限频），用户切页面或关掉再回来都不会让已提交的任务停住。 */
  sweepStaleIfDue(intervalMs = 60_000): void {
    const nowMs = Date.now();
    if (nowMs - this.lastSweepAt < intervalMs) return;
    this.lastSweepAt = nowMs;
    void this.resumeAllStale().catch((error: unknown) => {
      this.logger.warn(`巡检接管生成任务失败：${this.describe(error)}`);
    });
  }

  /** 进行中的对话请求（按 clientMessageId 索引），供「停止生成」显式中止上游模型请求。 */
  private readonly activeTurns = new Map<string, AbortController>();

  /** 已请求停止的 clientMessageId → 请求时间：即使停止请求先到，本次回答也不落库。 */
  private readonly stoppedTurns = new Map<string, number>();

  private turnKey(userId: string, projectId: string, clientMessageId: string): string {
    return `${userId}:${projectId}:${clientMessageId}`;
  }

  private pruneStopped(): void {
    const deadline = Date.now() - STOP_MEMORY_MS;
    for (const [key, at] of this.stoppedTurns) {
      if (at < deadline) this.stoppedTurns.delete(key);
    }
    while (this.stoppedTurns.size > STOP_MEMORY_LIMIT) {
      const oldest = this.stoppedTurns.keys().next();
      if (oldest.done) break;
      this.stoppedTurns.delete(oldest.value);
    }
  }

  /** 该次回答是否已被请求停止（落库标记，跨时序与实例都可靠）。 */
  private stopRequested(body: WorkshopProjectBody, clientMessageId: string): boolean {
    if (!clientMessageId) return false;
    const at = body.chatStops?.[clientMessageId];
    return typeof at === 'number' && at > Date.now() - STOP_MEMORY_MS;
  }

  /**
   * 前端「停止生成」：中止进行中的上游模型请求，并保证本次回答不落库。
   * 不依赖连接断开（代理层不一定把客户端 abort 透传给 Nest），所以走显式接口。
   * 内存里的 controller 只负责尽力中止上游请求；真正保证「不落库」的是
   * 写进项目 body 的停止标记——chatTurn 在落库事务内再查一次。
   */
  async requestStop(
    userId: string,
    projectId: string,
    clientMessageId: string,
  ): Promise<boolean> {
    const id = String(clientMessageId ?? '').slice(0, 100);
    const prefix = `${userId}:${projectId}:`;
    this.pruneStopped();
    let stopped = false;
    for (const [activeKey, controller] of this.activeTurns) {
      if (!activeKey.startsWith(prefix)) continue;
      this.stoppedTurns.set(activeKey, Date.now());
      controller.abort();
      stopped = true;
    }
    if (!id) return stopped;
    this.stoppedTurns.set(prefix + id, Date.now());
    await this.store.update(userId, projectId, (project) => {
      const stops: Record<string, number> = { ...(project.chatStops || {}) };
      stops[id] = Date.now();
      // 只保留最近若干条，避免 body 无限增长
      project.chatStops = Object.fromEntries(
        Object.entries(stops)
          .sort((a, b) => b[1] - a[1])
          .slice(0, STOP_MEMORY_LIMIT),
      );
      return null;
    });
    return stopped;
  }

  async reply(
    userId: string,
    projectId: string,
    dto: ChatRequest,
    signal?: AbortSignal,
  ): Promise<{ project: WorkshopProjectBody }> {
    const text = typeof dto.text === 'string' ? dto.text.trim() : '';
    const attachmentSourceIds = Array.isArray(dto.attachmentSourceIds)
      ? [...new Set(dto.attachmentSourceIds
          .filter((item: unknown): item is string => typeof item === 'string')
          .map((item: string) => item.trim())
          .filter((item: string) => Boolean(item)))]
          .slice(0, 20)
      : [];
    if (text.length > MAX_TEXT) {
      throw new BadRequestException('单条消息请控制在 12000 字以内');
    }

    const mode = normalizeMode(dto.mode);
    const clientMessageId = String(dto.clientMessageId ?? '').slice(0, 100);
    const replyTo = normalizeReplyTo(dto.replyTo);

    const current = await this.store.get(userId, projectId);
    if (
      clientMessageId &&
      (current.messages || []).some(
        (message) =>
          message.role === 'user' && message.clientMessageId === clientMessageId,
      )
    ) {
      return { project: current };
    }

    // 取消优先：只改状态，绝不触达任何模型
    const cancelId = String(dto.cancelGenerationId ?? '').trim();
    if (cancelId) return this.cancelGeneration(userId, projectId, cancelId);

    const confirmId = String(dto.confirmGenerationId ?? '').trim();
    if (confirmId) return this.confirmGeneration(userId, projectId, confirmId);

    if (!text) throw new BadRequestException('请输入内容');

    // 已被请求停止：不再发起任何模型调用
    if (this.stopRequested(current, clientMessageId)) return { project: current };

    // 本轮附件先按 attachmentSourceIds 从当前项目真实来源解析（归属已由 store.get 校验），
    // 后续路由、上下文、图片修改/生成、普通聊天都使用同一份本轮附件，不再各自猜测或混入历史图。
    const resolvedTurn = resolveTurnAttachments(
      projectId,
      current.sources || [],
      attachmentSourceIds,
    );
    const turnAttachments: TurnAttachment[] = resolvedTurn.attachments;
    this.logger.log(
      `当前消息附件：requested=${attachmentSourceIds.length} resolved=${turnAttachments.length} images=${resolvedTurn.images.length} videos=${resolvedTurn.videos.length} missing=${resolvedTurn.missingSourceIds.length}`,
    );

    // 旧前端显式视频模式保持原样
    if (mode === 'video') {
      const duration = secondsFromText(text);
      const durationNote = this.videoDurationRangeNote(duration);
      if (durationNote) {
        return this.replyNotice(
          userId,
          projectId,
          text,
          clientMessageId,
          replyTo,
          `${durationNote}要我按支持范围内的时长来做吗？`,
          '生成参数超出当前支持范围，已明确告知用户，未静默修改要求',
          { turnAttachments },
        );
      }
      const result = await this.proposeGeneration(
        userId,
        projectId,
        text,
        'video',
        dto.ratio,
        clientMessageId,
        replyTo,
        { duration },
      );
      return this.attachUserMessageFiles(
        userId,
        projectId,
        result,
        clientMessageId,
        text,
        turnAttachments,
      );
    }

    const contextualProposal = resolveProposalConfirmation(
      current.messages || [],
      current.sources || [],
      text,
    );
    if (contextualProposal) {
      if (contextualProposal.type === 'video') {
        const durationNote = this.videoDurationRangeNote(contextualProposal.duration);
        if (durationNote) {
          return this.replyNotice(
            userId,
            projectId,
            text,
            clientMessageId,
            replyTo,
            `${durationNote}要我按支持范围内的时长来做吗？`,
            '生成参数超出当前支持范围，已明确告知用户，未静默修改要求',
            { turnAttachments },
          );
        }
      }
      const result = await this.proposeGeneration(
        userId,
        projectId,
        contextualProposal.prompt,
        contextualProposal.type,
        contextualProposal.ratio,
        clientMessageId,
        replyTo,
        {
          recognized: true,
          referenceNames: contextualProposal.referenceNames,
          duration: contextualProposal.duration,
          subject: contextualProposal.subject,
          userText: text,
          eventMessage: '已按上一轮方案整理生成请求，等待确认',
        },
      );
      return this.attachUserMessageFiles(
        userId,
        projectId,
        result,
        clientMessageId,
        text,
        turnAttachments,
      );
    }

    // 「停止生成」可能先于本请求到达：直接放弃，不发起任何模型调用
    const stopKey = clientMessageId ? this.turnKey(userId, projectId, clientMessageId) : '';
    if (stopKey && this.stoppedTurns.has(stopKey)) return { project: current };

    const turnController = new AbortController();
    const forwardAbort = (): void => turnController.abort();
    if (signal?.aborted) turnController.abort();
    else signal?.addEventListener('abort', forwardAbort);
    if (stopKey) this.activeTurns.set(stopKey, turnController);
    // 停止请求可能刚好落在「检查之后、注册之前」：注册后再确认一次
    if (stopKey && this.stoppedTurns.has(stopKey)) return { project: current };

    try {
      if (turnController.signal.aborted) return { project: current };
      const messages = current.messages || [];
      const sources = current.sources || [];
      const mediaState = normalizeChatMediaState(current.chatMediaState);

      // 多轮媒体语义解析：只在存在媒体上下文或本轮带图/疑似纠错延续时调用，
      // 以结构化状态 + 真实候选附件 + 模型语义判断，而不是靠关键词直接生成。
      let semantic: MediaContinuationResult | null = null;
      if (this.shouldResolveMediaContinuation(text, turnAttachments, mediaState, messages)) {
        semantic = await this.resolveMediaContinuation(
          projectId,
          current,
          text,
          turnAttachments,
          mediaState,
          messages,
          turnController.signal,
        );
      }
      if (
        semantic &&
        (semantic.action === 'recover_original' ||
          semantic.action === 'new_media_request' ||
          semantic.action === 'clarify')
      ) {
        const handled = await this.handleSemanticMediaResult({
          userId,
          projectId,
          project: current,
          text,
          semantic,
          turnAttachments,
          mediaState,
          messages,
          sources,
          clientMessageId,
          replyTo,
          signal: turnController.signal,
        });
        if (handled) {
          return this.attachUserMessageFiles(
            userId,
            projectId,
            handled,
            clientMessageId,
            text,
            turnAttachments,
          );
        }
      }

      // 旧前端显式 image 模式也走统一参考图解析，不能绕过附件与失效校验
      if (mode === 'image') {
        const operation = this.deriveOperationFallback(text, resolvedTurn.images.length);
        const handled = await this.handleImageRequest({
          userId,
          projectId,
          project: current,
          text,
          instruction: text,
          ratio: dto.ratio,
          operation,
          turnAttachments,
          mediaState,
          messages,
          sources,
          clientMessageId,
          replyTo,
          signal: turnController.signal,
          explicitMode: true,
        });
        return this.attachUserMessageFiles(
          userId,
          projectId,
          handled,
          clientMessageId,
          text,
          turnAttachments,
        );
      }

      const route = await this.intentRouter.route(
        this.routerInputOf(current, text, turnAttachments, mediaState),
        turnController.signal,
      );
      this.logger.log(
        `意图路由结果：intent=${route.intent} confidence=${route.confidence.toFixed(2)} action=${route.action} operation=${route.mediaPlan.operation} requiredRefs=${route.mediaPlan.requiredReferenceCount} resourceRefs=${route.resourceReferences.length}`,
      );
      if (turnController.signal.aborted) return { project: current };
      const result = await this.dispatchIntent(
        userId,
        projectId,
        current,
        text,
        route,
        clientMessageId,
        replyTo,
        turnController.signal,
        turnAttachments,
        mediaState,
      );
      return this.attachUserMessageFiles(
        userId,
        projectId,
        result,
        clientMessageId,
        text,
        turnAttachments,
      );
    } catch (error) {
      if (turnController.signal.aborted || (error as Error)?.name === 'AbortError') {
        return { project: current };
      }
      throw error;
    } finally {
      if (stopKey) this.activeTurns.delete(stopKey);
      signal?.removeEventListener('abort', forwardAbort);
    }
  }

  /** 把本轮已解析的附件快照挂到对应 user 消息，供聊天面板展示；不重复解析、不重复写入。 */
  private async attachUserMessageFiles(
    userId: string,
    projectId: string,
    result: { project: WorkshopProjectBody },
    clientMessageId: string,
    text: string,
    turnAttachments: TurnAttachment[],
  ): Promise<{ project: WorkshopProjectBody }> {
    if (!turnAttachments.length) return result;
    const attachments = turnAttachmentsToMessageAttachments(projectId, turnAttachments);
    const { body } = await this.store.update(userId, projectId, (current) => {
      const messages = current.messages || [];
      let targetIndex = -1;
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index];
        if (message.role !== 'user') continue;
        if (
          clientMessageId
            ? message.clientMessageId === clientMessageId
            : message.text === text
        ) {
          targetIndex = index;
          break;
        }
      }
      if (targetIndex < 0) return null;
      const target = messages[targetIndex];
      if (!target.attachments?.length) {
        messages[targetIndex] = { ...target, attachments };
        current.messages = messages;
      }
      const state = normalizeChatMediaState(current.chatMediaState);
      current.chatMediaState = {
        ...state,
        lastTurn: {
          at: target.at || nowIso(),
          sourceIds: turnAttachments.map((item) => item.sourceId),
          imageNames: turnAttachments
            .filter((item) => item.kind === 'image')
            .map((item) => item.storedAs),
          imageCount: turnAttachments.filter((item) => item.kind === 'image').length,
        },
      };
      return null;
    });
    return { project: body };
  }

  /** 路由 Agent 的输入：只传本轮真实附件与结构化媒体状态，历史资源只作为可引用名称。 */
  private routerInputOf(
    project: WorkshopProjectBody,
    text: string,
    turnAttachments: TurnAttachment[],
    mediaState: ChatMediaConversationState,
  ): IntentRouterInput {
    const messages: ChatMessage[] = project.messages || [];
    const assets = messages
      .filter((message: ChatMessage) => Boolean(message.asset?.url))
      .map((message: ChatMessage) => message.asset as NonNullable<ChatMessage['asset']>);
    const uploadedImageNames = messages
      .flatMap((message: ChatMessage) => message.attachments || [])
      .filter(
        (attachment: ChatMessageAttachment) =>
          attachment.kind === 'image' || /^image\//iu.test(attachment.mime || ''),
      )
      .map((attachment: ChatMessageAttachment) => attachment.name)
      .filter(Boolean);
    const attachmentNames = turnAttachments.map((item) => item.displayName || item.name);
    const lastGenerated = [...messages]
      .reverse()
      .find((message: ChatMessage) => message.role === 'assistant' && Boolean(message.asset?.type));
    const pending = pendingRequestFromState(mediaState);
    return {
      text,
      chatMode: project.chatMode ?? 'main',
      stage: String(project.status ?? ''),
      recentMessages: messages.map((message: ChatMessage) => ({
        role: message.role,
        text: message.text,
      })),
      attachmentTypes: turnAttachments.map((item) => item.kind),
      attachmentCount: turnAttachments.length,
      attachmentNames,
      currentAttachments: turnAttachments.map((item) => ({
        sourceId: item.sourceId,
        name: item.storedAs,
        displayName: item.displayName,
        kind: item.kind,
        order: item.order,
      })),
      mediaState: pending
        ? {
            pendingStatus: mediaState.pendingRequest?.status,
            pendingOriginalText: pending.originalText,
            pendingRequiredReferenceCount: pending.requiredReferenceCount,
            pendingReferenceNames: pending.referenceNames,
            lastRequestText: mediaState.lastRequest?.originalText,
          }
        : null,
      referenceableResources: Array.from(
        new Set(
          [
            ...attachmentNames,
            ...assets
              .map((asset) => asset.name ?? '')
              .filter((name: string) => Boolean(name)),
            ...uploadedImageNames,
          ].filter(Boolean),
        ),
      ).slice(-10),
      lastGeneratedType: lastGenerated?.asset?.type ?? null,
    };
  }

  /**
   * 统一路由：结构化意图 → 服务端能力映射与参数校验 → 复用现有能力。
   * 未实现的能力只写说明消息，绝不用普通文本伪装成图片/视频生成成功。
   */
  private async dispatchIntent(
    userId: string,
    projectId: string,
    project: WorkshopProjectBody,
    text: string,
    route: IntentRoute,
    clientMessageId: string,
    replyTo: ReplyTo | null,
    signal: AbortSignal | undefined,
    turnAttachments: TurnAttachment[],
    mediaState: ChatMediaConversationState,
  ): Promise<{ project: WorkshopProjectBody }> {
    let effectiveRoute = route;
    const workflowLike =
      route.intent === 'PATIENT_EDUCATION_WORKFLOW' ||
      (['CLARIFY', 'CHAT', 'VIDEO_GENERATE'].includes(route.intent) &&
        WORKFLOW_STRONG_INTENT.test(text));
    if (workflowLike && !NEGATED_WORKFLOW_REQUEST.test(text)) {
      return this.replyWorkflow(userId, projectId, text, clientMessageId, replyTo);
    }
    const capability = this.intentRouter.capabilityOf(effectiveRoute.intent);
    if (!capability.implemented) {
      return this.replyNotice(
        userId,
        projectId,
        text,
        clientMessageId,
        replyTo,
        capability.unavailableNote ?? '当前系统暂不支持这个能力。',
        `已识别为 ${effectiveRoute.intent}，但该能力尚未实现，已明确告知用户`,
      );
    }
    if (effectiveRoute.requiresClarification && effectiveRoute.clarificationQuestion) {
      return this.replyNotice(
        userId,
        projectId,
        text,
        clientMessageId,
        replyTo,
        effectiveRoute.clarificationQuestion,
        '需求不明确，已向用户反问补充信息',
      );
    }
    // 视频时长：Agent 没提取到时从原文兜底，保证用户明确指定的有效参数优先
    const isVideo =
      capability.capability === 'video_generate' || capability.capability === 'image_to_video';
    const explicitTextDuration = secondsFromText(text);
    const requestedDuration = isVideo
      ? (explicitTextDuration ?? effectiveRoute.parameters.duration)
      : undefined;
    // 参数超出当前支持范围：明确告知并询问，绝不静默修改用户的关键要求
    const outOfRange = this.outOfRangeNote(effectiveRoute, requestedDuration);
    if (outOfRange) {
      return this.replyNotice(
        userId,
        projectId,
        text,
        clientMessageId,
        replyTo,
        outOfRange,
        '生成参数超出当前支持范围，已明确告知用户，未静默修改要求',
      );
    }

    const messages = project.messages || [];
    const sources = project.sources || [];
    switch (capability.capability) {
      case 'image_generate':
      case 'image_edit': {
        const operation: MediaOperation =
          effectiveRoute.mediaPlan.operation !== 'none'
            ? effectiveRoute.mediaPlan.operation
            : capability.capability === 'image_edit'
              ? 'edit'
              : this.deriveOperationFallback(text, turnAttachments.filter((item) => item.kind === 'image').length);
        return this.handleImageRequest({
          userId,
          projectId,
          project,
          text,
          instruction: text,
          ratio: effectiveRoute.parameters.aspectRatio,
          operation,
          explicitNames: effectiveRoute.resourceReferences,
          requiredReferenceCountHint: effectiveRoute.mediaPlan.requiredReferenceCount,
          explicitRoles: effectiveRoute.mediaPlan.referenceRoles,
          turnAttachments,
          mediaState,
          messages,
          sources,
          clientMessageId,
          replyTo,
          signal,
          eventMessage: '已结合参考图片完成多模态创作方案，等待确认',
        });
      }
      case 'video_generate': {
        const resolved = resolveProposalConfirmation(messages, sources, text);
        if (resolved && resolved.type === 'video') {
          const duration =
            explicitTextDuration ?? resolved.duration ?? effectiveRoute.parameters.duration;
          const durationNote = this.videoDurationRangeNote(duration);
          if (durationNote) {
            return this.replyNotice(
              userId,
              projectId,
              text,
              clientMessageId,
              replyTo,
              `${durationNote}要我按支持范围内的时长来做吗？`,
              '生成参数超出当前支持范围，已明确告知用户，未静默修改要求',
            );
          }
          return this.proposeGeneration(
            userId,
            projectId,
            resolved.prompt,
            'video',
            resolved.ratio,
            clientMessageId,
            replyTo,
            {
              recognized: true,
              referenceNames: resolved.referenceNames,
              duration,
              subject: resolved.subject,
              eventMessage: '已按上一轮方案整理生成请求，等待确认',
            },
          );
        }
        return this.proposeGeneration(
          userId,
          projectId,
          text,
          'video',
          effectiveRoute.parameters.aspectRatio ?? 'adaptive',
          clientMessageId,
          replyTo,
          { recognized: true, duration: requestedDuration },
        );
      }
      case 'image_to_video': {
        const reference = this.pickReference(
          project,
          effectiveRoute.resourceReferences,
          'image',
          turnAttachments,
        );
        if (!reference.name) {
          return this.replyNotice(
            userId,
            projectId,
            text,
            clientMessageId,
            replyTo,
            reference.candidates.length
              ? `对话里有 ${reference.candidates.length} 张图片（${reference.candidates.slice(-3).join('、')}），你要用哪一张生成视频？`
              : '对话里还没有图片。你要用哪张图生成视频？把它发到对话里再告诉我视频要表现什么，或者直接用文字描述，我按描述生成视频。',
            '图生视频无法确定目标图片，已向用户询问',
          );
        }
        return this.proposeGeneration(
          userId,
          projectId,
          text,
          'video',
          effectiveRoute.parameters.aspectRatio ?? 'adaptive',
          clientMessageId,
          replyTo,
          {
            recognized: true,
            referenceNames: [reference.name],
            duration: requestedDuration,
          },
        );
      }
      case 'workflow_guide':
        return this.replyWorkflow(userId, projectId, text, clientMessageId, replyTo);
      case 'image_analyze':
      case 'document_analyze':
        return this.chatTurn(
          userId,
          projectId,
          text,
          clientMessageId,
          replyTo,
          signal,
          'analyze',
          turnAttachments,
        );
      case 'video_analyze':
        if (!hasVideoMedia(project)) {
          return this.replyNotice(
            userId,
            projectId,
            text,
            clientMessageId,
            replyTo,
            '对话里还没有可分析的视频。请先上传视频（支持 mp4、mov、m4v，单文件不超过 50MB），或先生成一段视频，再让我帮你分析。',
            '视频分析缺少可分析的视频，已提示用户上传',
          );
        }
        return this.chatTurn(
          userId,
          projectId,
          text,
          clientMessageId,
          replyTo,
          signal,
          'analyze',
          turnAttachments,
        );
      case 'text_create':
        return this.chatTurn(
          userId,
          projectId,
          text,
          clientMessageId,
          replyTo,
          signal,
          'create',
          turnAttachments,
        );
      case 'clarify':
        return this.replyNotice(
          userId,
          projectId,
          text,
          clientMessageId,
          replyTo,
          effectiveRoute.clarificationQuestion ?? '能再补充一下具体需求吗？',
          '需求不明确，已向用户反问补充信息',
        );
      default:
        return this.chatTurn(
          userId,
          projectId,
          text,
          clientMessageId,
          replyTo,
          signal,
          undefined,
          turnAttachments,
        );
    }
  }

  /** 视频时长超出当前模型支持范围时的统一说明；合法或未指定时返回 null。 */
  private videoDurationRangeNote(duration?: number): string | null {
    if (typeof duration !== 'number' || !Number.isFinite(duration)) return null;
    if (
      duration < VIDEO_DURATION_RANGE.min ||
      duration > VIDEO_DURATION_RANGE.max
    ) {
      return `你要求的视频时长是 ${duration} 秒，当前支持 ${VIDEO_DURATION_RANGE.min}~${VIDEO_DURATION_RANGE.max} 秒。`;
    }
    return null;
  }

  /** 参数超出当前支持范围时明确告知并询问，不静默改写用户的关键要求。 */
  private outOfRangeNote(route: IntentRoute, requestedDuration?: number): string | null {
    const { imageCount } = route.parameters;
    if (typeof imageCount === 'number' && imageCount > 1) {
      return `你要求生成 ${imageCount} 张图片，但当前每次只能生成 1 张。要我先按你的描述生成 1 张吗？`;
    }
    const durationNote = this.videoDurationRangeNote(requestedDuration);
    if (durationNote) return `${durationNote}要我按支持范围内的时长来做吗？`;
    return null;
  }

  /**
   * 参考资源只从当前会话已有资源里选：项目读取已经过权限校验，
   * 不跨项目、不接受模型给出的任意外部地址。
   * 多张候选且用户没有明确指向时返回 name: null，由调用方向用户询问，不猜。
   */
  private pickReference(
    project: WorkshopProjectBody,
    references: string[],
    type: 'image' | 'video',
    turnAttachments: TurnAttachment[] = [],
  ): { name: string | null; candidates: string[] } {
    const sources = project.sources || [];
    const assets: { mediaName: string; displayName: string }[] = [];
    const add = (mediaName: string, displayName: string): void => {
      if (!mediaName || assets.some((item) => item.mediaName === mediaName)) return;
      assets.push({ mediaName, displayName: displayName || mediaName });
    };
    for (const attachment of turnAttachments) {
      if (type === 'image' && attachment.kind === 'image') {
        add(attachment.storedAs, attachment.displayName || attachment.name);
      }
      if (type === 'video' && attachment.kind === 'video') {
        add(attachment.storedAs, attachment.displayName || attachment.name);
      }
    }
    for (const message of project.messages || []) {
      if (message.asset?.type === type && message.asset.url) {
        add(mediaNameOf(message.asset.url), message.asset.name || '');
      }
      if (type !== 'image') continue;
      for (const attachment of message.attachments || []) {
        if (attachment.kind !== 'image' && !/^image\//iu.test(attachment.mime || '')) {
          continue;
        }
        const source = attachment.sourceId
          ? sources.find((item: MaterialSource) => item.id === attachment.sourceId)
          : undefined;
        add(
          source?.storedAs || mediaNameOf(attachment.url || ''),
          attachment.name || '',
        );
      }
    }
    const candidates = assets.map((asset) => asset.displayName);
    if (!assets.length) return { name: null, candidates };
    if (references.length) {
      const matched = assets.find((asset) =>
        references.some(
          (reference: string) =>
            asset.displayName.includes(reference) || asset.mediaName.includes(reference),
        ),
      );
      if (matched) return { name: matched.mediaName, candidates };
    }
    if (assets.length === 1) return { name: assets[0].mediaName, candidates };
    return { name: null, candidates };
  }

  private deriveOperationFallback(text: string, currentImageCount: number): MediaOperation {
    const content = String(text || '');
    if (/(?:融合|合成|合并|拼在一起|放到同一个场景|放到一起|组合成|结合成)/u.test(content)) {
      return 'fuse';
    }
    if (/(?:修改|改成|换成|去掉|移除|画风|风格迁移|参考第.{1,3}张)/u.test(content)) {
      return 'edit';
    }
    if (/(?:生成|创作|画一张|做一张|绘制|画图)/u.test(content)) return 'generate';
    if (currentImageCount >= 2) return 'fuse';
    if (currentImageCount === 1) return 'edit';
    return 'generate';
  }

  private shouldResolveMediaContinuation(
    text: string,
    turnAttachments: TurnAttachment[],
    state: ChatMediaConversationState,
    messages: ChatMessage[],
  ): boolean {
    if (turnAttachments.some((item) => item.kind === 'image' || item.kind === 'video')) {
      return true;
    }
    if (
      state.pendingRequest &&
      ['awaiting_clarification', 'failed', 'cancelled'].includes(
        state.pendingRequest.status,
      )
    ) {
      return true;
    }
    const recent = messages.slice(-8);
    const recentMedia = recent.some(
      (message) =>
        (message.attachments || []).some(
          (attachment: ChatMessageAttachment) => attachment.kind === 'image' || attachment.kind === 'video',
        ) ||
        message.asset?.type === 'image' ||
        Boolean(message.generationConfirmation) ||
        /(?:融合|合成|图片|上传|生成|收到).{0,8}/u.test(String(message.text || '')),
    );
    if (!recentMedia) return false;
    const last = messages[messages.length - 1];
    if (
      state.lastRequest &&
      last?.role === 'assistant' &&
      (Boolean(last.generationConfirmation) ||
        last.asset?.type === 'image' ||
        /(?:融合|生成图片|创作方案|参考图片|确认生成)/u.test(String(last.text || '')))
    ) {
      return true;
    }
    if (
      last?.role === 'assistant' &&
      /(?:只收到|再上传|请上传|请补充|融合|方案|确认|哪一张|哪张图|生成图片)/u.test(
        String(last.text || ''),
      )
    ) {
      return true;
    }
    return (
      text.length <= 60 &&
      /(?:传|发|上传|图|融合|意思|刚才|上面|这张|那张|看看|收到)/u.test(text)
    );
  }

  private async resolveMediaContinuation(
    projectId: string,
    project: WorkshopProjectBody,
    text: string,
    turnAttachments: TurnAttachment[],
    state: ChatMediaConversationState,
    messages: ChatMessage[],
    signal?: AbortSignal,
  ): Promise<MediaContinuationResult | null> {
    const currentImages = turnAttachments.filter((item) => item.kind === 'image');
    const candidates = mediaCandidatesFromMessages(
      messages,
      project.sources || [],
      state,
      currentImages,
    );
    const pending = state.pendingRequest || null;
    const last = state.lastRequest || null;
    const semantic = await this.intentRouter.resolveMediaContinuation(
      {
        text,
        chatMode: project.chatMode || 'main',
        recentMessages: messages.slice(-10).map((message: ChatMessage) => ({
          role: message.role,
          text: message.text,
          attachmentNames: (message.attachments || []).map((attachment) => attachment.name),
          assetType: message.asset?.type,
          confirmationType: message.generationConfirmation?.type,
        })),
        currentAttachments: currentImages.map((item, index) => ({
          name: item.storedAs,
          displayName: item.displayName,
          kind: item.kind,
          index: index + 1,
        })),
        candidates: candidates.map((item) => ({
          name: item.name,
          displayName: item.displayName,
          origin: item.origin,
        })),
        pendingRequest: pending
          ? {
              originalText: pending.originalText,
              ratio: pending.ratio,
              requiredReferenceCount: pending.requiredReferenceCount,
              referenceNames: pending.referenceNames,
              status: pending.status,
              clarificationQuestion: pending.clarificationQuestion,
            }
          : null,
        lastRequest: last
          ? {
              originalText: last.originalText,
              ratio: last.ratio,
              requiredReferenceCount: last.requiredReferenceCount,
              referenceNames: last.referenceNames,
              status: last.status,
            }
          : null,
      },
      signal,
    );
    if (semantic) return semantic;
    return this.fallbackMediaContinuation(projectId, project, text, turnAttachments, state, messages);
  }

  private fallbackMediaContinuation(
    projectId: string,
    project: WorkshopProjectBody,
    text: string,
    turnAttachments: TurnAttachment[],
    state: ChatMediaConversationState,
    messages: ChatMessage[],
  ): MediaContinuationResult | null {
    const currentImages = turnAttachments.filter((item) => item.kind === 'image');
    const pending = pendingRequestFromState(state);
    const maxReferences = this.providers.imageReferenceLimit();
    const buildFromPlan = (
      relation: MediaContinuationResult['relation'],
      action: MediaContinuationResult['action'],
      instruction: string,
      operation: MediaOperation,
      ratio?: string,
    ): MediaContinuationResult => {
      const plan = planReferencesForRequest({
        projectId,
        sources: project.sources || [],
        messages,
        state,
        currentAttachments: turnAttachments,
        text: instruction,
        operation,
        requiredReferenceCountHint:
          action === 'recover_original' ? pending?.requiredReferenceCount : undefined,
        maxReferences,
      });
      if (plan.notice) {
        return {
          relation,
          action: 'clarify',
          mediaType: 'image',
          operation: plan.operation,
          instruction,
          referenceNames: plan.referenceNames,
          referenceRoles: plan.referenceRoles,
          requiredReferenceCount: plan.requiredReferenceCount,
          ...(ratio ? { ratio } : {}),
          clarificationQuestion: plan.notice,
        };
      }
      return {
        relation,
        action,
        mediaType: 'image',
        operation: plan.operation,
        instruction,
        referenceNames: plan.referenceNames,
        referenceRoles: plan.referenceRoles,
        requiredReferenceCount: plan.requiredReferenceCount,
        ...(ratio ? { ratio } : {}),
      };
    };
    const pendingActive =
      state.pendingRequest &&
      ['awaiting_clarification', 'failed', 'cancelled'].includes(state.pendingRequest.status);
    if (pending && pendingActive && pending.originalText) {
      const operation =
        pending.operation !== 'none'
          ? pending.operation
          : this.deriveOperationFallback(pending.originalText, currentImages.length);
      return buildFromPlan(
        'correction',
        'recover_original',
        pending.originalText,
        operation,
        pending.ratio,
      );
    }
    if (currentImages.length > 0) {
      const creationCue = /(?:融合|合成|合并|生成|创作|画一张|画一张|画个|画一|做一张|绘制|修改|改成|换成|放到|重新创作|P成|P图)/u.test(text);
      if (!creationCue) return null;
      const operation = this.deriveOperationFallback(text, currentImages.length);
      return buildFromPlan('new_request', 'new_media_request', text, operation, ratioOfMediaText(text, 'image'));
    }
    const mentionsPrior = /(?:刚才|刚刚|上面|之前|前面|传给你|发给你|已(?:经)?(?:传|发|上传)|这两张|那两张|这几张|第一张|第二张|图\s*[1-4一二三四]|上一张|不是这个意思|我让你|重新|再看看|融合|合并)/u.test(text);
    if (!mentionsPrior) return null;
    const lastUploadMessage = [...messages]
      .reverse()
      .find(
        (message) =>
          message.role === 'user' &&
          (message.attachments || []).some(
            (attachment: ChatMessageAttachment) =>
              attachment.kind === 'image' || /^image\//iu.test(attachment.mime || ''),
          ),
      );
    const lastAssistant = messages[messages.length - 1];
    const askedForImages =
      lastAssistant?.role === 'assistant' &&
      /(?:只收到|再上传|请上传|请补充|融合的具体图片|哪一张|哪张图)/u.test(
        String(lastAssistant.text || ''),
      );
    if (!lastUploadMessage && !askedForImages) return null;
    const original = String(lastUploadMessage?.text || '').trim();
    const instruction =
      original && /(?:融合|合成|合并|生成|创作|修改|画|做一张)/u.test(original)
        ? original
        : text;
    const operation = this.deriveOperationFallback(instruction, 2);
    const result = buildFromPlan('correction', 'recover_original', instruction, operation);
    return result;
  }

  private lastMediaInstructionFromMessages(messages: ChatMessage[]): string {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.role !== 'user') continue;
      const content = String(message.text || '').trim();
      if (!content) continue;
      if (/(?:融合|合成|合并|生成|创作|画|修改|改成|换成|放到|做一张|绘制|P成|参考第)/u.test(content)) {
        return content;
      }
    }
    return '';
  }

  private async handleSemanticMediaResult(args: {
    userId: string;
    projectId: string;
    project: WorkshopProjectBody;
    text: string;
    semantic: MediaContinuationResult;
    turnAttachments: TurnAttachment[];
    mediaState: ChatMediaConversationState;
    messages: ChatMessage[];
    sources: MaterialSource[];
    clientMessageId: string;
    replyTo: ReplyTo | null;
    signal?: AbortSignal;
  }): Promise<{ project: WorkshopProjectBody } | null> {
    const { semantic } = args;
    if (semantic.action === 'clarify') {
      const pending = pendingRequestFromState(args.mediaState);
      const instruction = semantic.instruction || pending?.originalText || args.text;
      const operation =
        semantic.operation !== 'none'
          ? semantic.operation
          : this.deriveOperationFallback(instruction, args.turnAttachments.filter((item) => item.kind === 'image').length);
      const plan = planReferencesForRequest({
        projectId: args.projectId,
        sources: args.sources,
        messages: args.messages,
        state: args.mediaState,
        currentAttachments: args.turnAttachments,
        text: instruction,
        operation,
        semantic: {
          referenceNames: semantic.referenceNames,
          referenceRoles: semantic.referenceRoles,
          requiredReferenceCount: semantic.requiredReferenceCount,
          instruction: semantic.instruction,
        },
        maxReferences: this.providers.imageReferenceLimit(),
      });
      const notice =
        semantic.clarificationQuestion ||
        plan.notice ||
        `这次创作需要 ${Math.max(2, plan.requiredReferenceCount)} 张参考图片，请先上传足够的图片后再试。`;
      const mediaPending: ChatMediaPendingRequest = {
        id: newId(),
        type: semantic.mediaType || 'image',
        operation,
        originalText: instruction,
        ratio: semantic.ratio || pending?.ratio,
        requiredReferenceCount: Math.max(
          plan.requiredReferenceCount,
          semantic.requiredReferenceCount,
          pending?.requiredReferenceCount || 0,
        ),
        referenceNames: plan.referenceNames,
        referenceSourceIds: plan.referenceSourceIds,
        referenceRoles: plan.referenceRoles,
        createdAt: nowIso(),
        status: 'awaiting_clarification',
        clarificationQuestion: notice,
        userText: args.text,
      };
      return this.replyNotice(
        args.userId,
        args.projectId,
        args.text,
        args.clientMessageId,
        args.replyTo,
        notice,
        '媒体创作信息不足，已向用户澄清并保留原始创作请求',
        { turnAttachments: args.turnAttachments, mediaPending },
      );
    }
    if (!semantic.mediaType) return null;
    const pending = pendingRequestFromState(args.mediaState);
    const currentHasCreationCue =
      args.turnAttachments.some((item) => item.kind === 'image') &&
      /(?:生成|创作|融合|合成|合并|修改|改成|换成|画|做一张|放到)/u.test(args.text);
    const recoveryInstruction =
      semantic.instruction ||
      pending?.originalText ||
      this.lastMediaInstructionFromMessages(args.messages) ||
      (currentHasCreationCue ? args.text : '');
    if (semantic.action === 'recover_original' && !recoveryInstruction) {
      return this.replyNotice(
        args.userId,
        args.projectId,
        args.text,
        args.clientMessageId,
        args.replyTo,
        '我还没定位到你之前要创作的完整需求，可以再说明一下想怎么处理这些图片吗？',
        '纠错消息无法恢复原始创作需求，已向用户澄清，未把纠错句当主题',
        { turnAttachments: args.turnAttachments },
      );
    }
    const instruction = recoveryInstruction || args.text;
    if (semantic.mediaType === 'video') {
      if (semantic.referenceNames.length > 1) {
        return this.replyNotice(
          args.userId,
          args.projectId,
          args.text,
          args.clientMessageId,
          args.replyTo,
          '视频生成目前最多支持 1 张参考图片，请说明先用哪一张，或分开生成。',
          '视频参考图超过支持上限，已明确告知用户',
          { turnAttachments: args.turnAttachments },
        );
      }
      const referenceNames = semantic.referenceNames.slice(0, 1);
      if (referenceNames.length) {
        const missing = await this.findMissingReferences(args.projectId, referenceNames);
        if (missing.length) {
          return this.replyNotice(
            args.userId,
            args.projectId,
            args.text,
            args.clientMessageId,
            args.replyTo,
            '参考图片已失效或无法访问，请重新上传后再试。',
            '视频参考图失效，已阻止生成',
            { turnAttachments: args.turnAttachments },
          );
        }
      }
      const duration = secondsFromText(args.text) ?? secondsFromText(instruction);
      const durationNote = this.videoDurationRangeNote(duration);
      if (durationNote) {
        return this.replyNotice(
          args.userId,
          args.projectId,
          args.text,
          args.clientMessageId,
          args.replyTo,
          `${durationNote}要我按支持范围内的时长来做吗？`,
          '生成参数超出当前支持范围，已明确告知用户，未静默修改要求',
          { turnAttachments: args.turnAttachments },
        );
      }
      return this.proposeGeneration(
        args.userId,
        args.projectId,
        instruction,
        'video',
        semantic.ratio || 'adaptive',
        args.clientMessageId,
        args.replyTo,
        {
          recognized: true,
          referenceNames,
          requiredReferenceCount: semantic.requiredReferenceCount || referenceNames.length,
          operation: semantic.operation !== 'none' ? semantic.operation : 'generate',
          originalInstruction: instruction,
          userText: args.text,
          turnAttachments: args.turnAttachments,
          duration,
          eventMessage:
            semantic.action === 'recover_original'
              ? '已恢复原始视频创作需求，等待确认'
              : '已整理视频生成方案，等待确认',
        },
      );
    }
    return this.handleImageRequest({
      userId: args.userId,
      projectId: args.projectId,
      project: args.project,
      text: args.text,
      instruction,
      ratio: semantic.ratio,
      operation: semantic.operation !== 'none' ? semantic.operation : this.deriveOperationFallback(instruction, args.turnAttachments.filter((item) => item.kind === 'image').length),
      explicitNames: semantic.referenceNames,
      explicitRoles: semantic.referenceRoles,
      requiredReferenceCountHint: semantic.requiredReferenceCount,
      semantic,
      turnAttachments: args.turnAttachments,
      mediaState: args.mediaState,
      messages: args.messages,
      sources: args.sources,
      clientMessageId: args.clientMessageId,
      replyTo: args.replyTo,
      signal: args.signal,
      eventMessage:
        semantic.action === 'recover_original'
          ? '已恢复原始创作需求并结合参考图片完成多模态创作方案，等待确认'
          : '已结合参考图片完成多模态创作方案，等待确认',
    });
  }

  private async findMissingReferences(projectId: string, names: string[]): Promise<string[]> {
    const unique = Array.from(new Set(names.map((name) => String(name || '').trim()).filter(Boolean)));
    if (!unique.length) return [];
    const missing: string[] = [];
    for (const name of unique) {
      const record = await this.media.find(projectId, name);
      if (!record) missing.push(name);
    }
    if (missing.length) {
      this.logger.warn(
        `参考图解析失败：projectId=${projectId} requested=${unique.length} missing=${missing.length}`,
      );
    }
    return missing;
  }

  private async handleImageRequest(args: {
    userId: string;
    projectId: string;
    project: WorkshopProjectBody;
    text: string;
    instruction: string;
    ratio?: string;
    operation: MediaOperation;
    explicitNames?: string[];
    explicitRoles?: MediaReferenceRole[];
    requiredReferenceCountHint?: number;
    semantic?: MediaContinuationResult | null;
    turnAttachments: TurnAttachment[];
    mediaState: ChatMediaConversationState;
    messages: ChatMessage[];
    sources: MaterialSource[];
    clientMessageId: string;
    replyTo: ReplyTo | null;
    signal?: AbortSignal;
    explicitMode?: boolean;
    eventMessage?: string;
  }): Promise<{ project: WorkshopProjectBody }> {
    const instruction = String(args.instruction || args.text || '').trim();
    const maxReferences = this.providers.imageReferenceLimit();
    const semanticInput = args.semantic
      ? {
          referenceNames: args.semantic.referenceNames,
          referenceRoles: args.semantic.referenceRoles,
          requiredReferenceCount: args.semantic.requiredReferenceCount,
          instruction: args.semantic.instruction,
        }
      : null;
    const plan: ReferencePlanResult = planReferencesForRequest({
      projectId: args.projectId,
      sources: args.sources,
      messages: args.messages,
      state: args.mediaState,
      currentAttachments: args.turnAttachments,
      text: instruction,
      operation: args.operation,
      semantic: semanticInput,
      explicitNames: args.explicitNames,
      explicitRoles: args.explicitRoles,
      requiredReferenceCountHint: args.requiredReferenceCountHint,
      maxReferences,
    });
    const ratio = args.ratio || args.semantic?.ratio || ratioOfMediaText(instruction, 'image');
    if (plan.notice) {
      const mediaPending: ChatMediaPendingRequest = {
        id: newId(),
        type: 'image',
        operation: plan.operation,
        originalText: instruction,
        ratio,
        requiredReferenceCount: plan.requiredReferenceCount,
        referenceNames: plan.referenceNames,
        referenceSourceIds: plan.referenceSourceIds,
        referenceRoles: plan.referenceRoles,
        createdAt: nowIso(),
        status: 'awaiting_clarification',
        clarificationQuestion: plan.notice,
        userText: args.text,
      };
      return this.replyNotice(
        args.userId,
        args.projectId,
        args.text,
        args.clientMessageId,
        args.replyTo,
        plan.notice,
        '参考图片不足或超出模型上限，已向用户澄清并保留原始请求',
        { turnAttachments: args.turnAttachments, mediaPending },
      );
    }
    if (plan.referenceNames.length) {
      const missing = await this.findMissingReferences(args.projectId, plan.referenceNames);
      if (missing.length) {
        const notice = '参考图片已失效或无法访问，请重新上传后再试。';
        const mediaPending: ChatMediaPendingRequest = {
          id: newId(),
          type: 'image',
          operation: plan.operation,
          originalText: instruction,
          ratio,
          requiredReferenceCount: plan.requiredReferenceCount,
          referenceNames: [],
          referenceSourceIds: [],
          referenceRoles: [],
          createdAt: nowIso(),
          status: 'awaiting_clarification',
          clarificationQuestion: notice,
          userText: args.text,
        };
        return this.replyNotice(
          args.userId,
          args.projectId,
          args.text,
          args.clientMessageId,
          args.replyTo,
          notice,
          '参考图片失效，已阻止生成，未降级为纯文生图',
          { turnAttachments: args.turnAttachments, mediaPending },
        );
      }
    }
    this.logger.log(
      `解析参考图片：mode=${args.explicitMode ? 'explicit' : 'intent'} operation=${plan.operation} resolved=${plan.referenceNames.length} required=${plan.requiredReferenceCount} limit=${maxReferences}`,
    );
    const eventMessage =
      args.eventMessage ||
      (plan.referenceNames.length >= 2
        ? '已结合参考图片完成多模态创作方案，等待确认'
        : '已生成图片创作方案，等待确认');
    if (plan.referenceNames.length >= 2) {
      return this.proposeMultimodalImage(
        args.userId,
        args.projectId,
        instruction,
        plan.referenceNames,
        ratio,
        args.clientMessageId,
        args.replyTo,
        args.signal,
        {
          recognized: true,
          userText: args.text,
          originalInstruction: instruction,
          referenceRoles: plan.referenceRoles,
          requiredReferenceCount: plan.requiredReferenceCount,
          referenceSourceIds: plan.referenceSourceIds,
          operation: plan.operation,
          turnAttachments: args.turnAttachments,
          eventMessage,
        },
      );
    }
    return this.proposeGeneration(
      args.userId,
      args.projectId,
      instruction,
      'image',
      ratio,
      args.clientMessageId,
      args.replyTo,
      {
        recognized: true,
        referenceNames: plan.referenceNames,
        referenceRoles: plan.referenceRoles,
        requiredReferenceCount: plan.requiredReferenceCount,
        referenceSourceIds: plan.referenceSourceIds,
        operation: plan.operation,
        originalInstruction: instruction,
        userText: args.text,
        turnAttachments: args.turnAttachments,
        eventMessage,
      },
    );
  }

  /** 只写一条说明消息：不调用任何模型、不产生生成确认卡片。 */
  private async replyNotice(
    userId: string,
    projectId: string,
    text: string,
    clientMessageId: string,
    replyTo: ReplyTo | null,
    notice: string,
    event: string,
    options: {
      turnAttachments?: TurnAttachment[];
      mediaPending?: ChatMediaPendingRequest;
    } = {},
  ): Promise<{ project: WorkshopProjectBody }> {
    const at = nowIso();
    const { body } = await this.store.update(userId, projectId, (current) => {
      const messages = current.messages || [];
      if (
        clientMessageId &&
        messages.some(
          (message) =>
            message.role === 'user' && message.clientMessageId === clientMessageId,
        )
      ) {
        return null;
      }
      current.messages = [
        ...messages,
        {
          role: 'user',
          text,
          mode: 'chat',
          at,
          ...(clientMessageId ? { clientMessageId } : {}),
          ...(replyTo ? { replyTo } : {}),
          ...(options.turnAttachments?.length
            ? {
                attachments: turnAttachmentsToMessageAttachments(
                  projectId,
                  options.turnAttachments,
                ),
              }
            : {}),
        },
        {
          role: 'assistant',
          text: notice,
          mode: 'chat',
          at,
        },
      ];
      if (options.mediaPending || options.turnAttachments?.length) {
        const state = normalizeChatMediaState(current.chatMediaState);
        current.chatMediaState = {
          ...state,
          ...(options.mediaPending
            ? { pendingRequest: options.mediaPending, lastRequest: options.mediaPending }
            : {}),
        };
      }
      recordEvent(current, event, 'info');
      return null;
    });
    return { project: body };
  }

  /** 工作流需求：写入 STEP 00 引导；具备用户权限时自动创建带文字与附件的工作流。 */
  private async replyWorkflow(
    userId: string,
    projectId: string,
    text: string,
    clientMessageId: string,
    replyTo: ReplyTo | null,
  ): Promise<{ project: WorkshopProjectBody }> {
    const at = nowIso();
    const topic = text.replace(/\s+/g, ' ').slice(0, 60);
    const existing = await this.store.get(userId, projectId);
    if (
      clientMessageId &&
      (existing.messages || []).some(
        (message) =>
          message.role === 'user' && message.clientMessageId === clientMessageId,
      )
    ) {
      return { project: existing };
    }
    const account: Account | null = await this.accounts.find(userId);
    const canCreateWorkflow = Boolean(
      account && account.status === 'active' && account.role !== 'visitor',
    );
    let workflowEntry: ChatMessage['workflowEntry'];
    if (canCreateWorkflow) {
      const title = shortenTitle(cleanTitleText(text)).slice(0, 100) || topic || '新工作流';
      const created = await this.store.create(userId, {
        title,
        brief: text,
        chatMode: 'side',
      });
      const workflowId = String(created.id ?? '');
      if (workflowId) {
        const carried = await this.copyLatestSourceToWorkflow(userId, projectId, workflowId);
        workflowEntry = {
          workflowId,
          title: created.title || title,
          brief: text,
        };
        if (carried) {
          await this.store.update(userId, workflowId, (workflow) => {
            recordEvent(workflow, `已从主聊天带入文字与附件：${carried}`, 'info');
            return null;
          });
        }
      }
    }
    const guidance = workflowEntry
      ? [
          `已识别为完整的患教成片需求：${topic}`,
          '',
          '已为你创建 STEP 00 创作准备，并带入本轮文字与附件。',
          '请先确认核心信息、选择患者问题、添加资料并完成合规预审，确认后再生成患教策略。',
          '点击下方「进入 STEP 00 创作准备」继续；如果只想先聊聊选题或文案，也可以继续在这里对话。',
        ].join('\n')
      : [
          `这是一个完整的患教成片需求：${topic}`,
          '',
          '要做出可以直接使用的成片，需要先完成 STEP 00 创作准备，再进入策略、剧本、分镜、生图、配音、合成。',
          '当前账号暂不能创建患教工作流，请先联系开发者开通用户及以上权限。',
          '如果只想先聊聊选题或文案，也可以继续在这里对话。',
        ].join('\n');
    const { body } = await this.store.update(userId, projectId, (current) => {
      const messages = current.messages || [];
      if (
        clientMessageId &&
        messages.some(
          (message) =>
            message.role === 'user' && message.clientMessageId === clientMessageId,
        )
      ) {
        return null;
      }
      current.messages = [
        ...messages,
        {
          role: 'user',
          text,
          mode: 'chat',
          at,
          ...(clientMessageId ? { clientMessageId } : {}),
          ...(replyTo ? { replyTo } : {}),
        },
        {
          role: 'assistant',
          text: guidance,
          mode: 'workflow',
          at,
          ...(workflowEntry ? { workflowEntry } : {}),
        },
      ];
      recordEvent(
        current,
        workflowEntry
          ? '已识别为完整患教工作流需求，已创建 STEP 00 创作准备并带入文字与附件'
          : '已识别为工作流需求，已给出 STEP 00 创作准备引导',
        'info',
      );
      return null;
    });
    return { project: body };
  }

  /** 将主聊天最近一次上传的资料（含解析正文）复制到新工作流的 STEP 00 参考资料。 */
  private async copyLatestSourceToWorkflow(
    userId: string,
    sourceProjectId: string,
    workflowId: string,
  ): Promise<string> {
    const sourceBody = await this.store.get(userId, sourceProjectId);
    const sources = [...(sourceBody.sources || [])].sort((a: MaterialSource, b: MaterialSource) =>
      String(b.addedAt || '').localeCompare(String(a.addedAt || '')),
    );
    const latest = sources[0];
    if (!latest) return '';
    const copyRecord = async (name?: string): Promise<void> => {
      if (!name) return;
      try {
        const record = await this.media.find(sourceProjectId, name);
        if (!record) return;
        const buffer = await this.media.buffer(record);
        await this.media.put(userId, workflowId, name, buffer, record.mime);
      } catch (error) {
        this.logger.warn(`复制聊天附件失败 ${name}：${error instanceof Error ? error.message : String(error)}`);
      }
    };
    await copyRecord(latest.storedAs);
    await copyRecord(latest.documentStore);
    await this.store.update(userId, workflowId, (workflow) => {
      const now = nowIso();
      const copied: MaterialSource = { ...latest, addedAt: now };
      workflow.sources = [...(workflow.sources || []), copied].slice(-20);
      const prep = normalizePreparation(workflow.preparation);
      if (!prep.references.some((item) => item.sourceId === copied.id)) {
        prep.references = [
          ...prep.references,
          {
            id: `ref-${copied.id}`,
            kind: 'uploaded',
            title: copied.name,
            sourceType: 'OTHER',
            sourceId: copied.id,
            sourceName: copied.name,
            included: true,
            addedAt: now,
            precheck: emptyReferencePrecheck(),
            sourceVerification: {
              status: 'verified',
              checkedAt: now,
              method: 'file',
              message: '已复制主聊天上传资料，待合规预审核对正文',
            },
          },
        ];
      }
      prep.updatedAt = now;
      workflow.preparation = prep;
      return null;
    });
    return latest.name;
  }

  /** 先让多模态模型逐张看图并产出创作提示词，再落等待确认的生成卡片（不调用生图模型）。 */
  private async proposeMultimodalImage(
    userId: string,
    projectId: string,
    instruction: string,
    referenceNames: string[],
    rawRatio: string | undefined,
    clientMessageId: string,
    replyTo: ReplyTo | null,
    signal?: AbortSignal,
    options: {
      recognized?: boolean;
      eventMessage?: string;
      userText?: string;
      originalInstruction?: string;
      referenceRoles?: MediaReferenceRole[];
      requiredReferenceCount?: number;
      referenceSourceIds?: string[];
      operation?: MediaOperation;
      turnAttachments?: TurnAttachment[];
    } = {},
  ): Promise<{ project: WorkshopProjectBody }> {
    const references = Array.from(
      new Set(
        referenceNames
          .map((name: string) => String(name || '').trim())
          .filter(Boolean),
      ),
    ).slice(0, MAX_MEDIA_REFERENCE_IMAGES);
    const limit = this.providers.imageReferenceLimit();
    if (references.length > limit) {
      throw new BadRequestException(
        limit === 0
          ? '当前图片模型不支持参考图，无法完成多图创作'
          : `当前图片模型最多支持 ${limit} 张参考图，本次需要 ${references.length} 张，请减少参考图数量`,
      );
    }
    const referenceUrls = await this.signedReferences(projectId, references);
    const plan = await this.multimodal.planImageCreation(
      referenceUrls,
      instruction,
      signal,
    );
    return this.proposeGeneration(
      userId,
      projectId,
      plan.prompt,
      'image',
      rawRatio || ratioOfMediaText(instruction, 'image'),
      clientMessageId,
      replyTo,
      {
        recognized: options.recognized ?? true,
        referenceNames: references,
        referenceRoles: options.referenceRoles,
        requiredReferenceCount: options.requiredReferenceCount ?? references.length,
        referenceSourceIds: options.referenceSourceIds,
        operation: options.operation ?? 'fuse',
        originalInstruction: options.originalInstruction ?? instruction,
        subject: plan.subject,
        userText: options.userText,
        turnAttachments: options.turnAttachments,
        eventMessage:
          options.eventMessage ?? '已结合参考图片完成多模态创作方案，等待确认',
      },
    );
  }

  /** 只写生成方案消息，不调用供应商、不扣费。 */
  private async proposeGeneration(
    userId: string,
    projectId: string,
    text: string,
    type: GenerationType,
    rawRatio: string | undefined,
    clientMessageId: string,
    replyTo: ReplyTo | null,
    options: {
      recognized?: boolean;
      referenceNames?: string[];
      referenceRoles?: MediaReferenceRole[];
      requiredReferenceCount?: number;
      referenceSourceIds?: string[];
      operation?: MediaOperation;
      originalInstruction?: string;
      turnAttachments?: TurnAttachment[];
      duration?: number;
      subject?: string;
      eventMessage?: string;
      userText?: string;
    } = {},
  ): Promise<{ project: WorkshopProjectBody }> {
    const ratio =
      (typeof rawRatio === 'string' ? rawRatio.trim() : '') ||
      (type === 'video' ? 'adaptive' : 'auto');
    const caps = this.providers.capabilities();
    const available = type === 'image' ? caps.image : caps.video;
    const confirmationId = newId();
    const at = nowIso();
    const rawReferences = Array.from(
      new Set(
        (options.referenceNames || [])
          .map((name: string) => String(name || '').trim())
          .filter(Boolean),
      ),
    );
    const referenceNames = rawReferences.slice(0, type === 'image' ? MAX_MEDIA_REFERENCE_IMAGES : 1);
    if (rawReferences.length > referenceNames.length) {
      throw new BadRequestException(
        type === 'video'
          ? '视频生成最多支持 1 张参考图，请只保留一张后再试'
          : `参考图数量 ${rawReferences.length} 超出支持上限 ${referenceNames.length}`,
      );
    }
    const requiredReferenceCount = Math.max(
      0,
      options.requiredReferenceCount ??
        (referenceNames.length >= 2
          ? referenceNames.length
          : referenceNames.length === 1
            ? 1
            : 0),
    );
    if (requiredReferenceCount > referenceNames.length) {
      throw new BadRequestException(
        `这次创作需要 ${requiredReferenceCount} 张参考图，实际只解析到 ${referenceNames.length} 张，已阻止生成`,
      );
    }
    const operation: MediaOperation =
      options.operation && options.operation !== 'none'
        ? options.operation
        : referenceNames.length >= 2
          ? 'fuse'
          : referenceNames.length === 1 && type === 'image'
            ? 'edit'
            : 'generate';
    const referenceMode: 'none' | 'single' | 'multi' =
      referenceNames.length >= 2 ? 'multi' : referenceNames.length === 1 ? 'single' : 'none';
    const roleByIndex = new Map(
      (options.referenceRoles || []).map((role) => [role.index, role.role]),
    );
    const referenceImages = referenceNames.map((name, index) => ({
      name,
      url: mediaUrl(projectId, name),
      index: index + 1,
      ...(roleByIndex.get(index + 1) ? { role: roleByIndex.get(index + 1) } : {}),
    }));
    if (referenceNames.length) {
      const missing = await this.findMissingReferences(projectId, referenceNames);
      if (missing.length) {
        throw new BadRequestException('参考图片已失效或无法访问，已阻止生成，请重新上传后再试');
      }
    }
    const subject = (options.subject || text.replace(/\s+/gu, ' ')).slice(0, 90);
    const duration = options.duration;
    if (type === 'video') {
      const durationNote = this.videoDurationRangeNote(duration);
      if (durationNote) {
        throw new BadRequestException(`${durationNote}请重新发起视频生成。`);
      }
    }
    const recognized = Boolean(options.recognized);

    const { body } = await this.store.update(userId, projectId, (project) => {
      const messages = project.messages || [];
      if (clientMessageId) {
        const duplicate = messages.some(
          (message) =>
            message.role === 'user' &&
            message.clientMessageId === clientMessageId,
        );
        if (duplicate) return null;
      }
      const originalText = (options.originalInstruction ?? options.userText ?? text).slice(0, 4000);
      const pendingRequest: ChatMediaPendingRequest = {
        id: confirmationId,
        type,
        operation,
        originalText,
        ...(ratio ? { ratio } : {}),
        requiredReferenceCount,
        referenceNames,
        referenceSourceIds: options.referenceSourceIds || [],
        referenceRoles: options.referenceRoles || [],
        createdAt: at,
        status: 'awaiting_confirmation',
        confirmationId,
        ...(options.userText ? { userText: options.userText.slice(0, 2000) } : {}),
      };
      project.messages = [
        ...messages,
        {
          role: 'user',
          text: options.userText ?? text,
          mode: type,
          at,
          ...(clientMessageId ? { clientMessageId } : {}),
          ...(replyTo ? { replyTo } : {}),
          ...(options.turnAttachments?.length
            ? {
                attachments: turnAttachmentsToMessageAttachments(
                  projectId,
                  options.turnAttachments,
                ),
              }
            : {}),
        },
        {
          role: 'assistant',
          text: buildPlanText(
            type,
            subject,
            ratio,
            available,
            referenceNames,
            duration ?? VIDEO_SECONDS,
          ),
          mode: 'chat',
          at,
          generationConfirmation: {
            id: confirmationId,
            type,
            prompt: text,
            ratio,
            status: 'pending',
            createdAt: at,
            ...(referenceNames.length ? { referenceNames } : {}),
            ...(referenceNames.length === 1 ? { referenceName: referenceNames[0] } : {}),
            ...(referenceImages.length ? { referenceImages } : {}),
            referenceMode,
            requiredReferenceCount,
            operation,
            ...(duration ? { duration } : {}),
          },
        },
      ];
      const previousState = normalizeChatMediaState(project.chatMediaState);
      project.chatMediaState = {
        ...previousState,
        pendingRequest,
        lastRequest: pendingRequest,
        ...(options.turnAttachments?.length
          ? {
              lastTurn: {
                at,
                sourceIds: options.turnAttachments.map((item) => item.sourceId),
                imageNames: options.turnAttachments
                  .filter((item) => item.kind === 'image')
                  .map((item) => item.storedAs),
                imageCount: options.turnAttachments.filter((item) => item.kind === 'image').length,
              },
            }
          : {}),
      };
      this.logger.log(
        `生成确认单：confirmationId=${confirmationId} type=${type} operation=${operation} referenceImages=${referenceNames.length} required=${requiredReferenceCount}`,
      );
      recordEvent(
        project,
        options.eventMessage ??
          (recognized
            ? `已识别为${type === 'image' ? '图片' : '视频'}生成意图，已生成方案，等待确认`
            : `已生成${type === 'image' ? '图片' : '视频'}生成方案，等待确认`),
        'info',
      );
      return null;
    });
    return { project: body };
  }

  /** 取消确认：仅当仍为 pending 时置 cancelled，重复取消无副作用。 */
  private async cancelGeneration(
    userId: string,
    projectId: string,
    confirmationId: string,
  ): Promise<{ project: WorkshopProjectBody }> {
    const { body } = await this.store.update(userId, projectId, (project) => {
      const confirmation = findConfirmation(project, confirmationId);
      if (!confirmation) {
        throw new BadRequestException('这条生成确认已失效，请重新提交需求');
      }
      if (confirmation.status === 'pending') {
        confirmation.status = 'cancelled';
        confirmation.decidedAt = nowIso();
        const state = normalizeChatMediaState(project.chatMediaState);
        const pending = state.pendingRequest;
        if (pending && pending.confirmationId === confirmationId) {
          project.chatMediaState = {
            ...state,
            pendingRequest: { ...pending, status: 'cancelled' },
            lastRequest: state.lastRequest
              ? { ...state.lastRequest, status: state.lastRequest.confirmationId === confirmationId ? 'cancelled' : state.lastRequest.status }
              : pending,
          };
        }
        recordEvent(project, '已取消生成请求，未调用模型', 'info');
      }
      return null;
    });
    return { project: body };
  }

  /** 确认后只入队后台任务，模型调用在带租约的任务里执行，请求立即返回。 */
  private async confirmGeneration(
    userId: string,
    projectId: string,
    confirmationId: string,
  ): Promise<{ project: WorkshopProjectBody }> {
    const project = await this.store.get(userId, projectId);
    const confirmation = findConfirmation(project, confirmationId);
    if (!confirmation) {
      throw new BadRequestException('这条生成确认已失效，请重新提交需求');
    }
    if (confirmation.retryBlockedReason) {
      throw new ConflictException(confirmation.retryBlockedReason);
    }
    if (confirmation.status === 'generating') {
      throw new ConflictException('这条生成请求正在处理中，请稍候');
    }
    if (confirmation.status !== 'pending') {
      throw new BadRequestException('这条生成请求已经处理过了');
    }
    const referenceNames = referenceNamesOf(confirmation);
    const requiredReferenceCount = Math.max(
      0,
      confirmation.requiredReferenceCount ??
        (referenceNames.length >= 2
          ? referenceNames.length
          : referenceNames.length === 1
            ? 1
            : 0),
    );
    if (confirmation.type === 'video') {
      const durationNote = this.videoDurationRangeNote(confirmation.duration);
      if (durationNote) {
        throw new BadRequestException(`${durationNote}请取消后重新发起视频生成。`);
      }
    }
    if (requiredReferenceCount > referenceNames.length) {
      throw new BadRequestException(
        `这次创作需要 ${requiredReferenceCount} 张参考图，实际只有 ${referenceNames.length} 张，已阻止生成，请重新发起请求`,
      );
    }
    if (referenceNames.length) {
      const missing = await this.findMissingReferences(projectId, referenceNames);
      if (missing.length) {
        throw new BadRequestException('参考图片已失效或无法访问，已阻止生成，请重新上传后再试');
      }
    }
    const referenceRoles = (confirmation.referenceImages || [])
      .filter((item) => item.role)
      .map((item) => ({ index: item.index, role: item.role as string }));
    const spec: ChatMediaTaskPayload = {
      type: confirmation.type,
      confirmationId,
      prompt: confirmation.prompt,
      ratio: confirmation.ratio,
      ...(referenceNames.length ? { referenceNames } : {}),
      ...(referenceNames.length === 1 ? { referenceName: referenceNames[0] } : {}),
      ...(confirmation.requiredReferenceCount !== undefined
        ? { requiredReferenceCount: confirmation.requiredReferenceCount }
        : {}),
      ...(confirmation.referenceMode ? { referenceMode: confirmation.referenceMode } : {}),
      ...(confirmation.operation ? { operation: confirmation.operation } : {}),
      ...(referenceRoles.length ? { referenceRoles } : {}),
      ...(confirmation.duration ? { duration: confirmation.duration } : {}),
      ...(confirmation.pendingResult?.imageUrl
        ? {
            providerImageUrl: confirmation.pendingResult.imageUrl,
            providerImageMime: confirmation.pendingResult.mime || 'image/png',
            imageSubmitState: 'submitted' as const,
          }
        : {}),
      ...(confirmation.pendingVideoTaskId
        ? {
            providerTaskId: confirmation.pendingVideoTaskId,
            videoSubmitState: 'submitted' as const,
          }
        : {}),
    };
    this.logger.log(
      `异步任务参数：confirmationId=${confirmationId} type=${spec.type} referenceImages=${referenceNamesOf(spec).length} required=${spec.requiredReferenceCount ?? 0}`,
    );
    const taskId = newId();
    const startedAt = nowIso();
    let previousTask: NonNullable<WorkshopProjectBody['task']> | null = null;
    // 第一步：先在项目行锁事务里把确认单从 pending 占位为 generating（并发确认只有一人成功）。
    await this.store.update(userId, projectId, (current) => {
      const target = findConfirmation(current, confirmationId);
      if (!target) throw new BadRequestException('这条生成确认已失效，请重新提交需求');
      if (target.retryBlockedReason) throw new ConflictException(target.retryBlockedReason);
      if (target.status === 'generating') {
        throw new ConflictException('这条生成请求正在处理中，请稍候');
      }
      if (target.status !== 'pending') {
        throw new BadRequestException('这条生成请求已经处理过了');
      }
      previousTask = current.task ? structuredClone(current.task) : null;
      target.status = 'generating';
      target.decidedAt = startedAt;
      target.taskId = taskId;
      target.taskAttempt = undefined;
      const state = normalizeChatMediaState(current.chatMediaState);
      const pending = state.pendingRequest;
      if (pending && pending.confirmationId === confirmationId) {
        const next = { ...pending, status: 'generating' as const };
        current.chatMediaState = { ...state, pendingRequest: next, lastRequest: next };
      }
      current.task = {
        id: taskId,
        kind: CHAT_MEDIA_TASK_KIND,
        regenerate: false,
        startedAt,
      };
      return null;
    });
    try {
      await this.tasks.enqueue(userId, projectId, CHAT_MEDIA_TASK_KIND, { ...spec }, { id: taskId });
      const { body } = await this.store.update(userId, projectId, (current) => {
        const target = findConfirmation(current, confirmationId);
        if (!target || target.taskId !== taskId || target.status !== 'generating') return null;
        recordEvent(
          current,
          `已开始生成${spec.type === 'image' ? '图片' : '视频'}，完成后会出现在对话里`,
        );
        return null;
      });
      void this.runTask(userId, projectId, taskId, spec).catch((error: unknown) => {
        this.logger.error(`生成任务异常退出：${this.describe(error)}`);
      });
      return { project: body };
    } catch (error) {
      await this.store
        .update(userId, projectId, (current) => {
          const target = findConfirmation(current, confirmationId);
          if (!target || target.taskId !== taskId || target.status !== 'generating') return null;
          target.status = 'pending';
          target.decidedAt = undefined;
          target.taskId = undefined;
          target.taskAttempt = undefined;
          if (current.task?.id === taskId) {
            current.task = previousTask ? structuredClone(previousTask) : null;
          }
          return null;
        })
        .catch(() => undefined);
      throw error;
    }
  }

  /** 读取项目时兜底：续跑遗留任务，把没有任务却停在 generating 的确认单恢复为可重试。 */
  async resumeIfStale(projectId: string, hasGenerating: boolean): Promise<void> {
    const candidate = await this.tasks.staleCandidate(projectId, [CHAT_MEDIA_TASK_KIND]);
    if (candidate) {
      const resumed = await this.resumeCandidate(candidate);
      if (resumed) return;
    }
    if (hasGenerating) await this.reconcileOrphans(projectId);
  }

  /** 接管单个已过期的聊天生成任务；ownerId 可由调用方复用，避免重复查询。 */
  async resumeCandidate(candidate: ActiveTaskRow, ownerId?: string | null): Promise<boolean> {
    const owner = ownerId === undefined ? await this.store.ownerOf(candidate.projectId) : ownerId;
    if (!owner) return false;
    const claimed = await this.tasks.claim(candidate.id);
    if (!claimed) return false;
    const payload = this.payloadOf(claimed.payload);
    if (payload) {
      void this.runTask(owner, candidate.projectId, claimed.id, payload, claimed).catch(
        (error: unknown) => {
          this.logger.error(`续跑生成任务失败：${this.describe(error)}`);
        },
      );
      return true;
    }
    await this.tasks.markFailed(claimed.id, '任务参数无效，请重新发起生成', {
      taskId: claimed.id,
      attempt: claimed.attempts,
    });
    return true;
  }

  /** 定时巡检用：批量接管租约过期的聊天生成任务，返回接管数量。 */
  async resumeAllStale(limit = 10): Promise<number> {
    const rows = await this.tasks.staleCandidates(
      [CHAT_MEDIA_TASK_KIND],
      limit,
    );
    let resumed = 0;
    for (const row of rows) {
      const owner = await this.store.ownerOf(row.projectId);
      if (!owner) continue;
      const claimed = await this.tasks.claim(row.id);
      if (!claimed) continue;
      const payload = this.payloadOf(claimed.payload);
      if (!payload) {
        await this.tasks.markFailed(row.id, '任务参数无效，请重新发起生成', {
          taskId: claimed.id,
          attempt: claimed.attempts,
        });
        continue;
      }
      void this.runTask(owner, row.projectId, row.id, payload, claimed).catch(
        (error: unknown) => {
          this.logger.error(`接管生成任务失败：${this.describe(error)}`);
        },
      );
      resumed += 1;
    }
    return resumed;
  }

  private async reconcileOrphans(projectId: string): Promise<void> {
    const owner = await this.store.ownerOf(projectId);
    if (!owner) return;
    const project = await this.store.get(owner, projectId);
    await this.reconcileOrphansForProject(projectId, project, owner);
  }

  /** 详情读取已带完整项目时直接复用，避免再读一次 body 与归属人。 */
  async reconcileOrphansForProject(
    projectId: string,
    project: WorkshopProjectBody,
    ownerId?: string | null,
  ): Promise<void> {
    const owner = ownerId === undefined ? await this.store.ownerOf(projectId) : ownerId;
    if (!owner) return;
    const stuck = (project.messages || []).filter(
      (message) => message.generationConfirmation?.status === 'generating',
    );
    if (!stuck.length) return;
    let resettable = false;
    for (const message of stuck) {
      const confirmation = message.generationConfirmation as GenerationConfirmation;
      const decidedAt = confirmation.decidedAt ? Date.parse(confirmation.decidedAt) : 0;
      const age = decidedAt ? Date.now() - decidedAt : Number.POSITIVE_INFINITY;
      if (age < ORPHAN_GRACE_MS) continue;
      if (confirmation.taskId) {
        const task = await this.tasks.find(confirmation.taskId);
        if (task && (task.status === 'queued' || task.status === 'running')) continue;
      }
      resettable = true;
    }
    if (!resettable) return;
    await this.store.update(owner, projectId, (current) => {
      let reset = false;
      for (const message of current.messages || []) {
        const confirmation = message.generationConfirmation;
        if (!confirmation || confirmation.status !== 'generating') continue;
        const decidedAt = confirmation.decidedAt ? Date.parse(confirmation.decidedAt) : 0;
        const age = decidedAt ? Date.now() - decidedAt : Number.POSITIVE_INFINITY;
        if (age < ORPHAN_GRACE_MS) continue;
        confirmation.status = 'pending';
        confirmation.decidedAt = undefined;
        confirmation.taskId = undefined;
        confirmation.taskAttempt = undefined;
        reset = true;
      }
      if (!reset) return null;
      current.task = null;
      recordEvent(current, '上次生成意外中断，已恢复为可重试', 'warning');
      current.messages = [
        ...(current.messages || []),
        {
          role: 'assistant',
          text: '上一次生成没有拿到结果（服务重启或请求中断）。已经恢复为可重试：点上方那条请求的「确认生成」可以重新发起。',
          mode: 'chat',
          at: nowIso(),
        },
      ];
      return null;
    });
  }

  private payloadOf(raw: unknown): ChatMediaTaskPayload | null {
    // 保留以下执行期字段，任务接管/重试时沿用最初的截止时间与已生成的供应商结果。
    const sourceTiming = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const startedAt =
      typeof sourceTiming.startedAt === 'string' && sourceTiming.startedAt
        ? sourceTiming.startedAt
        : undefined;
    const deadlineAt =
      typeof sourceTiming.deadlineAt === 'string' && sourceTiming.deadlineAt
        ? sourceTiming.deadlineAt
        : undefined;
    const providerImageUrl =
      typeof sourceTiming.providerImageUrl === 'string' && sourceTiming.providerImageUrl
        ? sourceTiming.providerImageUrl
        : undefined;
    const providerImageMime =
      typeof sourceTiming.providerImageMime === 'string' && sourceTiming.providerImageMime
        ? sourceTiming.providerImageMime
        : undefined;
    const imageSubmitState =
      sourceTiming.imageSubmitState === 'submitting' ||
      sourceTiming.imageSubmitState === 'submitted' ||
      sourceTiming.imageSubmitState === 'unknown'
        ? sourceTiming.imageSubmitState
        : undefined;
    const videoSubmitState =
      sourceTiming.videoSubmitState === 'submitting' ||
      sourceTiming.videoSubmitState === 'submitted' ||
      sourceTiming.videoSubmitState === 'unknown'
        ? sourceTiming.videoSubmitState
        : undefined;
    if (!raw || typeof raw !== 'object') return null;
    const source = raw as Record<string, unknown>;
    const type = source.type === 'video' ? 'video' : source.type === 'image' ? 'image' : null;
    const confirmationId = typeof source.confirmationId === 'string' ? source.confirmationId : '';
    const prompt = typeof source.prompt === 'string' ? source.prompt : '';
    const ratio = typeof source.ratio === 'string' && source.ratio ? source.ratio : 'auto';
    if (!type || !confirmationId || !prompt) return null;
    const providerTaskId =
      typeof source.providerTaskId === 'string' && source.providerTaskId
        ? source.providerTaskId
        : undefined;
    const rawReferenceNames = Array.isArray(source.referenceNames)
      ? source.referenceNames
          .filter((item: unknown): item is string => typeof item === 'string')
          .map((item: string) => item.trim())
          .filter(Boolean)
      : [];
    const legacyReferenceName =
      typeof source.referenceName === 'string' && source.referenceName
        ? source.referenceName
        : undefined;
    const referenceNames = rawReferenceNames.length
      ? Array.from(new Set(rawReferenceNames))
      : legacyReferenceName
        ? [legacyReferenceName]
        : [];
    const duration =
      typeof source.duration === 'number' &&
      Number.isFinite(source.duration) &&
      source.duration >= VIDEO_DURATION_RANGE.min &&
      source.duration <= VIDEO_DURATION_RANGE.max
        ? Math.round(source.duration)
        : undefined;
    const rawRequired = source.requiredReferenceCount;
    const requiredReferenceCount =
      typeof rawRequired === 'number' && Number.isFinite(rawRequired)
        ? Math.min(MAX_MEDIA_REFERENCE_IMAGES, Math.max(0, Math.round(rawRequired)))
        : referenceNames.length >= 2
          ? referenceNames.length
          : referenceNames.length === 1
            ? 1
            : 0;
    const referenceMode =
      source.referenceMode === 'multi' || source.referenceMode === 'single' || source.referenceMode === 'none'
        ? source.referenceMode
        : referenceNames.length >= 2
          ? 'multi'
          : referenceNames.length === 1
            ? 'single'
            : 'none';
    const operation =
      source.operation === 'none' ||
      source.operation === 'generate' ||
      source.operation === 'fuse' ||
      source.operation === 'edit' ||
      source.operation === 'compose'
        ? source.operation
        : referenceNames.length >= 2
          ? 'fuse'
          : referenceNames.length === 1
            ? 'edit'
            : 'generate';
    const referenceRoles = Array.isArray(source.referenceRoles)
      ? source.referenceRoles
          .filter((item: unknown): item is { index: number; role: string } => {
            if (!item || typeof item !== 'object') return false;
            const role = item as { index?: unknown; role?: unknown };
            return (
              typeof role.index === 'number' &&
              Number.isInteger(role.index) &&
              role.index >= 1 &&
              typeof role.role === 'string' &&
              Boolean(role.role.trim())
            );
          })
          .map((item) => ({ index: item.index, role: item.role.trim().slice(0, 30) }))
      : [];
    return {
      type,
      confirmationId,
      prompt,
      ratio,
      ...(providerTaskId ? { providerTaskId } : {}),
      ...(referenceNames.length ? { referenceNames } : {}),
      ...(referenceNames.length === 1 ? { referenceName: referenceNames[0] } : {}),
      requiredReferenceCount,
      referenceMode,
      operation,
      ...(referenceRoles.length ? { referenceRoles } : {}),
      ...(duration ? { duration } : {}),
      ...(startedAt ? { startedAt } : {}),
      ...(deadlineAt ? { deadlineAt } : {}),
      ...(providerImageUrl ? { providerImageUrl } : {}),
      ...(providerImageMime ? { providerImageMime } : {}),
      ...(imageSubmitState ? { imageSubmitState } : {}),
      ...(videoSubmitState ? { videoSubmitState } : {}),
    };
  }

  /** 参考图在任务执行时才签发直链：拿不到记录就报失败，不静默回退成无参考图。 */
  private async signedReferences(
    projectId: string,
    names: string[] = [],
  ): Promise<string[]> {
    const unique = Array.from(
      new Set(names.map((name: string) => String(name || '').trim()).filter(Boolean)),
    );
    if (!unique.length) return [];
    const records = await Promise.all(
      unique.map(async (name: string) => ({ name, record: await this.media.find(projectId, name) })),
    );
    const missing = records.filter((item) => !item.record).length;
    if (missing > 0) {
      this.logger.warn(
        `参考图签名失败：projectId=${projectId} requested=${unique.length} missing=${missing}`,
      );
      throw new Error('参考图已失效或无权访问，已阻止生成，请重新发起请求');
    }
    try {
      const urls = await Promise.all(
        records.map((item) =>
          this.media.signedUrl(item.record as NonNullable<typeof item.record>, REFERENCE_URL_TTL_SECONDS),
        ),
      );
      this.logger.log(
        `参考图签名完成：projectId=${projectId} requested=${unique.length} signed=${urls.filter(Boolean).length}`,
      );
      return urls;
    } catch (error) {
      this.logger.warn(
        `参考图签名异常：projectId=${projectId} requested=${unique.length} error=${this.describe(error)}`,
      );
      throw new Error('参考图签名失败，已阻止生成，请稍后重试');
    }
  }

  private describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private async bindTaskExecution(
    userId: string,
    projectId: string,
    payload: ChatMediaTaskPayload,
    taskId: string,
    execution: TaskExecution,
  ): Promise<boolean> {
    let bound = false;
    await this.store.update(userId, projectId, (current) => {
      const confirmation = findConfirmation(current, payload.confirmationId);
      if (!confirmation || confirmation.status !== 'generating' || confirmation.taskId !== taskId) {
        return null;
      }
      confirmation.taskAttempt = execution.attempt;
      if (current.task?.id === taskId) {
        current.task = { ...current.task, attempt: execution.attempt };
      }
      bound = true;
      return null;
    });
    return bound;
  }

  private async ensureTaskActive(
    taskId: string,
    execution: TaskExecution,
    signal: AbortSignal,
    lostError: () => Error | null,
  ): Promise<void> {
    const lost = lostError();
    if (lost) throw lost;
    if (signal.aborted) throw abortErrorOf(signal, '任务已取消');
    const status =
      typeof this.tasks.executionStatus === 'function'
        ? await this.tasks.executionStatus(taskId, execution)
        : (await this.tasks.isCancelled(taskId, execution))
          ? 'cancelled'
          : 'active';
    if (status === 'lost') throw new TaskExecutionLostError();
    if (status === 'cancelled') throw new GenerationCancelledError('已停止生成');
  }

  private async setTaskProgress(
    taskId: string,
    execution: TaskExecution,
    phase: string,
    progress: number,
  ): Promise<void> {
    const ok = await this.tasks.setProgress(taskId, phase, progress, undefined, execution);
    if (ok === false) throw new TaskExecutionLostError('任务进度回写失败，已失去执行权');
  }

  private async runTask(
    userId: string,
    projectId: string,
    taskId: string,
    inputPayload: ChatMediaTaskPayload,
    claimedRow?: ActiveTaskRow,
  ): Promise<void> {
    let claimed = claimedRow;
    if (!claimed) {
      claimed = await this.tasks.claim(taskId);
      if (!claimed) {
        this.logger.warn(`生成任务 ${taskId} 未取得租约，跳过执行`);
        return;
      }
    }
    const execution: TaskExecution = { taskId, attempt: claimed.attempts };
    const storedPayload = this.payloadOf(claimed.payload);
    let payload = storedPayload ?? inputPayload;
    const timeoutMs = payload.type === 'image' ? IMAGE_TASK_TIMEOUT_MS : VIDEO_TASK_TIMEOUT_MS;
    const timing = ensureTaskTiming(payload, Date.now(), timeoutMs);
    if (timing.initialized) {
      const patched = await this.tasks.patchPayload(taskId, { ...timing.payload }, execution);
      if (patched === false) {
        this.logger.warn(`生成任务 ${taskId} 写入开始时间失败，已失去执行权`);
        return;
      }
    }
    payload = timing.payload;
    const bound = await this.bindTaskExecution(userId, projectId, payload, taskId, execution);
    if (!bound) {
      this.logger.warn(`生成任务 ${taskId} 与确认单绑定失效，跳过执行`);
      await this.tasks
        .markFailed(taskId, '生成确认单已失效或已重新发起', execution)
        .catch(() => false);
      return;
    }
    if (remainingTaskMs(payload.deadlineAt, Date.now()) <= 0) {
      await this.failGeneration(
        userId,
        projectId,
        taskId,
        payload,
        new TaskDeadlineExceededError('任务已超过最大执行期限，未继续生成'),
        execution,
      );
      return;
    }
    const deadlineAtMs = Date.parse(payload.deadlineAt ?? '') || Date.now() + timeoutMs;
    const controller = new AbortController();
    let lostError: Error | null = null;
    const heartbeat = new ControlledHeartbeat({
      tasks: this.tasks,
      taskId,
      execution,
      deadlineAtMs,
      intervalMs: TASK_HEARTBEAT_INTERVAL_MS,
      leaseMs: TASK_LEASE_MS,
      onLost: (error: Error) => {
        lostError = error;
        controller.abort(error);
      },
    });
    heartbeat.start();
    if (lostError) {
      heartbeat.stop();
      if (lostError instanceof TaskDeadlineExceededError) {
        await this.failGeneration(userId, projectId, taskId, payload, lostError, execution);
      }
      return;
    }
    let committed = false;
    try {
      const result =
        payload.type === 'image'
          ? await this.runImageGeneration(
              userId,
              projectId,
              taskId,
              payload,
              execution,
              controller.signal,
              deadlineAtMs,
              () => lostError,
            )
          : await this.runVideoGeneration(
              userId,
              projectId,
              taskId,
              payload,
              execution,
              controller.signal,
              deadlineAtMs,
              () => lostError,
            );
      heartbeat.stop();
      if (lostError) throw lostError;
      const wrote = await this.commitGenerationSuccess(
        userId,
        projectId,
        taskId,
        payload,
        execution,
        result,
      );
      if (!wrote) {
        this.logger.warn(`生成任务 ${taskId} 结果回写被拒绝（确认单已变化或已由新任务接管）`);
        return;
      }
      committed = true;
      const marked = await this.tasks.markDone(taskId, execution);
      if (marked === false) {
        this.logger.warn(`生成任务 ${taskId} 完成但已失去执行权，跳过通知`);
        return;
      }
      await this.notify.taskFinished({
        userId,
        projectId,
        taskId,
        kind: payload.type,
        ok: true,
      });
    } catch (error) {
      heartbeat.stop();
      if (committed) {
        this.logger.error(`生成任务 ${taskId} 结果已写入项目，后续收尾失败：${this.describe(error)}`);
        return;
      }
      if (lostError) {
        this.logger.warn(`生成任务 ${taskId} 失去执行权，旧执行者停止回写：${this.describe(lostError)}`);
        return;
      }
      if (error instanceof TaskExecutionLostError) {
        this.logger.warn(`生成任务 ${taskId} 失去执行权，旧执行者停止回写：${error.message}`);
        return;
      }
      await this.failGeneration(userId, projectId, taskId, payload, error, execution);
    } finally {
      heartbeat.stop();
    }
  }

  private async commitGenerationSuccess(
    userId: string,
    projectId: string,
    taskId: string,
    payload: ChatMediaTaskPayload,
    execution: TaskExecution,
    result: { asset?: NonNullable<ChatMessage['asset']>; simulated: boolean },
  ): Promise<boolean> {
    const label = payload.type === 'image' ? '图片' : '视频';
    let wrote = false;
    await this.store.update(userId, projectId, (current) => {
      const confirmation = findConfirmation(current, payload.confirmationId);
      if (!confirmation || confirmation.status !== 'generating' || confirmation.taskId !== taskId) {
        return null;
      }
      if (confirmation.taskAttempt !== execution.attempt) return null;
      if (current.task && current.task.id !== taskId) return null;
      if (
        current.task?.id === taskId &&
        typeof current.task.attempt === 'number' &&
        current.task.attempt !== execution.attempt
      ) {
        return null;
      }
      confirmation.status = 'confirmed';
      confirmation.decidedAt = nowIso();
      confirmation.taskId = undefined;
      confirmation.taskAttempt = undefined;
      delete confirmation.retryBlockedReason;
      delete confirmation.pendingResult;
      delete confirmation.pendingVideoTaskId;
      const mediaState = normalizeChatMediaState(current.chatMediaState);
      if (mediaState.pendingRequest?.confirmationId === payload.confirmationId) {
        const next = { ...mediaState.pendingRequest, status: 'completed' as const };
        current.chatMediaState = {
          ...mediaState,
          pendingRequest: next,
          lastRequest: next,
        };
      }
      if (current.task?.id === taskId) current.task = null;
      current.messages = [
        ...(current.messages || []),
        {
          role: 'assistant',
          text: result.simulated
            ? `${label}已生成（当前未配置${label}模型，使用模拟内容）。`
            : `${label}已生成。`,
          mode: payload.type,
          at: nowIso(),
          ...(result.asset ? { asset: result.asset } : {}),
        },
      ];
      recordEvent(current, `${label}生成完成`, 'success');
      wrote = true;
      return null;
    });
    return wrote;
  }

  private async failGeneration(
    userId: string,
    projectId: string,
    taskId: string,
    payload: ChatMediaTaskPayload,
    error: unknown,
    execution?: TaskExecution,
  ): Promise<void> {
    const cancelled = error instanceof GenerationCancelledError;
    const unknownSubmission =
      error instanceof ProviderSubmissionUnknownError ||
      (error instanceof ImageProviderError && error.kind === 'unknown');
    const pendingResult =
      error instanceof ImageDownloadError && error.imageUrl
        ? {
            imageUrl: error.imageUrl,
            mime: error.mime || payload.providerImageMime || 'image/png',
            provider: 'live',
            createdAt: nowIso(),
          }
        : undefined;
    const message = this.describe(error);
    const label = payload.type === 'image' ? '图片' : '视频';
    if (!cancelled) {
      try {
        const marked = execution
          ? await this.tasks.markFailed(taskId, message, execution)
          : await this.tasks.markFailed(taskId, message);
        if (marked === false) {
          this.logger.warn(`生成任务 ${taskId} 已失去执行权或已完成，跳过失败回写与通知`);
          return;
        }
      } catch (stateError) {
        this.logger.error(`更新生成任务状态失败：${this.describe(stateError)}`);
      }
      this.logger.error(`生成任务 ${taskId} 失败：${message}`);
    }
    let wrote = false;
    try {
      await this.store.update(userId, projectId, (current) => {
        const confirmation = findConfirmation(current, payload.confirmationId);
        if (!confirmation || confirmation.status !== 'generating' || confirmation.taskId !== taskId) {
          return null;
        }
        if (execution && confirmation.taskAttempt !== execution.attempt) return null;
        if (current.task && current.task.id !== taskId) return null;
        if (
          current.task?.id === taskId &&
          execution &&
          typeof current.task.attempt === 'number' &&
          current.task.attempt !== execution.attempt
        ) {
          return null;
        }
        confirmation.status = 'pending';
        confirmation.decidedAt = undefined;
        confirmation.taskId = undefined;
        confirmation.taskAttempt = undefined;
        if (unknownSubmission) {
          confirmation.retryBlockedReason =
            '上次生成请求可能已被供应商受理，已阻止直接重试以避免重复计费；请先核实供应商侧结果后再重新发起。';
        } else {
          delete confirmation.retryBlockedReason;
        }
        if (pendingResult) confirmation.pendingResult = pendingResult;
        if (payload.providerTaskId) confirmation.pendingVideoTaskId = payload.providerTaskId;
        const mediaState = normalizeChatMediaState(current.chatMediaState);
        if (mediaState.pendingRequest?.confirmationId === payload.confirmationId) {
          const next = { ...mediaState.pendingRequest, status: 'failed' as const };
          current.chatMediaState = { ...mediaState, pendingRequest: next, lastRequest: next };
        }
        if (current.task?.id === taskId) current.task = null;
        if (current.chatMode !== 'side' && current.status === 'paused') {
          current.status = 'draft';
        }
        const notice = cancelled
          ? `${label}已停止本地等待（供应商侧若已受理仍可能继续执行，无法确认是否计费）。`
          : unknownSubmission
            ? `${label}请求状态未知：${message}。已停止等待且不会自动重复提交，请先核实供应商侧是否已生成。`
            : pendingResult
              ? `${label}已生成但下载/保存失败：${message}。已保留生成结果，可点击「确认生成」仅重试下载保存，不会重新生成。`
              : `${label}生成没有完成：${message}\n\n已经恢复为可重试，点上方那条请求的「确认生成」可以再试一次。`;
        recordEvent(
          current,
          cancelled
            ? `${label}生成已停止`
            : unknownSubmission
              ? `${label}请求状态未知，已阻止直接重试`
              : `${label}生成失败：${message}`,
          cancelled || unknownSubmission ? 'warning' : 'error',
        );
        current.messages = [
          ...(current.messages || []),
          { role: 'assistant', text: notice, mode: 'chat', at: nowIso() },
        ];
        wrote = true;
        return null;
      });
    } catch (persistError) {
      this.logger.error(`写入生成失败状态失败：${this.describe(persistError)}`);
    }
    if (!cancelled && wrote) {
      await this.notify.taskFinished({
        userId,
        projectId,
        taskId,
        kind: payload.type,
        ok: false,
        error: message,
      });
    }
  }

  private async runImageGeneration(
    userId: string,
    projectId: string,
    taskId: string,
    payload: ChatMediaTaskPayload,
    execution: TaskExecution,
    signal: AbortSignal,
    deadlineAtMs: number,
    lostError: () => Error | null,
  ): Promise<{ asset: NonNullable<ChatMessage['asset']>; simulated: boolean }> {
    await this.ensureTaskActive(taskId, execution, signal, lostError);
    await this.setTaskProgress(taskId, execution, '生成图片', 20);
    const referenceNames = referenceNamesOf(payload);
    const requiredReferenceCount = Math.max(
      0,
      payload.requiredReferenceCount ??
        (payload.operation === 'fuse' || payload.operation === 'compose'
          ? Math.max(2, referenceNames.length)
          : referenceNames.length >= 2
            ? referenceNames.length
            : referenceNames.length === 1
              ? 1
              : 0),
    );
    if (requiredReferenceCount > 0 && referenceNames.length < requiredReferenceCount) {
      throw new Error(
        `参考图数量不足：本次创作需要 ${requiredReferenceCount} 张，实际只传入 ${referenceNames.length} 张，已阻止生成`,
      );
    }
    const limit = this.providers.imageReferenceLimit();
    if (referenceNames.length > limit) {
      throw new Error(
        limit === 0
          ? '当前图片模型不支持参考图，已阻止生成'
          : `当前图片模型最多支持 ${limit} 张参考图，本次传入 ${referenceNames.length} 张，已阻止生成`,
      );
    }
    const referenceUrls = await this.signedReferences(projectId, referenceNames);
    if (referenceUrls.length !== referenceNames.length) {
      throw new Error(
        `参考图签名数量不一致：需要 ${referenceNames.length} 张，实际签名 ${referenceUrls.length} 张，已阻止生成`,
      );
    }
    this.logger.log(
      `异步任务参考图：taskId=${taskId} attempt=${execution.attempt} payload=${referenceNames.length} signed=${referenceUrls.length} required=${requiredReferenceCount} limit=${limit}`,
    );
    let statePayload = payload;
    let submission: ImageSubmission | null = null;
    if (payload.providerImageUrl) {
      submission = {
        provider: 'live',
        imageUrl: payload.providerImageUrl,
        mime: payload.providerImageMime || 'image/png',
        ext: 'png',
      };
      this.logger.log(`图片任务复用已生成结果地址，跳过模型提交：taskId=${taskId}`);
    } else if (payload.imageSubmitState === 'submitting' || payload.imageSubmitState === 'unknown') {
      throw new ProviderSubmissionUnknownError(
        '上次图片生成请求提交状态未知，已阻止重复提交以避免重复计费',
      );
    } else if (payload.imageSubmitState === 'submitted') {
      throw new ProviderSubmissionUnknownError(
        '图片已生成但本地结果无法恢复，为避免重复计费已阻止重新调用模型',
      );
    }
    if (!submission) {
      await this.ensureTaskActive(taskId, execution, signal, lostError);
      const remaining = remainingTaskMs(payload.deadlineAt, Date.now());
      if (remaining <= 0) throw new TaskDeadlineExceededError('图片生成已超过任务截止时间');
      const live = this.providers.capabilities().image;
      if (live) {
        statePayload = { ...payload, imageSubmitState: 'submitting' };
        const patched = await this.tasks.patchPayload(taskId, { ...statePayload }, execution);
        if (patched === false) throw new TaskExecutionLostError('写入图片提交状态失败，已失去执行权');
      }
      let submitAttempted = false;
      try {
        submission = await withDeadline(
          (requestSignal: AbortSignal) => {
            submitAttempted = true;
            return this.providers.imageSubmit(payload.prompt, {
              ratio: payload.ratio,
              ...(referenceUrls.length ? { referenceUrls } : {}),
              signal: requestSignal,
              deadlineAt: deadlineAtMs,
            });
          },
          { timeoutMs: remaining, signal, message: '图片生成超时' },
        );
      } catch (error) {
        const lost = lostError();
        if (lost) throw lost;
        if (error instanceof TaskExecutionLostError) throw error;
        if (error instanceof ImageProviderError) {
          if (error.kind === 'unknown') {
            throw new ProviderSubmissionUnknownError(error.message);
          }
          throw error;
        }
        if (signal.aborted) {
          const reason = abortErrorOf(signal, '图片生成超时');
          if (reason instanceof TaskExecutionLostError) throw reason;
          if (submitAttempted) {
            throw new ProviderSubmissionUnknownError(
              '图片生成请求超时或已停止等待，供应商可能已受理并计费',
            );
          }
          throw reason;
        }
        if (error instanceof TaskDeadlineExceededError) {
          if (submitAttempted) {
            throw new ProviderSubmissionUnknownError(
              '图片生成请求超时，供应商可能已受理并计费',
            );
          }
          throw error;
        }
        if (submitAttempted) {
          throw new ProviderSubmissionUnknownError('图片请求连接中断，供应商受理状态未知');
        }
        throw error;
      }
      const nextPayload: ChatMediaTaskPayload = {
        ...statePayload,
        imageSubmitState: 'submitted',
        ...(submission.imageUrl
          ? { providerImageUrl: submission.imageUrl, providerImageMime: submission.mime }
          : { providerImageMime: submission.mime }),
      };
      const patched = await this.tasks.patchPayload(taskId, { ...nextPayload }, execution);
      if (patched === false) throw new TaskExecutionLostError('写入图片生成结果失败，已失去执行权');
      statePayload = nextPayload;
      this.logger.log(
        `图片供应商结果已返回：taskId=${taskId} mode=${submission.provider} hasUrl=${Boolean(submission.imageUrl)} hasBuffer=${Boolean(submission.buffer)}`,
      );
    }
    await this.ensureTaskActive(taskId, execution, signal, lostError);
    let generated: GeneratedImage;
    try {
      generated = await this.providers.imageDownload(submission, {
        signal,
        deadlineAt: deadlineAtMs,
      });
    } catch (error) {
      const lost = lostError();
      if (lost) throw lost;
      if (signal.aborted) {
        const reason = abortErrorOf(signal, '图片下载已停止');
        if (reason instanceof TaskExecutionLostError) throw reason;
      }
      throw error;
    }
    this.logger.log(`图片下载完成：taskId=${taskId} bytes=${generated.buffer.length}`);
    await this.ensureTaskActive(taskId, execution, signal, lostError);
    await this.setTaskProgress(taskId, execution, '保存图片', 80);
    const name = `main-image-${newId()}.png`;
    let stored = false;
    let lastStoreError: unknown;
    for (let attempt = 0; attempt < MEDIA_STORAGE_RETRY_LIMIT; attempt += 1) {
      await this.ensureTaskActive(taskId, execution, signal, lostError);
      if (remainingTaskMs(statePayload.deadlineAt, Date.now()) <= 0) {
        throw new TaskDeadlineExceededError('图片保存超过任务截止时间');
      }
      try {
        await this.media.put(
          userId,
          projectId,
          name,
          generated.buffer,
          generated.mime || 'image/png',
        );
        stored = true;
        break;
      } catch (error) {
        lastStoreError = error;
        this.logger.warn(
          `图片对象存储失败（只重试存储，不重新生图）：taskId=${taskId} attempt=${attempt + 1} error=${this.describe(error)}`,
        );
        if (attempt < MEDIA_STORAGE_RETRY_LIMIT - 1) {
          await abortableSleep(300 * (attempt + 1), signal).catch((sleepError: unknown) => {
            const lost = lostError();
            if (lost) throw lost;
            if (signal.aborted) throw sleepError;
          });
        }
      }
    }
    if (!stored) {
      const message = this.describe(lastStoreError);
      if (submission.imageUrl) {
        throw new ImageDownloadError(
          `图片保存失败：${message}`,
          submission.imageUrl,
          submission.mime || 'image/png',
          lastStoreError,
        );
      }
      throw new Error(`图片保存失败：${message}`);
    }
    return {
      asset: { type: 'image', url: mediaUrl(projectId, name), name },
      simulated: generated.provider === 'mock',
    };
  }

  private async runVideoGeneration(
    userId: string,
    projectId: string,
    taskId: string,
    payload: ChatMediaTaskPayload,
    execution: TaskExecution,
    signal: AbortSignal,
    deadlineAtMs: number,
    lostError: () => Error | null,
  ): Promise<{ asset: NonNullable<ChatMessage['asset']>; simulated: boolean }> {
    const name = `main-video-${newId()}.mp4`;
    let buffer: Buffer;
    let simulated = false;
    let statePayload = payload;
    const remainingBefore = (): number => remainingTaskMs(statePayload.deadlineAt, Date.now());
    if (!this.providers.capabilities().video) {
      await this.ensureTaskActive(taskId, execution, signal, lostError);
      const remaining = remainingBefore();
      if (remaining <= 0) throw new TaskDeadlineExceededError('视频生成已超过任务截止时间');
      const mock = await withDeadline(
        () => this.providers.mockVideo(payload.duration ?? VIDEO_SECONDS, payload.ratio),
        { timeoutMs: remaining, signal, message: '视频生成超时' },
      );
      buffer = mock.buffer;
      simulated = true;
    } else {
      let providerTaskId = payload.providerTaskId;
      if (!providerTaskId) {
        if (payload.videoSubmitState === 'submitting' || payload.videoSubmitState === 'unknown') {
          throw new ProviderSubmissionUnknownError(
            '上次视频任务提交状态未知，已阻止重复提交以避免重复计费',
          );
        }
        if (payload.videoSubmitState === 'submitted') {
          throw new ProviderSubmissionUnknownError(
            '视频任务已提交但缺少供应商任务 ID，已阻止重复提交以避免重复计费',
          );
        }
        await this.ensureTaskActive(taskId, execution, signal, lostError);
        await this.setTaskProgress(taskId, execution, '提交视频任务', 10);
        const videoReferenceNames = referenceNamesOf(payload);
        if (videoReferenceNames.length > 1) {
          throw new Error('视频生成最多支持 1 张参考图，已阻止生成，未静默丢弃图片');
        }
        const [referenceUrl] = await this.signedReferences(projectId, videoReferenceNames);
        const remaining = remainingBefore();
        if (remaining <= 0) throw new TaskDeadlineExceededError('视频任务已超过提交截止时间');
        statePayload = { ...statePayload, videoSubmitState: 'submitting' };
        payload.videoSubmitState = 'submitting';
        const patchedSubmitting = await this.tasks.patchPayload(taskId, { ...statePayload }, execution);
        if (patchedSubmitting === false) {
          throw new TaskExecutionLostError('写入视频提交状态失败，已失去执行权');
        }
        let submitAttempted = false;
        try {
          providerTaskId = await withDeadline(
            (requestSignal: AbortSignal) => {
              submitAttempted = true;
              return this.providers.videoSubmit(payload.prompt, {
                duration: payload.duration ?? VIDEO_SECONDS,
                ratio: payload.ratio,
                ...(referenceUrl ? { referenceUrl } : {}),
                signal: requestSignal,
                timeoutMs: Math.min(120000, Math.max(1, remainingBefore())),
              });
            },
            { timeoutMs: remaining, signal, message: '提交视频任务超时' },
          );
        } catch (error) {
          const lost = lostError();
          if (lost) throw lost;
          if (error instanceof TaskExecutionLostError) throw error;
          if (signal.aborted) {
            const reason = abortErrorOf(signal, '提交视频任务超时');
            if (reason instanceof TaskExecutionLostError) throw reason;
            if (submitAttempted) {
              throw new ProviderSubmissionUnknownError(
                '视频提交请求超时或已停止等待，供应商可能已受理并计费',
              );
            }
            throw reason;
          }
          if (error instanceof ProviderSubmissionUnknownError) throw error;
          if (error instanceof TaskDeadlineExceededError) {
            if (submitAttempted) {
              throw new ProviderSubmissionUnknownError(
                '视频提交请求超时，供应商可能已受理并计费',
              );
            }
            throw error;
          }
          const message = this.describe(error);
          if (
            submitAttempted &&
            (error instanceof TypeError ||
              /fetch failed|network|连接|超时|timeout/iu.test(message) ||
              /上游返回 (?:408|5\d\d)/u.test(message))
          ) {
            throw new ProviderSubmissionUnknownError(
              '视频提交请求状态未知，供应商可能已受理并计费',
            );
          }
          throw error;
        }
        const nextPayload: ChatMediaTaskPayload = {
          ...statePayload,
          providerTaskId,
          videoSubmitState: 'submitted',
        };
        const patched = await this.tasks.patchPayload(taskId, { ...nextPayload }, execution);
        if (patched === false) {
          throw new TaskExecutionLostError('写入视频任务 ID 失败，已失去执行权');
        }
        statePayload = nextPayload;
        payload.providerTaskId = providerTaskId;
        payload.videoSubmitState = 'submitted';
        this.logger.log(`视频任务已提交并持久化：taskId=${taskId} providerTaskId=${providerTaskId}`);
      }
      let videoUrl: string | null = null;
      while (true) {
        await this.ensureTaskActive(taskId, execution, signal, lostError);
        const remaining = remainingBefore();
        if (remaining <= 0) {
          throw new TaskDeadlineExceededError(
            `视频生成超时（${Math.round(VIDEO_TASK_TIMEOUT_MS / 60000)} 分钟仍未完成）`,
          );
        }
        let state: Awaited<ReturnType<WorkshopProvidersService['videoPoll']>>;
        try {
          state = await withDeadline(
            (requestSignal: AbortSignal) =>
              this.providers.videoPoll(providerTaskId as string, {
                signal: requestSignal,
                timeoutMs: Math.min(60000, Math.max(1, remainingBefore())),
              }),
            { timeoutMs: Math.min(60000, remaining), signal, message: '查询视频任务超时' },
          );
        } catch (error) {
          const lost = lostError();
          if (lost) throw lost;
          if (error instanceof TaskExecutionLostError) throw error;
          if (signal.aborted) {
            const reason = abortErrorOf(signal, '查询视频任务已停止');
            if (reason instanceof TaskExecutionLostError) throw reason;
            throw reason;
          }
          if (error instanceof TaskDeadlineExceededError) throw error;
          const message = this.describe(error);
          if (/上游返回 4(?!08)/u.test(message)) throw error;
          this.logger.warn(`视频任务轮询暂时失败，继续等待：taskId=${taskId} error=${message}`);
          await abortableSleep(
            Math.max(1, Math.min(VIDEO_POLL_INTERVAL_MS, remainingBefore())),
            signal,
          );
          continue;
        }
        if (state.status === 'succeeded') {
          videoUrl = state.url ?? null;
          break;
        }
        if (state.status === 'failed') {
          delete payload.providerTaskId;
          payload.videoSubmitState = 'unknown';
          throw new Error(state.reason || '视频任务失败');
        }
        await this.setTaskProgress(taskId, execution, '视频生成中', 50);
        const wait = Math.max(1, Math.min(VIDEO_POLL_INTERVAL_MS, remainingBefore()));
        try {
          await abortableSleep(wait, signal);
        } catch (error) {
          const lost = lostError();
          if (lost) throw lost;
          throw error;
        }
      }
      if (!videoUrl) {
        throw new Error(
          `视频生成超时（${Math.round(VIDEO_TASK_TIMEOUT_MS / 60000)} 分钟仍未完成）`,
        );
      }
      await this.ensureTaskActive(taskId, execution, signal, lostError);
      await this.setTaskProgress(taskId, execution, '下载视频', 85);
      const remainingDownload = remainingBefore();
      if (remainingDownload <= 0) throw new TaskDeadlineExceededError('下载视频超过任务截止时间');
      try {
        buffer = await withDeadline(
          (requestSignal: AbortSignal) =>
            this.providers.download(videoUrl as string, {
              signal: requestSignal,
              deadlineAt: deadlineAtMs,
              timeoutMs: Math.min(300000, remainingDownload),
            }),
          { timeoutMs: remainingDownload, signal, message: '下载视频超时' },
        );
      } catch (error) {
        const lost = lostError();
        if (lost) throw lost;
        if (error instanceof TaskExecutionLostError) throw error;
        if (signal.aborted) {
          const reason = abortErrorOf(signal, '下载视频已停止');
          if (reason instanceof TaskExecutionLostError) throw reason;
          throw reason;
        }
        throw error;
      }
    }
    await this.ensureTaskActive(taskId, execution, signal, lostError);
    await this.setTaskProgress(taskId, execution, '保存视频', 95);
    let stored = false;
    let lastStoreError: unknown;
    for (let attempt = 0; attempt < MEDIA_STORAGE_RETRY_LIMIT; attempt += 1) {
      await this.ensureTaskActive(taskId, execution, signal, lostError);
      if (remainingBefore() <= 0) throw new TaskDeadlineExceededError('保存视频超过任务截止时间');
      try {
        await this.media.put(userId, projectId, name, buffer, 'video/mp4');
        stored = true;
        break;
      } catch (error) {
        lastStoreError = error;
        this.logger.warn(
          `视频对象存储失败（只重试存储，不重新生成视频）：taskId=${taskId} attempt=${attempt + 1} error=${this.describe(error)}`,
        );
        if (attempt < MEDIA_STORAGE_RETRY_LIMIT - 1) {
          await abortableSleep(300 * (attempt + 1), signal).catch((sleepError: unknown) => {
            const lost = lostError();
            if (lost) throw lost;
            if (signal.aborted) throw sleepError;
          });
        }
      }
    }
    if (!stored) {
      throw new Error(`视频保存失败：${this.describe(lastStoreError)}`);
    }
    return {
      asset: { type: 'video', url: mediaUrl(projectId, name), name },
      simulated,
    };
  }

  private async chatTurn(
    userId: string,
    projectId: string,
    text: string,
    clientMessageId: string,
    replyTo: ReplyTo | null,
    signal?: AbortSignal,
    hint?: 'create' | 'analyze',
    turnAttachments: TurnAttachment[] = [],
  ): Promise<{ project: WorkshopProjectBody }> {
    const project = await this.store.get(userId, projectId);
    const documentIntent = DOCUMENT_INTENT.test(text);
    const context = (await this.materials.buildMaterialContext(project, projectId)).slice(
      0,
      MAX_CONTEXT,
    );
    const turnAttachmentNote = turnAttachments.length
      ? `\n\n【本轮用户新上传的附件（按上传顺序，共 ${turnAttachments.length} 个）】\n${turnAttachments
          .map((item, index) => `${index + 1}. ${item.displayName}（${item.kind}）`)
          .join('\n')}`
      : '';
    const userContent =
      (replyTo
        ? `【回复噜噜此前的内容：${replyTo.text.slice(0, 1200)}】\n${text}`
        : text) + turnAttachmentNote;

    const systemPrompt = [
      documentIntent ? DOCUMENT_SYSTEM_PROMPT : CHAT_SYSTEM_PROMPT,
      ...(hint === 'create' ? [CREATE_HINT] : []),
      ...(hint === 'analyze' ? [ANALYZE_HINT] : []),
    ].join('\n');

    const turns: ChatTurn[] = [
      { role: 'system', content: systemPrompt },
      ...(context
        ? [
            {
              role: 'system' as const,
              content: `以下是用户上传的参考资料。仅在与问题相关时使用，并明确保留资料中的不确定性：\n\n${context}`,
            },
          ]
        : []),
      ...historyFor(project),
      { role: 'user', content: userContent },
    ];

    // 多模态分流：有可用视频走豆包视频理解，有图片走图片理解插件，纯文本仍走文案模型
    const media = await this.multimodal.collectMediaUrls(
      projectId,
      project,
      hint === 'analyze',
      turnAttachments,
    );
    if (media.oversizedVideos.length) {
      const first = media.oversizedVideos[0];
      throw new ServiceUnavailableException(
        `视频「${first.name}」约 ${first.sizeMb}MB，超过豆包视频理解单次 50MB 的限制，请压缩后重新上传`,
      );
    }
    const hasVideo = media.videos.length > 0;
    const hasImage = media.images.length > 0;

    const hasTextModel = this.providers.capabilities().text;
    let content: string;
    if (hasVideo) {
      if (!this.providers.capabilities().vision) {
        throw new ServiceUnavailableException(
          '当前尚未配置视频理解模型，请在环境变量中配置 ARK_VISION_API_KEY（或 ARK_IMAGE_API_KEY / ARK_VIDEO_API_KEY）',
        );
      }
      this.logger.log(
        `多模态回答：${media.videos.length} 个视频、${media.images.length} 张图片，hint=${hint ?? 'none'}`,
      );
      try {
        content = await this.multimodal.analyzeVideo(
          media.videos,
          media.images,
          multimodalPrompt(
            systemPrompt,
            context,
            project,
            userContent,
            hasImage ? 'both' : 'video',
            media.images.length,
          ),
          signal,
        );
      } catch (error) {
        if (signal?.aborted || (error as Error)?.name === 'AbortError') {
          this.logger.log('客户端已停止生成，本次回答未保存');
          return { project };
        }
        throw error;
      }
    } else if (hasImage) {
      this.logger.log(`多模态回答：${media.images.length} 张图片，hint=${hint ?? 'none'}`);
      try {
        content = await this.multimodal.analyze(
          media.images,
          multimodalPrompt(
            systemPrompt,
            context,
            project,
            userContent,
            'image',
            media.images.length,
          ),
          signal,
        );
      } catch (error) {
        // 客户端已停止生成：本次回答直接丢弃，不写消息、不报错
        if (signal?.aborted || (error as Error)?.name === 'AbortError') {
          this.logger.log('客户端已停止生成，本次回答未保存');
          return { project };
        }
        throw error;
      }
    } else if (!hasTextModel) {
      content = this.simulatedReply(text);
    } else {
      try {
        content = await this.providers.text(turns, {
          temperature: documentIntent ? 0.35 : 0.5,
          maxTokens: documentIntent ? 8000 : 3000,
          signal,
        });
      } catch (error) {
        // 客户端已停止生成：上游请求已 abort，本次回答直接丢弃，不写消息、不报错
        if (signal?.aborted || (error as Error)?.name === 'AbortError') {
          this.logger.log('客户端已停止生成，本次回答未保存');
          return { project };
        }
        const reason = (error as Error).message || '未知错误';
        this.logger.error(`文案模型调用失败：${reason}`);
        throw new ServiceUnavailableException(`噜噜暂时无法回复：${reason}`);
      }
    }

    // 落库前最后一道闸：已停止就丢弃本次回答（连文档文件也不写）
    if (signal?.aborted) {
      this.logger.log('客户端已停止生成，本次回答未保存');
      return { project };
    }

    let asset: ChatMessage['asset'];
    if (documentIntent && (hasTextModel || hasImage || hasVideo)) {
      const name = `main-document-${Date.now()}.md`;
      await this.media.put(
        userId,
        projectId,
        name,
        Buffer.from(content, 'utf8'),
        'text/markdown; charset=utf-8',
      );
      asset = { type: 'document', url: mediaUrl(projectId, name), name };
    }

    const at = nowIso();
    const assistantMode: 'chat' | 'document' =
      documentIntent && (hasTextModel || hasImage || hasVideo) ? 'document' : 'chat';
    const { body } = await this.store.update(userId, projectId, (current) => {
      // 停止标记在落库事务内再查一次：即使停止请求晚于模型返回，也不写任何消息
      if (this.stopRequested(current, clientMessageId)) {
        this.logger.log('客户端已停止生成，本次回答未保存');
        return null;
      }
      const messages = current.messages || [];
      if (
        clientMessageId &&
        messages.some(
          (message) =>
            message.role === 'user' &&
            message.clientMessageId === clientMessageId,
        )
      ) {
        return null;
      }
      const firstAside =
        current.chatMode === 'aside' &&
        !messages.some((message) => message.role === 'user' && message.text);
      if (firstAside && (!current.title || current.title === '新旁聊')) {
        current.title = titleFromText(text, '新旁聊');
      }
      current.messages = [
        ...messages,
        {
          role: 'user',
          text,
          mode: 'chat',
          at,
          ...(clientMessageId ? { clientMessageId } : {}),
          ...(replyTo ? { replyTo } : {}),
          ...(turnAttachments.length
            ? {
                attachments: turnAttachmentsToMessageAttachments(
                  projectId,
                  turnAttachments,
                ),
              }
            : {}),
        },
        {
          role: 'assistant',
          text: content,
          mode: assistantMode,
          at,
          ...(asset ? { asset } : {}),
        },
      ];
      if (!hasTextModel && !hasImage && !hasVideo) {
        recordEvent(current, '未配置文案模型，已返回标注为模拟的回复', 'warning');
      }
      return null;
    });
    return { project: body };
  }

  private simulatedReply(text: string): string {
    return [
      '（模拟回复）当前未配置文案模型（DEEPSEEK_API_KEY），下面这段内容由本地模拟生成，不是真实模型回答。',
      '',
      `我记录下你的需求：「${text.replace(/\s+/g, ' ').slice(0, 200)}」`,
      '配置模型服务后我可以给出完整分析；在那之前我不会编造结论。你也可以到「服务设置」检查模型配置。',
    ].join('\n');
  }

  async archive(
    userId: string,
    projectId: string,
  ): Promise<{
    project: WorkshopProjectBody;
    archived: { id: string; title: string };
  }> {
    const source = await this.store.get(userId, projectId);
    if (source.chatMode !== 'main') {
      throw new BadRequestException('只能归档主聊天记录');
    }
    if (!(source.messages || []).length) {
      throw new BadRequestException('当前没有可归档的聊天记录');
    }

    const firstUserText =
      (source.messages || []).find(
        (message) => message.role === 'user' && message.text,
      )?.text ?? '';
    const title = titleFromText(firstUserText, '主聊天记录');

    const created = await this.store.create(userId, {
      title,
      brief: firstUserText.slice(0, 20000),
      chatMode: 'aside',
      style: source.style,
      ratio: source.ratio,
    });
    const archivedId = created.id;

    await this.store.update(userId, archivedId, (project) => {
      project.messages = structuredClone(source.messages || []);
      project.chatMemory = source.chatMemory ? { ...source.chatMemory } : null;
      project.status = 'draft';
      project.phase = 'brief';
      project.archived = true;
      project.archiveSourceId = projectId;
      recordEvent(project, '由主聊天自动归档', 'info');
      return null;
    });

    const { body } = await this.store.update(userId, projectId, (project) => {
      project.messages = [];
      project.materials = '';
      project.sources = [];
      project.ingestion = null;
      project.error = null;
      project.chatMemory = null;
      recordEvent(project, `聊天记录已归档到「${title}」`, 'success');
      return null;
    });

    return { project: body, archived: { id: archivedId, title } };
  }

  async clear(
    userId: string,
    projectId: string,
  ): Promise<{ project: WorkshopProjectBody }> {
    const { body } = await this.store.update(userId, projectId, (project) => {
      if (project.chatMode !== 'main') {
        throw new BadRequestException('只能清空主聊天记录');
      }
      project.messages = [];
      project.materials = '';
      project.sources = [];
      project.ingestion = null;
      project.error = null;
      project.chatMemory = null;
      recordEvent(project, '已清空主聊天记录', 'info');
      return null;
    });
    return { project: body };
  }

  async saveMessage(
    userId: string,
    projectId: string,
    text: string,
  ): Promise<{ saved: true }> {
    await this.tasks.assertIdle(projectId);
    const value = typeof text === 'string' ? text.trim() : '';
    if (value.length < 1 || value.length > MAX_TEXT) {
      throw new BadRequestException('消息长度需在 1 到 12000 字之间');
    }
    await this.store.update(userId, projectId, (project) => {
      project.messages = [
        ...(project.messages || []),
        { role: 'user', text: value, at: nowIso() },
      ];
      return null;
    });
    return { saved: true };
  }
}
