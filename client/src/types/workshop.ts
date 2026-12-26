import type { PrecheckState } from "@shared/compliance-precheck";
import type { PreparationCoreInfo, PreparationState } from "@shared/preparation";
import type { ReviewAnnotation } from "@shared/review-annotations";
import type { ClipMediaVersion } from "@shared/clip-versions";
import type {
  StrategyAssessmentInput,
  StrategyCoreMessageCoverage,
  StrategyGenerationInput,
} from "@shared/strategy-input";

export type ChatMode = "main" | "side" | "aside";

export type MessageMode = "chat" | "image" | "video" | "document" | "workflow";

export type AssetTab = "content" | "clips" | "edit";

export type RawTab = "strategy" | "story" | "script" | "storyboard" | "images" | "videos" | "compose";

export interface ArtifactTarget {
  tab: AssetTab;
  rawTab?: RawTab;
  title: string;
}

export interface ToastAction {
  label: string;
  run: () => void;
}

export type Perform = <T>(task: () => Promise<T>, silent?: boolean) => Promise<T | undefined>;

export type Notify = (
  message: string,
  kind?: "success" | "error",
  action?: ToastAction | null,
) => void;

export interface MessageAsset {
  type: "image" | "video" | "document";
  url: string;
  name?: string;
  legacy?: boolean;
}

export interface GenerationConfirmation {
  id: string;
  status: "pending" | "cancelled" | "generating" | "confirmed";
  prompt: string;
  type: "image" | "video";
  ratio: string;
  taskId?: string;
  referenceNames?: string[];
  referenceName?: string;
  referenceImages?: Array<{ name: string; url: string; index: number; role?: string }>;
  referenceMode?: "none" | "single" | "multi";
  requiredReferenceCount?: number;
  operation?: "none" | "generate" | "fuse" | "edit" | "compose";
  taskAttempt?: number;
  retryBlockedReason?: string;
  pendingResult?: { imageUrl: string; mime?: string; provider?: string; createdAt?: string };
  pendingVideoTaskId?: string;
  duration?: number;
}

export interface ChatMessageAttachment {
  sourceId?: string;
  name: string;
  mime: string;
  size?: number;
  kind: "image" | "video" | "document";
  url?: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  at?: string;
  mode?: MessageMode;
  clientMessageId?: string;
  pending?: boolean;
  brief?: boolean;
  asset?: MessageAsset;
  attachments?: ChatMessageAttachment[];
  deletedAsset?: { type: string; legacy: boolean };
  workflowEntry?: { workflowId: string; title: string; brief: string };
  generationConfirmation?: GenerationConfirmation;
}

export interface Clip {
  id: string;
  title?: string;
  visual?: string;
  dialogue?: string;
  prompt?: string;
  imagePrompt?: string;
  videoPrompt?: string;
  evidence?: string;
  taskId?: string;
  duration?: number;
  state?: string;
  error?: string | null;
  image?: string;
  video?: string;
  imageVersions?: ClipMediaVersion[];
  videoVersions?: ClipMediaVersion[];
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
  id?: string;
  clipId: string;
  order?: number;
  trimStart: number;
  trimEnd: number;
  volume?: number;
  transition?: string;
  transitionDuration?: number;
  speed?: number;
  grade?: EditGrade | null;
  muted?: boolean;
}

export interface EditPlan {
  captions: boolean;
  captionTrack?: CaptionCue[];
  captionStyle?: CaptionStyle;
  /** 字幕是否已经过 AI 优化（剪辑台据此决定是否自动优化一次） */
  captionOptimized?: boolean;
  /** 字幕来源：script=分镜对白文本，asr=片段原声语音识别结果 */
  captionSource?: 'script' | 'asr';
  aspect?: '16:9' | '9:16';
  updatedAt?: string;
  items: EditItem[];
}

export interface ProjectArtifact {
  version: number | string;
  url: string;
  subtitle?: string;
  /** 送审成片时长（秒），服务端出口注入；无法确认时为 null。 */
  duration?: number | null;
}

