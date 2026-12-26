import { detectAudienceUseRestriction } from './reference-governance';

export const MATERIAL_COMPLIANCE_AGENT = 'MaterialComplianceAgent';
export const MATERIAL_COMPLIANCE_AGENT_NAME = '资料合规预审智能体';
export const MATERIAL_COMPLIANCE_POLICY_VERSION = '2026-12-21-v1';

export const MATERIAL_COMPLIANCE_STATUSES = [
  'PASS',
  'REVIEW_REQUIRED',
  'BLOCKED',
  'UNVERIFIED',
  'ERROR',
] as const;
export type MaterialComplianceStatus = (typeof MATERIAL_COMPLIANCE_STATUSES)[number];

export const MATERIAL_COMPLIANCE_STATUS_LABELS: Record<MaterialComplianceStatus, string> = {
  PASS: '无明显提醒',
  REVIEW_REQUIRED: '有提醒',
  BLOCKED: '重点提醒',
  UNVERIFIED: '待留意',
  ERROR: '需人工核对',
};

export const MATERIAL_COMPLIANCE_STATUS_DESCRIPTIONS: Record<MaterialComplianceStatus, string> = {
  PASS: '资料已纳入后续策略与内容创作参考。',
  REVIEW_REQUIRED: '存在一些提醒项，仅作提醒，资料仍会全部纳入创作参考。',
  BLOCKED: '存在需要重点留意的表述，仅作提醒，资料仍会纳入创作参考并在成片审核时人工把关。',
  UNVERIFIED: '部分来源或事实暂未完成核验，仅作提醒，资料仍会纳入创作参考。',
  ERROR: '部分资料解析或智能检查未完成，仅作提醒，已保留原文继续使用。',
};

export const MATERIAL_COMPLIANCE_STATUS_TONES: Record<MaterialComplianceStatus, string> = {
  PASS: 'ok',
  REVIEW_REQUIRED: 'warn',
  BLOCKED: 'danger',
  UNVERIFIED: 'idle',
  ERROR: 'danger',
};

export const MATERIAL_PRECHECK_JOB_STAGES = [
  'parse',
  'source',
  'core',
  'evidence',
  'authorization',
  'report',
] as const;
export type MaterialPrecheckStage = (typeof MATERIAL_PRECHECK_JOB_STAGES)[number];

export const MATERIAL_PRECHECK_STAGE_LABELS: Record<MaterialPrecheckStage, string> = {
  parse: '正在解析参考资料…',
  source: '正在核验资料来源…',
  core: '正在检查核心信息点…',
  evidence: '正在匹配医学依据…',
  authorization: '正在检查使用权限…',
  report: '正在生成预审报告…',
};

export type MaterialPrecheckJobStatus = 'running' | 'completed' | 'failed';

export interface MaterialPrecheckJob {
  jobId: string;
  status: MaterialPrecheckJobStatus;
  stage: MaterialPrecheckStage;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  failedAt?: string;
  error?: string;
  attempt: number;
  requestedBy?: string;
  workflowId?: string;
  preparationVersion?: number;
  inputHash?: string;
  ruleVersion?: string;
  materialVersions?: Record<string, string>;
  selectedQuestionIds?: string[];
  changedScopes?: string[];
  incremental?: boolean;
}

export function normalizeMaterialPrecheckJob(value: unknown): MaterialPrecheckJob | undefined {
  const row = asRecord(value);
  const jobId = textOf(row.jobId, 100);
  if (!jobId) return undefined;
  const status: MaterialPrecheckJobStatus =
    row.status === 'completed' || row.status === 'failed' ? row.status : 'running';
  const stage: MaterialPrecheckStage =
    typeof row.stage === 'string' &&
    (MATERIAL_PRECHECK_JOB_STAGES as readonly string[]).includes(row.stage)
      ? (row.stage as MaterialPrecheckStage)
      : 'parse';
  const attemptNumber = Number(row.attempt);
  const versionNumber = Number(row.preparationVersion);
  const materialVersions: Record<string, string> = {};
  if (row.materialVersions && typeof row.materialVersions === 'object' && !Array.isArray(row.materialVersions)) {
    for (const [key, value] of Object.entries(row.materialVersions as Record<string, unknown>).slice(0, 80)) {
      const text = textOf(value, 160);
      if (textOf(key, 160) && text) materialVersions[textOf(key, 160)] = text;
    }
  }
  return {
    jobId,
    status,
    stage,
    startedAt: textOf(row.startedAt, 60) || new Date().toISOString(),
    updatedAt: textOf(row.updatedAt, 60) || new Date().toISOString(),
    ...(textOf(row.completedAt, 60) ? { completedAt: textOf(row.completedAt, 60) } : {}),
    ...(textOf(row.failedAt, 60) ? { failedAt: textOf(row.failedAt, 60) } : {}),
    ...(textOf(row.error, 800) ? { error: textOf(row.error, 800) } : {}),
    attempt: Number.isFinite(attemptNumber) && attemptNumber > 0 ? Math.floor(attemptNumber) : 1,
    ...(textOf(row.requestedBy, 120) ? { requestedBy: textOf(row.requestedBy, 120) } : {}),
    ...(textOf(row.workflowId, 80) ? { workflowId: textOf(row.workflowId, 80) } : {}),
    ...(Number.isFinite(versionNumber) && versionNumber > 0
      ? { preparationVersion: Math.floor(versionNumber) }
      : {}),
    ...(textOf(row.inputHash, 80) ? { inputHash: textOf(row.inputHash, 80) } : {}),
    ...(textOf(row.ruleVersion, 80) ? { ruleVersion: textOf(row.ruleVersion, 80) } : {}),
    ...(Object.keys(materialVersions).length ? { materialVersions } : {}),
    ...(Array.isArray(row.selectedQuestionIds)
      ? { selectedQuestionIds: listOfStrings(row.selectedQuestionIds, 60, 120) }
      : {}),
    ...(Array.isArray(row.changedScopes)
      ? { changedScopes: listOfStrings(row.changedScopes, 20, 60) }
      : {}),
    ...(row.incremental === true ? { incremental: true } : {}),
  };
}

export const isMaterialComplianceStatus = (value: unknown): value is MaterialComplianceStatus =>
  typeof value === 'string' &&
  (MATERIAL_COMPLIANCE_STATUSES as readonly string[]).includes(value);

export const MATERIAL_SOURCE_VERIFICATION_STATES = [
  'VERIFIED',
  'PENDING',
  'FAILED',
  'UNVERIFIED',
] as const;
export type MaterialSourceVerificationState = (typeof MATERIAL_SOURCE_VERIFICATION_STATES)[number];

