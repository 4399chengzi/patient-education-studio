import {
  GEO_CONNECTION_STATES,
  type GeoConnectionState,
  type GeoConnectionStatus,
} from './geo';
import {
  normalizeProductIdentity,
  type PreparationProductIdentity,
} from './product-identity';
import {
  normalizePatientInsightResult,
  type PatientInsightResult,
} from './patient-insight';
import {
  MATERIAL_COMPLIANCE_POLICY_VERSION,
  isMaterialComplianceStatus,
  materialComplianceMetrics,
  normalizeMaterialComplianceAssessment,
  normalizeMaterialPrecheckJob,
  normalizeMaterialReviewTasks,
  unresolvedMaterialComplianceIssues,
  withDerivedAudienceRestrictionIssues,
  type MaterialComplianceAssessment,
  type MaterialComplianceStatus,
  type MaterialPrecheckJob,
  type MaterialReviewTask,
} from './material-compliance';
import {
  REFERENCE_COMPLIANCE_SPEC_VERSION,
  defaultSourceTypeForKind,
  defaultVerificationForSourceType,
  evaluateInternalMaterialUsage,
  isInternalMaterialReviewStatus,
  isInternalMaterialUsageScope,
  isReferenceSourceType,
  isReferenceVerificationStatus,
  type InternalMaterialReviewStatus,
  type InternalMaterialUsageScope,
  type MedicalClaimFlag,
  type ReferenceComplianceConfirmation,
  type ReferenceSourceType,
  type ReferenceSourceVerification,
  type ReferenceVerificationStatus,
} from './reference-governance';

export * from './reference-governance';
export * from './material-compliance';

export const PREPARATION_QUESTION_LIMIT = 300;
export const PREPARATION_SELECTED_QUESTION_LIMIT = 3;

export const PREPARATION_REFERENCE_KINDS = [
  'public',
  'internal',
  'uploaded',
  'text',
  'knowledge-base',
] as const;
export type PreparationReferenceKind = (typeof PREPARATION_REFERENCE_KINDS)[number];
export const REFERENCE_KIND_LABELS: Record<PreparationReferenceKind, string> = {
  public: '公开文章',
  internal: '内部资料',
  uploaded: '上传资料',
  text: '文字输入',
  'knowledge-base': '产品知识库',
};

export const PREPARATION_LICENSE_STATUSES = [
  'authorized',
  'pending',
  'restricted',
  'expired',
  'unknown',
] as const;
export type PreparationLicenseStatus = (typeof PREPARATION_LICENSE_STATUSES)[number];
export const LICENSE_STATUS_LABELS: Record<PreparationLicenseStatus, string> = {
  authorized: '已授权',
  pending: '待授权',
  restricted: '限制使用',
  expired: '已过期',
  unknown: '未确认授权',
};

export const PREPARATION_FINDING_LEVELS = ['high', 'medium', 'low'] as const;
export type PreparationFindingLevel = (typeof PREPARATION_FINDING_LEVELS)[number];
export const FINDING_LEVEL_LABELS: Record<PreparationFindingLevel, string> = {
  high: '阻断',
  medium: '提醒',
  low: '提示',
};

export const PREPARATION_FINDING_CATEGORIES = [
  'source',
  'evidence',
  'compliance',
  'authorization',
  'privacy',
  'core',
  'system',
] as const;
export type PreparationFindingCategory = (typeof PREPARATION_FINDING_CATEGORIES)[number];
export const FINDING_CATEGORY_LABELS: Record<PreparationFindingCategory, string> = {
  source: '来源核验',
  evidence: '医学依据',
  compliance: '合规表达',
  authorization: '授权边界',
  privacy: '隐私与敏感信息',
  core: '核心信息点覆盖',
  system: '审核异常',
};

export const PRECHECK_STATUSES = ['pending', 'passed', 'warning', 'blocked'] as const;
export type ReferencePrecheckStatus = (typeof PRECHECK_STATUSES)[number];
export const PRECHECK_STATUS_LABELS: Record<ReferencePrecheckStatus, string> = {
  pending: '待预审',
  passed: '已通过',
  warning: '有提醒',
  blocked: '需处理',
};

export const PREPARATION_QUESTION_SOURCES = ['geo', 'manual', 'ai', 'system'] as const;
export type PreparationQuestionSource = (typeof PREPARATION_QUESTION_SOURCES)[number];
export const QUESTION_SOURCE_LABELS: Record<PreparationQuestionSource, string> = {
  geo: 'GEO问题库',
  manual: '自定义',
  ai: 'AI建议',
  system: '系统归纳',
};

export const PREPARATION_WIZARD_STEPS = [1, 2, 3] as const;
export type PreparationWizardStep = (typeof PREPARATION_WIZARD_STEPS)[number];

export const PREPARATION_FIELD_SOURCES = [
  'user',
  'ai',
  'geo',
  'material',
  'system_default',
] as const;
export type PreparationFieldSource = (typeof PREPARATION_FIELD_SOURCES)[number];
export const PREPARATION_FIELD_SOURCE_LABELS: Record<PreparationFieldSource, string> = {
  user: '用户填写',
  ai: 'AI提取',
  geo: 'GEO',
  material: '资料提取',
  system_default: '系统默认',
};

export interface PreparationFieldInsight {
  source: PreparationFieldSource;
  confidence: number;
  requiresConfirmation: boolean;
  userEdited: boolean;
}

export const INTERNAL_MATERIAL_CATEGORIES = [
  '产品资料',
  '医学指南',
  '患教手册',
  '合规话术',
  '患者故事',
  '其他',
] as const;

export const PREPARATION_CREATION_TYPES = ['product', 'disease'] as const;
export type PreparationCreationType = (typeof PREPARATION_CREATION_TYPES)[number];
export const CREATION_TYPE_LABELS: Record<PreparationCreationType, string> = {
  product: '产品相关患教',
  disease: '通用疾病科普',
};

export const CORE_MESSAGE_PRIORITIES = ['must', 'key', 'suggest'] as const;
export type PreparationMessagePriority = (typeof CORE_MESSAGE_PRIORITIES)[number];
export const CORE_MESSAGE_PRIORITY_LABELS: Record<PreparationMessagePriority, string> = {
  must: '必须传递',
  key: '重点传递',
  suggest: '建议传递',
};
export const CORE_MESSAGE_MAX_CHARS = 300;
export const CORE_MESSAGE_SUGGESTED_MAX = 5;

export const TARGET_AUDIENCE_OPTIONS = [
  '普通公众',
  '青年人群',
  '中老年人群',
  '初诊患者',
  '长期疾病管理患者',
  '患者家属',
  '特定疾病患者',
] as const;

export const EDUCATION_PURPOSE_OPTIONS = [
  '疾病认知',
  '症状识别',
  '认知误区澄清',
  '健康生活方式',
  '就医引导',
  '规范用药教育',
  '长期疾病管理',
  '治疗依从性教育',
  '其他',
] as const;

export const PROHIBITED_CONTENT_OPTIONS = [
  '不出现产品包装',
  '不出现具体品牌名称',
  '不涉及未经批准的产品信息',
  '不进行疗效比较',
  '不出现真实患者个人信息',
  '不提供个体化诊疗建议',
] as const;

export const ENTERPRISE_MANDATORY_PROHIBITIONS = [
  '不出现真实患者个人信息',
  '不提供个体化诊疗建议',
  '不承诺根治或替代医生诊疗',
  '不涉及未经批准的产品信息',
] as const;

export const DELIVERY_CHANNEL_OPTIONS = [
  '企业微信',
  '医院候诊屏',
  '线下患教活动',
  '微信公众号',
  '短视频平台',
  '医生患者沟通',
  '企业内部培训',
  '其他',
] as const;

export const PATIENT_EDUCATION_STATUSES = [
  'empty',
  'draft',
  'suggested',
  'needs_confirmation',
  'not_allowed',
  'confirmed',
] as const;
export type PatientEducationStatus = (typeof PATIENT_EDUCATION_STATUSES)[number];
export const PATIENT_EDUCATION_STATUS_LABELS: Record<PatientEducationStatus, string> = {
  empty: '未填写',
  draft: '待确认',
  suggested: 'AI 建议表达',
  needs_confirmation: '待确认',
  not_allowed: '不允许使用',
  confirmed: '已确认',
};

export const CORE_FIELD_KEYS = [
  'creationType',
  'productName',
  'diseaseArea',
  'targetAudiences',
  'targetAudienceDetail',
  'educationPurposes',
  'educationPurposeOther',
  'coreMessagePoints',
  'patientAction',
  'internalCommunicationGoal',
  'patientEducationMessage',
  'prohibitedContents',
  'channels',
  'channelOther',
  'applicableScenarios',
] as const;
export type PreparationFieldKey = (typeof CORE_FIELD_KEYS)[number];
export const CORE_FIELD_LABELS: Record<PreparationFieldKey, string> = {
  creationType: '创作类型',
  productName: '关联产品',
  diseaseArea: '疾病领域',
  targetAudiences: '目标人群',
  targetAudienceDetail: '目标人群特征',
  educationPurposes: '患教目的',
  educationPurposeOther: '其他患教目的',
  coreMessagePoints: '核心传播信息点',
  patientAction: '希望患者采取的行动',
  internalCommunicationGoal: '内部产品传播诉求',
  patientEducationMessage: '面向患者的患教表达',
  prohibitedContents: '禁止涉及内容',
  channels: '投放渠道',
  channelOther: '其他投放渠道',
  applicableScenarios: '适用场景',
};

export interface PreparationFieldMeta {
  aiFields: PreparationFieldKey[];
  manualFields: PreparationFieldKey[];
  details?: Partial<Record<PreparationFieldKey, PreparationFieldInsight>>;
}

export interface PreparationCoreMessagePoint {
  id: string;
  content: string;
  priority: PreparationMessagePriority;
  referenceIds: string[];
}

export interface PreparationCoreInfo {
  creationType: PreparationCreationType | '';
  productId: string;
  productName: string;
  diseaseArea: string;
  targetAudiences: string[];
  targetAudienceDetail: string;
  /** 兼容旧字段：由目标人群标签与特征描述派生。 */
  targetPatients: string;
  educationPurposes: string[];
  educationPurposeOther: string;
  /** 兼容旧字段：由患教目的标签与补充说明派生。 */
  educationPurpose: string;
  coreMessagePoints: PreparationCoreMessagePoint[];
  /** 兼容旧字段：由核心传播信息点内容派生。 */
  coreMessages: string[];
  patientAction: string;
  internalCommunicationGoal: string;
  patientEducationMessage: string;
  patientEducationStatus: PatientEducationStatus;
  patientEducationNote: string;
  prohibitedContents: string[];
  mandatoryProhibitions: string[];
  /** 兼容旧字段：企业强制限制 + 禁止涉及内容。 */
  medicalBoundaries: string[];
  channels: string[];
  channelOther: string;
  applicableScenarios: string[];
}

export interface PreparationProduct {
  id: string;
  name: string;
  diseaseArea: string;
  identifier?: string;
  brandName?: string;
  /** 同一产品的其它叫法（品牌名 / 通用名 / 活性成分名等），用于避免误报品牌冲突。 */
  aliases?: string[];
  source: 'geo' | 'master' | 'manual';
  sourceLabel?: string;
  geoProductId?: string;
  patientQuestions?: string[];
}

export interface PreparationProductStatus {
  connected: boolean;
  provider: string;
  message: string;
  sources: string[];
  env: { geoUrl: string; masterUrl: string; apiKey: string };
  geo?: GeoConnectionStatus;
}

export interface PreparationProductCatalog extends PreparationProductStatus {
  items: PreparationProduct[];
}

export interface PreparationExtractionConflict {
  field: PreparationFieldKey;
  label: string;
  currentDisplay: string;
  suggestedDisplay: string;
}

export interface PreparationFieldInsightReport {
  field: PreparationFieldKey;
  source: PreparationFieldSource;
  confidence: number;
  requiresConfirmation: boolean;
  userEdited: boolean;
}

export interface PreparationExtractionResult {
  engine: 'llm' | 'rules';
  note: string;
  appliedFields: PreparationFieldKey[];
  conflicts: PreparationExtractionConflict[];
  extractedCore: PreparationCoreInfo;
  suggestedQuestions: string[];
  fieldInsights?: PreparationFieldInsightReport[];
  suggestedVideo?: { style?: string; ratio?: string; duration?: number };
  pastedReferenceTitle?: string;
}

export interface PreparationSuggestedQuestionsResult {
  questions: PreparationQuestion[];
  message: string;
  engine: 'llm' | 'rules';
}

export interface PreparationPatientExpressionResult {
  message: string;
  status: 'suggested' | 'needs_confirmation' | 'not_allowed';
  note: string;
  engine: 'llm' | 'rules';
}

export interface PreparationMessageOptimization {
  text: string;
  note: string;
  engine: 'llm' | 'rules';
}

export interface PreparationMergeSuggestion {
  ids: string[];
  mergedText: string;
  reason: string;
}

export interface PreparationQuestion {
  id: string;
  text: string;
  questionText?: string;
  source: PreparationQuestionSource;
  dataSource?: PreparationQuestionSource;
  geoQuestionId?: string;
  productId?: string;
  geoProductId?: string;
  productName?: string;
  diseaseArea?: string;
  selected: boolean;
  selectedAt?: string;
  sourceUpdatedAt?: string;
  selectedBy?: string;
  category?: string;
  count?: number | null;
  trend?: string;
  covered?: boolean;
  validCount?: number;
  sourceChanged?: boolean;
}

export interface PreparationFinding {
  id: string;
  issueId?: string;
  level: PreparationFindingLevel;
  category: PreparationFindingCategory;
  dimension?: string;
  severity?: string;
  message: string;
  quote?: string;
  suggestion?: string;
  resolved?: boolean;
  resolution?: string;
  resolvedAt?: string;
  resolvedBy?: string;
  resolutionNote?: string;
  source: 'rule' | 'llm';
}

export interface PreparationSourceCheck {
  key: string;
  label: string;
  passed: boolean;
  note?: string;
}

export interface ReferencePrecheck {
  status: ReferencePrecheckStatus;
  complianceStatus?: MaterialComplianceStatus;
  assessmentId?: string;
  requiresHumanReview?: boolean;
  checkedAt?: string;
  engine?: 'rules' | 'ai' | 'rules+ai';
  sourceChecks: PreparationSourceCheck[];
  findings: PreparationFinding[];
  summary: string;
  contentHash?: string;
}

export interface ReferenceRevalidation {  status: 'valid' | 'needs_revalidation';
  checkedAt?: string;
  message?: string;
  reason?: string;
  latestVersion?: number;
  latestReviewStatus?: InternalMaterialReviewStatus;
}

export interface PreparationKnowledgeBaseSnippetRef {
  entryId: string;
  path: string;
  title: string;
  locator: string;
  /** 摘录片段正文，用于生成带出处的独立证据（旧数据可缺省）。 */
  text?: string;
  category?: string;
}

