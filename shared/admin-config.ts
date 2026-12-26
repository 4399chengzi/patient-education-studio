import {
  INTERNAL_MATERIAL_USAGE_SCOPES,
  REFERENCE_SOURCE_TYPES,
  isInternalMaterialUsageScope,
  isReferenceSourceType,
  type InternalMaterialUsageScope,
  type ReferenceSourceType,
} from './reference-governance';

export const ADMIN_CONFIG_VERSION = '2026-12-21-v1';

export const DEFAULT_TRUSTED_INSTITUTIONS = [
  '国家卫生健康委员会',
  '国家药品监督管理局',
  '世界卫生组织',
  '中华医学会',
  '中国医师协会',
];

export interface SourceGovernanceConfig {
  version: string;
  allowedSourceTypes: ReferenceSourceType[];
  trustedInstitutions: string[];
  requirePublisher: boolean;
  requirePublishedAt: boolean;
  requireIdentifierForAcademic: boolean;
  requireUrlForPublicArticle: boolean;
  verificationRules: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface MaterialUsagePolicyConfig {
  version: string;
  categories: string[];
  authorizedDepartments: string[];
  allowedChannels: string[];
  allowAIProcessing: boolean;
  allowExternalModel: boolean;
  allowPatientEducation: boolean;
  restrictedScopes: InternalMaterialUsageScope[];
  updatedAt?: string;
  updatedBy?: string;
}

export interface ComplianceRuleItem {
  id: string;
  name: string;
  description: string;
  category: string;
  severity: 'BLOCKING' | 'WARNING' | 'INFO';
  active: boolean;
  pattern: string;
  suggestion: string;
  applicableProducts: string[];
  applicableChannels: string[];
  source: 'enterprise' | 'builtin';
  approvedBy?: string;
  approvedAt?: string;
}

export interface ComplianceRuleConfig {
  version: string;
  rules: ComplianceRuleItem[];
  updatedAt?: string;
  updatedBy?: string;
  approvedBy?: string;
  approvedAt?: string;
}

export interface MaterialReviewerConfig {
  mode: 'auto' | 'roster';
  reviewerIds: string[];
  updatedAt?: string;
  updatedBy?: string;
}

export interface MaterialReviewerCandidate {
  userId: string;
  displayName: string;
  role: string;
  status: string;
  selected: boolean;
  pendingCount: number;
}

export interface MaterialReviewerConfigView {
  config: MaterialReviewerConfig;
  candidates: MaterialReviewerCandidate[];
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

const listOf = (value: unknown, limit = 60, itemLimit = 120): string[] => {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const text = textOf(item, itemLimit);
    if (text && !out.includes(text)) out.push(text);
    if (out.length >= limit) break;
  }
  return out;
};

export function defaultSourceGovernanceConfig(): SourceGovernanceConfig {
  return {
    version: ADMIN_CONFIG_VERSION,
    allowedSourceTypes: [...REFERENCE_SOURCE_TYPES],
    trustedInstitutions: [],
    requirePublisher: false,
    requirePublishedAt: false,
    requireIdentifierForAcademic: false,
    requireUrlForPublicArticle: false,
    verificationRules:
      '公开文章需保留可核验原文与发布信息；学术论文优先提供 DOI/PMID 或可读取原文；无法核验来源的内容不得作为正式医学依据。',
  };
}

export function normalizeSourceGovernanceConfig(value: unknown): SourceGovernanceConfig {
  const row = asRecord(value);
  const base = defaultSourceGovernanceConfig();
  if (!Object.keys(row).length) return base;
  const allowedTypes = Array.isArray(row.allowedSourceTypes)
    ? row.allowedSourceTypes.filter(
        (item): item is ReferenceSourceType =>
          typeof item === 'string' && isReferenceSourceType(item),
      )
    : [];
  return {
    version: textOf(row.version, 60) || base.version,
    allowedSourceTypes: allowedTypes.length ? allowedTypes : base.allowedSourceTypes,
    trustedInstitutions:
      row.trustedInstitutions === undefined
        ? base.trustedInstitutions
        : listOf(row.trustedInstitutions, 80, 120),
    requirePublisher: row.requirePublisher === true,
    requirePublishedAt: row.requirePublishedAt === true,
    requireIdentifierForAcademic: row.requireIdentifierForAcademic === true,
    requireUrlForPublicArticle: row.requireUrlForPublicArticle === true,
    verificationRules: textOf(row.verificationRules, 2000) || base.verificationRules,
    ...(textOf(row.updatedAt, 60) ? { updatedAt: textOf(row.updatedAt, 60) } : {}),
    ...(textOf(row.updatedBy, 120) ? { updatedBy: textOf(row.updatedBy, 120) } : {}),
  };
}

export function defaultMaterialUsagePolicyConfig(): MaterialUsagePolicyConfig {
  return {
    version: ADMIN_CONFIG_VERSION,
    categories: [],
    authorizedDepartments: [],
    allowedChannels: [],
    allowAIProcessing: true,
    allowExternalModel: true,
    allowPatientEducation: true,
    restrictedScopes: ['restricted', 'expired'],
  };
}

export function normalizeMaterialUsagePolicyConfig(value: unknown): MaterialUsagePolicyConfig {
  const row = asRecord(value);
  const base = defaultMaterialUsagePolicyConfig();
  if (!Object.keys(row).length) return base;
  const restrictedScopes = Array.isArray(row.restrictedScopes)
    ? row.restrictedScopes.filter(
        (item): item is InternalMaterialUsageScope =>
          typeof item === 'string' &&
          (INTERNAL_MATERIAL_USAGE_SCOPES as readonly string[]).includes(item) &&
          isInternalMaterialUsageScope(item),
      )
    : [];
  return {
    version: textOf(row.version, 60) || base.version,
    categories: listOf(row.categories, 40, 80),
    authorizedDepartments: listOf(row.authorizedDepartments, 80, 120),
    allowedChannels: listOf(row.allowedChannels, 40, 80),
    allowAIProcessing: row.allowAIProcessing !== false,
    allowExternalModel: row.allowExternalModel !== false,
    allowPatientEducation: row.allowPatientEducation !== false,
    restrictedScopes: restrictedScopes.length ? restrictedScopes : base.restrictedScopes,
    ...(textOf(row.updatedAt, 60) ? { updatedAt: textOf(row.updatedAt, 60) } : {}),
    ...(textOf(row.updatedBy, 120) ? { updatedBy: textOf(row.updatedBy, 120) } : {}),
  };
}

export function defaultComplianceRuleConfig(): ComplianceRuleConfig {
  const now = new Date().toISOString();
  return {
    version: ADMIN_CONFIG_VERSION,
    rules: [
      {
        id: 'builtin-absolute-claims',
        name: '绝对化与疗效承诺',
        description: '出现根治、治愈、100% 有效、无副作用等绝对化或夸大承诺。',
        category: 'MISLEADING_EXPRESSION',
        severity: 'BLOCKING',
        active: true,
        pattern: '根治|治愈|100\\s*%|无(?:任何)?副作用|绝对安全|保证(?:有效|治愈)',
        suggestion: '删除绝对化承诺，改为有依据且带适用条件的客观表达。',
        applicableProducts: [],
        applicableChannels: [],
        source: 'builtin',
      },
      {
        id: 'builtin-medication-boundary',
        name: '用药与诊疗边界',
        description: '涉及自行停药、换药、减药或替代医生诊疗等风险表达。',
        category: 'MEDICATION_BOUNDARY',
        severity: 'BLOCKING',
        active: true,
        pattern: '(?:自行|擅自|直接)?(?:停药|停用|换药|减药)|替代(?:医生|正规治疗|诊疗)',
        suggestion: '改为具体用药请遵医嘱，不得鼓励自行调整用药或替代医生诊疗。',
        applicableProducts: [],
        applicableChannels: [],
        source: 'builtin',
      },
      {
        id: 'builtin-privacy',
        name: '个人隐私与敏感信息',
        description: '资料或传播内容中出现手机号、身份证号、住址、病历号等个人隐私。',
        category: 'PRIVACY_SENSITIVE',
        severity: 'BLOCKING',
        active: true,
        pattern: '1[3-9]\\d{9}|\\d{17}[\\dXx]',
        suggestion: '删除或脱敏个人隐私信息，不得将可识别个人的资料发送至外部模型。',
        applicableProducts: [],
        applicableChannels: [],
        source: 'builtin',
      },
    ],
    ...{ updatedAt: now },
  };
}

export function normalizeComplianceRuleItem(value: unknown): ComplianceRuleItem | null {
  const row = asRecord(value);
  const id = textOf(row.id, 80);
  const name = textOf(row.name, 120);
  if (!id || !name) return null;
  const severity =
    row.severity === 'BLOCKING' || row.severity === 'WARNING' || row.severity === 'INFO'
      ? row.severity
      : 'WARNING';
  const source = row.source === 'builtin' ? 'builtin' : 'enterprise';
  return {
    id,
    name,
    description: textOf(row.description, 800),
    category: textOf(row.category, 80) || 'MISLEADING_EXPRESSION',
    severity,
    active: row.active !== false,
    pattern: textOf(row.pattern, 500),
    suggestion: textOf(row.suggestion, 600),
    applicableProducts: listOf(row.applicableProducts, 30, 100),
    applicableChannels: listOf(row.applicableChannels, 30, 60),
    source,
    ...(textOf(row.approvedBy, 120) ? { approvedBy: textOf(row.approvedBy, 120) } : {}),
    ...(textOf(row.approvedAt, 60) ? { approvedAt: textOf(row.approvedAt, 60) } : {}),
  };
}

export function normalizeComplianceRuleConfig(value: unknown): ComplianceRuleConfig {
  const row = asRecord(value);
  const base = defaultComplianceRuleConfig();
  if (!Object.keys(row).length) return base;
  const rules: ComplianceRuleItem[] = [];
  if (Array.isArray(row.rules)) {
    for (const item of row.rules.slice(0, 100)) {
      const rule = normalizeComplianceRuleItem(item);
      if (rule) rules.push(rule);
    }
  }
  return {
    version: textOf(row.version, 60) || base.version,
    rules: rules.length ? rules : base.rules,
    ...(textOf(row.updatedAt, 60) ? { updatedAt: textOf(row.updatedAt, 60) } : {}),
    ...(textOf(row.updatedBy, 120) ? { updatedBy: textOf(row.updatedBy, 120) } : {}),
    ...(textOf(row.approvedBy, 120) ? { approvedBy: textOf(row.approvedBy, 120) } : {}),
    ...(textOf(row.approvedAt, 60) ? { approvedAt: textOf(row.approvedAt, 60) } : {}),
  };
}

export function defaultMaterialReviewerConfig(): MaterialReviewerConfig {
  return { mode: 'auto', reviewerIds: [] };
}

export function normalizeMaterialReviewerConfig(value: unknown): MaterialReviewerConfig {
  const row = asRecord(value);
  const base = defaultMaterialReviewerConfig();
  if (!Object.keys(row).length) return base;
  return {
    mode: row.mode === 'roster' ? 'roster' : 'auto',
    reviewerIds: listOf(row.reviewerIds, 100, 80),
    ...(textOf(row.updatedAt, 60) ? { updatedAt: textOf(row.updatedAt, 60) } : {}),
    ...(textOf(row.updatedBy, 120) ? { updatedBy: textOf(row.updatedBy, 120) } : {}),
  };
}