export const MATERIAL_SOURCE_VERIFICATION_LABELS: Record<MaterialSourceVerificationState, string> = {
  VERIFIED: '来源已核验',
  PENDING: '来源待核验',
  FAILED: '来源核验失败',
  UNVERIFIED: '无法核验来源',
};

export const MATERIAL_USAGE_PERMISSIONS = [
  'ALLOWED',
  'DENIED',
  'REVIEW_REQUIRED',
  'NOT_APPLICABLE',
] as const;
export type MaterialUsagePermission = (typeof MATERIAL_USAGE_PERMISSIONS)[number];

export const MATERIAL_USAGE_PERMISSION_LABELS: Record<MaterialUsagePermission, string> = {
  ALLOWED: '授权允许',
  DENIED: '授权禁止',
  REVIEW_REQUIRED: '授权需确认',
  NOT_APPLICABLE: '不适用',
};

export const MATERIAL_MEDICAL_REVIEW_STATES = [
  'PASS',
  'REVIEW_REQUIRED',
  'BLOCKED',
  'UNVERIFIED',
  'ERROR',
] as const;
export type MaterialMedicalReviewState = (typeof MATERIAL_MEDICAL_REVIEW_STATES)[number];

export const MATERIAL_MEDICAL_REVIEW_LABELS: Record<MaterialMedicalReviewState, string> = {
  PASS: '医学审核通过',
  REVIEW_REQUIRED: '医学审核需确认',
  BLOCKED: '医学审核阻断',
  UNVERIFIED: '医学审核待核验',
  ERROR: '医学审核异常',
};

export const MATERIAL_COMPLIANCE_DIMENSIONS = [
  'SOURCE_AUTHENTICITY',
  'SOURCE_CREDIBILITY',
  'MEDICAL_EVIDENCE',
  'COMMUNICATION_RISK',
  'INTERNAL_AUTHORIZATION',
  'PRIVACY_SENSITIVE',
  'CORE_MESSAGE_COVERAGE',
] as const;
export type MaterialComplianceDimension = (typeof MATERIAL_COMPLIANCE_DIMENSIONS)[number];

export const MATERIAL_COMPLIANCE_DIMENSION_LABELS: Record<MaterialComplianceDimension, string> = {
  SOURCE_AUTHENTICITY: '来源真实性',
  SOURCE_CREDIBILITY: '来源可信度',
  MEDICAL_EVIDENCE: '医学事实依据',
  COMMUNICATION_RISK: '传播内容风险',
  INTERNAL_AUTHORIZATION: '内部资料授权',
  PRIVACY_SENSITIVE: '隐私及敏感信息',
  CORE_MESSAGE_COVERAGE: '核心信息点覆盖',
};

export const MATERIAL_ISSUE_SEVERITIES = ['BLOCKING', 'WARNING', 'INFO'] as const;
export type MaterialIssueSeverity = (typeof MATERIAL_ISSUE_SEVERITIES)[number];

export const MATERIAL_ISSUE_SEVERITY_LABELS: Record<MaterialIssueSeverity, string> = {
  BLOCKING: '重点提醒',
  WARNING: '提醒',
  INFO: '提示',
};

export const MATERIAL_ISSUE_SEVERITY_TONES: Record<MaterialIssueSeverity, string> = {
  BLOCKING: 'danger',
  WARNING: 'warn',
  INFO: 'info',
};

export const MATERIAL_ISSUE_CATEGORIES = [
  'SOURCE_UNTRACEABLE',
  'SOURCE_UNVERIFIED',
  'SOURCE_TITLE_MISMATCH',
  'SOURCE_METADATA_MISSING',
  'SOURCE_REPOST',
  'SOURCE_CONTENT_MISMATCH',
  'SOURCE_CREDIBILITY_UNKNOWN',
  'SOURCE_COMMERCIAL',
  'SOURCE_RETRACTED',
  'SOURCE_CORRECTION',
  'INSUFFICIENT_EVIDENCE',
  'MEDICAL_OVERSTATEMENT',
  'CORRELATION_CAUSATION',
  'GENERALIZATION',
  'UNIT_MISMATCH',
  'PRODUCT_INFO_MISMATCH',
  'ABSOLUTE_CLAIM',
  'EXAGGERATION',
  'UNSUPPORTED_COMPARISON',
  'FEAR_APPEAL',
  'MISLEADING_EXPRESSION',
  'UNAPPROVED_PRODUCT_INFO',
  'AUDIENCE_CHANNEL_MISMATCH',
  'AUDIENCE_RESTRICTION',
  'INTERNAL_AUTH_REVIEW',
  'INTERNAL_SCOPE',
  'INTERNAL_CHANNEL',
  'INTERNAL_EXPIRED',
  'INTERNAL_AI_PERMISSION',
  'INTERNAL_EXTERNAL_MODEL',
  'INTERNAL_PATIENT_EDUCATION',
  'INTERNAL_REVALIDATION',
  'PRIVACY_SENSITIVE',
  'CORE_MESSAGE_INSUFFICIENT_EVIDENCE',
  'CORE_MESSAGE_AUDIENCE',
  'CORE_MESSAGE_QUESTION_LINK',
  'CORE_MESSAGE_CONTRADICTION',
  'CORE_MESSAGE_UNUSABLE',
  'PROMPT_INJECTION',
  'PARSE_ERROR',
  'MODEL_ERROR',
] as const;
export type MaterialIssueCategory = (typeof MATERIAL_ISSUE_CATEGORIES)[number];