export interface PreparationReference {
  id: string;
  kind: PreparationReferenceKind;
  title: string;
  sourceType: ReferenceSourceType;
  url?: string;
  publisher?: string;
  author?: string;
  publishedAt?: string;
  content?: string;
  sourceId?: string;
  sourceName?: string;
  internalMaterialId?: string;
  materialId?: string;
  materialVersion?: number;
  materialUpdatedAt?: string;
  documentCode?: string;
  reviewStatus?: InternalMaterialReviewStatus;
  usageScope?: InternalMaterialUsageScope;
  allowedChannels?: string[];
  targetAudiences?: string[];
  allowAIProcessing?: boolean;
  allowExternalModel?: boolean;
  allowPatientEducation?: boolean;
  fileId?: string;
  contentHash?: string;
  licenseStatus?: PreparationLicenseStatus;
  licenseScope?: string;
  licenseExpiresAt?: string;
  licenseNote?: string;
  included: boolean;
  addedAt: string;
  precheck: ReferencePrecheck;
  autoAdded?: boolean;
  productId?: string;
  sourceVerification: ReferenceSourceVerification;
  attachmentSourceId?: string;
  attachmentName?: string;
  attachmentUrl?: string;
  medicalClaimFlags?: MedicalClaimFlag[];
  isCreativeRequirement?: boolean;
  isPastedOriginal?: boolean;
  sourceAnnotation?: string;
  sourceAnnotatedAt?: string;
  sourceAnnotatedBy?: string;
  contentSource?: 'auto' | 'user_supplement';
  contentSuppliedByUser?: boolean;
  manualReviewRequested?: boolean;
  revalidation?: ReferenceRevalidation;
  citedAt?: string;
  citedBy?: string;
  /** 产品知识库（kind=knowledge-base）引用字段：知识库 ID、范围、原始压缩包文件名、条目数与摘录出处。 */
  knowledgeBaseId?: string;
  knowledgeBaseScope?: 'user' | 'system';
  knowledgeBaseFileName?: string;
  knowledgeBaseDocCount?: number;
  knowledgeBaseSnippets?: PreparationKnowledgeBaseSnippetRef[];
}

export const PREPARATION_CHANGE_SCOPES = [
  'product',
  'audience',
  'coreMessages',
  'channels',
  'questions',
  'references',
  'prohibitedContent',
  'other',
] as const;
export type PreparationChangeScope = (typeof PREPARATION_CHANGE_SCOPES)[number];

export const PREPARATION_CHANGE_SCOPE_LABELS: Record<PreparationChangeScope, string> = {
  product: '关联产品',
  audience: '目标患者',
  coreMessages: '核心传播信息',
  channels: '投放渠道',
  questions: '患者问题',
  references: '参考资料',
  prohibitedContent: '禁止涉及内容',
  other: '其他准备内容',
};

export interface PreparationVersionReference {
  id: string;
  title: string;
  kind: PreparationReferenceKind;
  sourceType: ReferenceSourceType;
  included: boolean;
  materialId?: string;
  materialVersion?: number;
  contentHash?: string;
  licenseStatus?: PreparationLicenseStatus;
  usageScope?: InternalMaterialUsageScope;
  allowAIProcessing?: boolean;
  allowExternalModel?: boolean;
  allowPatientEducation?: boolean;
}

export interface PreparationVersionRecord {
  version: number;
  createdAt: string;
  createdBy?: string;
  inputHash: string;
  signature: string;
  ruleVersion: string;
  materialVersions: Record<string, string>;
  selectedQuestionSnapshots: PreparationQuestion[];
  coreInfo: PreparationCoreInfo;
  references: PreparationVersionReference[];
  assessmentId?: string;
  assessmentStatus?: MaterialComplianceStatus;
  precheckRanAt?: string;
  precheckSignature?: string;
  issueCounts?: { total: number; blocking: number; warning: number; resolved: number };
  evidenceIds?: string[];
  confirmed?: boolean;
  confirmedAt?: string;
  confirmedBy?: string;
  note?: string;
}

export interface PreparationRecheckState {
  required: boolean;
  changedScopes: PreparationChangeScope[];
  previousVersion?: number;
  previousAssessmentId?: string;
  previousStatus?: MaterialComplianceStatus;
  previousRuleVersion?: string;
  previousInputHash?: string;
  reason?: string;
  updatedAt?: string;
}

export interface PreparationPrecheckBinding {
  workflowId: string;
  preparationVersion: number;
  materialVersions: Record<string, string>;
  selectedQuestionSnapshots: PreparationQuestion[];
  ruleVersion: string;
  inputHash: string;
  assessmentId?: string;
  createdAt?: string;
  changedScopes?: PreparationChangeScope[];
  incremental?: boolean;
  reusedEvidenceCount?: number;
}

export interface PreparationPrecheckState {
  ranAt?: string;
  engine?: 'rules' | 'ai' | 'rules+ai';
  checked: number;
  passed: number;
  warning: number;
  blocked: number;
  complianceStatus?: MaterialComplianceStatus;
  assessmentId?: string;
  policyVersion?: string;
  requiresHumanReview?: boolean;
  signature?: string;
  llmNote?: string;
  binding?: PreparationPrecheckBinding;
}

export interface PreparationGeoState {
  connected: boolean;
  provider?: string;
  lastSyncAt?: string;
  message?: string;
  productId?: string;
  geoProductId?: string;
  status?: GeoConnectionState;
  configured?: boolean;
  stale?: boolean;
  cacheTtlSeconds?: number;
  categories?: string[];
  /** 当前选中产品的完整身份（含品牌名、通用名、别名与来源），供预审/策略区分同一产品别名。 */
  productIdentity?: PreparationProductIdentity;
}

export interface PreparationDemandState {
  confirmed: boolean;
  confirmedAt?: string;
  confirmedBy?: string;
  note?: string;
}

export interface PreparationAiPrefillState {
  ranAt: string;
  engine: 'llm' | 'rules';
  note?: string;
}

export interface PreparationState {
  /** STEP 00 三步向导当前步骤；仅记录界面进度，不参与版本与预审签名。 */
  currentStep?: PreparationWizardStep;
  /** 第一步统一自然语言输入，用于 AI 整理信息点与后续结构化提取。 */
  coreInput?: string;
  coreInfo: PreparationCoreInfo;
  questions: PreparationQuestion[];
  questionSnapshots?: PreparationQuestion[];
  references: PreparationReference[];
  geo: PreparationGeoState;
  precheck: PreparationPrecheckState;
  demand: PreparationDemandState;
  aiPrefill?: PreparationAiPrefillState;
  fieldMeta?: PreparationFieldMeta;
  /** 患者需求分析智能体（PatientInsightAgent）最近一次分析结果，仅用于选题参考。 */
  patientInsight?: PatientInsightResult;
  /** 资料合规预审智能体（MaterialComplianceAgent）最近一次结构化评估结果。 */
  materialCompliance?: MaterialComplianceAssessment;
  /** 上一版本预审评估归档，仅用于增量重审复用未变更资料证据，不代表当前版本通过。 */
  previousAssessment?: MaterialComplianceAssessment;
  /** 资料合规预审异步任务：真实阶段进度，页面切换后可恢复。 */
  precheckJob?: MaterialPrecheckJob;
  /** 资料复核任务（复用审核角色与审核能力，独立于成片审核）。 */
  materialReviewTasks?: MaterialReviewTask[];
  complianceConfirmation?: ReferenceComplianceConfirmation;
  /** STEP 00 独立准备版本；每次修改受影响内容时递增。 */
  preparationVersion: number;
  /** 最近若干版本的准备与预审绑定快照（旧版本不随新版本自动通过）。 */
  versions?: PreparationVersionRecord[];
  /** 最近一次修改导致旧预审失效后，记录受影响范围。 */
  recheck?: PreparationRecheckState;
  updatedAt: string;
}

export interface InternalMaterialVersion {
  version: number;
  materialName: string;
  documentCode: string;
  content: string;
  summary?: string;
  productIds: string[];
  diseaseAreas: string[];
  departmentId: string;
  sourceType: ReferenceSourceType;
  reviewStatus: InternalMaterialReviewStatus;
  usageScope: InternalMaterialUsageScope;
  allowedChannels: string[];
  targetAudiences: string[];
  effectiveDate?: string;
  expirationDate?: string;
  allowAIProcessing: boolean;
  allowExternalModel: boolean;
  allowPatientEducation: boolean;
  fileId?: string;
  fileName?: string;
  contentHash: string;
  createdAt: string;
  createdBy?: string;
  changeNote?: string;
}

export interface InternalMaterial {
  id: string;
  materialId: string;
  title: string;
  materialName: string;
  category: string;
  department?: string;
  departmentId?: string;
  summary?: string;
  content: string;
  licenseStatus: PreparationLicenseStatus;
  licenseScope?: string;
  licenseExpiresAt?: string;
  licenseNote?: string;
  productId?: string;
  productName?: string;
  diseaseArea?: string;
  productIds: string[];
  diseaseAreas: string[];
  documentCode: string;
  version: number;
  sourceType: ReferenceSourceType;
  reviewStatus: InternalMaterialReviewStatus;
  usageScope: InternalMaterialUsageScope;
  allowedChannels: string[];
  targetAudiences: string[];
  effectiveDate?: string;
  expirationDate?: string;
  allowAIProcessing: boolean;
  allowExternalModel: boolean;
  allowPatientEducation: boolean;
  fileId?: string;
  fileName?: string;
  contentHash: string;
  ownerId?: string;
  ownerName?: string;
  createdAt?: string;
  updatedAt?: string;
  canEdit?: boolean;
  canManage?: boolean;
  canReview?: boolean;
  usable?: boolean;
  usableReason?: string;
  versions?: InternalMaterialVersion[];
}

export function emptyFieldMeta(): PreparationFieldMeta {
  return { aiFields: [], manualFields: [] };
}

export function emptyPreparationCoreInfo(): PreparationCoreInfo {
  return {
    creationType: '',
    productId: '',
    productName: '',
    diseaseArea: '',
    targetAudiences: [],
    targetAudienceDetail: '',
    targetPatients: '',
    educationPurposes: [],
    educationPurposeOther: '',
    educationPurpose: '',
    coreMessagePoints: [],
    coreMessages: [],
    patientAction: '',
    internalCommunicationGoal: '',
    patientEducationMessage: '',
    patientEducationStatus: 'empty',
    patientEducationNote: '',
    prohibitedContents: [],
    mandatoryProhibitions: [...ENTERPRISE_MANDATORY_PROHIBITIONS],
    medicalBoundaries: [...ENTERPRISE_MANDATORY_PROHIBITIONS],
    channels: [],
    channelOther: '',
    applicableScenarios: [],
  };
}

export function emptyReferencePrecheck(): ReferencePrecheck {
  return {
    status: 'pending',
    sourceChecks: [],
    findings: [],
    summary: '尚未完成资料合规预审',
  };
}

export function createEmptyPreparation(): PreparationState {
  return {
    currentStep: 1,
    coreInput: '',
    coreInfo: emptyPreparationCoreInfo(),
    questions: [],
    references: [],
    geo: { connected: false },
    precheck: { checked: 0, passed: 0, warning: 0, blocked: 0 },
    demand: { confirmed: false },
    fieldMeta: emptyFieldMeta(),
    preparationVersion: 1,
    updatedAt: new Date().toISOString(),
  };
}

const asRecord = (value: unknown): Record<string, unknown> => {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
};

const textOf = (value: unknown, limit = 4000): string => {
  if (typeof value === 'string') return value.trim().slice(0, limit);
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value).slice(0, limit);
  }
  return '';
};

const textList = (value: unknown, limit = 30, itemLimit = 1000): string[] => {
  if (!Array.isArray(value)) {
    if (typeof value === 'string') {
      return value
        .split(/\r?\n/u)
        .map((item: string) => item.trim().slice(0, itemLimit))
        .filter((item: string) => Boolean(item))
        .slice(0, limit);
    }
    return [];
  }
  return value
    .map((item: unknown) => textOf(item, itemLimit))
    .filter((item: string) => Boolean(item))
    .slice(0, limit);
};

const isReferenceKind = (value: unknown): value is PreparationReferenceKind =>
  typeof value === 'string' && (PREPARATION_REFERENCE_KINDS as readonly string[]).includes(value);

const isLicenseStatus = (value: unknown): value is PreparationLicenseStatus =>
  typeof value === 'string' &&
  (PREPARATION_LICENSE_STATUSES as readonly string[]).includes(value);

const isFindingLevel = (value: unknown): value is PreparationFindingLevel =>
  typeof value === 'string' &&
  (PREPARATION_FINDING_LEVELS as readonly string[]).includes(value);

const isFindingCategory = (value: unknown): value is PreparationFindingCategory =>
  typeof value === 'string' &&
  (PREPARATION_FINDING_CATEGORIES as readonly string[]).includes(value);

const isPrecheckStatus = (value: unknown): value is ReferencePrecheckStatus =>
  typeof value === 'string' && (PRECHECK_STATUSES as readonly string[]).includes(value);

const isQuestionSource = (value: unknown): value is PreparationQuestionSource =>
  typeof value === 'string' &&
  (PREPARATION_QUESTION_SOURCES as readonly string[]).includes(value);

const isCreationType = (value: unknown): value is PreparationCreationType =>
  typeof value === 'string' &&
  (PREPARATION_CREATION_TYPES as readonly string[]).includes(value);

const isMessagePriority = (value: unknown): value is PreparationMessagePriority =>
  typeof value === 'string' &&
  (CORE_MESSAGE_PRIORITIES as readonly string[]).includes(value);

const isPatientEducationStatus = (value: unknown): value is PatientEducationStatus =>
  typeof value === 'string' &&
  (PATIENT_EDUCATION_STATUSES as readonly string[]).includes(value);

const isCoreFieldKey = (value: unknown): value is PreparationFieldKey =>
  typeof value === 'string' && (CORE_FIELD_KEYS as readonly string[]).includes(value);

export function isMeaningfulCoreMessage(value: string): boolean {
  const compact = String(value ?? '').replace(/\s+/gu, '');
  if (!compact) return false;
  const semantic = compact.replace(/[^\p{L}\p{N}]/gu, '');
  const chars = Array.from(semantic);
  if (chars.length < 2) return false;
  if (chars.every((char: string) => char === chars[0])) return false;
  return true;
}

