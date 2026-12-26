import type { MaterialComplianceEvidence, MaterialComplianceStatus } from './material-compliance';
import {
  isDisclaimerStatement,
  isInternalPromotionReference,
  isKnowledgeBaseReference,
  isSystemKnowledgeBaseReference,
  isUnverifiedUserTextReference,
} from './preparation';
import type {
  PreparationCoreInfo,
  PreparationCoreMessagePoint,
  PreparationQuestion,
  PreparationReference,
} from './preparation';
import type { PatientInsightResult } from './patient-insight';
import {
  buildProductIdentity,
  normalizeProductIdentity,
  type PreparationProductIdentity,
} from './product-identity';

export const STRATEGY_CONTENT_TYPES = ['PRODUCT_EDUCATION', 'DISEASE_EDUCATION'] as const;
export type StrategyContentType = (typeof STRATEGY_CONTENT_TYPES)[number];

export const STRATEGY_CONTENT_TYPE_LABELS: Record<StrategyContentType, string> = {
  PRODUCT_EDUCATION: '产品相关患教',
  DISEASE_EDUCATION: '疾病患教',
};

export type StrategyRestrictionType =
  | 'medical_boundary'
  | 'prohibited_content'
  | 'channel'
  | 'internal_reference'
  | 'audience'
  | 'scenario'
  | 'internal_goal';

export const STRATEGY_RESTRICTION_TYPE_LABELS: Record<StrategyRestrictionType, string> = {
  medical_boundary: '医学边界',
  prohibited_content: '禁止内容',
  channel: '投放渠道',
  internal_reference: '内部资料授权',
  audience: '目标受众',
  scenario: '适用场景',
  internal_goal: '内部传播诉求',
};

export interface StrategyCoreMessageInput {
  id: string;
  content: string;
  priority: 'must' | 'key' | 'suggest';
  referenceIds: string[];
}

export interface StrategyPatientQuestionInput {
  id: string;
  text: string;
  category?: string;
  source: 'geo' | 'manual' | 'ai' | 'system';
  geoQuestionId?: string;
  productId?: string;
  productName?: string;
  sourceUpdatedAt?: string;
  selectedAt?: string;
  selectedBy?: string;
  patientIntent?: string;
  knowledgeGap?: string;
  decisionStage?: string;
  suggestedAngle?: string;
  recommendationReason?: string;
  requiresAdditionalEvidence?: boolean;
}

export interface StrategyKnowledgeGapInput {
  questionId: string;
  question: string;
  knowledgeGap: string;
  patientIntent?: string;
  decisionStage?: string;
}

export interface StrategyRecommendedAngleInput {
  questionId: string;
  question: string;
  suggestedAngle: string;
  recommendationReason?: string;
}

export interface StrategyPatientInsightsInput {
  selectedQuestions: StrategyPatientQuestionInput[];
  knowledgeGaps: StrategyKnowledgeGapInput[];
  recommendedAngles: StrategyRecommendedAngleInput[];
}

export interface StrategyCreationBrief {
  contentType: StrategyContentType;
  productId: string;
  productName: string;
  diseaseArea: string;
  /** 当前选中产品的完整身份（含品牌名、通用名、别名与来源）；旧草稿缺省时由 productId / productName 派生。 */
  productIdentity?: PreparationProductIdentity;
  targetAudience: string[];
  educationGoals: string[];
  channels: string[];
  coreMessages: StrategyCoreMessageInput[];
  expectedActions: string[];
  prohibitedContent: string[];
  additionalRequirements: string;
}

export interface StrategyUsageRestriction {
  type: StrategyRestrictionType;
  text: string;
}

export interface StrategyAssessmentInput {
  assessmentId: string;
  status: MaterialComplianceStatus;
  inputVersion: number;
  signature?: string;
  policyVersion?: string;
}

export interface StrategyReferenceMaterial {
  referenceId: string;
  title: string;
  kind: string;
  sourceType?: string;
  url?: string;
  content: string;
  reminders: string[];
  /** 产品知识库辅助依据：排在科普文章 / 文献之后，不挤占主依据预算。 */
  auxiliary?: boolean;
  /** 系统预置产品知识库：视为企业已批准产品资料（approved product material）。 */
  approvedProductMaterial?: boolean;
  /** 内部推广话术 / 市场部书面宣传语：待覆盖传播诉求，不是医学证据。 */
  promotional?: boolean;
}

export interface StrategyGenerationInput {
  workflowId: string;
  preparationVersion: number;
  creationBrief: StrategyCreationBrief;
  patientInsights: StrategyPatientInsightsInput;
  approvedEvidence: MaterialComplianceEvidence[];
  referenceMaterials: StrategyReferenceMaterial[];
  complianceReminders: string[];
  usageRestrictions: StrategyUsageRestriction[];
  assessment: StrategyAssessmentInput;
}