export const MATERIAL_ISSUE_CATEGORY_LABELS: Record<MaterialIssueCategory, string> = {
  SOURCE_UNTRACEABLE: '来源不可追溯',
  SOURCE_UNVERIFIED: '来源待核验',
  SOURCE_TITLE_MISMATCH: '标题不一致',
  SOURCE_METADATA_MISSING: '发表信息不完整',
  SOURCE_REPOST: '疑似转载',
  SOURCE_CONTENT_MISMATCH: '正文与原文不一致',
  SOURCE_CREDIBILITY_UNKNOWN: '来源机构未识别',
  SOURCE_COMMERCIAL: '疑似商业软文',
  SOURCE_RETRACTED: '已撤稿',
  SOURCE_CORRECTION: '存在更正或更新',
  INSUFFICIENT_EVIDENCE: '证据不足',
  MEDICAL_OVERSTATEMENT: '过度扩大研究结论',
  CORRELATION_CAUSATION: '相关性表述为因果性',
  GENERALIZATION: '泛化至所有患者',
  UNIT_MISMATCH: '数字或统计单位不一致',
  PRODUCT_INFO_MISMATCH: '产品表达与批准资料不一致',
  ABSOLUTE_CLAIM: '绝对化疗效表述',
  EXAGGERATION: '夸大或无法证实',
  UNSUPPORTED_COMPARISON: '缺乏依据的优越性比较',
  FEAR_APPEAL: '不恰当的恐惧引导',
  MISLEADING_EXPRESSION: '可能误导患者',
  UNAPPROVED_PRODUCT_INFO: '未经批准的产品信息',
  AUDIENCE_CHANNEL_MISMATCH: '与受众或投放渠道不匹配',
  AUDIENCE_RESTRICTION: '原文限定受众或用途',
  INTERNAL_AUTH_REVIEW: '内部审核状态无效',
  INTERNAL_SCOPE: '使用范围不允许',
  INTERNAL_CHANNEL: '投放渠道未授权',
  INTERNAL_EXPIRED: '资料已过期',
  INTERNAL_AI_PERMISSION: '禁止 AI 处理',
  INTERNAL_EXTERNAL_MODEL: '禁止外部模型处理',
  INTERNAL_PATIENT_EDUCATION: '不允许患者教育使用',
  INTERNAL_REVALIDATION: '资料已更新或失效',
  PRIVACY_SENSITIVE: '包含隐私或敏感信息',
  CORE_MESSAGE_INSUFFICIENT_EVIDENCE: '核心信息点缺少可靠依据',
  CORE_MESSAGE_AUDIENCE: '核心信息点与目标人群不匹配',
  CORE_MESSAGE_QUESTION_LINK: '核心信息点未关联患者问题',
  CORE_MESSAGE_CONTRADICTION: '核心信息点存在矛盾',
  CORE_MESSAGE_UNUSABLE: '核心信息点不可使用',
  PROMPT_INJECTION: '疑似指令性文字',
  PARSE_ERROR: '资料解析失败',
  MODEL_ERROR: '模型审核失败',
};

export const MATERIAL_ISSUE_RESOLUTION_ACTIONS = [
  'supplemented',
  'modified',
  'excluded',
  'manual_review',
] as const;
export type MaterialIssueResolutionAction = (typeof MATERIAL_ISSUE_RESOLUTION_ACTIONS)[number];

export const MATERIAL_ISSUE_RESOLUTION_LABELS: Record<MaterialIssueResolutionAction, string> = {
  supplemented: '已补充资料',
  modified: '已修改内容',
  excluded: '已排除相关信息',
  manual_review: '已提交人工复核',
};

export const MATERIAL_MANUAL_REVIEW_STATUSES = [
  'pending',
  'approved',
  'returned',
  'prohibited',
  'cancelled',
] as const;
export type MaterialManualReviewStatus = (typeof MATERIAL_MANUAL_REVIEW_STATUSES)[number];

export const MATERIAL_MANUAL_REVIEW_STATUS_LABELS: Record<MaterialManualReviewStatus, string> = {
  pending: '待人工复核',
  approved: '人工复核已确认可用',
  returned: '人工复核已退回补充',
  prohibited: '人工复核禁止使用',
  cancelled: '复核任务已取消',
};

export const MATERIAL_REVIEW_DECISIONS = ['approve', 'return', 'prohibit'] as const;
export type MaterialReviewDecision = (typeof MATERIAL_REVIEW_DECISIONS)[number];

export const MATERIAL_REVIEW_DECISION_LABELS: Record<MaterialReviewDecision, string> = {
  approve: '确认可用范围',
  return: '退回补充',
  prohibit: '标记禁止使用',
};

export const MATERIAL_REVIEW_SCOPES = [
  'patient_education',
  'internal_reference',
  'single_content',
] as const;
export type MaterialReviewScope = (typeof MATERIAL_REVIEW_SCOPES)[number];

export const MATERIAL_REVIEW_SCOPE_LABELS: Record<MaterialReviewScope, string> = {
  patient_education: '患者教育可用',
  internal_reference: '仅内部参考',
  single_content: '仅本次内容使用',
};

export const MATERIAL_REVIEW_TASK_TYPE_LABELS = {
  material: '资料复核',
  film: '成片审核',
} as const;

export const isMaterialIssueResolutionAction = (
  value: unknown,
): value is MaterialIssueResolutionAction =>
  typeof value === 'string' &&
  (MATERIAL_ISSUE_RESOLUTION_ACTIONS as readonly string[]).includes(value);

export interface MaterialComplianceMaterial {
  materialId: string;
  title?: string;
  version?: string;
  sourceVerification: MaterialSourceVerificationState;
  usagePermission: MaterialUsagePermission;
  medicalReview: MaterialMedicalReviewState;
  status: MaterialComplianceStatus;
  issueIds: string[];
}

export const MATERIAL_EVIDENCE_STATUSES = [
  'SUPPORTED',
  'PARTIAL',
  'UNSUPPORTED',
  'UNVERIFIED',
] as const;
export type MaterialEvidenceStatus = (typeof MATERIAL_EVIDENCE_STATUSES)[number];

export const MATERIAL_EVIDENCE_STATUS_LABELS: Record<MaterialEvidenceStatus, string> = {
  SUPPORTED: '原文支持',
  PARTIAL: '部分支持',
  UNSUPPORTED: '无原文支持',
  UNVERIFIED: '待核验',
};

export interface MaterialComplianceEvidence {
  evidenceId: string;
  materialId: string;
  materialVersion: string;
  claim: string;
  originalQuote: string;
  pageNumber?: number;
  section?: string;
  paragraphNumber?: number;
  positionLabel?: string;
  sourceTitle?: string;
  sourceType?: string;
  publisher?: string;
  url?: string;
  sourceVerification?: MaterialSourceVerificationState;
  usagePermission?: MaterialUsagePermission;
  status: MaterialEvidenceStatus;
  relatedMessageIds: string[];
  source?: 'rule' | 'ai';
}

export interface MaterialComplianceIssue {
  issueId: string;
  severity: MaterialIssueSeverity;
  category: MaterialIssueCategory;
  dimension: MaterialComplianceDimension;
  targetId: string;
  materialId?: string;
  originalText?: string;
  reason: string;
  suggestion?: string;
  /** 可直接应用的建议替换文字：核心信息点替换整条内容，资料问题替换 originalText 片段或整份内容。 */
  suggestedText?: string;
  suggestedScope?: 'target' | 'snippet';
  authorizationLocked?: boolean;
  resolved: boolean;
  resolution?: MaterialIssueResolutionAction;
  resolvedAt?: string;
  resolvedBy?: string;
  resolutionNote?: string;
  manualReviewTaskId?: string;
  manualReviewStatus?: MaterialManualReviewStatus;
  manualReviewNote?: string;
  manualReviewScope?: MaterialReviewScope;
  manualReviewRequestedAt?: string;
  manualReviewRequestedBy?: string;
  manualReviewedBy?: string;
  manualReviewedAt?: string;
  manualReviewMaterialVersion?: string;
  source: 'rule' | 'ai' | 'system';
}

