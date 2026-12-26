/**
 * 主聊天多模态意图识别：前后端共用的意图取值与归一化规则。
 * 后端用相对路径 `../../../shared/chat-intent` 引入，前端用 `@shared/chat-intent`。
 */

export const CHAT_INTENT_KINDS = ['text', 'image', 'video', 'workflow'] as const;
export type ChatIntentKind = (typeof CHAT_INTENT_KINDS)[number];

export const isChatIntentKind = (value: unknown): value is ChatIntentKind =>
  typeof value === 'string' && (CHAT_INTENT_KINDS as readonly string[]).includes(value);

export const IMAGE_RATIO_OPTIONS = [
  'auto',
  '9:16',
  '2:3',
  '3:4',
  '1:1',
  '4:3',
  '3:2',
  '16:9',
] as const;

export const VIDEO_RATIO_OPTIONS = [
  'adaptive',
  '3:4',
  '4:3',
  '9:16',
  '16:9',
  '1:1',
  '21:9',
] as const;

/** 低于该置信度一律按普通对话处理，避免误触发图片/视频生成 */
export const INTENT_CONFIDENCE_FLOOR = 0.6;

export interface ChatIntent {
  kind: ChatIntentKind;
  /** 生成类意图的画面比例，缺省按类型取默认 */
  ratio?: string;
  /** 0~1，低于 INTENT_CONFIDENCE_FLOOR 回落 text */
  confidence?: number;
  /** 判定理由，仅用于日志与事件，不展示给用户 */
  reason?: string;
}

/** 生成类意图的默认比例 */
export function defaultRatioFor(kind: ChatIntentKind): string {
  return kind === 'video' ? 'adaptive' : 'auto';
}

function ratioAllowed(kind: ChatIntentKind, ratio: unknown): string | undefined {
  if (typeof ratio !== 'string') return undefined;
  const value = ratio.trim();
  if (!value) return undefined;
  if (kind === 'image') {
    return (IMAGE_RATIO_OPTIONS as readonly string[]).includes(value) ? value : undefined;
  }
  if (kind === 'video') {
    return (VIDEO_RATIO_OPTIONS as readonly string[]).includes(value) ? value : undefined;
  }
  return undefined;
}

/**
 * 归一化意图：取值非法、置信度不足或缺失时一律回落为普通对话，
 * 只有明确的 image / video 才允许进入生成链路。
 */