export interface StrategyCoreMessageCoverage {
  messageId: string;
  original?: string;
  expression?: string;
  reason?: string;
}

export interface StrategyEvidenceLink {
  evidenceId?: string;
  claim?: string;
  source?: string;
  quote?: string;
  referenceId?: string;
  materialId?: string;
  materialVersion?: string;
  positionLabel?: string;
}

export interface StrategyOptionLinkSource {
  coreMessageRefs?: string[];
  coreMessageCoverage?: StrategyCoreMessageCoverage[];
  patientQuestions?: string[];
  answeredQuestionIds?: string[];
  evidence?: StrategyEvidenceLink[];
  evidenceIds?: string[];
  boundaries?: string[];
  prohibitedContent?: string[];
  referenceIds?: string[];
  coreMessage?: string;
}

export interface StrategyCoreMessageStat {
  messageId: string;
  code: string;
  content: string;
  priority: 'must' | 'key' | 'suggest';
  covered: boolean;
  expression?: string;
  reason?: string;
  evidenceIds: string[];
}

export interface StrategyOptionStats {
  questions: StrategyPatientQuestionInput[];
  geoQuestions: StrategyPatientQuestionInput[];
  coreMessages: StrategyCoreMessageStat[];
  coreCoveredCount: number;
  coreTotalCount: number;
  evidence: MaterialComplianceEvidence[];
  evidenceCount: number;
  referenceCount: number;
  boundaries: string[];
  prohibitedContent: string[];
  restrictions: StrategyUsageRestriction[];
}

const normalizeText = (value: string): string =>
  value.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

export const strategyQuestionCode = (index: number): string =>
  `Q${String(index + 1).padStart(3, '0')}`;

export const strategyMessageCode = (index: number): string =>
  `M${String(index + 1).padStart(2, '0')}`;

const unique = (items: string[]): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const clean = item.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
  }
  return result;
};

function questionFromInsight(
  question: PreparationQuestion,
  insight: PatientInsightResult | undefined,
  index: number,
): StrategyPatientQuestionInput {
  const matched = insight?.recommendedQuestions.find(
    (item) => item.questionId === question.id,
  ) || insight?.recommendedQuestions.find(
    (item) =>
      normalizeText(item.originalQuestion) === normalizeText(question.text),
  );
  const fallback = insight?.recommendedQuestions[index];
  const detail = matched || fallback;
  return {
    id: question.id,
    text: question.text,
    ...(question.category ? { category: question.category } : {}),
    source: question.source,
    ...(question.geoQuestionId ? { geoQuestionId: question.geoQuestionId } : {}),
    ...(question.productId ? { productId: question.productId } : {}),
    ...(question.productName ? { productName: question.productName } : {}),
    ...(question.sourceUpdatedAt ? { sourceUpdatedAt: question.sourceUpdatedAt } : {}),
    ...(question.selectedAt ? { selectedAt: question.selectedAt } : {}),
    ...(question.selectedBy ? { selectedBy: question.selectedBy } : {}),
    ...(detail?.patientIntent ? { patientIntent: detail.patientIntent } : {}),
    ...(detail?.knowledgeGap ? { knowledgeGap: detail.knowledgeGap } : {}),
    ...(detail?.decisionStage ? { decisionStage: detail.decisionStage } : {}),
    ...(detail?.suggestedAngle ? { suggestedAngle: detail.suggestedAngle } : {}),
    ...(detail?.recommendationReason
      ? { recommendationReason: detail.recommendationReason }
      : {}),
    ...(detail ? { requiresAdditionalEvidence: detail.requiresAdditionalEvidence } : {}),
  };
}

const STRATEGY_REFERENCE_MATERIAL_CHARS = 2400;
const STRATEGY_KB_REFERENCE_CHARS = 1800;
const STRATEGY_KB_SYSTEM_REFERENCE_CHARS = 2600;
const STRATEGY_KB_EVIDENCE_LIMIT = 4;
const STRATEGY_KB_SYSTEM_EVIDENCE_LIMIT = 10;

const snippetClaimOf = (title: string, quote: string): string => {
  const clean = quote.replace(/\s+/gu, ' ').trim();
  const first =
    clean
      .split(/[。！？!?；;\n]/u)
      .map((item) => item.trim())
      .find(Boolean) || clean;
  return (first || title || '产品知识库摘录').slice(0, 160);
};