export interface MaterialReviewIssueSnapshot {
  issueId: string;
  severity: MaterialIssueSeverity;
  category: MaterialIssueCategory;
  dimension: MaterialComplianceDimension;
  targetId: string;
  materialId?: string;
  originalText?: string;
  reason: string;
  suggestion?: string;
  suggestedText?: string;
  suggestedScope?: 'target' | 'snippet';
  authorizationLocked: boolean;
}

export interface MaterialReviewMaterialSnapshot {
  title: string;
  sourceType?: string;
  publisher?: string;
  url?: string;
  version?: string;
  sourceVerification: MaterialSourceVerificationState;
  usagePermission: MaterialUsagePermission;
  content?: string;
}

export interface MaterialReviewTask {
  taskId: string;
  taskType: 'material';
  issueId: string;
  materialId?: string;
  materialTitle: string;
  materialVersion: string;
  issue: MaterialReviewIssueSnapshot;
  materialSnapshot?: MaterialReviewMaterialSnapshot;
  evidence: MaterialComplianceEvidence[];
  status: MaterialManualReviewStatus;
  requestedBy: string;
  requestedByName?: string;
  requestedAt: string;
  assigneeId?: string;
  assigneeName?: string;
  decidedBy?: string;
  decidedByName?: string;
  decidedAt?: string;
  decision?: MaterialReviewDecision;
  scope?: MaterialReviewScope;
  note?: string;
  authorizationLocked: boolean;
}

export interface MaterialComplianceAssessment {
  assessmentId: string;
  status: MaterialComplianceStatus;
  summary: string;
  materials: MaterialComplianceMaterial[];
  evidence: MaterialComplianceEvidence[];
  issues: MaterialComplianceIssue[];
  excludedMaterialIds: string[];
  requiresHumanReview: boolean;
  engine: 'rules' | 'rules+ai';
  agent: typeof MATERIAL_COMPLIANCE_AGENT;
  policyVersion: string;
  evaluatedAt: string;
  contextSignature: string;
  llmNote?: string;
  privacyScanned: boolean;
  externalModelUsed: boolean;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const textOf = (value: unknown, limit = 2000): string => {
  if (typeof value === 'string') return value.trim().slice(0, limit);
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value).slice(0, limit);
  }
  return '';
};

const listOfStrings = (value: unknown, limit = 30, itemLimit = 200): string[] => {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const text = textOf(item, itemLimit);
    if (text && !out.includes(text)) out.push(text);
    if (out.length >= limit) break;
  }
  return out;
};

const isSeverity = (value: unknown): value is MaterialIssueSeverity =>
  typeof value === 'string' && (MATERIAL_ISSUE_SEVERITIES as readonly string[]).includes(value);

const isDimension = (value: unknown): value is MaterialComplianceDimension =>
  typeof value === 'string' &&
  (MATERIAL_COMPLIANCE_DIMENSIONS as readonly string[]).includes(value);

const isCategory = (value: unknown): value is MaterialIssueCategory =>
  typeof value === 'string' && (MATERIAL_ISSUE_CATEGORIES as readonly string[]).includes(value);

const isSourceVerificationState = (value: unknown): value is MaterialSourceVerificationState =>
  typeof value === 'string' &&
  (MATERIAL_SOURCE_VERIFICATION_STATES as readonly string[]).includes(value);

const isUsagePermission = (value: unknown): value is MaterialUsagePermission =>
  typeof value === 'string' &&
  (MATERIAL_USAGE_PERMISSIONS as readonly string[]).includes(value);

const isMedicalReviewState = (value: unknown): value is MaterialMedicalReviewState =>
  typeof value === 'string' &&
  (MATERIAL_MEDICAL_REVIEW_STATES as readonly string[]).includes(value);

const isEvidenceStatus = (value: unknown): value is MaterialEvidenceStatus =>
  typeof value === 'string' &&
  (MATERIAL_EVIDENCE_STATUSES as readonly string[]).includes(value);

const isManualReviewStatus = (value: unknown): value is MaterialManualReviewStatus =>
  typeof value === 'string' &&
  (MATERIAL_MANUAL_REVIEW_STATUSES as readonly string[]).includes(value);

const isReviewDecision = (value: unknown): value is MaterialReviewDecision =>
  typeof value === 'string' &&
  (MATERIAL_REVIEW_DECISIONS as readonly string[]).includes(value);

const isReviewScope = (value: unknown): value is MaterialReviewScope =>
  typeof value === 'string' && (MATERIAL_REVIEW_SCOPES as readonly string[]).includes(value);

export function normalizeMaterialComplianceEvidence(value: unknown): MaterialComplianceEvidence | null {
  const entry = asRecord(value);
  const evidenceId = textOf(entry.evidenceId, 80);
  const materialId = textOf(entry.materialId, 160);
  const claim = textOf(entry.claim, 600);
  const originalQuote = textOf(entry.originalQuote, 1000);
  if (!evidenceId || !materialId || !claim || !originalQuote) return null;
  const pageNumber = Number(entry.pageNumber);
  const paragraphNumber = Number(entry.paragraphNumber);
  return {
    evidenceId,
    materialId,
    materialVersion: textOf(entry.materialVersion, 40) || '1',
    claim,
    originalQuote,
    ...(Number.isFinite(pageNumber) && pageNumber > 0 ? { pageNumber: Math.round(pageNumber) } : {}),
    ...(textOf(entry.section, 120) ? { section: textOf(entry.section, 120) } : {}),
    ...(Number.isFinite(paragraphNumber) && paragraphNumber > 0
      ? { paragraphNumber: Math.round(paragraphNumber) }
      : {}),
    ...(textOf(entry.positionLabel, 120) ? { positionLabel: textOf(entry.positionLabel, 120) } : {}),
    ...(textOf(entry.sourceTitle, 300) ? { sourceTitle: textOf(entry.sourceTitle, 300) } : {}),
    ...(textOf(entry.sourceType, 80) ? { sourceType: textOf(entry.sourceType, 80) } : {}),
    ...(textOf(entry.publisher, 200) ? { publisher: textOf(entry.publisher, 200) } : {}),
    ...(textOf(entry.url, 600) ? { url: textOf(entry.url, 600) } : {}),
    ...(isSourceVerificationState(entry.sourceVerification)
      ? { sourceVerification: entry.sourceVerification }
      : {}),
    ...(isUsagePermission(entry.usagePermission) ? { usagePermission: entry.usagePermission } : {}),
    status: isEvidenceStatus(entry.status) ? entry.status : 'UNVERIFIED',
    relatedMessageIds: listOfStrings(entry.relatedMessageIds, 20, 80),
    ...(entry.source === 'rule' || entry.source === 'ai' ? { source: entry.source } : {}),
  };
}