export interface ProjectReview {
  decision: string;
  reviewer?: string;
  note?: string;
  at?: string;
  timePoints?: string[];
  checks?: Record<string, boolean>;
  auto?: boolean;
  version?: number | string;
  returnedAnnotationIds?: string[];
  verifiedAnnotationCount?: number;
}

export interface Ingestion {
  status: string;
  message?: string;
  progress: number;
}

export interface ProjectSource {
  id: string;
  name: string;
  files?: unknown[];
}

export interface AutoRun {
  status: string;
  label?: string;
  error?: string;
}

export interface ProjectEvent {
  id?: string;
  kind?: string;
  message?: string;
  at?: string;
}

export interface StrategyEvidence {
  source?: string;
  claim?: string;
  quote?: string;
  referenceId?: string;
  evidenceId?: string;
  materialId?: string;
  materialVersion?: string;
  positionLabel?: string;
}

export interface StrategyOption {
  id: string;
  name: string;
  tagline?: string;
  coreMessage?: string;
  objective?: string;
  bestFor?: string;
  insight?: string;
  audience?: string;
  structure?: string[];
  facts?: string[];
  boundaries?: string[];
  evidence?: StrategyEvidence[];
  coreMessageRefs?: string[];
  patientQuestions?: string[];
  referenceIds?: string[];
  answeredQuestionIds?: string[];
  coreMessageCoverage?: StrategyCoreMessageCoverage[];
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
    source?: "geo" | "manual" | "ai" | "system";
    sourceUpdatedAt?: string;
    selectedAt?: string;
    selectedBy?: string;
  }>;
  references: Array<{ id: string; title: string; kind: string; licenseStatus?: string }>;
  confirmedAt?: string;
  preparationVersion?: number;
  assessment?: StrategyAssessmentInput;
}

export interface StrategyPlan {
  selectedId?: string;
  recommendedId?: string;
  recommendedStyle?: '写实短剧' | '卡通剧情' | '长叙事';
  recommendedStyleReason?: string;
  sourceSummary?: string;
  gaps?: string[];
  options: StrategyOption[];
  preparation?: StrategyPreparationSnapshot;
  input?: StrategyGenerationInput;
  preparationOutdated?: boolean;
  generatedWithPreparationVersion?: number;
}

export interface DialogueLine {
  speaker: string;
  line: string;
  emotion?: string;
}

export interface ScriptScene {
  id?: string;
  title: string;
  setting?: string;
  action?: string;
  narration?: string;
  duration?: number;
  dialogue?: DialogueLine[];
  factRefs?: string[];
}

export interface CharacterBibleItem {
  id?: string;
  name: string;
  role?: string;
  profile?: string;
  voice?: string;
}

export interface ScriptPlan {
  style?: string;
  title?: string;
  logline?: string;
  synopsis?: string;
  totalDuration?: number;
  shotDuration?: number;
  scenes: ScriptScene[];
  characterBible?: CharacterBibleItem[];
  verificationItems?: string[];
  medicalBoundaries?: string[];
  /** 与 verificationItems 等长：true 表示该待核实项已确认。 */
  verificationConfirmed?: boolean[];
}

export interface StoryboardShot {
  id?: string;
  title?: string;
  visual?: string;
  imagePrompt?: string;
  videoPrompt?: string;
  dialogue?: string | DialogueLine[];
  evidence?: string;
  scenePurpose?: string;
  transitionIn?: string;
  transitionOut?: string;
}

export interface StoryboardPlan {
  title?: string;
  duration?: number;
  shotCount?: number;
  shotDuration?: number;
  visualStyle?: string;
  characterPrompt?: string;
  continuityGuide?: string;
  shots: StoryboardShot[];
}

export interface ProjectRaw extends Record<string, string | undefined> {
  strategy?: string;
  story?: string;
  script?: string;
  storyboard?: string;
  images?: string;
  videos?: string;
  compose?: string;
}

export interface ProjectCounts {
  clips?: number;
  clipsDone?: number;
  messages?: number;
  images?: number;
  videos?: number;
  conversations?: number;
}

