import type { PreparationLicenseStatus } from './preparation';

const AUDIENCE_USE_RESTRICTION_PATTERN =
  /(?:仅供[^。；;\n]{0,24}(?:医疗卫生|医疗|医药)?(?:专业人士|专业人员|医务人员|医疗机构)(?:[^。；;\n]{0,24}(?:参阅|参考|使用))?|仅限[^。；;\n]{0,20}(?:医疗卫生|医疗)?(?:专业人士|专业人员|医务人员)[^。；;\n]{0,16}(?:参阅|参考|使用)|非广告用途)/u;

/** 识别原文中的受众/用途限制声明（如仅供医疗卫生专业人士参阅、非广告用途）。 */
export function detectAudienceUseRestriction(text: string): string | null {
  const raw = String(text || '');
  if (!raw.trim()) return null;
  const match = AUDIENCE_USE_RESTRICTION_PATTERN.exec(raw);
  if (!match) return null;
  const before = raw.slice(0, match.index);
  const separators = [...before.matchAll(/[\n。；;！？?!：:]/gu)];
  const last = separators.length ? separators[separators.length - 1] : null;
  const start = last && last.index !== undefined ? last.index + last[0].length : 0;
  const sentence = raw
    .slice(start)
    .split(/[\n。；;]/u)[0]
    .replace(/\s+/gu, ' ')
    .trim();
  const snippet = sentence || match[0].trim();
  return snippet.length > 200 ? `${snippet.slice(0, 200)}…` : snippet;
}

export const REFERENCE_SOURCE_TYPES = [
  'PUBLIC_ARTICLE',
  'ACADEMIC_PAPER',
  'GUIDELINE',
  'OFFICIAL_DOCUMENT',
  'APPROVED_PRODUCT_INFO',
  'PRODUCT_KNOWLEDGE',
  'INTERNAL_EDUCATION',
  'INTERNAL_REFERENCE',
  'USER_INPUT',
  'OTHER',
] as const;
export type ReferenceSourceType = (typeof REFERENCE_SOURCE_TYPES)[number];

export const REFERENCE_SOURCE_TYPE_LABELS: Record<ReferenceSourceType, string> = {
  PUBLIC_ARTICLE: '公开发表的权威文章',
  ACADEMIC_PAPER: '正式发表的医学文献',
  GUIDELINE: '临床指南 / 专家共识',
  OFFICIAL_DOCUMENT: '官方发布资料',
  APPROVED_PRODUCT_INFO: '企业已批准产品资料',
  PRODUCT_KNOWLEDGE: '产品知识库资料',
  INTERNAL_EDUCATION: '企业内部患教资料',
  INTERNAL_REFERENCE: '内部参考资料',
  USER_INPUT: '用户自行输入内容',
  OTHER: '其他来源',
};

export const REFERENCE_SOURCE_TYPE_SHORT_LABELS: Record<ReferenceSourceType, string> = {
  PUBLIC_ARTICLE: '公开文章',
  ACADEMIC_PAPER: '医学文献',
  GUIDELINE: '指南共识',
  OFFICIAL_DOCUMENT: '官方资料',
  APPROVED_PRODUCT_INFO: '已批准产品资料',
  PRODUCT_KNOWLEDGE: '产品知识库',
  INTERNAL_EDUCATION: '内部患教资料',
  INTERNAL_REFERENCE: '内部参考资料',
  USER_INPUT: '用户输入',
  OTHER: '其他来源',
};

export const isReferenceSourceType = (value: unknown): value is ReferenceSourceType =>
  typeof value === 'string' &&
  (REFERENCE_SOURCE_TYPES as readonly string[]).includes(value);

export const REFERENCE_SOURCE_VERIFICATION_STATUSES = [
  'verified',
  'pending',
  'failed',
  'manual_review',
  'unverified',
  'not_required',
] as const;
export type ReferenceVerificationStatus =
  (typeof REFERENCE_SOURCE_VERIFICATION_STATUSES)[number];

export const REFERENCE_VERIFICATION_STATUS_LABELS: Record<ReferenceVerificationStatus, string> = {
  verified: '来源已核验',
  pending: '来源待核验',
  failed: '来源核验失败',
  manual_review: '待人工核验',
  unverified: '未核验',
  not_required: '无需来源核验',
};