export function normalizeMaterialComplianceIssue(value: unknown): MaterialComplianceIssue | null {
  const row = asRecord(value);
  const issueId = textOf(row.issueId, 80);
  const reason = textOf(row.reason, 600);
  if (!issueId || !reason) return null;
  const category: MaterialIssueCategory = isCategory(row.category)
    ? row.category
    : 'MISLEADING_EXPRESSION';
  const dimension: MaterialComplianceDimension = isDimension(row.dimension)
    ? row.dimension
    : 'COMMUNICATION_RISK';
  const severity: MaterialIssueSeverity = isSeverity(row.severity) ? row.severity : 'WARNING';
  const resolution = isMaterialIssueResolutionAction(row.resolution) ? row.resolution : undefined;
  const manualReviewStatus =
    typeof row.manualReviewStatus === 'string' &&
    (MATERIAL_MANUAL_REVIEW_STATUSES as readonly string[]).includes(row.manualReviewStatus)
      ? (row.manualReviewStatus as MaterialManualReviewStatus)
      : undefined;
  const manualReviewScope =
    typeof row.manualReviewScope === 'string' &&
    (MATERIAL_REVIEW_SCOPES as readonly string[]).includes(row.manualReviewScope)
      ? (row.manualReviewScope as MaterialReviewScope)
      : undefined;
  return {
    issueId,
    severity,
    category,
    dimension,
    targetId: textOf(row.targetId, 160) || 'project',
    ...(textOf(row.materialId, 160) ? { materialId: textOf(row.materialId, 160) } : {}),
    ...(textOf(row.originalText, 600) ? { originalText: textOf(row.originalText, 600) } : {}),
    reason,
    ...(textOf(row.suggestion, 600) ? { suggestion: textOf(row.suggestion, 600) } : {}),
    ...(typeof row.suggestedText === 'string'
      ? { suggestedText: row.suggestedText.trim().slice(0, 8000) }
      : {}),
    ...(row.suggestedScope === 'target' || row.suggestedScope === 'snippet'
      ? { suggestedScope: row.suggestedScope }
      : {}),
    ...(row.authorizationLocked === true ? { authorizationLocked: true } : {}),
    resolved: row.resolved === true,
    ...(resolution ? { resolution } : {}),
    ...(textOf(row.resolvedAt, 60) ? { resolvedAt: textOf(row.resolvedAt, 60) } : {}),
    ...(textOf(row.resolvedBy, 120) ? { resolvedBy: textOf(row.resolvedBy, 120) } : {}),
    ...(textOf(row.resolutionNote, 600) ? { resolutionNote: textOf(row.resolutionNote, 600) } : {}),
    ...(textOf(row.manualReviewTaskId, 100)
      ? { manualReviewTaskId: textOf(row.manualReviewTaskId, 100) }
      : {}),
    ...(manualReviewStatus ? { manualReviewStatus } : {}),
    ...(textOf(row.manualReviewNote, 600)
      ? { manualReviewNote: textOf(row.manualReviewNote, 600) }
      : {}),
    ...(manualReviewScope ? { manualReviewScope } : {}),
    ...(textOf(row.manualReviewRequestedAt, 60)
      ? { manualReviewRequestedAt: textOf(row.manualReviewRequestedAt, 60) }
      : {}),
    ...(textOf(row.manualReviewRequestedBy, 120)
      ? { manualReviewRequestedBy: textOf(row.manualReviewRequestedBy, 120) }
      : {}),
    ...(textOf(row.manualReviewedBy, 120)
      ? { manualReviewedBy: textOf(row.manualReviewedBy, 120) }
      : {}),
    ...(textOf(row.manualReviewedAt, 60)
      ? { manualReviewedAt: textOf(row.manualReviewedAt, 60) }
      : {}),
    ...(textOf(row.manualReviewMaterialVersion, 40)
      ? { manualReviewMaterialVersion: textOf(row.manualReviewMaterialVersion, 40) }
      : {}),
    source: row.source === 'ai' || row.source === 'system' ? row.source : 'rule',
  };
}

export function normalizeMaterialComplianceAssessment(
  value: unknown,
): MaterialComplianceAssessment | undefined {
  const row = asRecord(value);
  if (!Object.keys(row).length) return undefined;
  const status = isMaterialComplianceStatus(row.status) ? row.status : 'UNVERIFIED';
  const materials: MaterialComplianceMaterial[] = [];
  if (Array.isArray(row.materials)) {
    for (const item of row.materials.slice(0, 80)) {
      const entry = asRecord(item);
      const materialId = textOf(entry.materialId, 160);
      if (!materialId) continue;
      materials.push({
        materialId,
        ...(textOf(entry.title, 300) ? { title: textOf(entry.title, 300) } : {}),
        ...(textOf(entry.version, 80) ? { version: textOf(entry.version, 80) } : {}),
        sourceVerification: isSourceVerificationState(entry.sourceVerification)
          ? entry.sourceVerification
          : 'UNVERIFIED',
        usagePermission: isUsagePermission(entry.usagePermission)
          ? entry.usagePermission
          : 'NOT_APPLICABLE',
        medicalReview: isMedicalReviewState(entry.medicalReview)
          ? entry.medicalReview
          : 'UNVERIFIED',
        status: isMaterialComplianceStatus(entry.status) ? entry.status : 'UNVERIFIED',
        issueIds: listOfStrings(entry.issueIds, 80, 100),
      });
    }
  }
  const evidence: MaterialComplianceEvidence[] = [];
  if (Array.isArray(row.evidence)) {
    for (const item of row.evidence.slice(0, 80)) {
      const normalized = normalizeMaterialComplianceEvidence(item);
      if (normalized) evidence.push(normalized);
    }
  }
  const issues: MaterialComplianceIssue[] = [];
  if (Array.isArray(row.issues)) {
    for (const item of row.issues.slice(0, 200)) {
      const issue = normalizeMaterialComplianceIssue(item);
      if (issue) issues.push(issue);
    }
  }
  return {
    assessmentId: textOf(row.assessmentId, 80) || 'A-unknown',
    status,
    summary: textOf(row.summary, 1000) || MATERIAL_COMPLIANCE_STATUS_LABELS[status],
    materials,
    evidence,
    issues,
    excludedMaterialIds: listOfStrings(row.excludedMaterialIds, 60, 160),
    requiresHumanReview: row.requiresHumanReview === true,
    engine: row.engine === 'rules+ai' ? 'rules+ai' : 'rules',
    agent: MATERIAL_COMPLIANCE_AGENT,
    policyVersion: textOf(row.policyVersion, 60) || MATERIAL_COMPLIANCE_POLICY_VERSION,
    evaluatedAt: textOf(row.evaluatedAt, 60) || new Date().toISOString(),
    contextSignature: textOf(row.contextSignature, 80),
    ...(textOf(row.llmNote, 600) ? { llmNote: textOf(row.llmNote, 600) } : {}),
    privacyScanned: row.privacyScanned !== false,
    externalModelUsed: row.externalModelUsed === true,
  };
}