export interface Project {
  id: string | null;
  ownerId?: string | null;
  ownerName?: string | null;
  title?: string;
  /** 展示用标题（后端按优先级派生），列表与详情优先用它。 */
  displayTitle?: string;
  /** 用户是否手动改过名称。 */
  titleManual?: boolean;
  brief?: string;
  style?: string;
  ratio?: string;
  duration?: number;
  status?: string;
  phase?: string;
  taskKind?: string;
  taskProgress?: number | null;
  exportProgress?: number | null;
  error?: string | null;
  audience?: string;
  chatMode?: ChatMode | string;
  archiveSourceId?: string | null;
  createdAt?: string;
  updatedAt?: string;
  archived?: boolean;
  pinned?: boolean;
  contentVersion?: number | string;
  characterImage?: string;
  materials?: string | unknown[];
  selectedStrategyId?: string;
  messages?: ChatMessage[];
  clips?: Clip[];
  artifact?: ProjectArtifact | null;
  /** 历史归档成片（含各自审核记录）：用于追溯已获批版本。 */
  versions?: ProjectArtifact[];
  review?: ProjectReview | null;
  ingestion?: Ingestion | null;
  sources?: ProjectSource[];
  /** STEP 00 创作准备（旧项目缺省）。 */
  preparation?: PreparationState | null;
  autoRun?: AutoRun | null;
  events?: ProjectEvent[];
  raw?: ProjectRaw;
  counts?: ProjectCounts;
  editPlan?: EditPlan | null;
  strategyPlan?: StrategyPlan | null;
  scriptPlan?: ScriptPlan | null;
  storyboardPlan?: StoryboardPlan | null;
  /** 提交前医学合规自检报告与高风险忽略记录。 */
  precheck?: PrecheckState;
  /** 审片批注（跨版本保留，旧项目可为空）。 */
  reviewAnnotations?: ReviewAnnotation[];
}

export interface NewConversationForm {
  title: string;
  brief: string;
  materials: string;
  style: string;
  ratio: string;
  chatMode: ChatMode;
  files?: File[];
}

export interface ProjectSummary {
  id: string;
  ownerId?: string | null;
  ownerName?: string | null;
  title: string;
  /** 展示用标题（后端按优先级派生），列表优先用它。 */
  displayTitle?: string;
  /** 摘要预投影的剧本标题，供搜索使用。 */
  scriptTitle?: string;
  /** 会话简介，供搜索面板摘要与标题过滤使用。 */
  brief?: string;
  /** null/缺失=历史工作流无 STEP 00；false=未确认创作准备草稿；true=已确认 */
  prepConfirmed?: boolean | null;
  /** 摘要预投影的策略主题列表，供搜索使用。 */
  strategyNames?: Array<{ id?: string | null; name?: string | null }> | null;
  updatedAt?: string;
  createdAt?: string;
  pinned?: boolean;
  archived?: boolean;
  chatMode?: ChatMode | string;
  status?: string;
  phase?: string;
  taskKind?: string;
  artifact?: ProjectArtifact | null;
  review?: ProjectReview | null;
  contentVersion?: number | string;
  counts?: ProjectCounts;
  clips?: Clip[];
}

export interface DeepseekSettings {
  configured: boolean;
  apiKey?: string;
  model?: string;
  baseUrl?: string;
}

export interface ArkSettings {
  configured?: boolean;
  imageConfigured: boolean;
  videoConfigured: boolean;
  visionConfigured?: boolean;
  imageApiKey?: string;
  videoApiKey?: string;
  baseUrl?: string;
  imageModel?: string;
  videoModel?: string;
  visionModel?: string;
}

export interface WorkshopSettings {
  mode?: { auto: boolean };
  deepseek: DeepseekSettings;
  ark: ArkSettings;
  agents?: Record<string, unknown>;
}

export interface ComposeEngineInfo {
  available: boolean;
  binary: string | null;
  source: "env" | "system" | "bundled" | "none";
  libass: boolean;
  fontconfig: boolean;
  message: string;
}

export interface WorkshopRuntime {
  node?: string;
  ffmpeg?: boolean;
  compose?: ComposeEngineInfo;
  compatibility?: unknown;
  dshVersion?: string;
}

export interface WorkshopBootstrap {
  projects: ProjectSummary[];
  settings: WorkshopSettings;
  runtime: WorkshopRuntime;
  account: Account;
}