export const isReferenceVerificationStatus = (
  value: unknown,
): value is ReferenceVerificationStatus =>
  typeof value === 'string' &&
  (REFERENCE_SOURCE_VERIFICATION_STATUSES as readonly string[]).includes(value);

export interface ReferenceSourceVerification {
  status: ReferenceVerificationStatus;
  checkedAt?: string;
  method?: 'url_fetch' | 'identifier' | 'file' | 'internal_library' | 'user_input' | 'manual';
  message?: string;
  detectedSite?: string;
  doi?: string;
  pmid?: string;
  citationReferences?: string[];
  autoExtracted?: boolean;
}

export const REFERENCE_PUBLIC_SOURCE_TYPES: ReferenceSourceType[] = [
  'PUBLIC_ARTICLE',
  'ACADEMIC_PAPER',
  'GUIDELINE',
  'OFFICIAL_DOCUMENT',
];

export const REFERENCE_INTERNAL_SOURCE_TYPES: ReferenceSourceType[] = [
  'APPROVED_PRODUCT_INFO',
  'INTERNAL_EDUCATION',
  'INTERNAL_REFERENCE',
];

export function defaultSourceTypeForKind(kind: string): ReferenceSourceType {
  if (kind === 'internal') return 'INTERNAL_EDUCATION';
  if (kind === 'uploaded') return 'OTHER';
  if (kind === 'text') return 'USER_INPUT';
  if (kind === 'knowledge-base') return 'PRODUCT_KNOWLEDGE';
  return 'PUBLIC_ARTICLE';
}

export function defaultVerificationForSourceType(
  sourceType: ReferenceSourceType,
): ReferenceVerificationStatus {
  if (sourceType === 'USER_INPUT') return 'unverified';
  if (
    sourceType === 'INTERNAL_EDUCATION' ||
    sourceType === 'INTERNAL_REFERENCE' ||
    sourceType === 'APPROVED_PRODUCT_INFO'
  ) {
    return 'pending';
  }
  if (sourceType === 'OTHER') return 'pending';
  if (sourceType === 'PRODUCT_KNOWLEDGE') return 'verified';
  return 'pending';
}

export const INTERNAL_MATERIAL_USAGE_SCOPES = [
  'public',
  'patient_education',
  'internal_reference',
  'internal_training',
  'restricted',
  'expired',
] as const;
export type InternalMaterialUsageScope = (typeof INTERNAL_MATERIAL_USAGE_SCOPES)[number];

export const USAGE_SCOPE_LABELS: Record<InternalMaterialUsageScope, string> = {
  public: '公开可用',
  patient_education: '患教授权',
  internal_reference: '内部参考',
  internal_training: '内部培训',
  restricted: '受限资料',
  expired: '已失效',
};

export const USAGE_SCOPE_DESCRIPTIONS: Record<InternalMaterialUsageScope, string> = {
  public: '允许在已授权的公开渠道使用。',
  patient_education: '允许在指定患者教育场景中使用。',
  internal_reference: '仅可用于内部参考，不能作为允许直接对外传播的内容。',
  internal_training: '仅允许员工培训场景。',
  restricted: '需要额外授权。',
  expired: '不得用于新的正式创作。',
};

export const isInternalMaterialUsageScope = (
  value: unknown,
): value is InternalMaterialUsageScope =>
  typeof value === 'string' &&
  (INTERNAL_MATERIAL_USAGE_SCOPES as readonly string[]).includes(value);

export const INTERNAL_MATERIAL_REVIEW_STATUSES = [
  'draft',
  'pending_review',
  'approved',
  'rejected',
  'disabled',
  'archived',
] as const;
export type InternalMaterialReviewStatus =
  (typeof INTERNAL_MATERIAL_REVIEW_STATUSES)[number];

export const INTERNAL_MATERIAL_REVIEW_STATUS_LABELS: Record<
  InternalMaterialReviewStatus,
  string
> = {
  draft: '草稿',
  pending_review: '待审核',
  approved: '已审核可用',
  rejected: '审核未通过',
  disabled: '已停用',
  archived: '已归档',
};

export const isInternalMaterialReviewStatus = (
  value: unknown,
): value is InternalMaterialReviewStatus =>
  typeof value === 'string' &&
  (INTERNAL_MATERIAL_REVIEW_STATUSES as readonly string[]).includes(value);