export function normalizeMaterialReviewTask(value: unknown): MaterialReviewTask | null {
  const row = asRecord(value);
  const taskId = textOf(row.taskId, 100);
  const issueId = textOf(row.issueId, 100);
  const materialTitle = textOf(row.materialTitle, 300);
  const issueRow = asRecord(row.issue);
  const reason = textOf(issueRow.reason, 600);
  if (!taskId || !issueId || !materialTitle || !reason) return null;
  const status: MaterialManualReviewStatus = isManualReviewStatus(row.status)
    ? row.status
    : 'pending';
  const issue: MaterialReviewIssueSnapshot = {
    issueId: textOf(issueRow.issueId, 100) || issueId,
    severity: isSeverity(issueRow.severity) ? issueRow.severity : 'WARNING',
    category: isCategory(issueRow.category) ? issueRow.category : 'INSUFFICIENT_EVIDENCE',
    dimension: isDimension(issueRow.dimension) ? issueRow.dimension : 'MEDICAL_EVIDENCE',
    targetId: textOf(issueRow.targetId, 160) || 'project',
    ...(textOf(issueRow.materialId, 160) ? { materialId: textOf(issueRow.materialId, 160) } : {}),
    ...(textOf(issueRow.originalText, 600)
      ? { originalText: textOf(issueRow.originalText, 600) }
      : {}),
    reason,
    ...(textOf(issueRow.suggestion, 600) ? { suggestion: textOf(issueRow.suggestion, 600) } : {}),
    ...(typeof issueRow.suggestedText === 'string'
      ? { suggestedText: issueRow.suggestedText.trim().slice(0, 600) }
      : {}),
    authorizationLocked: issueRow.authorizationLocked === true,
  };
  const snapshotRow = asRecord(row.materialSnapshot);
  const snapshotTitle = textOf(snapshotRow.title, 300);
  const materialSnapshot: MaterialReviewMaterialSnapshot | undefined = snapshotTitle
    ? {
        title: snapshotTitle,
        ...(textOf(snapshotRow.sourceType, 80)
          ? { sourceType: textOf(snapshotRow.sourceType, 80) }
          : {}),
        ...(textOf(snapshotRow.publisher, 200)
          ? { publisher: textOf(snapshotRow.publisher, 200) }
          : {}),
        ...(textOf(snapshotRow.url, 600) ? { url: textOf(snapshotRow.url, 600) } : {}),
        ...(textOf(snapshotRow.version, 40) ? { version: textOf(snapshotRow.version, 40) } : {}),
        sourceVerification: isSourceVerificationState(snapshotRow.sourceVerification)
          ? snapshotRow.sourceVerification
          : 'UNVERIFIED',
        usagePermission: isUsagePermission(snapshotRow.usagePermission)
          ? snapshotRow.usagePermission
          : 'NOT_APPLICABLE',
        ...(textOf(snapshotRow.content, 8000)
          ? { content: textOf(snapshotRow.content, 8000) }
          : {}),
      }
    : undefined;
  const evidence: MaterialComplianceEvidence[] = [];
  if (Array.isArray(row.evidence)) {
    for (const item of row.evidence.slice(0, 30)) {
      const normalized = normalizeMaterialComplianceEvidence(item);
      if (normalized) evidence.push(normalized);
    }
  }
  const decision = isReviewDecision(row.decision) ? row.decision : undefined;
  const scope = isReviewScope(row.scope) ? row.scope : undefined;
  return {
    taskId,
    taskType: 'material',
    issueId,
    ...(textOf(row.materialId, 160) ? { materialId: textOf(row.materialId, 160) } : {}),
    materialTitle,
    materialVersion: textOf(row.materialVersion, 40) || '1',
    issue,
    ...(materialSnapshot ? { materialSnapshot } : {}),
    evidence,
    status,
    requestedBy: textOf(row.requestedBy, 120) || 'system',
    ...(textOf(row.requestedByName, 120)
      ? { requestedByName: textOf(row.requestedByName, 120) }
      : {}),
    requestedAt: textOf(row.requestedAt, 60) || new Date().toISOString(),
    ...(textOf(row.assigneeId, 120) ? { assigneeId: textOf(row.assigneeId, 120) } : {}),
    ...(textOf(row.assigneeName, 120) ? { assigneeName: textOf(row.assigneeName, 120) } : {}),
    ...(textOf(row.decidedBy, 120) ? { decidedBy: textOf(row.decidedBy, 120) } : {}),
    ...(textOf(row.decidedByName, 120)
      ? { decidedByName: textOf(row.decidedByName, 120) }
      : {}),
    ...(textOf(row.decidedAt, 60) ? { decidedAt: textOf(row.decidedAt, 60) } : {}),
    ...(decision ? { decision } : {}),
    ...(scope ? { scope } : {}),
    ...(textOf(row.note, 1000) ? { note: textOf(row.note, 1000) } : {}),
    authorizationLocked: row.authorizationLocked === true || issue.authorizationLocked,
  };
}

export function normalizeMaterialReviewTasks(value: unknown): MaterialReviewTask[] {
  if (!Array.isArray(value)) return [];
  const tasks: MaterialReviewTask[] = [];
  for (const item of value.slice(0, 100)) {
    const task = normalizeMaterialReviewTask(item);
    if (task && !tasks.some((entry) => entry.taskId === task.taskId)) tasks.push(task);
  }
  return tasks;
}

export function isMaterialIssueAuthorizationLocked(
  issue: Pick<MaterialComplianceIssue, 'authorizationLocked' | 'dimension' | 'category'>,
): boolean {
  return (
    issue.authorizationLocked === true ||
    issue.dimension === 'INTERNAL_AUTHORIZATION' ||
    issue.category.startsWith('INTERNAL_')
  );
}

