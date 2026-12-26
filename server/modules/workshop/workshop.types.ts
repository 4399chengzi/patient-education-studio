export type ChatMode = 'main' | 'aside' | 'side';
export type ChatRole = 'user' | 'assistant';
export type MessageMode = 'chat' | 'image' | 'video' | 'document' | 'workflow';

import type { PrecheckState } from '../../../shared/compliance-precheck';
import type { ReviewAnnotation } from '../../../shared/review-annotations';
import type { ClipMediaVersion } from '../../../shared/clip-versions';
import type { PreparationCoreInfo, PreparationState } from '../../../shared/preparation';
import type {
  StrategyAssessmentInput,
  StrategyCoreMessageCoverage,
  StrategyGenerationInput,
} from '../../../shared/strategy-input';

export interface ProjectEvent {
  id: string;
  at: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

export interface ChatMessageAttachment {
  sourceId?: string;
  name: string;
  mime: string;
  size?: number;
  kind: 'image' | 'video' | 'document';
  url?: string;
}

export interface ChatMessage {
  role: ChatRole;
  text: string;
  at: string;
  mode?: MessageMode | string;
  clientMessageId?: string;
  pending?: boolean;
  brief?: boolean;
  replyTo?: { text: string; type: string };
  asset?: { type: string; url: string; name?: string; legacy?: boolean };
  attachments?: ChatMessageAttachment[];
  deletedAsset?: { type: string; name?: string; deletedAt?: string };
  /** 主聊天识别到完整工作流需求后，自动创建的 STEP 00 工作流入口。 */
  workflowEntry?: {
    workflowId: string;
    title: string;
    brief: string;
  };
  generationConfirmation?: {
    id: string;
    type: 'image' | 'video';
    prompt: string;
    ratio: string;
    status: 'pending' | 'cancelled' | 'generating' | 'confirmed';
    createdAt?: string;
    decidedAt?: string;
    taskId?: string;
    /** 参考图在当前项目内的媒体名（多张融合 / 图片修改 / 图生视频）；任务执行时才签发直链 */
    referenceNames?: string[];
    /** 单张参考图兼容字段 */
    referenceName?: string;
    /** 确认单展示的参考图快照：稳定媒体地址，读取出口统一签名，数量与任务使用完全一致 */
    referenceImages?: Array<{ name: string; url: string; index: number; role?: string }>;
    /** 本次生成使用的参考图模式 */
    referenceMode?: 'none' | 'single' | 'multi';
    /** 本次创作至少需要的参考图数量；>0 时最终任务缺少参考图会阻止生成 */
    requiredReferenceCount?: number;
    /** 媒体操作类型：generate / fuse / edit / compose */
    operation?: 'none' | 'generate' | 'fuse' | 'edit' | 'compose';
    /** 当前执行轮次（claim attempts），旧执行者回写前必须匹配 */
    taskAttempt?: number;
    /** 供应商受理状态未知时阻止直接重复确认，避免重复计费 */
    retryBlockedReason?: string;
    /** 已生成但尚未成功下载/保存的图片结果，重试时复用而不重新调用生图模型 */
    pendingResult?: {
      imageUrl: string;
      mime?: string;
      provider?: string;
      createdAt?: string;
    };
    /** 视频已提交但尚未完成时保留供应商任务 ID，重试继续查询原任务而不重复提交 */
    pendingVideoTaskId?: string;
    /** 用户明确指定的视频时长（秒），只在支持范围内；未指定时按默认 10 秒 */
    duration?: number;
  };
}

export interface ChatMediaTaskPayload {
  type: 'image' | 'video';
  confirmationId: string;
  prompt: string;
  ratio: string;
  providerTaskId?: string;
  /** 任务首次开始时持久化的开始/截止时间，恢复执行时继承 */
  startedAt?: string;
  deadlineAt?: string;
  /** 图片供应商已返回的结果地址，用于下载/存储阶段恢复，避免重新生图 */
  providerImageUrl?: string;
  providerImageMime?: string;
  imageSubmitState?: 'submitting' | 'submitted' | 'unknown';
  /** 视频提交状态：提交中/已提交/未知，未知时禁止自动重复提交 */
  videoSubmitState?: 'submitting' | 'submitted' | 'unknown';
  /** 参考图媒体名（按顺序）；执行时换成签名直链 */
  referenceNames?: string[];
  /** 单张参考图兼容字段 */
  referenceName?: string;
  /** 本次创作至少需要的参考图数量 */
  requiredReferenceCount?: number;
  /** 本次生成使用的参考图模式 */
  referenceMode?: 'none' | 'single' | 'multi';
  /** 媒体操作类型 */
  operation?: 'none' | 'generate' | 'fuse' | 'edit' | 'compose';
  /** 参考图用途（按序号），用于日志与重试时保持顺序语义 */
  referenceRoles?: Array<{ index: number; role: string }>;
  /** 用户明确指定的视频时长（秒），已在确认单阶段校验过支持范围 */
  duration?: number;
}

export interface MaterialFile {
  name: string;
  type: string;
  size: number;
  status: string;
}

export interface MaterialSource {
  id: string;
  name: string;
  storedAs: string;
  size: number;
  mime: string;
  files: MaterialFile[];
  documentStore?: string;
  documentCount?: number;
  truncated?: boolean;
  addedAt: string;
}

export interface IngestionState {
  status: 'uploading' | 'parsing' | 'ready' | 'failed';
  progress: number;
  message: string;
  startedAt?: string;
  fileCount?: number;
  parsedCount?: number;
  completedAt?: string;
}

export interface Clip {
  id: string;
  title: string;
  duration: number;
  visual?: string;
  prompt?: string;
  imagePrompt?: string;
  videoPrompt?: string;
  transitionIn?: string;
  transitionOut?: string;
  dialogue?: string;
  evidence?: string;
  state?: string;
  image?: string | null;
  video?: string | null;
  taskId?: string | null;
  error?: string | null;
  /** 单分镜参考图历史版本（旧项目缺省按当前 image 兜底） */
  imageVersions?: ClipMediaVersion[];
  /** 单分镜视频片段历史版本（旧项目缺省按当前 video 兜底） */
  videoVersions?: ClipMediaVersion[];
}

export interface StrategyEvidence {
  claim: string;
  source: string;
  quote: string;
  referenceId?: string;
  evidenceId?: string;
  materialId?: string;
  materialVersion?: string;
  positionLabel?: string;
}

export interface StrategyOption {
  id: string;
  name: string;
  tagline: string;
  audience?: string;
  insight: string;
  objective: string;
  coreMessage: string;
  structure: string[];
  facts: string[];
  boundaries: string[];
  evidence: StrategyEvidence[];
  bestFor: string;
  /** 本方案主要回应的 STEP 00 核心信息点。 */
  coreMessageRefs?: string[];
  /** 本方案主要回应的患者关注问题。 */
  patientQuestions?: string[];
  /** 本方案引用到的 STEP 00 参考资料 ID。 */
  referenceIds?: string[];
  /** 本方案主要回答的已选患者问题 ID。 */
  answeredQuestionIds?: string[];
  /** 核心信息点与当前策略表达的对应关系（覆盖数由系统按实际对应计算）。 */
  coreMessageCoverage?: StrategyCoreMessageCoverage[];
  /** 本方案实际引用的已核验证据 ID。 */
  evidenceIds?: string[];
  patientQuestionFocus?: string;
  whyAnswer?: string;
  knowledgeGap?: string;
  storyScene?: string;
  prohibitedContent?: string[];
  takeaway?: string;
}

export interface StrategyPreparationSnapshot {
  coreInfo: PreparationCoreInfo;
  patientQuestions: Array<{
    id: string;
    text: string;
    geoQuestionId?: string;
    productId?: string;
    productName?: string;
    category?: string;
    source?: 'geo' | 'manual' | 'ai' | 'system';
    sourceUpdatedAt?: string;
    selectedAt?: string;
    selectedBy?: string;
  }>;
  references: Array<{
    id: string;
    title: string;
    kind: string;
    licenseStatus?: string;
  }>;
  confirmedAt?: string;
  preparationVersion?: number;
  assessment?: StrategyAssessmentInput;
}

export interface StrategyPlan {
  id?: string;
  options: StrategyOption[];
  recommendedId: string;
  recommendedStyle?: '写实短剧' | '卡通剧情' | '长叙事';
  recommendedStyleReason?: string;
  sourceSummary: string;
  gaps: string[];
  generatedAt: string;
  editedAt?: string;
  /** 生成时已确认的 STEP 00 快照，用于界面追溯与下游继承。 */
  preparation?: StrategyPreparationSnapshot;
  /** 正式生成时实际传给策略模型的 STEP 00 结构化输入（不含未核实原始文本）。 */
  input?: StrategyGenerationInput;
  /** 创作准备更新后标记旧策略过期，需完成预审并重新生成策略。 */
  preparationOutdated?: boolean;
  /** 生成该策略时绑定的 STEP 00 准备版本。 */
  generatedWithPreparationVersion?: number;
}

export interface DialogueLine {
  speaker: string;
  line: string;
  emotion?: string;
}

export interface ScriptScene {
  id: string;
  title: string;
  duration: number;
  setting: string;
  purpose?: string;
  action: string;
  dialogue: DialogueLine[];
  narration?: string;
  visualNotes?: string;
  factRefs?: string[];
}

export interface ScriptPlan {
  title: string;
  logline: string;
  synopsis: string;
  style?: string;
  audienceTakeaway?: string;
  characterBible?: { id: string; name: string; role: string; profile: string; voice: string }[];
  scenes: ScriptScene[];
  medicalBoundaries: string[];
  verificationItems: string[];
  /** 与 verificationItems 等长：true 表示该待核实项已由创作者确认。 */
  verificationConfirmed?: boolean[];
  generatedAt: string;
  editedAt?: string;
}

export interface StoryboardShot {
  id: string;
  title: string;
  duration: number;
  scenePurpose: string;
  visual: string;
  imagePrompt: string;
  videoPrompt: string;
  dialogue: string;
  evidence: string;
  continuity?: string;
  transitionIn?: string;
  transitionOut?: string;
}

export interface StoryboardPlan {
  title: string;
  duration: number;
  shotDuration: number;
  shotCount: number;
  characterPrompt?: string;
  visualStyle?: string;
  continuityGuide?: string;
  shots: StoryboardShot[];
  generatedAt: string;
}

/** 字幕条目：时间均为成片时间线上的绝对秒 */
export interface CaptionCue {
  id: string;
  clipId: string;
  start: number;
  end: number;
  text: string;
}

/** 字幕样式：fontSize 以成片高度 1080 为基准；positionY 为距画面底部的百分比 */
export interface CaptionStyle {
  fontSize: number;
  color: string;
  outlineColor: string;
  outline: number;
  shadow: number;
  background: boolean;
  positionY: number;
  align: 'left' | 'center' | 'right';
  bold: boolean;
}

export interface EditGrade {
  brightness: number;
  contrast: number;
  saturation: number;
}

export interface EditItem {
  id: string;
  clipId: string;
  order: number;
  trimStart: number;
  trimEnd: number;
  volume: number;
  transition: string;
  transitionDuration: number;
  speed: number;
  grade: EditGrade | null;
  muted: boolean;
}

export interface EditPlan {
  version: number;
  captions: boolean;
  captionStyle: CaptionStyle;
  captionTrack: CaptionCue[];
  /** 字幕是否已经过 AI 优化（剪辑台据此决定是否自动优化一次） */
  captionOptimized?: boolean;
  /** 字幕来源：script=分镜对白文本，asr=片段原声语音识别结果 */
  captionSource?: 'script' | 'asr';
  aspect: '16:9' | '9:16';
  items: EditItem[];
  updatedAt: string;
}

export interface Artifact {
  url: string;
  subtitle: string | null;
  version: number;
  subtitleSource: string;
  editPlan: EditPlan | null;
  checks?: Record<string, boolean>;
  /** 成片时长（秒）：优先合成时写入，缺省时由 editPlan 推算并在出口注入，用于审核时间点校验。 */
  duration?: number | null;
}

export interface ReviewRecord {
  /** 审核决定唯一 ID；历史记录（早期未写入）由服务端按项目/版本/精确时间派生稳定 ID。 */
  id?: string;
  /** 同一次审核提交的幂等键，网络重试时复用；不同轮次各用新键。 */
  idempotencyKey?: string;
  decision: 'approved' | 'changes';
  note: string;
  reviewer: string;
  reviewerId?: string;
  timePoints?: string[];
  checks: { medical: boolean; wording: boolean; audiovisual: boolean; compliance: boolean };
  version: number;
  at: string;
  auto?: boolean;
  /** 本次退回时自动汇总的未解决批注 ID 清单。 */
  returnedAnnotationIds?: string[];
  /** 本次通过时已验收的批注数量。 */
  verifiedAnnotationCount?: number;
}

export interface ReviewQueueItem {
  id: string;
  title: string;
  /** 展示用标题（与 title 同值），前端统一走 getConversationDisplayTitle。 */
  displayTitle: string;
  ownerId: string | null;
  ownerName: string | null;
  assigneeId: string | null;
  status: string;
  phase: string;
  contentVersion: number;
  submittedVersion: number | null;
  artifact: { url: string; subtitle: string | null; version: number } | null;
  review: ReviewRecord | null;
  brief: string;
  hasScript: boolean;
  hasStoryboard: boolean;
  sourceCount: number;
  annotationCount?: number;
  pendingAnnotationCount?: number;
  updatedAt: string;
}

export interface ReviewRecordItem {
  /** 审核记录稳定唯一 ID（历史记录为派生 ID），前端列表 key 必须用它。 */
  id: string;
  /** 该作品内的审核轮次（按提交顺序，从 1 开始），用于区分同版本/同审核人的多轮记录。 */
  round: number;
  projectId: string;
  projectTitle: string;
  /** 展示用标题（与 projectTitle 同值），前端统一走 getConversationDisplayTitle。 */
  displayTitle: string;
  ownerId: string | null;
  ownerName: string | null;
  decision: string;
  reviewer: string;
  reviewerId: string | null;
  note: string;
  timePoints: string[];
  version: number;
  at: string;
  returnedAnnotationIds?: string[];
  verifiedAnnotationCount?: number;
}

export interface MyReviewItem {
  id: string;
  title: string;
  /** 展示用标题（与 title 同值），前端统一走 getConversationDisplayTitle。 */
  displayTitle: string;
  ownerId: string | null;
  ownerName: string | null;
  status: string;
  contentVersion: number;
  artifact: { url: string; subtitle: string | null; version: number } | null;
  review: ReviewRecord | null;
  assigneeId: string | null;
  updatedAt: string;
}

export interface TaskSnapshot {
  id: string;
  kind: string;
  regenerate: boolean;
  startedAt: string;
  /** 当前执行轮次（claim attempts），用于阻止旧执行者覆盖新任务。 */
  attempt?: number;
}

export interface AutoRunState {
  id: string;
  status: 'running' | 'done' | 'failed' | 'stopped';
  step: string;
  label: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  failedAt?: string;
  stoppedAt?: string;
  artifact?: string;
  error?: string;
}

export interface WorkshopProjectBody {
  id?: string;
  /** 归属人：仅在读取出口注入，不随 body 落库。 */
  ownerId?: string | null;
  ownerName?: string | null;
  /** 当前任务真实进度（0–100）：仅在读取出口注入，不随 body 落库。 */
  taskProgress?: number | null;
  /** 成片合成超时续跑次数：用于逐级降档，合成成功后清零。 */
  composeAttempts?: number;
  /** 断点续渲状态：已完成的分段地址，进程重启后据此跳过已渲分段。 */
  composeState?: ComposeState | null;
  /** 「停止生成」标记：clientMessageId → 请求时间，落库事务内据此丢弃回答。 */
  chatStops?: Record<string, number>;
  /** 主聊天/旁聊的结构化媒体会话状态：待澄清/最近一次创作请求与真实参考图，供纠正与指代恢复。 */
  chatMediaState?: import('./chat-media-context').ChatMediaConversationState;
  /** 剪辑台导出进度（0–100，合成真实比例）：仅当最新任务是运行中的 compose 时注入，不随 body 落库。 */
  exportProgress?: number | null;
  title: string;
  /** 用户手动改名标记：改名接口写入，展示层据此优先使用手动名称。 */
  titleManual?: boolean;
  /** 展示层派生标题（清洗 + 优先级回退）：仅在读取出口注入，不随 body 落库。 */
  displayTitle?: string;
  /** 摘要路径由 SQL 提供的轻量标题字段（完整 body 被裁剪后使用）。 */
  scriptTitle?: string | null;
  strategyNames?: Array<{ id?: string | null; name?: string | null }> | null;
  strategyRecommendedId?: string | null;
  chatMode: ChatMode;
  pinned: boolean;
  archived: boolean;
  style: string;
  audience: string;
  brief: string;
  materials: string;
  sources: MaterialSource[];
  ingestion: IngestionState | null;
  strategyPlan: StrategyPlan | null;
  scriptPlan: ScriptPlan | null;
  storyboardPlan: StoryboardPlan | null;
  editPlan: EditPlan | null;
  selectedStrategyId: string | null;
  ratio: string;
  duration: number;
  resolution: string;
  status: string;
  phase: string;
  clips: Clip[];
  characterPrompt: string;
  characterImage: string | null;
  events: ProjectEvent[];
  messages: ChatMessage[];
  review: ReviewRecord | null;
  reviews?: ReviewRecord[];
  /** 审片批注（跨版本保留，旧项目可为空）。 */
  reviewAnnotations?: ReviewAnnotation[];
  artifact: Artifact | null;
  contentVersion: number;
  createdAt: string;
  updatedAt: string;
  error: string | null;
  task: TaskSnapshot | null;
  /** 最近一次工作流任务的执行轮次，用于任务快照清空后仍能识别旧执行者。 */
  lastTaskAttempt?: number;
  raw: Record<string, string>;
  autoRun?: AutoRunState | null;
  versions?: Artifact[];
  productionRuns?: unknown[];
  chatMemory?: { summary: string; messageCount: number; updatedAt: string } | null;
  productionRequest?: { kind: string; clipId?: string | null; taskId?: string } | null;
  archiveSourceId?: string | null;
  generatedAt?: string;
  /** 医学合规前置自检：报告、提交时忽略的高风险记录与最近一次提交摘要。 */
  precheck?: PrecheckState;
  /** STEP 00 创作准备：核心信息、患者问题、参考资料、合规预审与确认状态。 */
  preparation?: PreparationState;
}

export interface ProjectCounts {
  clips: number;
  clipsDone: number;
  images: number;
  videos: number;
  messages: number;
  events: number;
}

export interface ProjectSummary {
  id: string;
  ownerId: string | null;
  ownerName: string | null;
  title: string;
  /** 展示用标题（优先级派生），前端列表优先用它。 */
  displayTitle: string;
  /** 摘要预投影的剧本标题，供前端搜索使用。 */
  scriptTitle?: string;
  /** 摘要预投影的策略主题列表，供前端搜索使用。 */
  strategyNames?: Array<{ id?: string | null; name?: string | null }> | null;
  chatMode: ChatMode;
  pinned: boolean;
  archived: boolean;
  archiveSourceId: string | null;
  style: string;
  ratio: string;
  duration: number;
  status: string;
  phase: string;
  createdAt: string;
  updatedAt: string;
  error: string | null;
  taskKind: string | null;
  contentVersion: number;
  counts: ProjectCounts;
  artifact: { url: string; version: number } | null;
  review: { decision: string; version: number; auto?: boolean } | null;
  ingestion: {
    status: string;
    progress: number;
    message: string;
    fileCount?: number;
    parsedCount?: number;
  } | null;
  brief: string;
  /** null=历史工作流无创作准备；false=STEP 00 未确认草稿；true=已确认 */
  prepConfirmed?: boolean | null;
  hasStrategy: boolean;
  selectedStrategyId: string | null;
  hasScript: boolean;
  hasStoryboard: boolean;
  hasEditPlan: boolean;
}

export interface ProviderSecretConfig {
  deepseek: { apiKey: string; baseUrl: string; model: string };
  ark: {
    imageApiKey: string;
    videoApiKey: string;
    visionApiKey: string;
    baseUrl: string;
    imageModel: string;
    videoModel: string;
    visionModel: string;
  };
}

export interface WorkshopSettings {
  mode: { auto: boolean };
  deepseek: { model: string; baseUrl: string; configured: boolean; apiKey: string };
  ark: {
    baseUrl: string;
    imageModel: string;
    videoModel: string;
    visionModel: string;
    imageConfigured: boolean;
    videoConfigured: boolean;
    visionConfigured: boolean;
    configured: boolean;
    imageApiKey: string;
    videoApiKey: string;
  };
  agents: Record<string, unknown>;
}

export interface FfmpegEngineInfo {
  available: boolean;
  binary: string | null;
  source: 'env' | 'system' | 'bundled' | 'probing' | 'none';
  libass: boolean;
  fontconfig: boolean;
  message: string;
}

export interface WorkshopRuntime {
  dshVersion: string;
  node: string;
  ffmpeg: boolean;
  compose: FfmpegEngineInfo;
  directDeepSeek: boolean;
  compatibility: unknown;
  db: unknown;
  providerMode: 'mock' | 'live';
}

export interface BootstrapResponse {
  projects: ProjectSummary[];
  settings: WorkshopSettings;
  runtime: WorkshopRuntime;
}

export type LibraryAssetType = 'image' | 'video' | 'reference';

export interface LibraryItem {
  id: string;
  type: LibraryAssetType;
  url: string;
  /** 资源库稳定原始地址（/api/media/...），用于下载原文件与引用复用，不随签名地址过期。 */
  stableUrl?: string;
  poster?: string | null;
  title: string;
  projectId: string;
  projectTitle: string;
  ownerId: string | null;
  ownerName: string | null;
  source: string;
  /** 卡片封面左下角的资产子类型角标，如 人物参考图 / 分镜参考图 / 成片片段。 */
  subtype?: string;
  createdAt: string;
  duration?: number | null;
  prompt?: string | null;
  mime?: string | null;
  fileName?: string | null;
  ratio?: string | null;
  resolution?: string | null;
  deletable?: boolean;
}

export interface LibraryFacets {
  projects: Array<{ id: string; title: string }>;
  authors: Array<{ id: string; name: string }>;
}

export interface LibraryCollection {
  id: string;
  title: string;
  kind?: string;
  ownerId?: string | null;
  ownerName?: string | null;
  createdAt?: string;
  /** 合集内匹配素材总数（分页响应时 items 可能只包含当前页） */
  total?: number;
  items: LibraryItem[];
}

export interface LibraryPageInfo {
  limit: number;
  nextCursor: string | null;
  hasMore: boolean;
  total: number;
}

export interface LibraryCatalog {
  items: LibraryItem[];
  collections: LibraryCollection[];
  counts: {
    all?: number;
    images: number;
    videos: number;
    references?: number;
    conversations: number;
    finishedFilms?: number;
  };
  facets?: LibraryFacets;
  pageInfo?: LibraryPageInfo;
}

export interface ProjectProgress {
  id: string;
  status: string;
  phase: string;
  taskKind: string | null;
  taskStatus: string | null;
  taskProgress: number | null;
  exportProgress: number | null;
  updatedAt: string;
}

export interface LibraryReuseSlot {
  key: string;
  kind: 'character' | 'shot';
  clipId?: string;
  label: string;
  hint?: string;
}

export interface LibraryReuseTarget {
  projectId: string;
  title: string;
  displayTitle?: string;
  updatedAt?: string;
  slots: LibraryReuseSlot[];
}

export interface LibraryReuseResult {
  ok: true;
  targetProjectId: string;
  targetTitle: string;
  slotLabel: string;
  url: string;
  message: string;
}

export interface ActiveTaskRow {
  id: string;
  projectId: string;
  ownerId: string | null;
  kind: string;
  status: string;
  phase: string | null;
  progress: number;
  payload: unknown;
  error: string | null;
  leaseUntil: Date | null;
  heartbeatAt: Date | null;
  attempts: number;
  createdAt: Date;
}

export interface MediaRecord {
  projectId: string;
  name: string;
  mime: string;
  size: number;
  bucketId: string | null;
  filePath: string;
  downloadUrl: string | null;
}

/** 断点续渲的一份分段成品：已转码、已烧字幕，可直接 concat 直拼。 */
export interface ComposeSegment {
  index: number;
  bucketId: string | null;
  filePath: string;
  /** 该段在成片里的时长（秒），用于拼接前校验。 */
  span: number;
}

/**
 * 合成断点：每渲完一个分段就落库，进程被回收后从下一个分段继续，
 * 已渲完的分段不再重算，避免 0.5C 容器上每次从头编码。
 */
export interface ComposeState {
  /** 合成时的内容版本；素材更新后旧分片全部失效。 */
  version: number;
  /** 时间线指纹（剪辑项 + 字幕 + 画幅），时间线一改旧分片就不能再用。 */
  fingerprint: string;
  segments: ComposeSegment[];
  updatedAt: string;
}

export type AccessReportSource = 'miaoda' | 'app';

export interface AccessReportDay {
  date: string;
  pageViews: number;
  activeUsers: number;
  newUsers: number;
  desktopViews: number;
  mobileViews: number;
  source: AccessReportSource;
  isFinal: boolean;
  hasData: boolean;
  isToday: boolean;
}

export interface AccessReportVisitor {
  userId: string;
  name: string;
  role: string;
  roleLabel: string;
  lastSeenAt: string;
}

export interface AccessReportSummary {
  todayPageViews: number;
  todayActiveUsers: number;
  todayNewUsers: number;
  rangePageViews: number;
  rangeNewUsers: number;
  rangeDesktopViews: number;
  rangeMobileViews: number;
  averageDailyPageViews: number;
  averageDailyActiveUsers: number;
  totalAccounts: number;
}

export interface AccessReport {
  generatedAt: string;
  today: string;
  timezone: string;
  days: AccessReportDay[];
  summary: AccessReportSummary;
  lastRollupAt: string | null;
  latestDataDate: string | null;
  recentVisitors: AccessReportVisitor[];
  dataNote: string;
}