export function collectStrategyReferenceMaterials(prep: {
  references: PreparationReference[];
  materialCompliance?: {
    excludedMaterialIds?: string[];
    issues?: Array<{
      materialId?: string;
      targetId?: string;
      severity?: string;
      reason?: string;
      resolved?: boolean;
    }>;
  };
}): StrategyReferenceMaterial[] {
  const excludedIds = new Set(prep.materialCompliance?.excludedMaterialIds || []);
  const auditIssues = prep.materialCompliance?.issues || [];
  const materials: StrategyReferenceMaterial[] = prep.references
    .filter(
      (reference) =>
        reference.included !== false &&
        !excludedIds.has(reference.id) &&
        reference.allowExternalModel !== false &&
        reference.allowAIProcessing !== false,
    )
    .map((reference) => {
      const reminders: string[] = [];
      const addReminder = (text?: string): void => {
        const clean = String(text || '').trim();
        if (clean && !reminders.includes(clean)) reminders.push(clean);
      };
      for (const issue of auditIssues) {
        if (issue.resolved) continue;
        if (issue.materialId !== reference.id && issue.targetId !== reference.id) continue;
        addReminder(
          `${issue.severity === 'BLOCKING' ? '重点提醒' : '提醒'}：${issue.reason || '请留意该资料的表述'}`,
        );
      }
      for (const finding of reference.precheck?.findings || []) {
        if (finding.resolved) continue;
        addReminder(`提醒：${finding.message}`);
      }
      const content = String(reference.content || '').trim();
      const fallback = [reference.title, reference.url ? `来源链接：${reference.url}` : '']
        .filter(Boolean)
        .join('\n');
      const isKb = isKnowledgeBaseReference(reference);
      const isSystemKb = isKb && isSystemKnowledgeBaseReference(reference);
      const promotional = isInternalPromotionReference(reference);
      const contentLimit = isKb
        ? isSystemKb
          ? STRATEGY_KB_SYSTEM_REFERENCE_CHARS
          : STRATEGY_KB_REFERENCE_CHARS
        : STRATEGY_REFERENCE_MATERIAL_CHARS;
      return {
        referenceId: reference.id,
        title: reference.title,
        kind: reference.kind,
        ...(reference.sourceType ? { sourceType: reference.sourceType } : {}),
        ...(reference.url ? { url: reference.url } : {}),
        content: (content || fallback).slice(0, contentLimit),
        reminders: reminders.slice(0, 6),
        ...(isKb ? { auxiliary: true } : {}),
        ...(isSystemKb ? { approvedProductMaterial: true } : {}),
        ...(promotional ? { promotional: true } : {}),
      };
    })
    .filter((item) => Boolean(item.content.trim()));
  // 文章 / 文献主线在前，系统产品知识库次之，个人知识库再次，内部推广话术最后
  const rankOf = (item: StrategyReferenceMaterial): number =>
    item.promotional ? 3 : item.approvedProductMaterial ? 1 : item.auxiliary ? 2 : 0;
  return materials
    .map((item, index) => ({ item, index }))
    .sort((left, right) => rankOf(left.item) - rankOf(right.item) || left.index - right.index)
    .map(({ item }) => item);
}