export function canRequestMaterialManualReview(
  issue: Pick<
    MaterialComplianceIssue,
    'resolved' | 'severity' | 'authorizationLocked' | 'dimension' | 'category' | 'manualReviewStatus'
  >,
): boolean {
  if (issue.resolved) return false;
  if (issue.severity !== 'WARNING') return false;
  if (isMaterialIssueAuthorizationLocked(issue)) return false;
  if (issue.manualReviewStatus === 'pending' || issue.manualReviewStatus === 'approved') {
    return false;
  }
  return true;
}

export interface MaterialComplianceMetrics {
  checkedMaterials: number;
  verifiedSources: number;
  usableEvidence: number;
  coveredCoreMessages: number;
  totalCoreMessages: number;
  pendingSupplements: number;
  blockingRisks: number;
  pendingManualReviews: number;
}

export function materialComplianceMetrics(
  assessment: MaterialComplianceAssessment | undefined,
  references: Array<{ id: string; included?: boolean }> = [],
  corePoints: Array<{ id: string; content?: string }> = [],
): MaterialComplianceMetrics {
  if (!assessment) {
    return {
      checkedMaterials: 0,
      verifiedSources: 0,
      usableEvidence: 0,
      coveredCoreMessages: 0,
      totalCoreMessages: corePoints.filter((point) => Boolean(point.content?.trim())).length,
      pendingSupplements: 0,
      blockingRisks: 0,
      pendingManualReviews: 0,
    };
  }
  const activeIds = references.length
    ? new Set(
        references
          .filter((reference) => reference.included !== false)
          .map((reference) => reference.id),
      )
    : new Set(
        assessment.materials
          .filter((material) => !assessment.excludedMaterialIds.includes(material.materialId))
          .map((material) => material.materialId),
      );
  const activeMaterials = assessment.materials.filter((material) =>
    activeIds.has(material.materialId),
  );
  const usableEvidence = assessment.evidence.filter(
    (evidence) =>
      activeIds.has(evidence.materialId) &&
      (evidence.status === 'SUPPORTED' || evidence.status === 'PARTIAL'),
  );
  const points = corePoints
    .map((point, index) => ({ point, code: `M${String(index + 1).padStart(2, '0')}` }))
    .filter((entry) => Boolean(entry.point.content?.trim()));
  const coveredCoreMessages = points.filter(({ point, code }) =>
    usableEvidence.some((evidence) =>
      evidence.relatedMessageIds.some((id) => id === point.id || id.toUpperCase() === code),
    ),
  ).length;
  const unresolved = unresolvedMaterialComplianceIssues(assessment, references);
  return {
    checkedMaterials: activeMaterials.length,
    verifiedSources: activeMaterials.filter(
      (material) => material.sourceVerification === 'VERIFIED',
    ).length,
    usableEvidence: usableEvidence.length,
    coveredCoreMessages,
    totalCoreMessages: points.length,
    pendingSupplements: unresolved.filter((issue) => issue.severity === 'WARNING').length,
    blockingRisks: unresolved.filter((issue) => issue.severity === 'BLOCKING').length,
    pendingManualReviews: unresolved.filter(
      (issue) => issue.manualReviewStatus === 'pending',
    ).length,
  };
}

export function materialStatusFromIssues(
  issues: MaterialComplianceIssue[],
  options: { unverified?: boolean; modelError?: boolean } = {},
): MaterialComplianceStatus {
  const unresolved = issues.filter((issue) => !issue.resolved);
  if (unresolved.some((issue) => issue.severity === 'BLOCKING')) return 'BLOCKED';
  if (options.modelError || unresolved.some((issue) => issue.category === 'MODEL_ERROR')) {
    return 'ERROR';
  }
  if (unresolved.some((issue) => issue.category === 'PARSE_ERROR')) return 'ERROR';
  if (options.unverified) return 'UNVERIFIED';
  if (unresolved.some((issue) => issue.severity === 'WARNING')) return 'REVIEW_REQUIRED';
  return 'PASS';
}

export function materialComplianceSummary(
  status: MaterialComplianceStatus,
  issues: MaterialComplianceIssue[],
  unverifiedCount = 0,
): string {
  const unresolved = issues.filter((issue) => !issue.resolved);
  const blocking = unresolved.filter((issue) => issue.severity === 'BLOCKING').length;
  const warning = unresolved.filter((issue) => issue.severity === 'WARNING').length;
  if (status === 'BLOCKED') {
    return `有 ${blocking || warning || 1} 项需要重点留意的地方，仅作提醒：所有上传资料都会全部纳入策略和内容参考，不影响继续生成，最终以成片审核为准。`;
  }
  if (status === 'ERROR') {
    return `有 ${warning || 1} 项检查暂未完成，仅作提醒：资料原文会保留并纳入参考，不影响继续生成，最终以成片审核为准。`;
  }
  if (status === 'UNVERIFIED') {
    return `有 ${unverifiedCount || warning || 1} 项来源或事实待留意，仅作提醒：资料仍会纳入创作参考，不影响继续生成，最终以成片审核为准。`;
  }
  if (status === 'REVIEW_REQUIRED') {
    return `有 ${warning} 项提醒，仅作提醒：不影响继续生成，所有上传资料都会纳入参考，最终以成片审核为准。`;
  }
  return '资料预审未发现明显提醒项，资料已纳入策略与内容创作参考，最终以成片审核为准。';
}

export function withDerivedAudienceRestrictionIssues(
  assessment: MaterialComplianceAssessment,
  references: Array<{ id: string; included?: boolean; content?: string }>,
): MaterialComplianceAssessment {
  const existingTargets = new Set(
    assessment.issues
      .filter((issue) => issue.category === 'AUDIENCE_RESTRICTION')
      .map((issue) => issue.materialId || issue.targetId),
  );
  const additions: MaterialComplianceIssue[] = [];
  for (const reference of references) {
    if (reference.included === false || !reference.content) continue;
    if (existingTargets.has(reference.id)) continue;
    const snippet = detectAudienceUseRestriction(reference.content);
    if (!snippet) continue;
    existingTargets.add(reference.id);
    additions.push({
      issueId: `derived-audience-restriction-${reference.id}`,
      severity: 'WARNING',
      category: 'AUDIENCE_RESTRICTION',
      dimension: 'COMMUNICATION_RISK',
      targetId: reference.id,
      materialId: reference.id,
      originalText: snippet,
      reason:
        '原文标注仅供医疗卫生专业人士基于学术目的参阅、非广告用途等受众/用途限制，用于患者教育传播前请核对受众范围与授权边界',
      suggestion:
        '保留原文声明；面向患者传播时请核对使用授权与受众范围，必要时改写为面向患者的合规表达',
      resolved: false,
      source: 'rule',
    });
  }
  if (!additions.length) return assessment;
  return recomputeMaterialComplianceAssessment(
    { ...assessment, issues: [...assessment.issues, ...additions] },
    references,
  );
}