export interface ReferenceComplianceConfirmation {
  userId: string;
  confirmedAt: string;
  projectId: string;
  specVersion: string;
  signature: string;
  confirmedSourceAuthenticity: boolean;
  confirmedUsagePermission: boolean;
  confirmedInternalScenario?: boolean;
  /** 本次批量确认覆盖的受限资料引用 ID（按字典序去重）；旧记录可缺省。 */
  confirmedReferenceIds?: string[];
  materialVersions: Record<string, string>;
}

export interface EducationMaterialItem {
  id: string;
  sourceKind: 'internal' | 'project_reference';
  title: string;
  materialId?: string;
  referenceId?: string;
  projectId?: string;
  projectTitle?: string;
  sourceType: ReferenceSourceType;
  kind?: string;
  documentCode?: string;
  version: number;
  reviewStatus: InternalMaterialReviewStatus;
  precheckStatus?: string;
  verificationStatus?: ReferenceVerificationStatus;
  usageScope?: InternalMaterialUsageScope;
  productIds: string[];
  productNames: string[];
  diseaseAreas: string[];
  departmentId?: string;
  department?: string;
  allowedChannels: string[];
  targetAudiences: string[];
  effectiveDate?: string;
  expirationDate?: string;
  allowAIProcessing?: boolean;
  allowExternalModel?: boolean;
  allowPatientEducation?: boolean;
  ownerId?: string;
  ownerName?: string;
  contentPreview: string;
  content?: string;
  url?: string;
  publisher?: string;
  author?: string;
  publishedAt?: string;
  fileId?: string;
  fileName?: string;
  contentHash?: string;
  usable?: boolean;
  usableReason?: string;
  canManage?: boolean;
  canReview?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export const REFERENCE_COMPLIANCE_SPEC_VERSION = '2026-12-21-v1';
export const REFERENCE_COMPLIANCE_REMINDER_TITLE = '资料使用提醒';
export const REFERENCE_COMPLIANCE_REMINDER_TEXT =
  '请优先使用来源明确、内容已核实的公开发表资料，或公司内部经审核授权的患教资料。请勿上传来源不明的医学内容、未经授权的内部文件及包含患者个人隐私的信息。系统将对提交资料进行AI辅助预审。';
export const REFERENCE_COMPLIANCE_DETAILS = [
  '公开发表资料应能追溯到原始文章、发布机构、作者与发布时间；仅有链接且无法读取原文时，来源将标记为待核验。',
  '企业内部资料仅可使用已审核通过、在有效期内且授权范围覆盖本次目标人群与投放渠道的版本，并需确认允许用于本次创作及所选投放场景。',
  '用户自行输入的文字不会自动视为已核实的医学依据；涉及研究数据、疗效、剂量、适应症、不良反应、安全性、临床结论、统计数字或治疗结论时，需补充可核验来源。',
  '禁止上传来源不明的医学内容、未经授权的内部文件以及包含患者姓名、联系方式、病历号等个人隐私的信息。',
  '禁止外部模型处理的资料不会发送至第三方模型；如当前没有合规的内部处理能力，系统会明确提示无法使用。',
  '确认行为只记录用户声明，不能替代系统权限校验、资料审核与合规预审。',
] as const;

export const MEDICAL_CLAIM_NOTICE =
  '检测到需要医学依据支持的内容，请补充原始文章、正式文献或已批准的内部资料。';

export const MEDICAL_CLAIM_CATEGORIES = [
  'research_data',
  'efficacy_data',
  'drug_dosage',
  'indication',
  'adverse_reaction',
  'product_safety',
  'clinical_conclusion',
  'medical_statistics',
  'treatment_conclusion',
] as const;
export type MedicalClaimCategory = (typeof MEDICAL_CLAIM_CATEGORIES)[number];

export const MEDICAL_CLAIM_CATEGORY_LABELS: Record<MedicalClaimCategory, string> = {
  research_data: '研究数据',
  efficacy_data: '疗效数据',
  drug_dosage: '药品剂量',
  indication: '适应症',
  adverse_reaction: '不良反应',
  product_safety: '产品安全性',
  clinical_conclusion: '临床研究结论',
  medical_statistics: '医学统计数字',
  treatment_conclusion: '疾病治疗结论',
};

export interface MedicalClaimFlag {
  category: MedicalClaimCategory;
  label: string;
  excerpt: string;
}

const MEDICAL_CLAIM_RULES: Array<{ category: MedicalClaimCategory; pattern: RegExp }> = [
  {
    category: 'drug_dosage',
    pattern:
      /(?:每日|每天|每次|一次|一日)\s*[0-9一二三四五六七八九十]+\s*(?:次|片|粒|袋|支|毫升|毫克|微克)|(?:\d+(?:\.\d+)?)\s*(?:mg|毫克|μg|ug|微克|ml|毫升|片|粒|袋|支|IU|单位)(?![A-Za-z])/iu,
  },
  {
    category: 'medical_statistics',
    pattern:
      /(?:\d+(?:\.\d+)?\s*%|百分之[一二三四五六七八九十百\d]+|\d+(?:\.\d+)?\s*(?:万|亿|例|名患者|名受试者|人))(?![A-Za-z])/u,
  },
  {
    category: 'efficacy_data',
    pattern:
      /(?:有效率|治愈率|缓解率|生存率|降低\s*\d|提高\s*\d|下降\s*\d|改善率|响应率)/u,
  },
  {
    category: 'research_data',
    pattern:
      /(?:研究|试验|临床数据|数据显示|结果表明|结果提示|统计学|P\s*[<=>]\s*0?\.\d+)[^。；\n]{0,24}(?:\d+(?:\.\d+)?|显著|优于|高于|低于|降低|提高)/iu,
  },
  {
    category: 'indication',
    pattern: /(?:适应症|适应于|适用于|用于治疗|主治|可治疗|获批用于)/u,
  },
  {
    category: 'adverse_reaction',
    pattern: /(?:不良反应|副作用|常见不良事件|禁忌症|禁忌|警告|黑框警告)/u,
  },
  {
    category: 'product_safety',
    pattern: /(?:产品安全性|安全性良好|安全性数据|耐受性|药物相互作用|用药安全)/u,
  },
  {
    category: 'clinical_conclusion',
    pattern: /(?:临床研究|临床试验|研究证实|研究显示|指南推荐|专家共识|循证医学|一级推荐)/u,
  },
  {
    category: 'treatment_conclusion',
    pattern: /(?:可以治愈|能够治愈|能治愈|根治|可替代[^。；\n]{0,12}治疗|必须服用|停药后|疗程为)/u,
  },
];

function excerptAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 24);
  const end = Math.min(text.length, index + length + 36);
  return text.slice(start, end).replace(/\s+/gu, ' ').trim().slice(0, 120);
}