export function normalizeChatIntent(raw: unknown): ChatIntent {
  const source = (raw ?? {}) as Record<string, unknown>;
  const kind = isChatIntentKind(source.kind) ? source.kind : 'text';
  const confidence =
    typeof source.confidence === 'number' && Number.isFinite(source.confidence)
      ? Math.min(1, Math.max(0, source.confidence))
      : undefined;
  const reason = typeof source.reason === 'string' ? source.reason.slice(0, 200) : undefined;

  if (kind === 'text') return { kind: 'text', ...(confidence !== undefined ? { confidence } : {}), ...(reason ? { reason } : {}) };

  if (kind === 'workflow') {
    if (confidence !== undefined && confidence < INTENT_CONFIDENCE_FLOOR) {
      return { kind: 'text', confidence, ...(reason ? { reason } : {}) };
    }
    return { kind: 'workflow', ...(confidence !== undefined ? { confidence } : {}), ...(reason ? { reason } : {}) };
  }

  if (confidence !== undefined && confidence < INTENT_CONFIDENCE_FLOOR) {
    return { kind: 'text', confidence, ...(reason ? { reason } : {}) };
  }
  const ratio = ratioAllowed(kind, source.ratio);
  return {
    kind,
    ...(ratio ? { ratio } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(reason ? { reason } : {}),
  };
}

/* ------------------------------------------------------------------ *
 * 统一多模态意图路由（IntentRouterAgent 的结构化输出契约）
 * ------------------------------------------------------------------ */

/** 意图类型：只能落在这 13 种之内，模型给出别的取值一律回落 CHAT。 */
export const INTENT_KINDS = [
  'CHAT',
  'TEXT_CREATE',
  'IMAGE_GENERATE',
  'IMAGE_EDIT',
  'IMAGE_ANALYZE',
  'VIDEO_GENERATE',
  'IMAGE_TO_VIDEO',
  'VIDEO_EDIT',
  'VIDEO_ANALYZE',
  'PATIENT_EDUCATION_WORKFLOW',
  'DOCUMENT_ANALYZE',
  'CLARIFY',
  'UNSUPPORTED',
] as const;
export type IntentKind = (typeof INTENT_KINDS)[number];

export const isIntentKind = (value: unknown): value is IntentKind =>
  typeof value === 'string' && (INTENT_KINDS as readonly string[]).includes(value);

export const INTENT_ACTIONS = [
  'chat',
  'create',
  'generate',
  'edit',
  'analyze',
  'clarify',
  'unsupported',
] as const;
export type IntentAction = (typeof INTENT_ACTIONS)[number];

export const isIntentAction = (value: unknown): value is IntentAction =>
  typeof value === 'string' && (INTENT_ACTIONS as readonly string[]).includes(value);

/** 意图对应的默认动作：模型没给 action 或给了非法值时用它。 */
export const DEFAULT_INTENT_ACTION: Record<IntentKind, IntentAction> = {
  CHAT: 'chat',
  TEXT_CREATE: 'create',
  IMAGE_GENERATE: 'generate',
  IMAGE_EDIT: 'edit',
  IMAGE_ANALYZE: 'analyze',
  VIDEO_GENERATE: 'generate',
  IMAGE_TO_VIDEO: 'generate',
  VIDEO_EDIT: 'edit',
  VIDEO_ANALYZE: 'analyze',
  PATIENT_EDUCATION_WORKFLOW: 'create',
  DOCUMENT_ANALYZE: 'analyze',
  CLARIFY: 'clarify',
  UNSUPPORTED: 'unsupported',
};

/**
 * 会真正触发模型调用或进入生成链路、因此必须过置信度门槛的意图。
 * 低于 INTENT_CONFIDENCE_FLOOR 一律回落 CHAT，避免误触发生成与费用。
 */
export const CONFIDENCE_GATED_INTENTS: readonly IntentKind[] = [
  'IMAGE_GENERATE',
  'IMAGE_EDIT',
  'VIDEO_GENERATE',
  'IMAGE_TO_VIDEO',
  'PATIENT_EDUCATION_WORKFLOW',
];

/** 需要参考图才能执行的意图：没有可用参考图时由服务端降级或说明。 */
export const REFERENCE_IMAGE_INTENTS: readonly IntentKind[] = ['IMAGE_EDIT', 'IMAGE_TO_VIDEO'];

/** 视频时长合法范围（秒）：当前 Seedance 2.0 系列模型支持 4~15 秒。 */
export const VIDEO_DURATION_RANGE = { min: 4, max: 15 } as const;

export const INTENT_STYLE_MAX_CHARS = 60;
export const INTENT_QUESTION_MAX_CHARS = 200;
export const INTENT_REQUEST_MAX_CHARS = 2000;
export const INTENT_REFERENCE_MAX = 4;

export interface IntentParameters {
  /** 画面比例：图片取 IMAGE_RATIO_OPTIONS，视频取 VIDEO_RATIO_OPTIONS */
  aspectRatio?: string;
  /** 期望视频时长（秒）：原样保留，超出 VIDEO_DURATION_RANGE 时由服务端告知用户，不静默改写 */
  duration?: number;
  /** 期望图片数量：原样保留，超出当前单张能力时由服务端告知用户，不静默改写 */
  imageCount?: number;
  /** 画面风格描述，仅用于展示与日志，不改写用户原文提示词 */
  style?: string;
}

export const MEDIA_OPERATIONS = ['none', 'generate', 'fuse', 'edit', 'compose'] as const;
export type MediaOperation = (typeof MEDIA_OPERATIONS)[number];
export const isMediaOperation = (value: unknown): value is MediaOperation =>
  typeof value === 'string' && (MEDIA_OPERATIONS as readonly string[]).includes(value);

export interface MediaReferenceRole {
  /** 参考图序号，从 1 开始，对应用户上传顺序 */
  index: number;
  /** 该参考图在本次创作中的用途，例如人物 / 背景 / 画风 */
  role: string;
}

export interface IntentMediaPlan {
  operation: MediaOperation;
  /** 完成本次创作至少需要多少张参考图；纯文生图为 0 */
  requiredReferenceCount: number;
  referenceRoles: MediaReferenceRole[];
  /** 是否必须按用户指定顺序传入参考图 */
  preserveOrder: boolean;
}

export const EMPTY_INTENT_MEDIA_PLAN: IntentMediaPlan = {
  operation: 'none',
  requiredReferenceCount: 0,
  referenceRoles: [],
  preserveOrder: true,
};

export interface IntentRoute {
  intent: IntentKind;
  /** 0~1 */
  confidence: number;
  action: IntentAction;
  requiresClarification: boolean;
  clarificationQuestion: string | null;
  /** 用户明确引用的资源名称；服务端只认当前会话内可访问的资源 */
  resourceReferences: string[];
  parameters: IntentParameters;
  /** 结构化媒体计划：操作类型、必需参考图数量与用途，不让生成链路猜 */
  mediaPlan: IntentMediaPlan;
  /** 用户本次需求的客观复述，不得改写用户意图 */
  userRequest: string;
}

function clampConfidence(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function cleanLine(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  // 控制字符一律去掉：模型输出不能携带换行/控制符进入后续提示词或界面
  const text = value.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim();
  return text ? text.slice(0, max) : undefined;
}

function routeRatio(intent: IntentKind, value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const ratio = value.trim();
  if (!ratio) return undefined;
  if (intent === 'IMAGE_GENERATE' || intent === 'IMAGE_EDIT') {
    return (IMAGE_RATIO_OPTIONS as readonly string[]).includes(ratio) ? ratio : undefined;
  }
  if (intent === 'VIDEO_GENERATE' || intent === 'IMAGE_TO_VIDEO') {
    return (VIDEO_RATIO_OPTIONS as readonly string[]).includes(ratio) ? ratio : undefined;
  }
  return undefined;
}

/** 只做数值清洗，不夹范围：超出支持范围的要求必须保留下来，由服务端明确告知用户，不得静默修改 */
function routeDuration(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const seconds = Math.round(value);
  return seconds >= 1 ? seconds : undefined;
}

function routeImageCount(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const count = Math.round(value);
  return count >= 1 ? count : undefined;
}

function routeReferences(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names: string[] = [];
  for (const item of value) {
    const name = cleanLine(item, 120);
    if (name && !names.includes(name)) names.push(name);
    if (names.length >= INTENT_REFERENCE_MAX) break;
  }
  return names;
}

function routeMediaRoles(value: unknown): MediaReferenceRole[] {
  if (!Array.isArray(value)) return [];
  const roles: MediaReferenceRole[] = [];
  const seen = new Set<number>();
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const source = item as Record<string, unknown>;
    const rawIndex = source.index;
    const index = typeof rawIndex === 'number' && Number.isFinite(rawIndex)
      ? Math.round(rawIndex)
      : Number.NaN;
    const role = cleanLine(source.role, 30);
    if (!Number.isInteger(index) || index < 1 || index > 14 || !role || seen.has(index)) continue;
    seen.add(index);
    roles.push({ index, role });
    if (roles.length >= 14) break;
  }
  return roles.sort((left, right) => left.index - right.index);
}

export function normalizeIntentMediaPlan(raw: unknown): IntentMediaPlan {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...EMPTY_INTENT_MEDIA_PLAN, referenceRoles: [] };
  }
  const source = raw as Record<string, unknown>;
  const operation = isMediaOperation(source.operation) ? source.operation : 'none';
  const rawCount = source.requiredReferenceCount;
  const count = typeof rawCount === 'number' && Number.isFinite(rawCount)
    ? Math.min(14, Math.max(0, Math.round(rawCount)))
    : 0;
  return {
    operation,
    requiredReferenceCount: count,
    referenceRoles: routeMediaRoles(source.referenceRoles),
    preserveOrder: source.preserveOrder !== false,
  };
}