export function recomputeMaterialComplianceAssessment(
  assessment: MaterialComplianceAssessment,
  references: Array<{ id: string; included?: boolean }>,
): MaterialComplianceAssessment {
  const excludedMaterialIds = references
    .filter((reference) => reference.included === false)
    .map((reference) => reference.id);
  const includedIds = new Set(
    references.filter((reference) => reference.included !== false).map((reference) => reference.id),
  );
  const materialIds = new Set(references.map((reference) => reference.id));
  const issues = assessment.issues.map((issue) => ({ ...issue }));
  const materials = assessment.materials.map((material) => {
    const ownIssues = issues.filter(
      (issue) =>
        issue.materialId === material.materialId ||
        (!issue.materialId && issue.targetId === material.materialId),
    );
    const status = materialStatusFromIssues(ownIssues, {
      unverified:
        material.sourceVerification === 'PENDING' ||
        material.sourceVerification === 'FAILED' ||
        material.sourceVerification === 'UNVERIFIED',
    });
    const medicalBlocked = ownIssues.some(
      (issue) =>
        !issue.resolved &&
        issue.severity === 'BLOCKING' &&
        (issue.dimension === 'MEDICAL_EVIDENCE' ||
          issue.dimension === 'COMMUNICATION_RISK' ||
          issue.dimension === 'PRIVACY_SENSITIVE' ||
          issue.dimension === 'CORE_MESSAGE_COVERAGE'),
    );
    const medicalWarning = ownIssues.some(
      (issue) =>
        !issue.resolved &&
        issue.severity === 'WARNING' &&
        (issue.dimension === 'MEDICAL_EVIDENCE' ||
          issue.dimension === 'COMMUNICATION_RISK' ||
          issue.dimension === 'CORE_MESSAGE_COVERAGE'),
    );
    const error = ownIssues.some(
      (issue) =>
        !issue.resolved &&
        (issue.category === 'MODEL_ERROR' || issue.category === 'PARSE_ERROR'),
    );
    const medicalReview: MaterialMedicalReviewState = error
      ? 'ERROR'
      : medicalBlocked
        ? 'BLOCKED'
        : status === 'UNVERIFIED'
          ? 'UNVERIFIED'
          : medicalWarning || status === 'REVIEW_REQUIRED'
            ? 'REVIEW_REQUIRED'
            : 'PASS';
    return {
      ...material,
      status,
      medicalReview,
      issueIds: ownIssues.map((issue) => issue.issueId),
    };
  });
  const relevantIssues = issues.filter((issue) => {
    if (issue.targetId === 'project') return true;
    if (materialIds.has(issue.targetId)) return includedIds.has(issue.targetId);
    return true;
  });
  const unresolved = relevantIssues.filter((issue) => !issue.resolved);
  const modelError = unresolved.some((issue) => issue.category === 'MODEL_ERROR');
  const anyUnverified =
    materials.some(
      (material) =>
        includedIds.has(material.materialId) &&
        (material.sourceVerification === 'PENDING' ||
          material.sourceVerification === 'FAILED' ||
          material.sourceVerification === 'UNVERIFIED'),
    ) || unresolved.some((issue) => issue.category === 'SOURCE_UNVERIFIED');
  const status: MaterialComplianceStatus =
    unresolved.some((issue) => issue.severity === 'BLOCKING')
      ? 'BLOCKED'
      : modelError || unresolved.some((issue) => issue.category === 'PARSE_ERROR')
        ? 'ERROR'
        : anyUnverified
          ? 'UNVERIFIED'
          : unresolved.some((issue) => issue.severity === 'WARNING')
            ? 'REVIEW_REQUIRED'
            : 'PASS';
  const unverifiedCount = materials.filter(
    (material) =>
      includedIds.has(material.materialId) &&
      (material.sourceVerification === 'PENDING' ||
        material.sourceVerification === 'FAILED' ||
        material.sourceVerification === 'UNVERIFIED'),
  ).length;
  return {
    ...assessment,
    status,
    materials,
    issues,
    excludedMaterialIds,
    requiresHumanReview:
      status !== 'PASS' ||
      issues.some(
        (issue) =>
          issue.manualReviewStatus === 'pending' ||
          (issue.resolution === 'manual_review' && issue.resolved),
      ),
    summary: materialComplianceSummary(status, relevantIssues, unverifiedCount),
  };
}

export function unresolvedMaterialComplianceIssues(
  assessment: MaterialComplianceAssessment | undefined,
  references: Array<{ id: string; included?: boolean }>,
): MaterialComplianceIssue[] {
  if (!assessment) return [];
  const includedIds = new Set(
    references.filter((reference) => reference.included !== false).map((reference) => reference.id),
  );
  const materialIds = new Set(references.map((reference) => reference.id));
  return assessment.issues.filter((issue) => {
    if (issue.resolved) return false;
    if (issue.targetId === 'project') return true;
    if (materialIds.has(issue.targetId)) return includedIds.has(issue.targetId);
    return true;
  });
}

export function materialComplianceIssueStats(
  assessment: MaterialComplianceAssessment | undefined,
  references: Array<{ id: string; included?: boolean }> = [],
): {
  blocking: number;
  warning: number;
  unverified: number;
  error: number;
  resolved: number;
} {
  if (!assessment) return { blocking: 0, warning: 0, unverified: 0, error: 0, resolved: 0 };
  const relevant = unresolvedMaterialComplianceIssues(assessment, references);
  const allRelevant = assessment.issues.filter((issue) => {
    if (issue.targetId === 'project') return true;
    if (references.some((reference) => reference.id === issue.targetId)) {
      return references.some(
        (reference) => reference.id === issue.targetId && reference.included !== false,
      );
    }
    return true;
  });
  return {
    blocking: relevant.filter((issue) => issue.severity === 'BLOCKING').length,
    warning: relevant.filter((issue) => issue.severity === 'WARNING').length,
    unverified: relevant.filter(
      (issue) => issue.category === 'SOURCE_UNVERIFIED' || issue.severity === 'INFO',
    ).length,
    error: relevant.filter(
      (issue) => issue.category === 'MODEL_ERROR' || issue.category === 'PARSE_ERROR',
    ).length,
    resolved: allRelevant.filter((issue) => issue.resolved).length,
  };
}