export function detectMedicalClaimFlags(text: string): MedicalClaimFlag[] {
  const value = String(text || '').trim();
  if (!value) return [];
  const flags: MedicalClaimFlag[] = [];
  const seen = new Set<string>();
  for (const rule of MEDICAL_CLAIM_RULES) {
    const match = rule.pattern.exec(value);
    if (!match) continue;
    const key = `${rule.category}:${match.index}`;
    if (seen.has(key)) continue;
    seen.add(key);
    flags.push({
      category: rule.category,
      label: MEDICAL_CLAIM_CATEGORY_LABELS[rule.category],
      excerpt: excerptAround(value, match.index, match[0].length),
    });
    if (flags.length >= 8) break;
  }
  return flags;
}

export interface MaterialUsageCheckContext {
  channels?: string[];
  targetAudiences?: string[];
  requirePatientEducation?: boolean;
  requireExternalModel?: boolean;
  now?: Date;
}

export interface InternalMaterialUsageCheck {
  usable: boolean;
  reason: string;
}

function dateOnlyExpired(value: string | undefined, now: Date): boolean {
  if (!value) return false;
  const date = new Date(`${value.slice(0, 10)}T23:59:59`);
  if (Number.isNaN(date.getTime())) return false;
  return date.getTime() < now.getTime();
}

function dateNotYetEffective(value: string | undefined, now: Date): boolean {
  if (!value) return false;
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return false;
  return date.getTime() > now.getTime();
}