function normalizeFieldKeys(value: unknown): PreparationFieldKey[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<PreparationFieldKey>();
  const out: PreparationFieldKey[] = [];
  for (const item of value) {
    if (!isCoreFieldKey(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

export function normalizeFieldMeta(value: unknown): PreparationFieldMeta {
  const row = asRecord(value);
  const manualFields = normalizeFieldKeys(row.manualFields);
  const manualSet = new Set(manualFields);
  const aiFields = normalizeFieldKeys(row.aiFields).filter((key) => !manualSet.has(key));
  const detailsRow = asRecord(row.details);
  const details: Partial<Record<PreparationFieldKey, PreparationFieldInsight>> = {};
  for (const key of CORE_FIELD_KEYS) {
    const raw = detailsRow[key];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const source = (PREPARATION_FIELD_SOURCES as readonly string[]).includes(String(item.source))
      ? (item.source as PreparationFieldSource)
      : manualSet.has(key)
        ? 'user'
        : aiFields.includes(key)
          ? 'ai'
          : 'system_default';
    const confidenceNumber = Number(item.confidence);
    details[key] = {
      source,
      confidence: Number.isFinite(confidenceNumber)
        ? Math.min(1, Math.max(0, confidenceNumber))
        : source === 'user'
          ? 1
          : 0.7,
      requiresConfirmation: item.requiresConfirmation === true,
      userEdited: item.userEdited === true || manualSet.has(key),
    };
  }
  return {
    aiFields,
    manualFields,
    ...(Object.keys(details).length ? { details } : {}),
  };
}

function normalizeMessagePoints(
  value: unknown,
  legacyMessages: unknown,
): PreparationCoreMessagePoint[] {
  const rows: PreparationCoreMessagePoint[] = [];
  const seenIds = new Set<string>();
  const pushPoint = (
    contentRaw: unknown,
    priorityRaw: unknown,
    refsRaw: unknown,
    idRaw: unknown,
  ): void => {
    const content = textOf(contentRaw, CORE_MESSAGE_MAX_CHARS);
    if (!content || !isMeaningfulCoreMessage(content)) return;
    let id = textOf(idRaw, 80) || `point-${rows.length + 1}`;
    while (seenIds.has(id)) id = `${id}-${rows.length + 1}`;
    seenIds.add(id);
    const referenceIds = [...new Set(textList(refsRaw, 20, 80))];
    rows.push({
      id,
      content,
      priority: isMessagePriority(priorityRaw) ? priorityRaw : 'key',
      referenceIds,
    });
  };
  if (Array.isArray(value)) {
    for (const item of value) {
      const row = asRecord(item);
      pushPoint(row.content, row.priority, row.referenceIds, row.id);
      if (rows.length >= 12) break;
    }
  } else {
    const legacy = textList(legacyMessages, 12, CORE_MESSAGE_MAX_CHARS);
    legacy.forEach((content: string, index: number) => {
      pushPoint(content, 'key', [], `point-${index + 1}`);
    });
  }
  return rows;
}

export function normalizeCoreInfo(value: unknown): PreparationCoreInfo {
  const row = asRecord(value);
  const mandatoryList = textList(row.mandatoryProhibitions, 20, 120);
  const mandatoryProhibitions = mandatoryList.length
    ? mandatoryList
    : [...ENTERPRISE_MANDATORY_PROHIBITIONS];
  const coreMessagePoints = normalizeMessagePoints(row.coreMessagePoints, row.coreMessages);
  const coreMessages = coreMessagePoints.map((point: PreparationCoreMessagePoint) => point.content);
  const rawAudiences = textList(row.targetAudiences, 12, 60);
  const legacyPatients = textOf(row.targetPatients, 500);
  const targetAudiences = rawAudiences.length
    ? rawAudiences
    : legacyPatients
      ? [legacyPatients]
      : [];
  const targetAudienceDetail = textOf(row.targetAudienceDetail, 500);
  const targetPatients = [targetAudiences.join('、'), targetAudienceDetail]
    .filter(Boolean)
    .join('；');
  const rawPurposes = textList(row.educationPurposes, 12, 80);
  const legacyPurpose = textOf(row.educationPurpose, 1000);
  const educationPurposes = rawPurposes.length
    ? rawPurposes
    : legacyPurpose
      ? ['其他']
      : [];
  const educationPurposeOther =
    textOf(row.educationPurposeOther, 500) ||
    (!rawPurposes.length && legacyPurpose ? legacyPurpose : '');
  const educationPurpose = educationPurposes
    .map((item: string) =>
      item === '其他' && educationPurposeOther ? `其他：${educationPurposeOther}` : item,
    )
    .join('；');
  const patientEducationMessage = textOf(row.patientEducationMessage, 2000);
  const rawEducationStatus = isPatientEducationStatus(row.patientEducationStatus)
    ? row.patientEducationStatus
    : patientEducationMessage
      ? 'confirmed'
      : 'empty';
  const patientEducationStatus: PatientEducationStatus = patientEducationMessage
    ? rawEducationStatus === 'empty'
      ? 'confirmed'
      : rawEducationStatus
    : 'empty';
  const rawProhibited = textList(row.prohibitedContents, 40, 120);
  const legacyBoundaries = textList(row.medicalBoundaries, 40, 120);
  const prohibitedContents = rawProhibited.length
    ? rawProhibited
    : legacyBoundaries.filter((item: string) => !mandatoryProhibitions.includes(item));
  const medicalBoundaries = [...new Set([...mandatoryProhibitions, ...prohibitedContents])].slice(0, 50);
  return {
    creationType: isCreationType(row.creationType) ? row.creationType : '',
    productId: textOf(row.productId, 120),
    productName: textOf(row.productName, 120),
    diseaseArea: textOf(row.diseaseArea, 120),
    targetAudiences,
    targetAudienceDetail,
    targetPatients,
    educationPurposes,
    educationPurposeOther,
    educationPurpose,
    coreMessagePoints,
    coreMessages,
    patientAction: textOf(row.patientAction, 2000),
    internalCommunicationGoal: textOf(row.internalCommunicationGoal, 2000),
    patientEducationMessage,
    patientEducationStatus,
    patientEducationNote: textOf(row.patientEducationNote, 1000),
    prohibitedContents,
    mandatoryProhibitions,
    medicalBoundaries,
    channels: textList(row.channels, 20, 40),
    channelOther: textOf(row.channelOther, 120),
    applicableScenarios: textList(row.applicableScenarios, 20, 120),
  };
}

export function formatCoreFieldValue(
  core: PreparationCoreInfo,
  field: PreparationFieldKey,
): string {
  switch (field) {
    case 'creationType':
      return core.creationType ? CREATION_TYPE_LABELS[core.creationType] : '未填写';
    case 'productName':
      return core.productName || '未填写';
    case 'diseaseArea':
      return core.diseaseArea || '未填写';
    case 'targetAudiences':
      return core.targetAudiences.join('、') || '未填写';
    case 'targetAudienceDetail':
      return core.targetAudienceDetail || '未填写';
    case 'educationPurposes':
      return core.educationPurposes
        .map((item: string) =>
          item === '其他' && core.educationPurposeOther
            ? `其他：${core.educationPurposeOther}`
            : item,
        )
        .join('、') || '未填写';
    case 'educationPurposeOther':
      return core.educationPurposeOther || '未填写';
    case 'coreMessagePoints':
      return (
        core.coreMessagePoints
          .map(
            (point: PreparationCoreMessagePoint, index: number) =>
              `${index + 1}. [${CORE_MESSAGE_PRIORITY_LABELS[point.priority]}] ${point.content}`,
          )
          .join('\n') || '未填写'
      );
    case 'patientAction':
      return core.patientAction || '未填写';
    case 'internalCommunicationGoal':
      return core.internalCommunicationGoal || '未填写';
    case 'patientEducationMessage':
      return core.patientEducationMessage || '未填写';
    case 'prohibitedContents':
      return core.prohibitedContents.join('、') || '未填写';
    case 'channels':
      return [...core.channels, ...(core.channelOther ? [`其他：${core.channelOther}`] : [])].join('、') || '未填写';
    case 'channelOther':
      return core.channelOther || '未填写';
    case 'applicableScenarios':
      return core.applicableScenarios.join('、') || '未填写';
    default:
      return '未填写';
  }
}

export function coreInfoHasContent(core: PreparationCoreInfo): boolean {
  return Boolean(
    core.creationType ||
      core.productId ||
      core.productName ||
      core.diseaseArea ||
      core.targetAudiences.length ||
      core.targetAudienceDetail ||
      core.educationPurposes.length ||
      core.educationPurposeOther ||
      core.coreMessagePoints.length ||
      core.patientAction ||
      core.internalCommunicationGoal ||
      core.patientEducationMessage ||
      core.prohibitedContents.length ||
      core.channels.length ||
      core.channelOther ||
      core.applicableScenarios.length,
  );
}

export function normalizeQuestions(value: unknown): PreparationQuestion[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const rows: PreparationQuestion[] = [];
  for (const item of value) {
    const row = asRecord(item);
    const text = textOf(row.text ?? row.questionText, 300);
    if (!text) continue;
    const id = textOf(row.id, 80) || `q-${rows.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const source: PreparationQuestionSource = isQuestionSource(row.source)
      ? row.source
      : 'manual';
    const isGeo = source === 'geo';
    const countValue = Number(row.count);
    const validCountValue = Number(row.validCount);
    const category = textOf(row.category, 80);
    const geoQuestionId = isGeo ? textOf(row.geoQuestionId, 120) : '';
    const productId = textOf(row.productId, 120);
    const geoProductId = isGeo ? textOf(row.geoProductId, 120) : '';
    const productName = textOf(row.productName, 120);
    const diseaseArea = textOf(row.diseaseArea, 120);
    const selectedAt = textOf(row.selectedAt, 60);
    const sourceUpdatedAt = textOf(row.sourceUpdatedAt, 60);
    const selectedBy = textOf(row.selectedBy, 120);
    rows.push({
      id,
      text,
      questionText: textOf(row.questionText, 300) || text,
      source,
      dataSource: source,
      selected: row.selected !== false,
      ...(geoQuestionId ? { geoQuestionId } : {}),
      ...(productId ? { productId } : {}),
      ...(geoProductId ? { geoProductId } : {}),
      ...(productName ? { productName } : {}),
      ...(diseaseArea ? { diseaseArea } : {}),
      ...(selectedAt ? { selectedAt } : {}),
      ...(sourceUpdatedAt ? { sourceUpdatedAt } : {}),
      ...(selectedBy ? { selectedBy } : {}),
      ...(category ? { category } : {}),
      ...(Number.isFinite(countValue) && countValue > 0 ? { count: countValue } : {}),
      ...(textOf(row.trend, 80) ? { trend: textOf(row.trend, 80) } : {}),
      ...(typeof row.covered === 'boolean' ? { covered: row.covered } : {}),
      ...(Number.isFinite(validCountValue) && validCountValue >= 0
        ? { validCount: validCountValue }
        : {}),
      ...(row.sourceChanged === true ? { sourceChanged: true } : {}),
    });
    if (rows.length >= PREPARATION_QUESTION_LIMIT) break;
  }
  return rows;
}

export function normalizeFindings(value: unknown): PreparationFinding[] {
  if (!Array.isArray(value)) return [];
  const rows: PreparationFinding[] = [];
  for (const item of value) {
    const row = asRecord(item);
    const message = textOf(row.message, 800);
    if (!message) continue;
    const level = isFindingLevel(row.level) ? row.level : 'medium';
    const category = isFindingCategory(row.category) ? row.category : 'compliance';
    rows.push({
      id: textOf(row.id, 80) || `f-${rows.length + 1}`,
      ...(textOf(row.issueId, 80) ? { issueId: textOf(row.issueId, 80) } : {}),
      level,
      category,
      ...(textOf(row.dimension, 80) ? { dimension: textOf(row.dimension, 80) } : {}),
      ...(textOf(row.severity, 40) ? { severity: textOf(row.severity, 40) } : {}),
      message,
      ...(textOf(row.quote, 500) ? { quote: textOf(row.quote, 500) } : {}),
      ...(textOf(row.suggestion, 500) ? { suggestion: textOf(row.suggestion, 500) } : {}),
      ...(row.resolved === true ? { resolved: true } : {}),
      ...(textOf(row.resolution, 40) ? { resolution: textOf(row.resolution, 40) } : {}),
      ...(textOf(row.resolvedAt, 60) ? { resolvedAt: textOf(row.resolvedAt, 60) } : {}),
      ...(textOf(row.resolvedBy, 120) ? { resolvedBy: textOf(row.resolvedBy, 120) } : {}),
      ...(textOf(row.resolutionNote, 500)
        ? { resolutionNote: textOf(row.resolutionNote, 500) }
        : {}),
      source: row.source === 'llm' ? 'llm' : 'rule',
    });
    if (rows.length >= 40) break;
  }
  return rows;
}

export function normalizeSourceChecks(value: unknown): PreparationSourceCheck[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item: unknown) => {
      const row = asRecord(item);
      return {
        key: textOf(row.key, 80) || 'check',
        label: textOf(row.label, 120) || '核验项',
        passed: row.passed === true,
        ...(textOf(row.note, 300) ? { note: textOf(row.note, 300) } : {}),
      };
    })
    .slice(0, 12);
}

export function normalizeReferencePrecheck(value: unknown): ReferencePrecheck {
  const row = asRecord(value);
  const status = isPrecheckStatus(row.status) ? row.status : 'pending';
  const engineValue = row.engine;
  const engine =
    engineValue === 'rules' || engineValue === 'ai' || engineValue === 'rules+ai'
      ? engineValue
      : undefined;
  return {
    status,
    ...(row.complianceStatus === 'PASS' ||
    row.complianceStatus === 'REVIEW_REQUIRED' ||
    row.complianceStatus === 'BLOCKED' ||
    row.complianceStatus === 'UNVERIFIED' ||
    row.complianceStatus === 'ERROR'
      ? { complianceStatus: row.complianceStatus }
      : {}),
    ...(textOf(row.assessmentId, 80) ? { assessmentId: textOf(row.assessmentId, 80) } : {}),
    ...(typeof row.requiresHumanReview === 'boolean'
      ? { requiresHumanReview: row.requiresHumanReview }
      : {}),
    ...(textOf(row.checkedAt, 60) ? { checkedAt: textOf(row.checkedAt, 60) } : {}),
    ...(engine ? { engine } : {}),
    sourceChecks: normalizeSourceChecks(row.sourceChecks),
    findings: normalizeFindings(row.findings),
    summary: textOf(row.summary, 500) || '尚未完成资料合规预审',
    ...(textOf(row.contentHash, 80) ? { contentHash: textOf(row.contentHash, 80) } : {}),
  };
}

const stringListOf = (value: unknown, limit: number, max: number): string[] => {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const text = textOf(item, limit);
    if (text && !out.includes(text)) out.push(text);
    if (out.length >= max) break;
  }
  return out;
};

export function normalizeSourceVerification(
  value: unknown,
  sourceType: ReferenceSourceType,
  fallback: { kind: PreparationReferenceKind; content?: string; licenseStatus?: PreparationLicenseStatus },
): ReferenceSourceVerification {
  const row = asRecord(value);
  const hasStored = Object.keys(row).length > 0;
  const legacyStatus: ReferenceVerificationStatus = !hasStored
    ? fallback.kind === 'internal'
      ? fallback.licenseStatus === 'authorized'
        ? 'verified'
        : 'pending'
      : fallback.kind === 'public' && (fallback.content || '').trim().length >= 60
        ? 'verified'
        : defaultVerificationForSourceType(sourceType)
    : defaultVerificationForSourceType(sourceType);
  const status = isReferenceVerificationStatus(row.status) ? row.status : legacyStatus;
  const methodValue = row.method;
  const method =
    methodValue === 'url_fetch' ||
    methodValue === 'identifier' ||
    methodValue === 'file' ||
    methodValue === 'internal_library' ||
    methodValue === 'user_input' ||
    methodValue === 'manual'
      ? methodValue
      : undefined;
  const citationReferences = stringListOf(row.citationReferences, 400, 20);
  return {
    status,
    ...(textOf(row.checkedAt, 60) ? { checkedAt: textOf(row.checkedAt, 60) } : {}),
    ...(method ? { method } : {}),
    ...(textOf(row.message, 500) ? { message: textOf(row.message, 500) } : {}),
    ...(textOf(row.detectedSite, 200) ? { detectedSite: textOf(row.detectedSite, 200) } : {}),
    ...(textOf(row.doi, 200) ? { doi: textOf(row.doi, 200) } : {}),
    ...(textOf(row.pmid, 40) ? { pmid: textOf(row.pmid, 40) } : {}),
    ...(citationReferences.length ? { citationReferences } : {}),
    ...(row.autoExtracted === true ? { autoExtracted: true } : {}),
  };
}

export function normalizeMedicalClaimFlags(value: unknown): MedicalClaimFlag[] {
  if (!Array.isArray(value)) return [];
  const flags: MedicalClaimFlag[] = [];
  for (const item of value) {
    const row = asRecord(item);
    const category = row.category;
    const label = textOf(row.label, 80);
    const excerpt = textOf(row.excerpt, 160);
    if (!label || !excerpt) continue;
    if (
      category !== 'research_data' &&
      category !== 'efficacy_data' &&
      category !== 'drug_dosage' &&
      category !== 'indication' &&
      category !== 'adverse_reaction' &&
      category !== 'product_safety' &&
      category !== 'clinical_conclusion' &&
      category !== 'medical_statistics' &&
      category !== 'treatment_conclusion'
    ) {
      continue;
    }
    flags.push({ category, label, excerpt });
    if (flags.length >= 8) break;
  }
  return flags;
}

function normalizeRevalidation(value: unknown): PreparationReference['revalidation'] {
  const row = asRecord(value);
  if (row.status !== 'valid' && row.status !== 'needs_revalidation') return undefined;
  return {
    status: row.status,
    ...(textOf(row.checkedAt, 60) ? { checkedAt: textOf(row.checkedAt, 60) } : {}),
    ...(textOf(row.message, 400) ? { message: textOf(row.message, 400) } : {}),
    ...(textOf(row.reason, 400) ? { reason: textOf(row.reason, 400) } : {}),
    ...(Number.isFinite(Number(row.latestVersion))
      ? { latestVersion: Math.max(1, Math.round(Number(row.latestVersion))) }
      : {}),
    ...(isInternalMaterialReviewStatus(row.latestReviewStatus)
      ? { latestReviewStatus: row.latestReviewStatus }
      : {}),
  };
}

export function normalizeComplianceConfirmation(
  value: unknown,
): ReferenceComplianceConfirmation | undefined {
  const row = asRecord(value);
  if (!row.confirmedAt) return undefined;
  const materialVersions: Record<string, string> = {};
  const versionsRow = asRecord(row.materialVersions);
  for (const [key, item] of Object.entries(versionsRow)) {
    const valueText = textOf(item, 120);
    if (key && valueText) materialVersions[key] = valueText;
  }
  const confirmedReferenceIds = Array.isArray(row.confirmedReferenceIds)
    ? [...new Set(
        row.confirmedReferenceIds
          .map((item: unknown) => textOf(item, 80))
          .filter(Boolean),
      )].sort()
    : undefined;
  return {
    userId: textOf(row.userId, 80),
    confirmedAt: textOf(row.confirmedAt, 60) || new Date().toISOString(),
    projectId: textOf(row.projectId, 80),
    specVersion: textOf(row.specVersion, 40) || REFERENCE_COMPLIANCE_SPEC_VERSION,
    signature: textOf(row.signature, 120),
    confirmedSourceAuthenticity: row.confirmedSourceAuthenticity === true,
    confirmedUsagePermission: row.confirmedUsagePermission === true,
    ...(row.confirmedInternalScenario === true ? { confirmedInternalScenario: true } : {}),
    ...(confirmedReferenceIds?.length ? { confirmedReferenceIds } : {}),
    materialVersions,
  };
}

export function normalizeReferences(value: unknown): PreparationReference[] {
  if (!Array.isArray(value)) return [];
  const rows: PreparationReference[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const row = asRecord(item);
    const kind = isReferenceKind(row.kind) ? row.kind : 'public';
    const content = textOf(row.content, 60000);
    const title = textOf(row.title, 300) || content.slice(0, 40);
    if (!title) continue;
    const id = textOf(row.id, 80) || `ref-${rows.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const sourceType: ReferenceSourceType = isReferenceSourceType(row.sourceType)
      ? row.sourceType
      : defaultSourceTypeForKind(kind);
    const licenseStatus = isLicenseStatus(row.licenseStatus) ? row.licenseStatus : undefined;
    const sourceVerification = normalizeSourceVerification(row.sourceVerification, sourceType, {
      kind,
      content,
      licenseStatus,
    });
    const allowedChannels = stringListOf(row.allowedChannels, 80, 20);
    const targetAudiences = stringListOf(row.targetAudiences, 80, 20);
    const medicalClaimFlags = normalizeMedicalClaimFlags(row.medicalClaimFlags);
    const revalidation = normalizeRevalidation(row.revalidation);
    const materialVersion = Number(row.materialVersion);
    rows.push({
      id,
      kind,
      title,
      sourceType,
      ...(textOf(row.url, 1000) ? { url: textOf(row.url, 1000) } : {}),
      ...(textOf(row.publisher, 200) ? { publisher: textOf(row.publisher, 200) } : {}),
      ...(textOf(row.author, 200) ? { author: textOf(row.author, 200) } : {}),
      ...(textOf(row.publishedAt, 60) ? { publishedAt: textOf(row.publishedAt, 60) } : {}),
      ...(content ? { content } : {}),
      ...(textOf(row.sourceId, 80) ? { sourceId: textOf(row.sourceId, 80) } : {}),
      ...(textOf(row.sourceName, 300) ? { sourceName: textOf(row.sourceName, 300) } : {}),
      ...(textOf(row.internalMaterialId, 80)
        ? { internalMaterialId: textOf(row.internalMaterialId, 80) }
        : {}),
      ...(textOf(row.materialId, 80) ? { materialId: textOf(row.materialId, 80) } : {}),
      ...(Number.isFinite(materialVersion) && materialVersion > 0
        ? { materialVersion: Math.round(materialVersion) }
        : {}),
      ...(textOf(row.materialUpdatedAt, 60)
        ? { materialUpdatedAt: textOf(row.materialUpdatedAt, 60) }
        : {}),
      ...(textOf(row.documentCode, 120) ? { documentCode: textOf(row.documentCode, 120) } : {}),
      ...(isInternalMaterialReviewStatus(row.reviewStatus)
        ? { reviewStatus: row.reviewStatus }
        : {}),
      ...(isInternalMaterialUsageScope(row.usageScope) ? { usageScope: row.usageScope } : {}),
      ...(allowedChannels.length ? { allowedChannels } : {}),
      ...(targetAudiences.length ? { targetAudiences } : {}),
      ...(typeof row.allowAIProcessing === 'boolean'
        ? { allowAIProcessing: row.allowAIProcessing }
        : {}),
      ...(typeof row.allowExternalModel === 'boolean'
        ? { allowExternalModel: row.allowExternalModel }
        : {}),
      ...(typeof row.allowPatientEducation === 'boolean'
        ? { allowPatientEducation: row.allowPatientEducation }
        : {}),
      ...(textOf(row.fileId, 160) ? { fileId: textOf(row.fileId, 160) } : {}),
      ...(textOf(row.contentHash, 120) ? { contentHash: textOf(row.contentHash, 120) } : {}),
      ...(licenseStatus ? { licenseStatus } : {}),
      ...(textOf(row.licenseScope, 500) ? { licenseScope: textOf(row.licenseScope, 500) } : {}),
      ...(textOf(row.licenseExpiresAt, 60)
        ? { licenseExpiresAt: textOf(row.licenseExpiresAt, 60) }
        : {}),
      ...(textOf(row.licenseNote, 500) ? { licenseNote: textOf(row.licenseNote, 500) } : {}),
      included: row.included !== false,
      addedAt: textOf(row.addedAt, 60) || new Date().toISOString(),
      precheck: normalizeReferencePrecheck(row.precheck),
      ...(row.autoAdded === true ? { autoAdded: true } : {}),
      ...(textOf(row.productId, 120) ? { productId: textOf(row.productId, 120) } : {}),
      sourceVerification,
      ...(textOf(row.attachmentSourceId, 120)
        ? { attachmentSourceId: textOf(row.attachmentSourceId, 120) }
        : {}),
      ...(textOf(row.attachmentName, 300) ? { attachmentName: textOf(row.attachmentName, 300) } : {}),
      ...(textOf(row.attachmentUrl, 1000) ? { attachmentUrl: textOf(row.attachmentUrl, 1000) } : {}),
      ...(medicalClaimFlags.length ? { medicalClaimFlags } : {}),
      ...(row.isCreativeRequirement === true ? { isCreativeRequirement: true } : {}),
      ...(row.isPastedOriginal === true ? { isPastedOriginal: true } : {}),
      ...(textOf(row.sourceAnnotation, 500)
        ? { sourceAnnotation: textOf(row.sourceAnnotation, 500) }
        : {}),
      ...(textOf(row.sourceAnnotatedAt, 60)
        ? { sourceAnnotatedAt: textOf(row.sourceAnnotatedAt, 60) }
        : {}),
      ...(textOf(row.sourceAnnotatedBy, 120)
        ? { sourceAnnotatedBy: textOf(row.sourceAnnotatedBy, 120) }
        : {}),
      ...(row.contentSource === 'user_supplement' || row.contentSource === 'auto'
        ? { contentSource: row.contentSource }
        : {}),
      ...(row.contentSuppliedByUser === true ? { contentSuppliedByUser: true } : {}),
      ...(row.manualReviewRequested === true ? { manualReviewRequested: true } : {}),
      ...(revalidation ? { revalidation } : {}),
      ...(textOf(row.citedAt, 60) ? { citedAt: textOf(row.citedAt, 60) } : {}),
      ...(textOf(row.citedBy, 80) ? { citedBy: textOf(row.citedBy, 80) } : {}),
      ...(textOf(row.knowledgeBaseId, 80)
        ? { knowledgeBaseId: textOf(row.knowledgeBaseId, 80) }
        : {}),
      ...(row.knowledgeBaseScope === 'system' || row.knowledgeBaseScope === 'user'
        ? { knowledgeBaseScope: row.knowledgeBaseScope }
        : {}),
      ...(textOf(row.knowledgeBaseFileName, 300)
        ? { knowledgeBaseFileName: textOf(row.knowledgeBaseFileName, 300) }
        : {}),
      ...(Number.isFinite(Number(row.knowledgeBaseDocCount)) && Number(row.knowledgeBaseDocCount) > 0
        ? { knowledgeBaseDocCount: Math.floor(Number(row.knowledgeBaseDocCount)) }
        : {}),
      ...(Array.isArray(row.knowledgeBaseSnippets) && row.knowledgeBaseSnippets.length
        ? {
            knowledgeBaseSnippets: row.knowledgeBaseSnippets
              .slice(0, 12)
              .map((item) => {
                const snippet = asRecord(item);
                return {
                  entryId: textOf(snippet.entryId, 120),
                  path: textOf(snippet.path, 400),
                  title: textOf(snippet.title, 200),
                  locator: textOf(snippet.locator, 120),
                  ...(textOf(snippet.text, 800) ? { text: textOf(snippet.text, 800) } : {}),
                  ...(textOf(snippet.category, 60) ? { category: textOf(snippet.category, 60) } : {}),
                };
              })
              .filter((item: PreparationKnowledgeBaseSnippetRef) => Boolean(item.path || item.title)),
          }
        : {}),
    });
    if (rows.length >= 60) break;
  }
  return rows;
}

function normalizeChangeScopes(value: unknown): PreparationChangeScope[] {
  if (!Array.isArray(value)) return [];
  const out: PreparationChangeScope[] = [];
  for (const item of value) {
    if (
      typeof item === 'string' &&
      (PREPARATION_CHANGE_SCOPES as readonly string[]).includes(item) &&
      !out.includes(item as PreparationChangeScope)
    ) {
      out.push(item as PreparationChangeScope);
    }
  }
  return out;
}

function normalizeMaterialVersions(value: unknown): Record<string, string> {
  const row = asRecord(value);
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(row).slice(0, 80)) {
    const refId = textOf(key, 160);
    const version = textOf(raw, 160);
    if (refId && version) out[refId] = version;
  }
  return out;
}

function normalizePrecheckBinding(value: unknown): PreparationPrecheckBinding | undefined {
  const row = asRecord(value);
  const inputHash = textOf(row.inputHash, 80);
  const ruleVersion = textOf(row.ruleVersion, 80);
  if (!inputHash && !ruleVersion) return undefined;
  const version = Number(row.preparationVersion);
  const reused = Number(row.reusedEvidenceCount);
  const assessmentId = textOf(row.assessmentId, 80);
  const createdAt = textOf(row.createdAt, 60);
  const workflowId = textOf(row.workflowId, 80);
  return {
    workflowId,
    preparationVersion:
      Number.isFinite(version) && version > 0 ? Math.floor(version) : 1,
    materialVersions: normalizeMaterialVersions(row.materialVersions),
    selectedQuestionSnapshots: normalizeQuestions(row.selectedQuestionSnapshots),
    ruleVersion,
    inputHash,
    ...(assessmentId ? { assessmentId } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(normalizeChangeScopes(row.changedScopes).length
      ? { changedScopes: normalizeChangeScopes(row.changedScopes) }
      : {}),
    ...(row.incremental === true ? { incremental: true } : {}),
    ...(Number.isFinite(reused) && reused >= 0
      ? { reusedEvidenceCount: Math.floor(reused) }
      : {}),
  };
}

function normalizeRecheck(value: unknown): PreparationRecheckState | undefined {
  const row = asRecord(value);
  if (row.required !== true) return undefined;
  const previousVersion = Number(row.previousVersion);
  const previousStatus = isMaterialComplianceStatus(row.previousStatus)
    ? row.previousStatus
    : undefined;
  const previousAssessmentId = textOf(row.previousAssessmentId, 80);
  const previousRuleVersion = textOf(row.previousRuleVersion, 80);
  const previousInputHash = textOf(row.previousInputHash, 80);
  const reason = textOf(row.reason, 500);
  const updatedAt = textOf(row.updatedAt, 60);
  return {
    required: true,
    changedScopes: normalizeChangeScopes(row.changedScopes),
    ...(Number.isFinite(previousVersion) && previousVersion > 0
      ? { previousVersion: Math.floor(previousVersion) }
      : {}),
    ...(previousAssessmentId ? { previousAssessmentId } : {}),
    ...(previousStatus ? { previousStatus } : {}),
    ...(previousRuleVersion ? { previousRuleVersion } : {}),
    ...(previousInputHash ? { previousInputHash } : {}),
    ...(reason ? { reason } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

function normalizeVersionReferences(value: unknown): PreparationVersionReference[] {
  if (!Array.isArray(value)) return [];
  const out: PreparationVersionReference[] = [];
  for (const item of value.slice(0, 60)) {
    const row = asRecord(item);
    const id = textOf(row.id, 160);
    const title = textOf(row.title, 300);
    if (!id) continue;
    const kind: PreparationReferenceKind =
      typeof row.kind === 'string' &&
      (PREPARATION_REFERENCE_KINDS as readonly string[]).includes(row.kind)
        ? (row.kind as PreparationReferenceKind)
        : 'public';
    const sourceType: ReferenceSourceType = isReferenceSourceType(row.sourceType)
      ? row.sourceType
      : defaultSourceTypeForKind(kind);
    const version = Number(row.materialVersion);
    const licenseStatus =
      typeof row.licenseStatus === 'string' &&
      (PREPARATION_LICENSE_STATUSES as readonly string[]).includes(row.licenseStatus)
        ? (row.licenseStatus as PreparationLicenseStatus)
        : undefined;
    const usageScope = isInternalMaterialUsageScope(row.usageScope)
      ? row.usageScope
      : undefined;
    const materialId = textOf(row.materialId, 160);
    const contentHash = textOf(row.contentHash, 120);
    out.push({
      id,
      title,
      kind,
      sourceType,
      included: row.included !== false,
      ...(materialId ? { materialId } : {}),
      ...(Number.isFinite(version) && version > 0
        ? { materialVersion: Math.floor(version) }
        : {}),
      ...(contentHash ? { contentHash } : {}),
      ...(licenseStatus ? { licenseStatus } : {}),
      ...(usageScope ? { usageScope } : {}),
      ...(typeof row.allowAIProcessing === 'boolean'
        ? { allowAIProcessing: row.allowAIProcessing }
        : {}),
      ...(typeof row.allowExternalModel === 'boolean'
        ? { allowExternalModel: row.allowExternalModel }
        : {}),
      ...(typeof row.allowPatientEducation === 'boolean'
        ? { allowPatientEducation: row.allowPatientEducation }
        : {}),
    });
  }
  return out;
}

function normalizeVersionRecords(value: unknown): PreparationVersionRecord[] {
  if (!Array.isArray(value)) return [];
  const out: PreparationVersionRecord[] = [];
  for (const item of value.slice(-14)) {
    const row = asRecord(item);
    const version = Number(row.version);
    if (!Number.isFinite(version) || version <= 0) continue;
    const issueRow = asRecord(row.issueCounts);
    const count = (key: string): number => {
      const num = Number(issueRow[key]);
      return Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
    };
    const assessmentStatus = isMaterialComplianceStatus(row.assessmentStatus)
      ? row.assessmentStatus
      : undefined;
    const evidenceIds = Array.isArray(row.evidenceIds)
      ? textList(row.evidenceIds, 80, 100)
      : [];
    const createdBy = textOf(row.createdBy, 120);
    const assessmentId = textOf(row.assessmentId, 80);
    const precheckRanAt = textOf(row.precheckRanAt, 60);
    const precheckSignature = textOf(row.precheckSignature, 80);
    const confirmedAt = textOf(row.confirmedAt, 60);
    const confirmedBy = textOf(row.confirmedBy, 120);
    const note = textOf(row.note, 500);
    out.push({
      version: Math.floor(version),
      createdAt: textOf(row.createdAt, 60) || new Date().toISOString(),
      ...(createdBy ? { createdBy } : {}),
      inputHash: textOf(row.inputHash, 80),
      signature: textOf(row.signature, 80),
      ruleVersion: textOf(row.ruleVersion, 80) || MATERIAL_COMPLIANCE_POLICY_VERSION,
      materialVersions: normalizeMaterialVersions(row.materialVersions),
      selectedQuestionSnapshots: normalizeQuestions(row.selectedQuestionSnapshots),
      coreInfo: normalizeCoreInfo(row.coreInfo),
      references: normalizeVersionReferences(row.references),
      ...(assessmentId ? { assessmentId } : {}),
      ...(assessmentStatus ? { assessmentStatus } : {}),
      ...(precheckRanAt ? { precheckRanAt } : {}),
      ...(precheckSignature ? { precheckSignature } : {}),
      ...(Object.keys(issueRow).length
        ? {
            issueCounts: {
              total: count('total'),
              blocking: count('blocking'),
              warning: count('warning'),
              resolved: count('resolved'),
            },
          }
        : {}),
      ...(evidenceIds.length ? { evidenceIds } : {}),
      ...(typeof row.confirmed === 'boolean' ? { confirmed: row.confirmed } : {}),
      ...(confirmedAt ? { confirmedAt } : {}),
      ...(confirmedBy ? { confirmedBy } : {}),
      ...(note ? { note } : {}),
    });
  }
  return out.sort((a, b) => a.version - b.version).slice(-10);
}

export function normalizePreparation(value: unknown): PreparationState {
  const row = asRecord(value);
  const base = createEmptyPreparation();
  if (!Object.keys(row).length) return base;
  const stepNumber = Number(row.currentStep);
  const currentStep: PreparationWizardStep = stepNumber === 2 ? 2 : stepNumber === 3 ? 3 : 1;
  const geoRow = asRecord(row.geo);
  const precheckRow = asRecord(row.precheck);
  const demandRow = asRecord(row.demand);
  const prefillRow = asRecord(row.aiPrefill);
  const engineValue = precheckRow.engine;
  const precheckEngine =
    engineValue === 'rules' || engineValue === 'ai' || engineValue === 'rules+ai'
      ? engineValue
      : undefined;
  const prefillEngine = prefillRow.engine === 'llm' ? 'llm' : prefillRow.engine === 'rules' ? 'rules' : null;
  const checked = Number(precheckRow.checked);
  const passed = Number(precheckRow.passed);
  const warning = Number(precheckRow.warning);
  const blocked = Number(precheckRow.blocked);
  const coreInfo = normalizeCoreInfo(row.coreInfo);
  const questions = normalizeQuestions(row.questions);
  const questionSnapshots = normalizeQuestions(row.questionSnapshots);
  const references = normalizeReferences(row.references);
  const patientInsight = normalizePatientInsightResult(row.patientInsight, {
    questions,
    coreInfo,
  });
  const rawMaterialCompliance = normalizeMaterialComplianceAssessment(row.materialCompliance);
  const materialCompliance = rawMaterialCompliance
    ? withDerivedAudienceRestrictionIssues(rawMaterialCompliance, references)
    : undefined;
  const previousAssessment = normalizeMaterialComplianceAssessment(row.previousAssessment);
  const precheckJob = normalizeMaterialPrecheckJob(row.precheckJob);
  const materialReviewTasks = normalizeMaterialReviewTasks(row.materialReviewTasks);
  const complianceConfirmation = normalizeComplianceConfirmation(row.complianceConfirmation);
  const versionNumber = Number(row.preparationVersion);
  const preparationVersion =
    Number.isFinite(versionNumber) && versionNumber > 0 ? Math.floor(versionNumber) : 1;
  const versions = normalizeVersionRecords(row.versions);
  const recheck = normalizeRecheck(row.recheck);
  const precheckBinding = normalizePrecheckBinding(precheckRow.binding);
  return {
    currentStep,
    ...(textOf(row.coreInput, 12000) ? { coreInput: textOf(row.coreInput, 12000) } : {}),
    coreInfo,
    questions,
    ...(questionSnapshots.length ? { questionSnapshots } : {}),
    references,
    geo: {
      connected: geoRow.connected === true,
      ...(textOf(geoRow.provider, 120) ? { provider: textOf(geoRow.provider, 120) } : {}),
      ...(textOf(geoRow.lastSyncAt, 60) ? { lastSyncAt: textOf(geoRow.lastSyncAt, 60) } : {}),
      ...(textOf(geoRow.message, 800) ? { message: textOf(geoRow.message, 800) } : {}),
      ...(textOf(geoRow.productId, 120) ? { productId: textOf(geoRow.productId, 120) } : {}),
      ...(textOf(geoRow.geoProductId, 120) ? { geoProductId: textOf(geoRow.geoProductId, 120) } : {}),
      ...(typeof geoRow.status === 'string' &&
      (GEO_CONNECTION_STATES as readonly string[]).includes(geoRow.status)
        ? { status: geoRow.status as GeoConnectionState }
        : {}),
      ...(typeof geoRow.configured === 'boolean' ? { configured: geoRow.configured } : {}),
      ...(typeof geoRow.stale === 'boolean' ? { stale: geoRow.stale } : {}),
      ...(Number.isFinite(Number(geoRow.cacheTtlSeconds)) && Number(geoRow.cacheTtlSeconds) > 0
        ? { cacheTtlSeconds: Math.floor(Number(geoRow.cacheTtlSeconds)) }
        : {}),
      ...(Array.isArray(geoRow.categories)
        ? { categories: textList(geoRow.categories, 40, 80) }
        : {}),
      ...(normalizeProductIdentity(geoRow.productIdentity)
        ? { productIdentity: normalizeProductIdentity(geoRow.productIdentity) }
        : {}),
    },
    precheck: {
      ...(textOf(precheckRow.ranAt, 60) ? { ranAt: textOf(precheckRow.ranAt, 60) } : {}),
      ...(precheckEngine ? { engine: precheckEngine } : {}),
      checked: Number.isFinite(checked) && checked >= 0 ? Math.floor(checked) : 0,
      passed: Number.isFinite(passed) && passed >= 0 ? Math.floor(passed) : 0,
      warning: Number.isFinite(warning) && warning >= 0 ? Math.floor(warning) : 0,
      blocked: Number.isFinite(blocked) && blocked >= 0 ? Math.floor(blocked) : 0,
      ...(precheckRow.complianceStatus === 'PASS' ||
      precheckRow.complianceStatus === 'REVIEW_REQUIRED' ||
      precheckRow.complianceStatus === 'BLOCKED' ||
      precheckRow.complianceStatus === 'UNVERIFIED' ||
      precheckRow.complianceStatus === 'ERROR'
        ? { complianceStatus: precheckRow.complianceStatus }
        : {}),
      ...(textOf(precheckRow.assessmentId, 80)
        ? { assessmentId: textOf(precheckRow.assessmentId, 80) }
        : {}),
      ...(textOf(precheckRow.policyVersion, 60)
        ? { policyVersion: textOf(precheckRow.policyVersion, 60) }
        : {}),
      ...(typeof precheckRow.requiresHumanReview === 'boolean'
        ? { requiresHumanReview: precheckRow.requiresHumanReview }
        : {}),
      ...(textOf(precheckRow.signature, 80)
        ? { signature: textOf(precheckRow.signature, 80) }
        : {}),
      ...(textOf(precheckRow.llmNote, 500) ? { llmNote: textOf(precheckRow.llmNote, 500) } : {}),
      ...(precheckBinding ? { binding: precheckBinding } : {}),
    },
    demand: {
      confirmed: demandRow.confirmed === true,
      ...(textOf(demandRow.confirmedAt, 60)
        ? { confirmedAt: textOf(demandRow.confirmedAt, 60) }
        : {}),
      ...(textOf(demandRow.confirmedBy, 120)
        ? { confirmedBy: textOf(demandRow.confirmedBy, 120) }
        : {}),
      ...(textOf(demandRow.note, 2000) ? { note: textOf(demandRow.note, 2000) } : {}),
    },
    ...(prefillEngine
      ? {
          aiPrefill: {
            ranAt: textOf(prefillRow.ranAt, 60) || new Date().toISOString(),
            engine: prefillEngine,
            ...(textOf(prefillRow.note, 500) ? { note: textOf(prefillRow.note, 500) } : {}),
          },
        }
      : {}),
    fieldMeta: normalizeFieldMeta(row.fieldMeta),
    ...(patientInsight ? { patientInsight } : {}),
    ...(materialCompliance ? { materialCompliance } : {}),
    ...(previousAssessment && !materialCompliance ? { previousAssessment } : {}),
    ...(precheckJob ? { precheckJob } : {}),
    ...(materialReviewTasks.length ? { materialReviewTasks } : {}),
    ...(complianceConfirmation ? { complianceConfirmation } : {}),
    preparationVersion,
    ...(versions.length ? { versions } : {}),
    ...(recheck ? { recheck } : {}),
    updatedAt: textOf(row.updatedAt, 60) || base.updatedAt,
  };
}

export function coreInfoIssues(core: PreparationCoreInfo): string[] {
  const issues: string[] = [];
  if (!core.creationType) issues.push('请选择创作类型');
  if (core.creationType === 'product') {
    if (!core.productId.trim() || !core.productName.trim()) issues.push('请选择关联产品');
    if (!core.internalCommunicationGoal.trim()) issues.push('请填写内部产品传播诉求');
    if (!core.patientEducationMessage.trim()) {
      issues.push('请填写面向患者的患教表达');
    } else if (core.patientEducationStatus === 'not_allowed') {
      issues.push('内部产品传播诉求无法转化为合规的患者表达，请调整诉求或表达');
    } else if (
      core.patientEducationStatus === 'suggested' ||
      core.patientEducationStatus === 'needs_confirmation'
    ) {
      issues.push('请确认面向患者的患教表达');
    }
  }
  if (!core.diseaseArea.trim()) issues.push('请填写疾病领域');
  if (!core.targetAudiences.length) issues.push('请选择或填写目标人群');
  if (!core.educationPurposes.length) issues.push('请至少选择 1 项患教目的');
  if (!core.coreMessagePoints.length) {
    issues.push('请至少填写 1 条有效的核心传播信息点');
  }
  return issues;
}

export function includedReferences(prep: PreparationState): PreparationReference[] {
  return prep.references.filter((reference: PreparationReference) => reference.included);
}

export function includedComplianceReferences(prep: PreparationState): PreparationReference[] {
  return prep.references.filter((reference: PreparationReference) => reference.included !== false);
}

/** 当前参与创作、需要显式确认且允许由用户确认的受限资料。 */
export function confirmableComplianceReferences(prep: PreparationState): PreparationReference[] {
  return includedComplianceReferences(prep).filter(
    (reference: PreparationReference) =>
      referenceRequiresExplicitComplianceConfirmation(reference) &&
      !referenceExplicitlyDeniedForPatientEducation(reference, prep),
  );
}

/** 当前参与创作、明确禁止用于患者教育的受限资料。 */
export function deniedComplianceReferences(prep: PreparationState): PreparationReference[] {
  return includedComplianceReferences(prep).filter(
    (reference: PreparationReference) =>
      referenceRequiresExplicitComplianceConfirmation(reference) &&
      referenceExplicitlyDeniedForPatientEducation(reference, prep),
  );
}

export function complianceConfirmationReferenceIds(prep: PreparationState): string[] {
  return confirmableComplianceReferences(prep)
    .map((reference: PreparationReference) => reference.id)
    .sort();
}

export function complianceReferenceScopeMatches(
  prep: PreparationState,
  referenceIds: readonly string[],
): boolean {
  const current = complianceConfirmationReferenceIds(prep);
  const provided = [...new Set(referenceIds)].sort();
  return (
    current.length === provided.length &&
    current.every((id: string, index: number) => id === provided[index])
  );
}

/** 仅覆盖当前待确认受限资料内容的授权范围指纹，用于弹窗范围一致性与变化检测。 */
export function complianceScopeFingerprint(prep: PreparationState): string {
  const payload = confirmableComplianceReferences(prep)
    .map((reference: PreparationReference) => ({
      id: reference.id,
      title: reference.title,
      kind: reference.kind,
      sourceType: reference.sourceType,
      internalMaterialId: reference.internalMaterialId ?? '',
      materialId: reference.materialId ?? '',
      materialVersion: reference.materialVersion ?? 0,
      contentHash: reference.contentHash ?? '',
      content: reference.content ?? '',
      usageScope: reference.usageScope ?? '',
      licenseStatus: reference.licenseStatus ?? '',
      licenseExpiresAt: reference.licenseExpiresAt ?? '',
      reviewStatus: reference.reviewStatus ?? '',
      allowAIProcessing: reference.allowAIProcessing ?? true,
      allowExternalModel: reference.allowExternalModel ?? true,
      allowPatientEducation: reference.allowPatientEducation ?? true,
      revalidation: reference.revalidation ?? null,
    }))
    .sort((left: { id: string }, right: { id: string }) => left.id.localeCompare(right.id));
  return shortSignatureHash(JSON.stringify(payload));
}

export function selectedQuestions(prep: PreparationState): PreparationQuestion[] {
  return prep.questions.filter((question: PreparationQuestion) => question.selected);
}

export function preparationSelectedQuestionSnapshots(
  prep: PreparationState,
): PreparationQuestion[] {
  return selectedQuestions(prep).map((question: PreparationQuestion) => ({
    ...question,
    questionText: question.questionText || question.text,
    dataSource: question.dataSource || question.source,
  }));
}

export function stablePreparationHash(value: string): string {
  let h1 = 0xdeadbeef ^ value.length;
  let h2 = 0x41c6ce57 ^ value.length;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 4)).toString(16).padStart(16, '0').slice(0, 16);
}

export function preparationMaterialVersions(prep: PreparationState): Record<string, string> {
  const out: Record<string, string> = {};
  for (const reference of includedReferences(prep)) {
    const version = reference.materialVersion || 1;
    const contentHash =
      reference.contentHash ||
      stablePreparationHash(
        reference.content || reference.sourceId || reference.url || reference.title,
      );
    out[reference.id] = `${version}:${contentHash}`;
  }
  return out;
}

function referenceBindingPayload(reference: PreparationReference): Record<string, unknown> {
  return {
    id: reference.id,
    kind: reference.kind,
    title: reference.title,
    sourceType: reference.sourceType,
    url: reference.url ?? '',
    sourceAnnotation: reference.sourceAnnotation ?? '',
    publisher: reference.publisher ?? '',
    author: reference.author ?? '',
    publishedAt: reference.publishedAt ?? '',
    content: reference.content ?? '',
    sourceId: reference.sourceId ?? '',
    attachmentSourceId: reference.attachmentSourceId ?? '',
    internalMaterialId: reference.internalMaterialId ?? '',
    materialId: reference.materialId ?? '',
    materialVersion: reference.materialVersion ?? 0,
    contentHash: reference.contentHash ?? '',
    reviewStatus: reference.reviewStatus ?? '',
    usageScope: reference.usageScope ?? '',
    allowedChannels: reference.allowedChannels ?? [],
    targetAudiences: reference.targetAudiences ?? [],
    allowAIProcessing: reference.allowAIProcessing ?? true,
    allowExternalModel: reference.allowExternalModel ?? true,
    allowPatientEducation: reference.allowPatientEducation ?? true,
    licenseStatus: reference.licenseStatus ?? '',
    licenseExpiresAt: reference.licenseExpiresAt ?? '',
    included: reference.included,
    verificationStatus: reference.sourceVerification.status,
    verificationMethod: reference.sourceVerification.method ?? '',
    doi: reference.sourceVerification.doi ?? '',
    pmid: reference.sourceVerification.pmid ?? '',
  };
}

/** 12.2 预审输入摘要：包含产品/目标患者/核心信息/渠道/患者问题/参考资料/禁止内容。 */
export function preparationInputSignature(prep: PreparationState): string {
  return JSON.stringify({
    coreInfo: prep.coreInfo,
    selectedQuestions: preparationSelectedQuestionSnapshots(prep).map((question) => ({
      id: question.id,
      text: question.text,
      source: question.source,
      geoQuestionId: question.geoQuestionId ?? '',
      category: question.category ?? '',
      productId: question.productId ?? '',
      sourceUpdatedAt: question.sourceUpdatedAt ?? '',
    })),
    references: [...prep.references]
      .map((reference) => referenceBindingPayload(reference))
      .sort((a, b) => String(a.id).localeCompare(String(b.id))),
  });
}

export function preparationInputHash(prep: PreparationState): string {
  return stablePreparationHash(preparationInputSignature(prep));
}

function sameSelectedQuestions(before: PreparationState, after: PreparationState): boolean {
  const simplify = (prep: PreparationState): unknown[] =>
    preparationSelectedQuestionSnapshots(prep)
      .map((question) => ({
        id: question.id,
        text: question.text,
        source: question.source,
        geoQuestionId: question.geoQuestionId ?? '',
        category: question.category ?? '',
        productId: question.productId ?? '',
        sourceUpdatedAt: question.sourceUpdatedAt ?? '',
        selectedAt: question.selectedAt ?? '',
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify(simplify(before)) === JSON.stringify(simplify(after));
}

function sameReferences(before: PreparationState, after: PreparationState): boolean {
  const simplify = (prep: PreparationState): unknown[] =>
    [...prep.references]
      .map((reference) => referenceBindingPayload(reference))
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return JSON.stringify(simplify(before)) === JSON.stringify(simplify(after));
}

export function preparationChangeScopes(
  before: PreparationState,
  after: PreparationState,
): PreparationChangeScope[] {
  const a = before.coreInfo;
  const b = after.coreInfo;
  const scopes: PreparationChangeScope[] = [];
  const changed = (left: unknown, right: unknown): boolean =>
    JSON.stringify(left) !== JSON.stringify(right);
  if (
    changed(
      [a.creationType, a.productId, a.productName, a.diseaseArea],
      [b.creationType, b.productId, b.productName, b.diseaseArea],
    )
  ) {
    scopes.push('product');
  }
  if (
    changed(
      [a.targetAudiences, a.targetAudienceDetail, a.targetPatients],
      [b.targetAudiences, b.targetAudienceDetail, b.targetPatients],
    )
  ) {
    scopes.push('audience');
  }
  if (
    changed(
      [
        a.educationPurposes,
        a.educationPurposeOther,
        a.educationPurpose,
        a.coreMessagePoints,
        a.coreMessages,
        a.patientAction,
        a.internalCommunicationGoal,
        a.patientEducationMessage,
        a.patientEducationStatus,
        a.patientEducationNote,
        a.applicableScenarios,
      ],
      [
        b.educationPurposes,
        b.educationPurposeOther,
        b.educationPurpose,
        b.coreMessagePoints,
        b.coreMessages,
        b.patientAction,
        b.internalCommunicationGoal,
        b.patientEducationMessage,
        b.patientEducationStatus,
        b.patientEducationNote,
        b.applicableScenarios,
      ],
    )
  ) {
    scopes.push('coreMessages');
  }
  if (changed([a.channels, a.channelOther], [b.channels, b.channelOther])) {
    scopes.push('channels');
  }
  if (!sameSelectedQuestions(before, after)) scopes.push('questions');
  if (!sameReferences(before, after)) scopes.push('references');
  if (
    changed(
      [a.prohibitedContents, a.mandatoryProhibitions, a.medicalBoundaries],
      [b.prohibitedContents, b.mandatoryProhibitions, b.medicalBoundaries],
    )
  ) {
    scopes.push('prohibitedContent');
  }
  if (!scopes.length && preparationInputHash(before) !== preparationInputHash(after)) {
    scopes.push('other');
  }
  return scopes;
}

/** 预审对象签名：核心信息 + 纳入使用的参考资料（内容/授权字段）。 */
const SHA256_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotateRight(value: number, shift: number): number {
  return ((value >>> shift) | (value << (32 - shift))) >>> 0;
}

/** 与后端 createHash('sha256').update(...).digest('hex').slice(0, 24) 保持一致。 */
export function shortSignatureHash(value: string): string {
  const bytes = Array.from(new TextEncoder().encode(value));
  const bitLength = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const high = Math.floor(bitLength / 0x100000000);
  const low = bitLength >>> 0;
  bytes.push(
    (high >>> 24) & 255,
    (high >>> 16) & 255,
    (high >>> 8) & 255,
    high & 255,
    (low >>> 24) & 255,
    (low >>> 16) & 255,
    (low >>> 8) & 255,
    low & 255,
  );
  const state = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const schedule = new Array<number>(64);
  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      const pointer = offset + index * 4;
      schedule[index] =
        ((bytes[pointer] << 24) |
          (bytes[pointer + 1] << 16) |
          (bytes[pointer + 2] << 8) |
          bytes[pointer + 3]) >>> 0;
    }
    for (let index = 16; index < 64; index += 1) {
      const first = schedule[index - 15];
      const second = schedule[index - 2];
      const sigma0 =
        (rotateRight(first, 7) ^ rotateRight(first, 18) ^ (first >>> 3)) >>> 0;
      const sigma1 =
        (rotateRight(second, 17) ^ rotateRight(second, 19) ^ (second >>> 10)) >>> 0;
      schedule[index] =
        (schedule[index - 16] + sigma0 + schedule[index - 7] + sigma1) >>> 0;
    }
    let a = state[0];
    let b = state[1];
    let c = state[2];
    let d = state[3];
    let e = state[4];
    let f = state[5];
    let g = state[6];
    let h = state[7];
    for (let index = 0; index < 64; index += 1) {
      const sigma1 =
        (rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25)) >>> 0;
      const choose = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 =
        (h + sigma1 + choose + SHA256_CONSTANTS[index] + schedule[index]) >>> 0;
      const sigma0 =
        (rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22)) >>> 0;
      const majority = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (sigma0 + majority) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    state[0] = (state[0] + a) >>> 0;
    state[1] = (state[1] + b) >>> 0;
    state[2] = (state[2] + c) >>> 0;
    state[3] = (state[3] + d) >>> 0;
    state[4] = (state[4] + e) >>> 0;
    state[5] = (state[5] + f) >>> 0;
    state[6] = (state[6] + g) >>> 0;
    state[7] = (state[7] + h) >>> 0;
  }
  return state
    .map((item: number) => item.toString(16).padStart(8, '0'))
    .join('')
    .slice(0, 24);
}

export function preparationSignatureHash(prep: PreparationState): string {
  return shortSignatureHash(preparationSignature(prep));
}

export function preparationSignature(prep: PreparationState): string {
  const payload = {
    coreInfo: prep.coreInfo,
    references: includedReferences(prep)
      .map((reference: PreparationReference) => ({
        id: reference.id,
        kind: reference.kind,
        title: reference.title,
        sourceType: reference.sourceType,
        url: reference.url ?? '',
        sourceAnnotation: reference.sourceAnnotation ?? '',
        publisher: reference.publisher ?? '',
        author: reference.author ?? '',
        publishedAt: reference.publishedAt ?? '',
        content: reference.content ?? '',
        sourceId: reference.sourceId ?? '',
        internalMaterialId: reference.internalMaterialId ?? '',
        materialId: reference.materialId ?? '',
        materialVersion: reference.materialVersion ?? 0,
        contentHash: reference.contentHash ?? '',
        reviewStatus: reference.reviewStatus ?? '',
        usageScope: reference.usageScope ?? '',
        allowedChannels: reference.allowedChannels ?? [],
        targetAudiences: reference.targetAudiences ?? [],
        allowAIProcessing: reference.allowAIProcessing ?? true,
        allowExternalModel: reference.allowExternalModel ?? true,
        allowPatientEducation: reference.allowPatientEducation ?? true,
        licenseStatus: reference.licenseStatus ?? '',
        licenseExpiresAt: reference.licenseExpiresAt ?? '',
        verificationStatus: reference.sourceVerification.status,
        verificationMethod: reference.sourceVerification.method ?? '',
        doi: reference.sourceVerification.doi ?? '',
        pmid: reference.sourceVerification.pmid ?? '',
        attachmentSourceId: reference.attachmentSourceId ?? '',
      }))
      .sort((a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)),
  };
  return JSON.stringify(payload);
}

export interface PreparationReadiness {
  ready: boolean;
  blockers: string[];
  warnings: string[];
}

export function referenceHasUsableContent(reference: PreparationReference): boolean {
  return Boolean(
    String(reference.content || '').trim() ||
      reference.sourceId ||
      reference.attachmentSourceId ||
      reference.kind === 'internal',
  );
}

export function hasEffectivePreparationInput(prep: PreparationState): boolean {
  if (String(prep.coreInput || '').trim()) return true;
  if (prep.coreInfo.coreMessagePoints.some((point) => point.content.trim())) return true;
  if (prep.coreInfo.coreMessages.some((content) => content.trim())) return true;
  if (prep.coreInfo.productId.trim() || prep.coreInfo.productName.trim()) return true;
  if (prep.questions.some((question) => question.selected)) return true;
  return includedComplianceReferences(prep).some(
    (reference) =>
      referenceHasUsableContent(reference) || Boolean(String(reference.title || '').trim()),
  );
}

export function hasReferenceSourceAnnotation(
  reference: Pick<PreparationReference, 'url' | 'sourceAnnotation'>,
): boolean {
  return Boolean(reference.url?.trim() || reference.sourceAnnotation?.trim());
}

export function referenceSourceAnnotationText(
  reference: Pick<PreparationReference, 'url' | 'sourceAnnotation'>,
): string {
  return [reference.url?.trim(), reference.sourceAnnotation?.trim()]
    .filter((item): item is string => Boolean(item))
    .join(' · ');
}

export function isUserSuppliedTextReference(
  reference: Pick<
    PreparationReference,
    'kind' | 'sourceType' | 'contentSuppliedByUser' | 'isCreativeRequirement'
  >,
): boolean {
  return (
    reference.kind === 'text' ||
    reference.sourceType === 'USER_INPUT' ||
    reference.contentSuppliedByUser === true
  );
}

export function isAnnotatedUserTextReference(
  reference: PreparationReference,
): boolean {
  return (
    isUserSuppliedTextReference(reference) &&
    reference.isCreativeRequirement !== true &&
    hasReferenceSourceAnnotation(reference) &&
    reference.sourceVerification.status === 'verified'
  );
}

export function isUnverifiedUserTextReference(
  reference: PreparationReference,
): boolean {
  return isUserSuppliedTextReference(reference) && !isAnnotatedUserTextReference(reference);
}

export function isInternalPreparationReference(reference: PreparationReference): boolean {
  return (
    reference.kind === 'internal' ||
    reference.sourceType.startsWith('INTERNAL_') ||
    reference.sourceType === 'APPROVED_PRODUCT_INFO'
  );
}

export function isKnowledgeBaseReference(
  reference: Pick<PreparationReference, 'kind' | 'sourceType'>,
): boolean {
  return reference.kind === 'knowledge-base' || reference.sourceType === 'PRODUCT_KNOWLEDGE';
}

/** 系统预置产品知识库（scope: 'system'）视为企业已批准产品资料。 */
export function isSystemKnowledgeBaseReference(
  reference: Pick<PreparationReference, 'kind' | 'sourceType' | 'knowledgeBaseScope'>,
): boolean {
  return isKnowledgeBaseReference(reference) && reference.knowledgeBaseScope === 'system';
}

const PROMOTION_ANNOTATION_PATTERN =
  /(?:市场部|内部资料|内部宣传|内部推广|内部培训|推广话术|宣传话术|宣传语|营销|推广|话术|卖点|产品宣传|品牌宣传)/u;

/** 内部推广话术 / 市场部书面宣传语：属于传播诉求（coreMessages），不是医学证据。 */
export function isInternalPromotionReference(
  reference: Pick<
    PreparationReference,
    | 'kind'
    | 'sourceType'
    | 'contentSuppliedByUser'
    | 'isCreativeRequirement'
    | 'sourceAnnotation'
  >,
): boolean {
  if (isKnowledgeBaseReference(reference)) return false;
  if (
    reference.sourceType === 'PUBLIC_ARTICLE' ||
    reference.sourceType === 'ACADEMIC_PAPER' ||
    reference.sourceType === 'GUIDELINE' ||
    reference.sourceType === 'OFFICIAL_DOCUMENT' ||
    reference.sourceType === 'APPROVED_PRODUCT_INFO'
  ) {
    return false;
  }
  if (reference.isCreativeRequirement === true) return true;
  const userText =
    reference.kind === 'text' ||
    reference.sourceType === 'USER_INPUT' ||
    reference.contentSuppliedByUser === true;
  if (!userText) return false;
  return PROMOTION_ANNOTATION_PATTERN.test(String(reference.sourceAnnotation || ''));
}

const DISCLAIMER_PATTERNS: readonly RegExp[] = [
  /请(?:遵从|遵循|遵照|按照|听从).{0,24}(?:医生|医师|医疗卫生专业人士|药师|医嘱|专业).{0,16}(?:意见|指导|建议)/u,
  /(?:不能|不可|不)替代(?:专业)?(?:医生|医师|医疗卫生专业人士|药师).{0,16}(?:诊疗|诊断|治疗|意见|建议)?/u,
  /(?:本内容|本文|本视频|视频内容|科普内容|上述内容).{0,20}(?:仅供|不能替代|不替代|不作为).{0,28}(?:参考|诊疗|诊断|治疗|医疗建议)/u,
  /如有(?:不适|疑问|问题|症状).{0,18}(?:及时)?(?:就医|就诊|咨询(?:医生|医师|专业))/u,
  /(?:遵医嘱|谨遵医嘱|在(?:医生|医师)指导下使用)/u,
];

/** 结尾免责声明 / 正向就医提示文案，不属于禁止内容。 */
export function isDisclaimerStatement(text: string): boolean {
  const clean = String(text || '').trim();
  if (!clean) return false;
  if (/^(?:禁止|不得|不要|严禁)/u.test(clean)) return false;
  return DISCLAIMER_PATTERNS.some((pattern) => pattern.test(clean));
}

export function referenceRequiresExplicitComplianceConfirmation(
  reference: PreparationReference,
): boolean {
  if (!isInternalPreparationReference(reference)) return false;
  const restrictedScope =
    reference.usageScope === 'restricted' ||
    reference.usageScope === 'internal_reference' ||
    reference.usageScope === 'internal_training' ||
    reference.usageScope === 'expired';
  const restrictedLicense =
    reference.licenseStatus === 'restricted' ||
    reference.licenseStatus === 'expired' ||
    reference.licenseStatus === 'pending' ||
    reference.licenseStatus === 'unknown';
  return (
    restrictedScope ||
    restrictedLicense ||
    reference.allowAIProcessing === false ||
    reference.allowExternalModel === false ||
    reference.allowPatientEducation === false ||
    (Boolean(reference.reviewStatus) && reference.reviewStatus !== 'approved') ||
    reference.revalidation?.status === 'needs_revalidation'
  );
}

export function referenceExplicitlyDeniedForPatientEducation(
  reference: PreparationReference,
  prep?: PreparationState,
): boolean {
  if (!isInternalPreparationReference(reference)) return false;
  if (reference.allowPatientEducation === false) return true;
  if (reference.usageScope === 'expired' || reference.licenseStatus === 'expired') return true;
  if (
    reference.reviewStatus === 'rejected' ||
    reference.reviewStatus === 'disabled' ||
    reference.reviewStatus === 'archived'
  ) {
    return true;
  }
  const material = prep?.materialCompliance?.materials.find(
    (item) => item.materialId === reference.id,
  );
  return material?.usagePermission === 'DENIED';
}

export function requiresExplicitComplianceConfirmation(prep: PreparationState): boolean {
  return includedComplianceReferences(prep).some(
    referenceRequiresExplicitComplianceConfirmation,
  );
}

export function isComplianceConfirmationValid(prep: PreparationState): boolean {
  const confirmation = prep.complianceConfirmation;
  if (
    !confirmation ||
    !confirmation.confirmedSourceAuthenticity ||
    !confirmation.confirmedUsagePermission ||
    confirmation.signature !== preparationSignatureHash(prep)
  ) {
    return false;
  }
  if (
    includedComplianceReferences(prep).some(isInternalPreparationReference) &&
    confirmation.confirmedInternalScenario !== true
  ) {
    return false;
  }
  if (
    confirmation.confirmedReferenceIds?.length &&
    !complianceReferenceScopeMatches(prep, confirmation.confirmedReferenceIds)
  ) {
    return false;
  }
  return true;
}

export type PreparationReferenceDisplayStatus =
  | 'reading'
  | 'organizing'
  | 'ready'
  | 'partial'
  | 'needs_supplement'
  | 'unusable';

export interface PreparationReferenceDisplayState {
  status: PreparationReferenceDisplayStatus;
  label: string;
  summary: string;
}

export function preparationReferenceDisplayStatus(
  reference: PreparationReference,
  prep?: PreparationState,
): PreparationReferenceDisplayState {
  const content = String(reference.content || '').trim();
  const hasSourceFile = Boolean(
    reference.sourceId ||
      reference.attachmentSourceId ||
      reference.kind === 'internal' ||
      reference.kind === 'uploaded',
  );
  const jobRunning = prep?.precheckJob?.status === 'running';
  const precheckDone =
    Boolean(prep?.precheck.ranAt) &&
    (!prep?.materialCompliance ||
      !prep?.precheck.signature ||
      prep.materialCompliance.contextSignature === prep.precheck.signature);
  const material = prep?.materialCompliance?.materials.find(
    (item) => item.materialId === reference.id,
  );
  const denied =
    material?.usagePermission === 'DENIED' ||
    reference.licenseStatus === 'restricted' ||
    reference.licenseStatus === 'expired';
  if (denied) {
    return {
      status: 'unusable',
      label: '无法使用',
      summary: '资料存在明确的授权或使用限制，系统不会将其作为可用依据。',
    };
  }
  if (reference.revalidation?.status === 'needs_revalidation') {
    return {
      status: 'needs_supplement',
      label: '需要补充',
      summary: reference.revalidation.message || '关联资料已更新或失效，请重新核验。',
    };
  }
  if (!content && !hasSourceFile) {
    return {
      status: 'needs_supplement',
      label: '需要补充',
      summary:
        reference.sourceVerification.message ||
        '尚未读取到正文，可以粘贴文章正文或上传原文 PDF 后继续整理。',
    };
  }
  if (!content && hasSourceFile) {
    if (reference.kind === 'uploaded' && !precheckDone) {
      return jobRunning
        ? { status: 'organizing', label: '正在整理', summary: '噜噜正在读取并整理文件内容…' }
        : { status: 'reading', label: '正在读取', summary: '文件已添加，噜噜正在读取正文…' };
    }
    return {
      status: 'needs_supplement',
      label: '需要补充',
      summary: '文件尚未解析出可用文字，请重新解析或上传可读取的原文。',
    };
  }
  if (
    isUserSuppliedTextReference(reference) &&
    reference.isCreativeRequirement !== true &&
    reference.manualReviewRequested !== true &&
    !isAnnotatedUserTextReference(reference)
  ) {
    return {
      status: 'partial',
      label: '待标注来源',
      summary: '请补充原文链接或来源说明（如发布公众号、文章标题与日期），标注后即可纳入本次创作依据。',
    };
  }
  const verifiedSource =
    reference.sourceVerification.status === 'verified' ||
    reference.sourceVerification.status === 'not_required';
  if (!precheckDone) {
    if (content && !verifiedSource) {
      return {
        status: 'partial',
        label: '部分可用',
        summary: '资料可作参考素材参与创作；来源提醒仅作提醒，最终以成片审核为准。',
      };
    }
    return jobRunning
      ? { status: 'organizing', label: '正在整理', summary: '噜噜正在自动整理资料内容与可用依据。' }
      : { status: 'reading', label: '正在读取', summary: '资料已读取，生成前会自动完成整理与检查。' };
  }
  const findings = reference.precheck.findings || [];
  const unresolvedFindings = findings.filter((finding) => !finding.resolved);
  if (content.length > 0 || hasSourceFile) {
    return {
      status: 'ready',
      label: '已读取',
      summary: unresolvedFindings.length
        ? '资料已读取并全部纳入创作参考；预审提醒仅作提醒，不影响继续使用，最终以成片审核为准。'
        : '资料已读取并纳入创作参考，最终以成片审核为准。',
    };
  }
  return {
    status: 'unusable',
    label: '无法使用',
    summary: '资料没有可读取的有效内容。',
  };
}

export function preparationReadiness(prep: PreparationState): PreparationReadiness {
  const blockers: string[] = [];
  const warnings: string[] = [];
  if (!hasEffectivePreparationInput(prep)) {
    blockers.push('请先填写核心信息点、选择 GEO 患者问题，或添加一份科普资料。');
  }
  const deniedReferences = deniedComplianceReferences(prep);
  const confirmableReferences = confirmableComplianceReferences(prep);
  if (deniedReferences.length) {
    blockers.push('包含明确不能用于患者教育的资料，请移出本次创作或更换资料。');
  }
  if (confirmableReferences.length && !isComplianceConfirmationValid(prep)) {
    blockers.push('包含受授权限制的内部资料，请确认资料允许用于本次创作及所选投放场景。');
  }
  if (prep.precheckJob?.status === 'running') {
    warnings.push('噜噜正在自动整理资料，请稍候。');
  } else if (prep.precheckJob?.status === 'failed') {
    warnings.push('资料自动整理暂时失败，生成前会自动重试或可使用现有内容继续。');
  }
  if (prep.recheck?.required) {
    warnings.push('创作准备内容已更新，生成前会自动重新检查受影响内容。');
  }
  const selected = selectedQuestions(prep);
  if (!selected.length) {
    warnings.push('未选择 GEO 患者问题，噜噜会根据已有创作输入自动归纳患者问题（标记为系统归纳）。');
  }
  if (selected.length > PREPARATION_SELECTED_QUESTION_LIMIT) {
    warnings.push(`已选择超过 ${PREPARATION_SELECTED_QUESTION_LIMIT} 条患者问题，请保留最多 ${PREPARATION_SELECTED_QUESTION_LIMIT} 条`);
  }
  const refs = includedComplianceReferences(prep);
  const refsWithContent = refs.filter((reference) => referenceHasUsableContent(reference));
  if (refs.length && !refsWithContent.length) {
    warnings.push('已添加的资料尚未读取到正文，请补充正文或上传原文文件。');
  }
  if (refsWithContent.length && !prep.precheck.ranAt) {
    warnings.push('资料将在生成前自动整理，预审结果仅作提醒，不影响资料纳入参考。');
  }
  if (refs.some((reference) => reference.precheck.status === 'warning')) {
    warnings.push('部分资料存在提醒项或未读取完整的内容，噜噜会保留全部上传资料继续整理。');
  }
  if (
    !refsWithContent.length &&
    (prep.coreInfo.coreMessagePoints.some((point) => point.content.trim()) ||
      Boolean(String(prep.coreInput || '').trim()))
  ) {
    warnings.push('当前缺少可用于支持具体医学结论的已核验医学依据；已保留现有资料作为参考（仅作提醒，不影响继续生成，最终以成片审核为准），建议补充原始文章或官方资料。');
  }
  if (prep.materialCompliance) {
    const metrics = materialComplianceMetrics(
      prep.materialCompliance,
      prep.references,
      prep.coreInfo.coreMessagePoints,
    );
    if (metrics.totalCoreMessages > 0 && metrics.usableEvidence === 0) {
      warnings.push('当前缺少可用于支持具体医学结论的已核验医学依据；已保留全部上传资料作为参考（仅作提醒，不影响继续生成，最终以成片审核为准）。');
    } else if (
      metrics.totalCoreMessages > 0 &&
      metrics.coveredCoreMessages < metrics.totalCoreMessages
    ) {
      const missing = metrics.totalCoreMessages - metrics.coveredCoreMessages;
      warnings.push(`有 ${missing} 条核心信息点暂未匹配到直接原文依据（仅作提醒），噜噜会结合全部上传资料继续创作，最终以成片审核为准。`);
    }
    const unresolved = unresolvedMaterialComplianceIssues(
      prep.materialCompliance,
      prep.references,
    );
    const blocking = unresolved.filter((issue) => issue.severity === 'BLOCKING');
    if (blocking.length) {
      warnings.push(`有 ${blocking.length} 项资料提醒仅作参考提醒，不影响继续生成，全部上传资料仍会纳入创作参考。`);
    }
    const pendingManual = unresolved.filter((issue) => issue.manualReviewStatus === 'pending');
    if (pendingManual.length) {
      warnings.push(`有 ${pendingManual.length} 项内容等待人工复核，复核结果仅作提醒，不会阻断资料参考与后续生成。`);
    }
  }
  for (const reference of refs) {
    if (reference.revalidation?.status === 'needs_revalidation') {
      warnings.push(`《${reference.title}》关联的资料有更新，仅作提醒，仍会作为参考资料使用，建议后续核对最新版本。`);
    }
  }
  if (!prep.coreInfo.channels.length) {
    warnings.push('未选择投放渠道，噜噜会按通用患教场景整理。');
  }
  if (prep.coreInfo.coreMessagePoints.length > CORE_MESSAGE_SUGGESTED_MAX) {
    warnings.push('核心信息点超过 5 条，建议合并聚焦');
  }
  return {
    ready: blockers.length === 0,
    blockers: [...new Set(blockers)],
    warnings: [...new Set(warnings)],
  };
}

export type PreparationAutoGateStatus = 'ready' | 'supplement' | 'blocked';
export type PreparationAutoGateTarget = 'core' | 'questions' | 'references' | 'other';

export interface PreparationAutoGateBlocker {
  code:
    | 'missing_input'
    | 'authorization_confirmation'
    | 'authorization_denied'
    | 'precheck_running'
    | 'precheck_failed'
    | 'precheck_incomplete'
    | 'required_evidence_missing'
    | 'other';
  title: string;
  detail: string;
  target: PreparationAutoGateTarget;
  referenceId?: string;
  /** 必须补充依据的具体创作要求（用于阻断说明，不展示笼统错误）。 */
  requirement?: string;
  /** 建议补充的资料类型或处理方式。 */
  suggestion?: string;
  /** 移除该要求后是否可以继续。 */
  canRemove?: boolean;
  /** false 表示只限制自动付费制作，手动选题/策略仍可继续。 */
  manualBlocking?: boolean;
}

export interface PreparationAutoGenerationGate {
  status: PreparationAutoGateStatus;
  canContinue: boolean;
  /** 手动模式（选题/策略准备）是否可继续；不包含自动模式专属的依据要求。 */
  manualCanContinue?: boolean;
  needsEvidenceSupplement: boolean;
  usableEvidenceCount: number;
  totalCoreMessages: number;
  coveredCoreMessages: number;
  missingCoreMessages: string[];
  /** 无依据且可安全省略、不会生成的具体医学结论。 */
  omittedClaims?: string[];
  missingMaterialTypes: string[];
  blockers: PreparationAutoGateBlocker[];
  warnings: string[];
}

function verifiedUsableEvidence(prep: PreparationState) {
  const assessment = prep.materialCompliance;
  const activeRefs = includedComplianceReferences(prep).filter(
    (reference: PreparationReference) =>
      reference.allowExternalModel !== false && reference.allowAIProcessing !== false,
  );
  const activeIds = new Set(activeRefs.map((reference: PreparationReference) => reference.id));
  const excludedIds = new Set(assessment?.excludedMaterialIds || []);
  const evidence = (assessment?.evidence || []).filter((item) => {
    if (!activeIds.has(item.materialId) || excludedIds.has(item.materialId)) return false;
    if (item.usagePermission === 'DENIED') return false;
    return Boolean(String(item.claim || '').trim() || String(item.originalQuote || '').trim());
  });
  const seen = new Set(evidence.map((item) => item.evidenceId));
  for (const reference of activeRefs) {
    if (!referenceHasUsableContent(reference) && !String(reference.content || '').trim()) continue;
    if (evidence.some((item) => item.materialId === reference.id)) continue;
    const evidenceId = `E-ref-${reference.id}`;
    if (seen.has(evidenceId)) continue;
    seen.add(evidenceId);
    const quote = (String(reference.content || '').trim() || reference.title || reference.url || '')
      .slice(0, 400);
    if (!quote) continue;
    evidence.push({
      evidenceId,
      materialId: reference.id,
      materialVersion: String(reference.materialVersion || 1),
      claim: (reference.title || quote).slice(0, 160),
      originalQuote: quote,
      section: '正文摘录',
      positionLabel: '正文',
      sourceTitle: reference.title,
      ...(reference.sourceType ? { sourceType: reference.sourceType } : {}),
      ...(reference.url ? { url: reference.url } : {}),
      sourceVerification: 'VERIFIED',
      usagePermission: 'NOT_APPLICABLE',
      status: 'PARTIAL',
      relatedMessageIds: [],
      source: 'rule',
    });
  }
  return evidence;
}

export function preparationNeedsEvidenceSupplement(prep: PreparationState): boolean {
  const included = includedComplianceReferences(prep);
  const refsWithContent = included.filter((reference) =>
    referenceHasUsableContent(reference),
  );
  const hasCoreRequest =
    prep.coreInfo.coreMessagePoints.some((point) => point.content.trim()) ||
    Boolean(String(prep.coreInput || '').trim());
  if (!refsWithContent.length && (hasCoreRequest || included.length > 0)) return true;
  if (!prep.materialCompliance) return hasCoreRequest;
  const usableEvidence = verifiedUsableEvidence(prep);
  const corePoints = prep.coreInfo.coreMessagePoints
    .map((point, index) => ({ point, code: `M${String(index + 1).padStart(2, '0')}` }))
    .filter(({ point }) => Boolean(point.content.trim()));
  const covered = corePoints.filter(({ point, code }) =>
    usableEvidence.some((evidence) =>
      evidence.relatedMessageIds.some((id) => id === point.id || id.toUpperCase() === code),
    ),
  ).length;
  return (
    corePoints.length > 0 &&
    (usableEvidence.length === 0 || covered < corePoints.length)
  );
}

const OPTIONAL_MEDICAL_CLAIM_PATTERN =
  /(?:可以省略|可省略|可以删除|可删除|可以略过|可略过|不必保留|无需保留|不必提及|不用保留|不必说明|不用说明|不强制|可选|如果(?:没有|无|缺少)[^，。；;]{0,20}(?:依据|资料)[^，。；;]{0,12}(?:省略|不提|去掉|删除))/u;

const MANDATORY_MEDICAL_CLAIM_PATTERN =
  /(?:必须|务必|一定要|不可省略|不能省略|不可删除|不能删除|必须保留|必须说明|必须写出|必须提及|不得省略|不能删掉|明确要求)/u;

const CONCRETE_MEDICAL_CONTEXT_PATTERN =
  /(?:药|药品|药物|用药|剂量|服用|口服|注射|治疗方案|疗程|适应症|疗效|有效率|治愈率|生存率|风险|发生率|降低|减少|提高|增加|改善|缓解|预防|治疗|控制|血压|血糖|血脂|病毒|感染|复发|疾病|症状|患者|临床|指南)/iu;

const CONCRETE_MEDICAL_CLAIM_PATTERNS: readonly RegExp[] = [
  /\d+(?:\.\d+)?\s*(?:mg|毫克|μg|微克|g|克|ml|毫升|片|粒|IU|单位)(?:\s*[/每]\s*(?:日|天|次|周|小时))?/iu,
  /(?:每日|每天|每次)\s*(?:\d+(?:\.\d+)?\s*(?:mg|毫克|μg|微克|g|克|ml|毫升|片|粒|IU|单位)|[一二三四五六七八九十两半]+(?:片|粒|次|袋|支))/iu,
  /(?:适应症|用于治疗|可用于治疗|主治)/u,
  /\d+(?:\.\d+)?\s*(?:%|％|倍)/u,
  /(?:优于|相比[^，。；;]{0,20}(?:降低|减少|提高|增加|改善|缓解)|替代[^，。；;]{0,12}治疗|根治|治愈)/u,
  /(?:疗程|停药|换药|联合用药|维持治疗|初始治疗)/u,
];

/** 判断文本是否明确依赖具体剂量、治疗方案、适应症或疗效数据等关键医学结论。 */
export function isConcreteMedicalClaim(text: string): boolean {
  const value = String(text || '').trim();
  if (!value || !CONCRETE_MEDICAL_CONTEXT_PATTERN.test(value)) return false;
  return CONCRETE_MEDICAL_CLAIM_PATTERNS.some((pattern: RegExp) => pattern.test(value));
}

function normalizeMedicalClaimText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

function medicalClaimGrams(text: string): Set<string> {
  const grams = new Set<string>();
  for (let index = 0; index < text.length - 1; index += 1) {
    grams.add(text.slice(index, index + 2));
  }
  return grams;
}

function evidenceSupportsClaim(
  claim: string,
  usableEvidence: ReadonlyArray<{ claim?: string; originalQuote?: string }>,
): boolean {
  const normalized = normalizeMedicalClaimText(claim);
  if (!normalized) return false;
  const numericTokens = claim.match(/\d+(?:\.\d+)?/gu) || [];
  return usableEvidence.some((evidence) => {
    const haystack = `${evidence.claim || ''} ${evidence.originalQuote || ''}`;
    if (numericTokens.length && !numericTokens.every((token: string) => haystack.includes(token))) {
      return false;
    }
    const haystackNormalized = normalizeMedicalClaimText(haystack);
    if (!haystackNormalized) return false;
    if (haystackNormalized.includes(normalized)) return true;
    const grams = medicalClaimGrams(normalized);
    if (!grams.size) return false;
    let overlap = 0;
    grams.forEach((gram: string) => {
      if (haystackNormalized.includes(gram)) overlap += 1;
    });
    return overlap >= 2 && overlap / grams.size >= 0.25;
  });
}

function coreInputSentences(prep: PreparationState): string[] {
  return String(prep.coreInput || '')
    .split(/[。！？!?；;\n]+/u)
    .map((sentence: string) => sentence.trim())
    .filter(Boolean);
}

export function preparationAutoGenerationGate(
  prep: PreparationState,
  readiness: PreparationReadiness,
  needsEvidenceSupplement: boolean,
): PreparationAutoGenerationGate {
  const blockers: PreparationAutoGateBlocker[] = [];
  if (!hasEffectivePreparationInput(prep)) {
    blockers.push({
      code: 'missing_input',
      title: '还没有可用的创作内容',
      detail: '请先写下核心信息点、选择患者问题，或添加一份科普资料。',
      target: 'core',
    });
  }
  const deniedReferences = deniedComplianceReferences(prep);
  const confirmableReferences = confirmableComplianceReferences(prep);
  if (deniedReferences.length) {
    blockers.push({
      code: 'authorization_denied',
      title: `有 ${deniedReferences.length} 份资料不能用于患者教育`,
      detail: '请将资料移出本次创作，或更换为允许用于患者教育的资料。',
      target: 'references',
      referenceId: deniedReferences[0].id,
    });
  }
  if (confirmableReferences.length && !isComplianceConfirmationValid(prep)) {
    blockers.push({
      code: 'authorization_confirmation',
      title: `有 ${confirmableReferences.length} 份受限资料需要确认使用权限`,
      detail: '请先在资料卡片中确认使用权限，或将资料移出本次创作。',
      target: 'references',
      referenceId: confirmableReferences[0].id,
    });
  }
  // 资料预审仅作提醒：预审运行中/失败/未完成都不再阻断生成，直接保留现有资料继续。
  if (!blockers.length && !readiness.ready) {
    blockers.push({
      code: 'other',
      title: '创作准备还没完成',
      detail: readiness.blockers[0] || '请先处理标记的问题后再生成。',
      target: 'other',
    });
  }
  const usableEvidence = verifiedUsableEvidence(prep);
  const corePoints = prep.coreInfo.coreMessagePoints
    .map((point, index) => ({
      point,
      code: `M${String(index + 1).padStart(2, '0')}`,
    }))
    .filter(({ point }) => Boolean(point.content.trim()));
  const coveredCoreMessages = corePoints.filter(({ point, code }) =>
    usableEvidence.some((evidence) =>
      evidence.relatedMessageIds.some((id) => id === point.id || id.toUpperCase() === code),
    ),
  ).length;
  const missingPointEntries = corePoints.filter(
    ({ point, code }) =>
      !usableEvidence.some((evidence) =>
        evidence.relatedMessageIds.some((id) => id === point.id || id.toUpperCase() === code),
      ),
  );
  const missingCoreMessages = missingPointEntries.map(({ point }) => point.content.trim());
  const effectiveNeedsEvidence =
    needsEvidenceSupplement || (missingPointEntries.length > 0 && usableEvidence.length === 0);
  const requiredClaims: string[] = [];
  for (const { point } of missingPointEntries) {
    const content = point.content.trim();
    if (!content || !isConcreteMedicalClaim(content) || OPTIONAL_MEDICAL_CLAIM_PATTERN.test(content)) {
      continue;
    }
    if (point.priority !== 'must' && !MANDATORY_MEDICAL_CLAIM_PATTERN.test(content)) continue;
    if (!evidenceSupportsClaim(content, usableEvidence)) requiredClaims.push(content);
  }
  for (const sentence of coreInputSentences(prep)) {
    if (!isConcreteMedicalClaim(sentence) || OPTIONAL_MEDICAL_CLAIM_PATTERN.test(sentence)) {
      continue;
    }
    if (!MANDATORY_MEDICAL_CLAIM_PATTERN.test(sentence)) continue;
    if (!evidenceSupportsClaim(sentence, usableEvidence)) requiredClaims.push(sentence);
  }
  const uniqueRequiredClaims = [
    ...new Map(
      requiredClaims.map((claim: string) => [normalizeMedicalClaimText(claim), claim]),
    ).values(),
  ].slice(0, 5);
  const reminderWarnings: string[] = [...readiness.warnings];
  if (uniqueRequiredClaims.length) {
    const first = uniqueRequiredClaims[0];
    reminderWarnings.push(
      `提醒：创作要求中的「${first.slice(0, 80)}」${uniqueRequiredClaims.length > 1 ? `等 ${uniqueRequiredClaims.length} 项具体医学结论` : ''}暂未匹配到直接原文依据，噜噜会结合全部上传资料继续创作，建议后续补充资料，最终以成片审核为准。`,
    );
  }
  const omittedClaims = [
    ...new Map(
      [
        ...missingPointEntries
          .map(({ point }) => point.content.trim())
          .filter((content: string) => isConcreteMedicalClaim(content)),
        ...coreInputSentences(prep).filter(
          (sentence: string) =>
            isConcreteMedicalClaim(sentence) && !evidenceSupportsClaim(sentence, usableEvidence),
        ),
      ]
        .filter(
          (claim: string) =>
            !uniqueRequiredClaims.some(
              (required: string) =>
                normalizeMedicalClaimText(required) === normalizeMedicalClaimText(claim),
            ),
        )
        .map((claim: string) => [normalizeMedicalClaimText(claim), claim]),
    ).values(),
  ].slice(0, 8);
  const missingMaterialTypes = effectiveNeedsEvidence
    ? usableEvidence.length === 0
      ? ['原始文章或官方指南', '已批准的产品资料']
      : ['与未覆盖信息点对应的原始文章或官方指南']
    : [];
  return {
    status: blockers.length ? 'blocked' : effectiveNeedsEvidence ? 'supplement' : 'ready',
    canContinue: blockers.length === 0 && readiness.ready,
    manualCanContinue:
      readiness.ready && !blockers.some((item) => item.manualBlocking !== false),
    needsEvidenceSupplement: effectiveNeedsEvidence,
    usableEvidenceCount: usableEvidence.length,
    totalCoreMessages: corePoints.length,
    coveredCoreMessages,
    missingCoreMessages,
    omittedClaims,
    missingMaterialTypes,
    blockers,
    warnings: [...new Set(reminderWarnings)],
  };
}

export function licenseUsable(material: Pick<InternalMaterial, 'licenseStatus' | 'licenseExpiresAt'>): {
  usable: boolean;
  reason: string;
} {
  if (material.licenseStatus !== 'authorized') {
    return {
      usable: false,
      reason: `授权状态为「${LICENSE_STATUS_LABELS[material.licenseStatus] ?? '未确认授权'}」`,
    };
  }
  if (material.licenseExpiresAt) {
    const expiry = new Date(`${material.licenseExpiresAt}T23:59:59`);
    if (!Number.isNaN(expiry.getTime()) && expiry.getTime() < Date.now()) {
      return { usable: false, reason: `授权已于 ${material.licenseExpiresAt} 过期` };
    }
  }
  return { usable: true, reason: '授权有效' };
}