export type LibraryAssetType = "image" | "video" | "reference";

export interface LibraryItem {
  id: string;
  type: LibraryAssetType;
  url: string;
  /** 资源库稳定原始地址（/api/media/...），用于下载原文件与引用复用。 */
  stableUrl?: string;
  title: string;
  poster?: string | null;
  source?: string;
  subtype?: string;
  projectId?: string;
  projectTitle?: string;
  ownerId?: string | null;
  ownerName?: string | null;
  prompt?: string | null;
  createdAt?: string;
  duration?: number | null;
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
  kind: "character" | "shot";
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

export type AccountRole = "visitor" | "user" | "reviewer" | "developer";

export type AccountStatus = "active" | "disabled";

/** 账号与角色由服务端下发，前端只读；不得自行判定角色或落地到本地存储。 */
export interface Account {
  userId: string;
  role: AccountRole;
  status: AccountStatus;
  displayName: string;
}

export type ReviewDecision = "approved" | "changes";

/** 审核决定请求体：审核人由服务端按当前账号记录，前端不发送 reviewer。 */
export interface ReviewForm {
  decision: ReviewDecision;
  note: string;
  checks: Record<string, boolean>;
  timePoints: string[];
}

export interface ReviewArtifact {
  url: string;
  subtitle?: string | null;
  version: number | string;
  duration?: number | null;
}

export interface ReviewQueueItem {
  id: string;
  title: string;
  /** 展示用标题（与 title 同值），统一走 getConversationDisplayTitle。 */
  displayTitle?: string;
  ownerId: string | null;
  ownerName: string | null;
  assigneeId: string | null;
  status: string;
  phase: string;
  contentVersion: number | string;
  submittedVersion: number | null;
  artifact: ReviewArtifact | null;
  review: ProjectReview | null;
  brief: string;
  hasScript: boolean;
  hasStoryboard: boolean;
  sourceCount: number;
  annotationCount?: number;
  pendingAnnotationCount?: number;
  updatedAt: string;
}

export interface ReviewRecordItem {
  /** 审核记录稳定唯一 ID（服务端下发），列表 key 必须用它。 */
  id: string;
  /** 该作品内的审核轮次（从 1 开始）。 */
  round: number;
  projectId: string;
  projectTitle: string;
  /** 展示用标题（与 projectTitle 同值），统一走 getConversationDisplayTitle。 */
  displayTitle?: string;
  ownerId: string | null;
  ownerName: string | null;
  decision: string;
  reviewer: string;
  reviewerId: string | null;
  note: string;
  timePoints: string[];
  version: number | string;
  at: string;
  returnedAnnotationIds?: string[];
  verifiedAnnotationCount?: number;
}

export interface MyReviewItem {
  id: string;
  title: string;
  /** 展示用标题（与 title 同值），统一走 getConversationDisplayTitle。 */
  displayTitle?: string;
  ownerId: string | null;
  ownerName: string | null;
  status: string;
  contentVersion: number | string;
  artifact: ReviewArtifact | null;
  review: ProjectReview | null;
  assigneeId: string | null;
  updatedAt: string;
}

export interface AdminProjectRow {
  id: string;
  title: string;
  ownerId: string | null;
  ownerName: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  status: string;
  phase: string;
  chatMode?: string;
  contentVersion: number | string;
  taskKind: string | null;
  hasArtifact: boolean;
  reviewDecision: string | null;
  updatedAt: string;
}

export interface AdminTaskRow {
  id: string;
  projectId: string;
  ownerId: string | null;
  ownerName: string | null;
  kind: string;
  status: string;
  phase: string;
  progress: number;
  error: string | null;
  attempts: number;
  createdAt: string;
}

export interface AdminOverview {
  projects: AdminProjectRow[];
  tasks: AdminTaskRow[];
}

export interface AdminAccount extends Account {
  roleLabel: string;
  lastSeenAt: string | null;
}

export interface AddMembersResult {
  added: number;
  skipped: number;
}

export interface AuditLogEntry {
  id: string;
  actor: string;
  actorName?: string;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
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