function fallbackRoute(userRequest: string, confidence = 0): IntentRoute {
  return {
    intent: 'CHAT',
    confidence,
    action: 'chat',
    requiresClarification: false,
    clarificationQuestion: null,
    resourceReferences: [],
    parameters: {},
    mediaPlan: { ...EMPTY_INTENT_MEDIA_PLAN, referenceRoles: [] },
    userRequest,
  };
}

/**
 * 严格解析 IntentRouterAgent 的结构化输出。
 * 任何字段非法都不会抛错：无法确认的字段丢弃，意图非法或置信度不足一律回落 CHAT，
 * 保证「拿不到可信结构化结果时绝不触发生成」。
 */
export function normalizeIntentRoute(raw: unknown, userText: string): IntentRoute {
  const request = cleanLine(userText, INTENT_REQUEST_MAX_CHARS) ?? '';
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallbackRoute(request);
  const source = raw as Record<string, unknown>;

  const intent = isIntentKind(source.intent) ? source.intent : 'CHAT';
  const confidence = clampConfidence(source.confidence);
  if (
    CONFIDENCE_GATED_INTENTS.includes(intent) &&
    confidence < INTENT_CONFIDENCE_FLOOR
  ) {
    return fallbackRoute(request, confidence);
  }

  const action = isIntentAction(source.action)
    ? source.action
    : DEFAULT_INTENT_ACTION[intent];
  const requiresClarification =
    source.requiresClarification === true || intent === 'CLARIFY';
  const clarificationQuestion = requiresClarification
    ? (cleanLine(source.clarificationQuestion, INTENT_QUESTION_MAX_CHARS) ?? null)
    : null;

  const parameters: IntentParameters = {};
  const rawParameters =
    source.parameters && typeof source.parameters === 'object' && !Array.isArray(source.parameters)
      ? (source.parameters as Record<string, unknown>)
      : {};
  const aspectRatio = routeRatio(intent, rawParameters.aspectRatio);
  if (aspectRatio) parameters.aspectRatio = aspectRatio;
  const duration = routeDuration(rawParameters.duration);
  if (duration !== undefined) parameters.duration = duration;
  const imageCount = routeImageCount(rawParameters.imageCount);
  if (imageCount !== undefined) parameters.imageCount = imageCount;
  const style = cleanLine(rawParameters.style, INTENT_STYLE_MAX_CHARS);
  if (style) parameters.style = style;

  return {
    intent,
    confidence,
    action,
    requiresClarification,
    clarificationQuestion,
    resourceReferences: routeReferences(source.resourceReferences),
    parameters,
    mediaPlan: normalizeIntentMediaPlan(source.mediaPlan),
    userRequest: cleanLine(source.userRequest, INTENT_REQUEST_MAX_CHARS) ?? request,
  };
}