export function collectStrategyEvidence(prep: {
  references: PreparationReference[];
  materialCompliance?: {
    evidence: MaterialComplianceEvidence[];
    excludedMaterialIds?: string[];
  };
}): MaterialComplianceEvidence[] {
  const excludedIds = new Set(prep.materialCompliance?.excludedMaterialIds || []);
  const activeReferences = prep.references.filter(
    (reference) =>
      reference.included !== false &&
      !excludedIds.has(reference.id) &&
      reference.allowExternalModel !== false &&
      reference.allowAIProcessing !== false,
  );
  const activeIds = new Set(activeReferences.map((reference) => reference.id));
  const kbReferences = activeReferences.filter((reference) =>
    isKnowledgeBaseReference(reference),
  );
  const systemKbIds = new Set(
    kbReferences
      .filter((reference) => isSystemKnowledgeBaseReference(reference))
      .map((reference) => reference.id),
  );
  const promoIds = new Set(
    activeReferences
      .filter((reference) => isInternalPromotionReference(reference))
      .map((reference) => reference.id),
  );
  const snippetEvidenceByRef = new Map<string, MaterialComplianceEvidence[]>();
  for (const reference of kbReferences) {
    const system = systemKbIds.has(reference.id);
    const limit = system ? STRATEGY_KB_SYSTEM_EVIDENCE_LIMIT : STRATEGY_KB_EVIDENCE_LIMIT;
    const snippets = (reference.knowledgeBaseSnippets || [])
      .filter((snippet) => Boolean(String(snippet.text || '').trim()))
      .slice(0, limit);
    if (!snippets.length) continue;
    const fileName = reference.knowledgeBaseFileName || reference.sourceName || reference.title;
    snippetEvidenceByRef.set(
      reference.id,
      snippets.map((snippet, index) => {
        const quote = String(snippet.text || '').trim().slice(0, 800);
        return {
          evidenceId: `E-kb-${reference.id}-${index + 1}`,
          materialId: reference.id,
          materialVersion: String(reference.materialVersion || 1),
          claim: snippetClaimOf(snippet.title, quote),
          originalQuote: quote,
          section: snippet.title || '产品知识库摘录',
          positionLabel: snippet.locator || `第 ${index + 1} 段`,
          sourceTitle: `${fileName} · ${snippet.path || snippet.title || '产品资料'}`,
          ...(reference.sourceType ? { sourceType: reference.sourceType } : {}),
          ...(reference.url ? { url: reference.url } : {}),
          sourceVerification: 'VERIFIED',
          usagePermission: 'NOT_APPLICABLE',
          status: 'SUPPORTED',
          relatedMessageIds: [],
          source: 'rule',
        };
      }),
    );
  }
  const seen = new Set<string>();
  const mainEvidence: MaterialComplianceEvidence[] = [];
  const promoEvidence: MaterialComplianceEvidence[] = [];
  const pushMain = (item: MaterialComplianceEvidence): void => {
    if (seen.has(item.evidenceId)) return;
    seen.add(item.evidenceId);
    mainEvidence.push(item);
  };
  const pushPromo = (item: MaterialComplianceEvidence): void => {
    if (seen.has(item.evidenceId)) return;
    seen.add(item.evidenceId);
    promoEvidence.push(item);
  };
  for (const item of prep.materialCompliance?.evidence || []) {
    if (!activeIds.has(item.materialId)) continue;
    if (item.usagePermission === 'DENIED') continue;
    if (!String(item.claim || '').trim() && !String(item.originalQuote || '').trim()) continue;
    if (snippetEvidenceByRef.has(item.materialId)) continue;
    if (promoIds.has(item.materialId)) {
      pushPromo(item);
      continue;
    }
    pushMain(item);
  }
  const kbEvidenceByRef = new Map<string, MaterialComplianceEvidence[]>();
  for (const reference of kbReferences) {
    const system = systemKbIds.has(reference.id);
    const limit = system ? STRATEGY_KB_SYSTEM_EVIDENCE_LIMIT : STRATEGY_KB_EVIDENCE_LIMIT;
    const snippets = snippetEvidenceByRef.get(reference.id);
    if (snippets?.length) {
      kbEvidenceByRef.set(reference.id, snippets.slice(0, limit));
      continue;
    }
    const fromCompliance = mainEvidence.filter((item) => item.materialId === reference.id);
    if (fromCompliance.length) {
      kbEvidenceByRef.set(reference.id, fromCompliance.slice(0, limit));
    }
  }
  // 非知识库、非推广话术的兜底摘录优先于知识库；知识库片段证据优先于笼统兜底
  for (const reference of activeReferences) {
    if (promoIds.has(reference.id)) continue;
    if (isKnowledgeBaseReference(reference)) continue;
    if (mainEvidence.some((item) => item.materialId === reference.id)) continue;
    const quote = (String(reference.content || '').trim() || reference.title || reference.url || '')
      .slice(0, 400);
    if (!quote) continue;
    pushMain({
      evidenceId: `E-ref-${reference.id}`,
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
  const orderedMain = [
    ...mainEvidence.filter((item) => !isKnowledgeBaseReferenceById(item.materialId, kbReferences)),
    ...kbReferences
      .slice()
      .sort(
        (left, right) =>
          Number(isSystemKnowledgeBaseReference(right)) -
          Number(isSystemKnowledgeBaseReference(left)),
      )
      .flatMap((reference) => kbEvidenceByRef.get(reference.id) || []),
  ];
  const addFallbackForKbMissingEvidence = (): void => {
    for (const reference of kbReferences) {
      if (orderedMain.some((item) => item.materialId === reference.id)) continue;
      const quote = (String(reference.content || '').trim() || reference.title || '')
        .slice(0, 400);
      if (!quote) continue;
      orderedMain.push({
        evidenceId: `E-ref-${reference.id}`,
        materialId: reference.id,
        materialVersion: String(reference.materialVersion || 1),
        claim: (reference.title || quote).slice(0, 160),
        originalQuote: quote,
        section: '正文摘录',
        positionLabel: '正文',
        sourceTitle: reference.title,
        ...(reference.sourceType ? { sourceType: reference.sourceType } : {}),
        sourceVerification: 'VERIFIED',
        usagePermission: 'NOT_APPLICABLE',
        status: 'PARTIAL',
        relatedMessageIds: [],
        source: 'rule',
      });
    }
  };
  addFallbackForKbMissingEvidence();
  const finalEvidence = [...orderedMain];
  // 内部推广话术不作为医学证据：仅有其他资料给不出证据时才保留少量兜底
  if (!finalEvidence.length) {
    for (const item of prep.materialCompliance?.evidence || []) {
      if (!promoIds.has(item.materialId)) continue;
      if (item.usagePermission === 'DENIED') continue;
      if (!String(item.claim || '').trim() && !String(item.originalQuote || '').trim()) continue;
      pushPromo(item);
    }
    for (const reference of activeReferences) {
      if (!promoIds.has(reference.id)) continue;
      if (promoEvidence.some((item) => item.materialId === reference.id)) continue;
      const quote = (String(reference.content || '').trim() || reference.title || '').slice(0, 400);
      if (!quote) continue;
      promoEvidence.push({
        evidenceId: `E-ref-${reference.id}`,
        materialId: reference.id,
        materialVersion: String(reference.materialVersion || 1),
        claim: (reference.title || quote).slice(0, 160),
        originalQuote: quote,
        section: '正文摘录',
        positionLabel: '正文',
        sourceTitle: reference.title,
        ...(reference.sourceType ? { sourceType: reference.sourceType } : {}),
        sourceVerification: 'VERIFIED',
        usagePermission: 'NOT_APPLICABLE',
        status: 'PARTIAL',
        relatedMessageIds: [],
        source: 'rule',
      });
    }
    finalEvidence.push(...promoEvidence.slice(0, 4));
  }
  return finalEvidence
    .filter((item, index, list) => list.findIndex((row) => row.evidenceId === item.evidenceId) === index)
    .slice(0, 40);
}

function isKnowledgeBaseReferenceById(
  materialId: string,
  kbReferences: PreparationReference[],
): boolean {
  return kbReferences.some((reference) => reference.id === materialId);
}

export function strategyInputFromPreparation(
  workflowId: string,
  preparationVersion: number,
  prep: {
    coreInfo: PreparationCoreInfo;
    questions: PreparationQuestion[];
    references: PreparationReference[];
    materialCompliance?: {
      assessmentId: string;
      status: MaterialComplianceStatus;
      policyVersion?: string;
      contextSignature?: string;
      evidence: MaterialComplianceEvidence[];
      excludedMaterialIds?: string[];
      issues?: Array<{
        materialId?: string;
        targetId?: string;
        severity?: string;
        reason?: string;
        resolved?: boolean;
      }>;
      materials?: Array<{ materialId: string; status: MaterialComplianceStatus; sourceVerification: string; usagePermission: string }>;
    };
    patientInsight?: PatientInsightResult;
    demand?: { note?: string };
    precheck?: { signature?: string };
    geo?: { productIdentity?: PreparationProductIdentity };
  },
): StrategyGenerationInput {
  const core = prep.coreInfo;
  const selected = prep.questions.filter((question) => question.selected);
  const selectedQuestions = selected.map((question, index) =>
    questionFromInsight(question, prep.patientInsight, index),
  );
  const knowledgeGaps: StrategyKnowledgeGapInput[] = selectedQuestions
    .filter((question) => Boolean(question.knowledgeGap?.trim()))
    .map((question) => ({
      questionId: question.id,
      question: question.text,
      knowledgeGap: question.knowledgeGap || '',
      ...(question.patientIntent ? { patientIntent: question.patientIntent } : {}),
      ...(question.decisionStage ? { decisionStage: question.decisionStage } : {}),
    }));
  const recommendedAngles: StrategyRecommendedAngleInput[] = selectedQuestions
    .filter((question) => Boolean(question.suggestedAngle?.trim()))
    .map((question) => ({
      questionId: question.id,
      question: question.text,
      suggestedAngle: question.suggestedAngle || '',
      ...(question.recommendationReason
        ? { recommendationReason: question.recommendationReason }
        : {}),
    }));
  const targetAudience = unique([
    ...core.targetAudiences,
    ...(core.targetAudienceDetail.trim() ? [core.targetAudienceDetail.trim()] : []),
    ...(core.targetAudiences.length || core.targetAudienceDetail.trim()
      ? []
      : core.targetPatients
          .split(/[；;、,，]/u)
          .map((item) => item.trim())
          .filter(Boolean)),
  ]);
  const educationGoals = unique([
    ...core.educationPurposes,
    ...(core.educationPurposeOther.trim() ? [core.educationPurposeOther.trim()] : []),
    ...(core.educationPurposes.length || core.educationPurposeOther.trim()
      ? []
      : core.educationPurpose
          .split(/[；;、,，]/u)
          .map((item) => item.trim())
          .filter(Boolean)),
  ]);
  const channels = unique([
    ...core.channels,
    ...(core.channelOther.trim() ? [core.channelOther.trim()] : []),
  ]);
  const prohibitedContent = unique([
    ...core.mandatoryProhibitions,
    ...core.prohibitedContents,
  ]).filter((item) => !isDisclaimerStatement(item));
  const coreMessages: StrategyCoreMessageInput[] = core.coreMessagePoints
    .filter((point: PreparationCoreMessagePoint) => Boolean(point.content.trim()))
    .map((point: PreparationCoreMessagePoint) => ({
      id: point.id,
      content: point.content.trim(),
      priority: point.priority,
      referenceIds: [...point.referenceIds],
    }));
  if (!coreMessages.length && core.coreMessages.length) {
    core.coreMessages.forEach((content: string, index: number) => {
      if (content.trim()) {
        coreMessages.push({
          id: `core-${index + 1}`,
          content: content.trim(),
          priority: 'must',
          referenceIds: [],
        });
      }
    });
  }
  const referenceMaterials = collectStrategyReferenceMaterials(prep);
  const approvedEvidence = collectStrategyEvidence(prep);
  const complianceReminders = (prep.materialCompliance?.issues || [])
    .filter((issue) => !issue.resolved)
    .map(
      (issue) =>
        `${issue.severity === 'BLOCKING' ? '重点提醒' : '提醒'}：${String(issue.reason || '').trim()}`,
    )
    .filter(Boolean)
    .slice(0, 12);
  const restrictions: StrategyUsageRestriction[] = [];
  const pushRestriction = (type: StrategyRestrictionType, text: string): void => {
    const clean = text.trim();
    if (clean) restrictions.push({ type, text: clean });
  };
  core.mandatoryProhibitions.forEach((item) => pushRestriction('prohibited_content', item));
  core.prohibitedContents.forEach((item) => pushRestriction('prohibited_content', item));
  core.medicalBoundaries.forEach((item) => pushRestriction('medical_boundary', item));
  if (channels.length) pushRestriction('channel', `仅限投放渠道：${channels.join('、')}`);
  if (core.applicableScenarios.length) {
    pushRestriction('scenario', `适用场景：${core.applicableScenarios.join('、')}`);
  }
  if (core.creationType === 'product' && core.internalCommunicationGoal.trim()) {
    pushRestriction(
      'internal_goal',
      `内部产品传播诉求仅作为业务目标，不得直接作为对外文案或医学事实：${core.internalCommunicationGoal.trim()}`,
    );
  }
  const excludedIds = new Set(prep.materialCompliance?.excludedMaterialIds || []);
  prep.references
    .filter(
      (reference) =>
        reference.included !== false &&
        !excludedIds.has(reference.id) &&
        reference.allowExternalModel !== false &&
        reference.allowAIProcessing !== false &&
        !isUnverifiedUserTextReference(reference) &&
        reference.revalidation?.status !== 'needs_revalidation',
    )
    .forEach((reference) => {
      if (reference.kind !== 'internal' && !reference.licenseStatus && !reference.licenseScope) {
        return;
      }
      const parts = [
        reference.usageScope ? `使用范围：${reference.usageScope}` : '',
        reference.allowedChannels?.length ? `允许渠道：${reference.allowedChannels.join('、')}` : '',
        reference.targetAudiences?.length ? `目标人群：${reference.targetAudiences.join('、')}` : '',
        reference.licenseStatus ? `授权状态：${reference.licenseStatus}` : '',
        reference.licenseExpiresAt ? `授权到期：${reference.licenseExpiresAt}` : '',
      ].filter(Boolean);
      if (parts.length) {
        pushRestriction('internal_reference', `参考资料《${reference.title}》：${parts.join('；')}；不得直接转化为外部宣传内容`);
      }
    });
  const assessmentId = prep.materialCompliance?.assessmentId || '';
  const status = prep.materialCompliance?.status || 'UNVERIFIED';
  const savedIdentity = normalizeProductIdentity(prep.geo?.productIdentity);
  const productNameValue = core.productName.trim();
  const productIdValue = core.productId.trim();
  const productIdentity =
    savedIdentity ||
    (productIdValue || productNameValue
      ? buildProductIdentity({
          id: productIdValue,
          name: productNameValue,
          diseaseArea: core.diseaseArea.trim(),
          source: 'manual',
          sourceLabel: '当前已选产品',
        })
      : undefined);
  return {
    workflowId,
    preparationVersion,
    creationBrief: {
      contentType:
        core.creationType === 'product' || Boolean(core.productId.trim())
          ? 'PRODUCT_EDUCATION'
          : 'DISEASE_EDUCATION',
      productId: core.productId.trim(),
      productName: core.productName.trim(),
      diseaseArea: core.diseaseArea.trim(),
      ...(productIdentity ? { productIdentity } : {}),
      targetAudience,
      educationGoals,
      channels,
      coreMessages,
      expectedActions: core.patientAction.trim() ? [core.patientAction.trim()] : [],
      prohibitedContent,
      additionalRequirements: unique([
        prep.demand?.note?.trim() || '',
        core.patientEducationNote?.trim() || '',
      ]).join('\n'),
    },
    patientInsights: {
      selectedQuestions,
      knowledgeGaps,
      recommendedAngles,
    },
    approvedEvidence,
    referenceMaterials,
    complianceReminders,
    usageRestrictions: restrictions.filter(
      (item, index, list) =>
        list.findIndex((row) => row.type === item.type && row.text === item.text) === index,
    ),
    assessment: {
      assessmentId,
      status,
      inputVersion: preparationVersion,
      ...(prep.materialCompliance?.contextSignature || prep.precheck?.signature
        ? {
            signature:
              prep.materialCompliance?.contextSignature || prep.precheck?.signature || '',
          }
        : {}),
      ...(prep.materialCompliance?.policyVersion
        ? { policyVersion: prep.materialCompliance.policyVersion }
        : {}),
    },
  };
}

export interface StrategyPlanLikeForStats {
  input?: StrategyGenerationInput;
  preparation?: {
    coreInfo?: PreparationCoreInfo;
    patientQuestions?: Array<{
      id?: string;
      text?: string;
      geoQuestionId?: string;
      productId?: string;
      productName?: string;
      category?: string;
      source?: 'geo' | 'manual' | 'ai' | 'system';
      sourceUpdatedAt?: string;
      selectedAt?: string;
      selectedBy?: string;
      patientIntent?: string;
      knowledgeGap?: string;
      decisionStage?: string;
      suggestedAngle?: string;
      recommendationReason?: string;
      requiresAdditionalEvidence?: boolean;
    }>;
    references?: Array<{ id?: string; title?: string; kind?: string; licenseStatus?: string }>;
  } | null;
  options?: unknown[];
}

export function buildStrategyStatsInput(
  plan: StrategyPlanLikeForStats | null | undefined,
  preparation?: {
    coreInfo?: PreparationCoreInfo;
    questions?: PreparationQuestion[];
    references?: PreparationReference[];
    materialCompliance?: {
      assessmentId: string;
      status: MaterialComplianceStatus;
      policyVersion?: string;
      contextSignature?: string;
      evidence: MaterialComplianceEvidence[];
      excludedMaterialIds?: string[];
    };
    patientInsight?: PatientInsightResult;
    demand?: { note?: string };
    precheck?: { signature?: string };
  } | null,
): StrategyGenerationInput {
  if (plan?.input) return plan.input;
  const snapshotCore = plan?.preparation?.coreInfo;
  const liveCore = preparation?.coreInfo;
  const coreInfo = snapshotCore || liveCore;
  const snapshotQuestions = plan?.preparation?.patientQuestions || [];
  const questions: PreparationQuestion[] = snapshotQuestions.length
    ? snapshotQuestions.map((item, index) => ({
        id: item.id || `q-${index + 1}`,
        text: item.text || '',
        source: item.source,
        selected: true,
        ...(item.category ? { category: item.category } : {}),
        ...(item.geoQuestionId ? { geoQuestionId: item.geoQuestionId } : {}),
        ...(item.productId ? { productId: item.productId } : {}),
        ...(item.productName ? { productName: item.productName } : {}),
        ...(item.sourceUpdatedAt ? { sourceUpdatedAt: item.sourceUpdatedAt } : {}),
        ...(item.selectedAt ? { selectedAt: item.selectedAt } : {}),
        ...(item.selectedBy ? { selectedBy: item.selectedBy } : {}),
      }))
    : (preparation?.questions || []).filter((question) => question.selected);
  if (!coreInfo) {
    return {
      workflowId: '',
      preparationVersion: 1,
      creationBrief: {
        contentType: 'DISEASE_EDUCATION',
        productId: '',
        productName: '',
        diseaseArea: '',
        targetAudience: [],
        educationGoals: [],
        channels: [],
        coreMessages: [],
        expectedActions: [],
        prohibitedContent: [],
        additionalRequirements: '',
      },
      patientInsights: { selectedQuestions: [], knowledgeGaps: [], recommendedAngles: [] },
      approvedEvidence: [],
      referenceMaterials: [],
      complianceReminders: [],
      usageRestrictions: [],
      assessment: {
        assessmentId: '',
        status: 'UNVERIFIED',
        inputVersion: 1,
      },
    };
  }
  const references = (preparation?.references || []).filter(
    (reference) => reference.included !== false,
  );
  const compliance = preparation?.materialCompliance;
  const input = strategyInputFromPreparation('', 1, {
    coreInfo,
    questions,
    references,
    materialCompliance: compliance
      ? {
          assessmentId: compliance.assessmentId,
          status: compliance.status,
          policyVersion: compliance.policyVersion,
          contextSignature: compliance.contextSignature,
          evidence: compliance.evidence,
          excludedMaterialIds: compliance.excludedMaterialIds,
        }
      : undefined,
    patientInsight: preparation?.patientInsight,
    demand: preparation?.demand,
    precheck: preparation?.precheck,
  });
  return input;
}

export function computeStrategyOptionStats(
  option: StrategyOptionLinkSource,
  input: StrategyGenerationInput,
): StrategyOptionStats {
  const selectedQuestions = input.patientInsights.selectedQuestions;
  const questionById = new Map(selectedQuestions.map((item) => [item.id, item]));
  const questionByCode = new Map(
    selectedQuestions.map((item, index) => [strategyQuestionCode(index), item]),
  );
  const questionByText = new Map(
    selectedQuestions.map((item) => [normalizeText(item.text), item]),
  );
  const questions: StrategyPatientQuestionInput[] = [];
  const addQuestion = (question?: StrategyPatientQuestionInput): void => {
    if (!question) return;
    if (questions.some((item) => item.id === question.id)) return;
    questions.push(question);
  };
  (option.answeredQuestionIds || []).forEach((raw) => {
    const key = raw.trim().toUpperCase();
    addQuestion(questionById.get(raw) || questionByCode.get(key));
  });
  (option.patientQuestions || []).forEach((text) => {
    addQuestion(questionByText.get(normalizeText(text)));
  });
  const geoQuestions = questions.filter(
    (question) => question.source === 'geo' || Boolean(question.geoQuestionId),
  );

  const coreMessages = input.creationBrief.coreMessages;
  const coverage = option.coreMessageCoverage || [];
  const evidenceSources = input.approvedEvidence;
  const evidenceById = new Map(evidenceSources.map((item) => [item.evidenceId, item]));
  const evidenceByQuote = new Map(
    evidenceSources.map((item) => [normalizeText(item.originalQuote), item]),
  );
  const evidenceByClaim = new Map(
    evidenceSources.map((item) => [normalizeText(item.claim), item]),
  );
  const matchedEvidence: MaterialComplianceEvidence[] = [];
  const addEvidence = (item?: MaterialComplianceEvidence): void => {
    if (!item) return;
    if (matchedEvidence.some((row) => row.evidenceId === item.evidenceId)) return;
    matchedEvidence.push(item);
  };
  (option.evidenceIds || []).forEach((id) => addEvidence(evidenceById.get(id.trim())));
  (option.evidence || []).forEach((entry) => {
    const id = entry.evidenceId?.trim();
    if (id) {
      addEvidence(evidenceById.get(id));
      return;
    }
    const quoteKey = normalizeText(entry.quote || '');
    if (quoteKey) {
      const exact = evidenceByQuote.get(quoteKey);
      if (exact) {
        addEvidence(exact);
        return;
      }
      const partial = evidenceSources.find((item) => {
        const sourceKey = normalizeText(item.originalQuote);
        return sourceKey.includes(quoteKey) || quoteKey.includes(sourceKey);
      });
      if (partial) {
        addEvidence(partial);
        return;
      }
    }
    const claimKey = normalizeText(entry.claim || '');
    if (claimKey) addEvidence(evidenceByClaim.get(claimKey));
  });

  const coreStats: StrategyCoreMessageStat[] = coreMessages.map((message, index) => {
    const code = strategyMessageCode(index);
    const entry = coverage.find((row) => {
      const key = row.messageId.trim();
      return key === message.id || key.toUpperCase() === code;
    });
    let expression = entry?.expression?.trim() || '';
    let reason = entry?.reason?.trim() || '';
    if (!entry) {
      const legacyRef = (option.coreMessageRefs || []).some((ref) => {
        const clean = ref.trim();
        return (
          clean === message.id ||
          clean.toUpperCase() === code ||
          normalizeText(clean) === normalizeText(message.content)
        );
      });
      if (legacyRef) expression = option.coreMessage?.trim() || message.content;
    }
    const covered = Boolean(expression);
    const evidenceIds = matchedEvidence
      .filter((item) =>
        item.relatedMessageIds.some(
          (id) => id === message.id || id.toUpperCase() === code,
        ),
      )
      .map((item) => item.evidenceId);
    return {
      messageId: message.id,
      code,
      content: message.content,
      priority: message.priority,
      covered,
      ...(expression ? { expression } : {}),
      ...(reason ? { reason } : {}),
      evidenceIds,
    };
  });
  const coreCoveredCount = coreStats.filter((item) => item.covered).length;
  const boundaries = unique([
    ...(option.prohibitedContent || []),
    ...(option.boundaries || []),
  ]);
  const evidenceCount = evidenceSources.length
    ? matchedEvidence.length
    : (option.evidence || []).length;
  const referenceMaterialIds = new Set(
    (input.referenceMaterials || []).map((item) => item.referenceId),
  );
  const usedReferenceIds = new Set([
    ...(option.referenceIds || []),
    ...matchedEvidence.map((item) => item.materialId || ''),
  ]);
  const referenceCount = referenceMaterialIds.size
    ? Array.from(referenceMaterialIds).filter((id) => usedReferenceIds.has(id)).length
    : usedReferenceIds.size;
  return {
    questions,
    geoQuestions,
    coreMessages: coreStats,
    coreCoveredCount,
    coreTotalCount: coreStats.length,
    evidence: matchedEvidence,
    evidenceCount,
    referenceCount,
    boundaries,
    prohibitedContent: unique(option.prohibitedContent || []),
    restrictions: input.usageRestrictions,
  };
}