function channelCovered(allowed: string[], channels: string[]): string[] {
  if (!allowed.length || !channels.length) return [];
  const normalize = (value: string): string =>
    value.trim().toLowerCase().replace(/^其他[:：]/u, '');
  const allowedList = allowed.map(normalize).filter(Boolean);
  if (allowedList.includes('全部') || allowedList.includes('all')) return [];
  return channels.filter((channel) => {
    const target = normalize(channel);
    if (!target) return false;
    return !allowedList.some(
      (item) => item === target || item.includes(target) || target.includes(item),
    );
  });
}

export function evaluateInternalMaterialUsage(
  material: {
    reviewStatus?: InternalMaterialReviewStatus;
    usageScope?: InternalMaterialUsageScope;
    licenseStatus?: PreparationLicenseStatus;
    effectiveDate?: string;
    expirationDate?: string;
    licenseExpiresAt?: string;
    allowAIProcessing?: boolean;
    allowExternalModel?: boolean;
    allowPatientEducation?: boolean;
    allowedChannels?: string[];
    targetAudiences?: string[];
    archived?: boolean;
  },
  context: MaterialUsageCheckContext = {},
): InternalMaterialUsageCheck {
  const now = context.now ?? new Date();
  if (material.archived || material.reviewStatus === 'archived') {
    return { usable: false, reason: '资料已归档，不可用于新的正式创作' };
  }
  if (material.reviewStatus === 'disabled') {
    return { usable: false, reason: '资料已停用，不可用于新的正式创作' };
  }
  if (material.reviewStatus !== 'approved') {
    return {
      usable: false,
      reason: `资料审核状态为「${INTERNAL_MATERIAL_REVIEW_STATUS_LABELS[material.reviewStatus || 'draft']}」，需审核通过后方可使用`,
    };
  }
  if (material.licenseStatus && material.licenseStatus !== 'authorized') {
    return { usable: false, reason: '资料授权状态无效或已过期' };
  }
  if (material.usageScope === 'expired') {
    return { usable: false, reason: '资料已失效，不得用于新的正式创作' };
  }
  if (material.usageScope === 'internal_reference' || material.usageScope === 'internal_training') {
    if (context.requirePatientEducation !== false) {
      return {
        usable: false,
        reason: `使用范围为「${USAGE_SCOPE_LABELS[material.usageScope]}」，不能作为患者教育对外传播依据`,
      };
    }
  }
  if (material.usageScope === 'restricted') {
    if (context.requirePatientEducation !== false) {
      return { usable: false, reason: '受限资料需要额外授权，当前不可直接用于本次患教创作' };
    }
  }
  if (dateNotYetEffective(material.effectiveDate, now)) {
    return { usable: false, reason: `资料生效日期为 ${material.effectiveDate}，尚未生效` };
  }
  if (dateOnlyExpired(material.expirationDate, now) || dateOnlyExpired(material.licenseExpiresAt, now)) {
    return {
      usable: false,
      reason: `资料已于 ${material.expirationDate || material.licenseExpiresAt} 过期，不得用于新的正式创作`,
    };
  }
  if (context.requirePatientEducation !== false && material.allowPatientEducation === false) {
    return { usable: false, reason: '资料未授权用于患者教育' };
  }
  if (material.allowAIProcessing === false) {
    return { usable: false, reason: '资料禁止 AI 处理，当前无法用于 AI 辅助预审与内容生成' };
  }
  if (context.requireExternalModel !== false && material.allowExternalModel === false) {
    return {
      usable: false,
      reason: '资料禁止外部模型处理，当前没有可用的内部模型处理能力，无法使用',
    };
  }
  if (context.channels?.length && material.allowedChannels?.length) {
    const missing = channelCovered(material.allowedChannels, context.channels);
    if (missing.length) {
      return {
        usable: false,
        reason: `所选投放渠道（${missing.join('、')}）未在资料允许使用渠道中覆盖`,
      };
    }
  }
  if (context.targetAudiences?.length && material.targetAudiences?.length) {
    const targetText = context.targetAudiences.join(' ').toLowerCase();
    const covered = material.targetAudiences.some((audience) => {
      const item = audience.trim().toLowerCase();
      return Boolean(item) && (targetText.includes(item) || item.includes(targetText));
    });
    if (!covered) {
      return { usable: false, reason: '当前目标人群不在资料适用人群范围内' };
    }
  }
  return { usable: true, reason: '资料审核、授权与使用条件校验通过' };
}