/* ------------------------------------------------------------------ *
 * 多轮媒体会话语义解析契约（纠正 / 补充 / 延续）
 * ------------------------------------------------------------------ */

export const MEDIA_CONTINUATION_RELATIONS = [
  'new_request',
  'correction',
  'continuation',
  'chat',
] as const;
export type MediaContinuationRelation = (typeof MEDIA_CONTINUATION_RELATIONS)[number];

export const MEDIA_CONTINUATION_ACTIONS = [
  'new_media_request',
  'recover_original',
  'clarify',
  'none',
] as const;
export type MediaContinuationAction = (typeof MEDIA_CONTINUATION_ACTIONS)[number];

export interface MediaContinuationResult {
  relation: MediaContinuationRelation;
  action: MediaContinuationAction;
  mediaType: 'image' | 'video' | null;
  operation: MediaOperation;
  /** 合并原始要求与后续有效约束后的完整创作要求；纠错句本身不得作为创作主题 */
  instruction: string;
  /** 服务端候选媒体名，按使用顺序排列 */
  referenceNames: string[];
  referenceRoles: MediaReferenceRole[];
  requiredReferenceCount: number;
  ratio?: string;
  clarificationQuestion?: string;
}

export function normalizeMediaContinuation(
  raw: unknown,
  candidates: string[],
  userText: string,
): MediaContinuationResult {
  const allowed = new Set(candidates);
  const fallback: MediaContinuationResult = {
    relation: 'chat',
    action: 'none',
    mediaType: null,
    operation: 'none',
    instruction: '',
    referenceNames: [],
    referenceRoles: [],
    requiredReferenceCount: 0,
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const source = raw as Record<string, unknown>;
  const relation = typeof source.relation === 'string' &&
    (MEDIA_CONTINUATION_RELATIONS as readonly string[]).includes(source.relation)
    ? (source.relation as MediaContinuationRelation)
    : 'chat';
  const action = typeof source.action === 'string' &&
    (MEDIA_CONTINUATION_ACTIONS as readonly string[]).includes(source.action)
    ? (source.action as MediaContinuationAction)
    : 'none';
  const mediaType = source.mediaType === 'image' || source.mediaType === 'video'
    ? source.mediaType
    : null;
  const operation = isMediaOperation(source.operation) ? source.operation : 'none';
  const rawNames = Array.isArray(source.referenceNames) ? source.referenceNames : [];
  const referenceNames: string[] = [];
  for (const item of rawNames) {
    const name = cleanLine(item, 200);
    if (!name || !allowed.has(name) || referenceNames.includes(name)) continue;
    referenceNames.push(name);
    if (referenceNames.length >= 14) break;
  }
  const rawCount = source.requiredReferenceCount;
  const requiredReferenceCount = typeof rawCount === 'number' && Number.isFinite(rawCount)
    ? Math.min(14, Math.max(0, Math.round(rawCount)))
    : 0;
  const ratio =
    mediaType === 'image' && typeof source.ratio === 'string' &&
    (IMAGE_RATIO_OPTIONS as readonly string[]).includes(source.ratio)
      ? source.ratio
      : mediaType === 'video' && typeof source.ratio === 'string' &&
          (VIDEO_RATIO_OPTIONS as readonly string[]).includes(source.ratio)
        ? source.ratio
        : undefined;
  const instruction = cleanLine(source.instruction, INTENT_REQUEST_MAX_CHARS) ?? '';
  const clarificationQuestion = cleanLine(source.clarificationQuestion, INTENT_QUESTION_MAX_CHARS);
  if (action === 'new_media_request' || action === 'recover_original') {
    if (!mediaType) return fallback;
    if (!instruction && action !== 'recover_original') return fallback;
  }
  return {
    relation,
    action,
    mediaType,
    operation,
    instruction:
      instruction ||
      (action === 'recover_original'
        ? ''
        : cleanLine(userText, INTENT_REQUEST_MAX_CHARS) || ''),
    referenceNames,
    referenceRoles: routeMediaRoles(source.referenceRoles),
    requiredReferenceCount,
    ...(ratio ? { ratio } : {}),
    ...(clarificationQuestion ? { clarificationQuestion } : {}),
  };
}
