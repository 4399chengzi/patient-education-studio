import { isUnverifiedUserTextReference } from './preparation';
import type {
  PreparationCoreInfo,
  PreparationCoreMessagePoint,
  PreparationQuestion,
  PreparationReference,
} from './preparation';

export const PATIENT_INSIGHT_AGENT = 'PatientInsightAgent';
export const PATIENT_INSIGHT_AGENT_NAME = '患者需求分析智能体';
export const PATIENT_INSIGHT_MIN_RECOMMENDATIONS = 3;
export const PATIENT_INSIGHT_MAX_RECOMMENDATIONS = 5;
export const PATIENT_INSIGHT_CANDIDATE_LIMIT = 100;
export const PATIENT_INSIGHT_EVIDENCE_LIMIT = 8;
export const PATIENT_INSIGHT_EVIDENCE_EXCERPT = 600;
export const PATIENT_INSIGHT_SUMMARY_MAX = 600;

export interface PatientInsightQuestion {
  questionId: string;
  originalQuestion: string;
  patientIntent: string;
  knowledgeGap: string;
  decisionStage: string;
  relatedMessageIds: string[];
  recommendationReason: string;
  suggestedAngle: string;
  requiresAdditionalEvidence: boolean;
}

export interface PatientInsightDuplicateGroup {
  questionIds: string[];
  reason: string;
}

export interface PatientInsightOutput {
  recommendedQuestions: PatientInsightQuestion[];
  duplicateGroups: PatientInsightDuplicateGroup[];
  unmatchedCoreMessages: string[];
  summary: string;
}

export interface PatientInsightResult extends PatientInsightOutput {
  agent: typeof PATIENT_INSIGHT_AGENT;
  engine: 'llm' | 'rules';
  note?: string;
  generatedAt: string;
  contextSignature: string;
}

export interface PatientInsightContextInput {
  coreInfo: PreparationCoreInfo;
  questions: PreparationQuestion[];
  references: PreparationReference[];
  videoDurationSeconds: number;
}

export interface PatientInsightNormalizeOptions {
  questions: PreparationQuestion[];
  coreInfo: PreparationCoreInfo;
  availableEvidenceCount?: number;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const textOf = (value: unknown, limit: number): string =>
  String(value ?? '')
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, limit);

const normalizeKey = (value: string): string =>
  value.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

const questionCode = (index: number): string => `Q${String(index + 1).padStart(3, '0')}`;
const messageCode = (index: number): string => `M${String(index + 1).padStart(2, '0')}`;

export function patientInsightCandidates(
  questions: PreparationQuestion[],
  limit: number = PATIENT_INSIGHT_CANDIDATE_LIMIT,
): PreparationQuestion[] {
  if (questions.length <= limit) return [...questions];
  const selected = questions.filter((question: PreparationQuestion) => question.selected);
  const others = questions.filter((question: PreparationQuestion) => !question.selected);
  return [...selected, ...others].slice(0, limit);
}

export function patientInsightEvidence(
  references: PreparationReference[],
): PreparationReference[] {
  return references.filter(
    (reference: PreparationReference) =>
      reference.included &&
      Boolean(reference.content?.trim()) &&
      reference.allowAIProcessing !== false &&
      reference.allowExternalModel !== false &&
      !isUnverifiedUserTextReference(reference) &&
      reference.revalidation?.status !== 'needs_revalidation' &&
      (reference.precheck.status === 'passed' || reference.precheck.status === 'warning'),
  );
}

function hashText(value: string): string {
  let h1 = 0xdeadbeef ^ value.length;
  let h2 = 0x41c6ce57 ^ value.length;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function patientInsightContextSignature(input: PatientInsightContextInput): string {
  const core = input.coreInfo;
  const payload = {
    core: {
      creationType: core.creationType,
      productId: core.productId,
      productName: core.productName,
      diseaseArea: core.diseaseArea,
      targetAudiences: [...core.targetAudiences].sort(),
      targetAudienceDetail: core.targetAudienceDetail,
      educationPurposes: [...core.educationPurposes].sort(),
      educationPurposeOther: core.educationPurposeOther,
      coreMessagePoints: core.coreMessagePoints.map((point: PreparationCoreMessagePoint) => ({
        id: point.id,
        content: point.content,
        priority: point.priority,
        referenceIds: [...point.referenceIds].sort(),
      })),
      patientAction: core.patientAction,
      internalCommunicationGoal: core.internalCommunicationGoal,
      patientEducationMessage: core.patientEducationMessage,
      patientEducationStatus: core.patientEducationStatus,
      prohibitedContents: [...core.prohibitedContents].sort(),
      mandatoryProhibitions: [...core.mandatoryProhibitions].sort(),
      applicableScenarios: [...core.applicableScenarios].sort(),
    },
    duration: Math.max(0, Math.round(Number(input.videoDurationSeconds) || 0)),
    questions: input.questions
      .map((question: PreparationQuestion) => ({
        id: question.id,
        text: question.text,
        category: question.category || '',
        source: question.source,
      }))
      .sort((a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)),
    evidence: patientInsightEvidence(input.references)
      .map((reference: PreparationReference) => ({
        id: reference.id,
        title: reference.title,
        status: reference.precheck.status,
        content: reference.content || '',
      }))
      .sort((a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)),
  };
  return `pi_${hashText(JSON.stringify(payload))}`;
}

const DECISION_STAGE_RULES: Array<{ pattern: RegExp; stage: string }> = [
  {
    pattern: /(用药|吃药|服药|药物|剂量|副作用|不良反应|漏服|停药|换药|打针|注射)/u,
    stage: '治疗与用药',
  },
  {
    pattern: /(检查|诊断|确诊|挂号|就医|看医生|去医院|筛查|化验|复诊)/u,
    stage: '就医与检查',
  },
  {
    pattern: /(长期|复查|随访|饮食|生活|运动|睡眠|日常|护理|预防|疫苗|忌口)/u,
    stage: '长期管理',
  },
  {
    pattern: /(症状|是不是|是什么|为什么|原因|病因|会不会|传染|正常吗|严重吗)/u,
    stage: '疾病认知',
  },
];

export function inferDecisionStage(text: string, category?: string): string {
  const haystack = `${text} ${category || ''}`;
  const matched = DECISION_STAGE_RULES.find((rule: { pattern: RegExp }) =>
    rule.pattern.test(haystack),
  );
  return matched?.stage || '疾病认知';
}

function questionLookup(questions: PreparationQuestion[]): {
  byId: Map<string, PreparationQuestion>;
  byCode: Map<string, PreparationQuestion>;
  byText: Map<string, PreparationQuestion>;
} {
  const byId = new Map<string, PreparationQuestion>();
  const byCode = new Map<string, PreparationQuestion>();
  const byText = new Map<string, PreparationQuestion>();
  questions.forEach((question: PreparationQuestion, index: number) => {
    byId.set(question.id, question);
    byCode.set(questionCode(index), question);
    const key = normalizeKey(question.text);
    if (key && !byText.has(key)) byText.set(key, question);
  });
  return { byId, byCode, byText };
}

function resolveQuestion(
  raw: unknown,
  lookup: ReturnType<typeof questionLookup>,
): PreparationQuestion | null {
  const key = textOf(raw, 300);
  if (!key) return null;
  const upper = key.toUpperCase();
  return (
    lookup.byId.get(key) ||
    lookup.byCode.get(upper) ||
    lookup.byCode.get(key) ||
    lookup.byText.get(normalizeKey(key)) ||
    null
  );
}

function messageLookup(coreInfo: PreparationCoreInfo): {
  byId: Map<string, PreparationCoreMessagePoint>;
  byCode: Map<string, PreparationCoreMessagePoint>;
  byText: Map<string, PreparationCoreMessagePoint>;
} {
  const byId = new Map<string, PreparationCoreMessagePoint>();
  const byCode = new Map<string, PreparationCoreMessagePoint>();
  const byText = new Map<string, PreparationCoreMessagePoint>();
  coreInfo.coreMessagePoints.forEach((point: PreparationCoreMessagePoint, index: number) => {
    if (!point.content.trim()) return;
    byId.set(point.id, point);
    byCode.set(messageCode(index), point);
    const key = normalizeKey(point.content);
    if (key && !byText.has(key)) byText.set(key, point);
  });
  return { byId, byCode, byText };
}

function resolveMessageId(
  raw: unknown,
  coreInfo: PreparationCoreInfo,
  lookup: ReturnType<typeof messageLookup>,
): string {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const row = asRecord(raw);
    const nested = row.id ?? row.messageId ?? row.content ?? row.text;
    if (nested !== undefined) return resolveMessageId(nested, coreInfo, lookup);
  }
  const key = textOf(raw, 300);
  if (!key) return '';
  const upper = key.toUpperCase();
  const found =
    lookup.byId.get(key) ||
    lookup.byCode.get(upper) ||
    lookup.byCode.get(key) ||
    lookup.byText.get(normalizeKey(key));
  return found?.id || '';
}

function parseBooleanFlag(value: unknown): boolean | null {
  if (value === false || value === 'false' || value === 0 || value === '0') return false;
  if (value === true || value === 'true' || value === 1 || value === '1') return true;
  return null;
}

export function normalizePatientInsightOutput(
  value: unknown,
  options: PatientInsightNormalizeOptions,
): PatientInsightOutput {
  const row = asRecord(value);
  const candidates = patientInsightCandidates(options.questions);
  const lookup = questionLookup(candidates);
  const messages = messageLookup(options.coreInfo);
  const rawRows = Array.isArray(row.recommendedQuestions)
    ? row.recommendedQuestions
    : Array.isArray(row.recommended)
      ? row.recommended
      : [];
  const recommended: PatientInsightQuestion[] = [];
  const seen = new Set<string>();
  for (const item of rawRows) {
    if (recommended.length >= PATIENT_INSIGHT_MAX_RECOMMENDATIONS) break;
    const itemRow = asRecord(item);
    const question = resolveQuestion(
      itemRow.questionId ?? itemRow.id ?? itemRow.originalQuestion,
      lookup,
    );
    if (!question || seen.has(question.id)) continue;
    seen.add(question.id);
    const rawRelated = Array.isArray(itemRow.relatedMessageIds)
      ? itemRow.relatedMessageIds
      : Array.isArray(itemRow.relatedMessages)
        ? itemRow.relatedMessages
        : [];
    const relatedMessageIds: string[] = [];
    for (const related of rawRelated) {
      const id = resolveMessageId(related, options.coreInfo, messages);
      if (id && !relatedMessageIds.includes(id)) relatedMessageIds.push(id);
      if (relatedMessageIds.length >= 6) break;
    }
    const explicitEvidence = parseBooleanFlag(itemRow.requiresAdditionalEvidence);
    const requiresAdditionalEvidence =
      options.availableEvidenceCount === 0
        ? true
        : explicitEvidence === null
          ? true
          : explicitEvidence;
    recommended.push({
      questionId: question.id,
      originalQuestion: question.text,
      patientIntent:
        textOf(itemRow.patientIntent, 200) || '想了解相关健康知识，减少就医与日常管理中的不确定性',
      knowledgeGap:
        textOf(itemRow.knowledgeGap, 200) || '需要帮助患者厘清常见认知误区与关键行动边界',
      decisionStage:
        textOf(itemRow.decisionStage, 40) || inferDecisionStage(question.text, question.category),
      relatedMessageIds,
      recommendationReason:
        textOf(itemRow.recommendationReason ?? itemRow.reason, 160) ||
        '与当前患教目标和患者关切相关',
      suggestedAngle:
        textOf(itemRow.suggestedAngle, 200) ||
        `从患者关心的「${question.text.slice(0, 24)}」切入，先回应关切再说明医学边界`,
      requiresAdditionalEvidence,
    });
  }
  const matchedMessages = new Set<string>();
  for (const item of recommended) {
    for (const id of item.relatedMessageIds) matchedMessages.add(id);
  }
  const rawGroups = Array.isArray(row.duplicateGroups) ? row.duplicateGroups : [];
  const duplicateGroups: PatientInsightDuplicateGroup[] = [];
  const groupKeys = new Set<string>();
  for (const group of rawGroups) {
    if (duplicateGroups.length >= 8) break;
    const groupRow = asRecord(group);
    const idsSource = Array.isArray(group)
      ? group
      : Array.isArray(groupRow.questionIds)
        ? groupRow.questionIds
        : Array.isArray(groupRow.ids)
          ? groupRow.ids
          : [];
    const questionIds: string[] = [];
    for (const rawId of idsSource) {
      const question = resolveQuestion(rawId, lookup);
      if (question && !questionIds.includes(question.id)) questionIds.push(question.id);
    }
    if (questionIds.length < 2) continue;
    const key = [...questionIds].sort().join('|');
    if (groupKeys.has(key)) continue;
    groupKeys.add(key);
    duplicateGroups.push({
      questionIds,
      reason: textOf(groupRow.reason, 160) || '问题表述高度相近，建议合并理解或优先选择一条',
    });
  }
  const rawUnmatched = Array.isArray(row.unmatchedCoreMessages)
    ? row.unmatchedCoreMessages
    : [];
  const explicitUnmatched: string[] = [];
  for (const item of rawUnmatched) {
    const id = resolveMessageId(item, options.coreInfo, messages);
    if (id) explicitUnmatched.push(id);
  }
  const allMessageIds = options.coreInfo.coreMessagePoints
    .filter((point: PreparationCoreMessagePoint) => Boolean(point.content.trim()))
    .map((point: PreparationCoreMessagePoint) => point.id);
  const unmatchedCoreMessages = [...new Set([...explicitUnmatched, ...allMessageIds])]
    .filter((id: string) => messages.byId.has(id) && !matchedMessages.has(id))
    .slice(0, 12);
  const summary =
    textOf(row.summary, PATIENT_INSIGHT_SUMMARY_MAX) ||
    `本次分析推荐 ${recommended.length} 条患者问题，供选题参考，不构成医学结论。`;
  return {
    recommendedQuestions: recommended,
    duplicateGroups,
    unmatchedCoreMessages,
    summary,
  };
}

export function normalizePatientInsightResult(
  value: unknown,
  options: PatientInsightNormalizeOptions,
): PatientInsightResult | null {
  const row = asRecord(value);
  if (!Object.keys(row).length) return null;
  const output = normalizePatientInsightOutput(row, options);
  const engine: 'llm' | 'rules' = row.engine === 'llm' ? 'llm' : 'rules';
  const generatedAt = textOf(row.generatedAt, 60) || new Date().toISOString();
  const contextSignature = textOf(row.contextSignature, 80);
  const note = textOf(row.note, 500);
  return {
    ...output,
    agent: PATIENT_INSIGHT_AGENT,
    engine,
    generatedAt,
    contextSignature,
    ...(note ? { note } : {}),
  };
}

const STOP_TERMS = new Set([
  '患者',
  '疾病',
  '什么',
  '怎么',
  '如何',
  '是否',
  '可以',
  '需要',
  '进行',
  '了解',
  '相关',
  '问题',
  '健康',
  '哪些',
  '为什么',
  '会不会',
  '是不是',
  '应该',
  '注意',
  '一下',
  '这个',
  '那个',
  '我们',
  '自己',
]);

function addTextTerms(map: Map<string, number>, text: string, weight: number): void {
  const lower = text.toLowerCase();
  for (const token of lower.split(/[^\p{L}\p{N}]+/u)) {
    if (token.length < 2 || STOP_TERMS.has(token)) continue;
    map.set(token, Math.max(map.get(token) || 0, weight));
  }
  for (const run of lower.match(/[\u4e00-\u9fa5]{2,}/gu) || []) {
    for (let index = 0; index < run.length - 1; index += 1) {
      const bigram = run.slice(index, index + 2);
      if (STOP_TERMS.has(bigram)) continue;
      map.set(bigram, Math.max(map.get(bigram) || 0, weight));
    }
  }
}

function bigramSet(text: string): Set<string> {
  const clean = normalizeKey(text);
  const set = new Set<string>();
  if (clean.length === 1) set.add(clean);
  for (let index = 0; index < clean.length - 1; index += 1) {
    set.add(clean.slice(index, index + 2));
  }
  return set;
}

function setSimilarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let overlap = 0;
  for (const item of a) {
    if (b.has(item)) overlap += 1;
  }
  return overlap / (a.size + b.size - overlap);
}

function detectDuplicateGroups(questions: PreparationQuestion[]): PatientInsightDuplicateGroup[] {
  const sets = questions.map((question: PreparationQuestion) => bigramSet(question.text));
  const parent = questions.map((_: PreparationQuestion, index: number) => index);
  const find = (value: number): number => {
    let current = value;
    while (parent[current] !== current) {
      parent[current] = parent[parent[current]];
      current = parent[current];
    }
    return current;
  };
  const union = (a: number, b: number): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootB] = rootA;
  };
  for (let left = 0; left < questions.length; left += 1) {
    for (let right = left + 1; right < questions.length; right += 1) {
      if (setSimilarity(sets[left], sets[right]) >= 0.62) union(left, right);
    }
  }
  const groups = new Map<number, number[]>();
  questions.forEach((_: PreparationQuestion, index: number) => {
    const root = find(index);
    const list = groups.get(root) || [];
    list.push(index);
    groups.set(root, list);
  });
  const out: PatientInsightDuplicateGroup[] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    out.push({
      questionIds: list.map((index: number) => questions[index].id),
      reason: '问题表述高度相近，建议合并理解或优先选择一条',
    });
    if (out.length >= 6) break;
  }
  return out;
}

function questionScore(question: PreparationQuestion, terms: Map<string, number>): {
  score: number;
  matched: string[];
} {
  const haystack = `${question.text} ${question.category || ''}`.toLowerCase();
  let score = 0;
  const matched: string[] = [];
  for (const [term, weight] of terms) {
    if (haystack.includes(term)) {
      score += weight * Math.min(term.length, 4);
      matched.push(term);
    }
  }
  if (!question.selected) score += 0.6;
  matched.sort((a: string, b: string) => b.length - a.length);
  return { score, matched };
}

function overlapCount(text: string, terms: Set<string>): number {
  if (!text || !terms.size) return 0;
  const haystack = text.toLowerCase();
  let count = 0;
  for (const term of terms) {
    if (term.length >= 2 && haystack.includes(term)) count += 1;
  }
  return count;
}

export function buildRulePatientInsight(
  input: PatientInsightContextInput,
  options: { generatedAt?: string; note?: string } = {},
): PatientInsightResult {
  const contextSignature = patientInsightContextSignature(input);
  const generatedAt = options.generatedAt || new Date().toISOString();
  const pool = patientInsightCandidates(input.questions);
  const evidence = patientInsightEvidence(input.references);
  const corePoints = input.coreInfo.coreMessagePoints.filter(
    (point: PreparationCoreMessagePoint) => Boolean(point.content.trim()),
  );
  if (!pool.length) {
    return {
      recommendedQuestions: [],
      duplicateGroups: [],
      unmatchedCoreMessages: corePoints.map((point: PreparationCoreMessagePoint) => point.id),
      summary: '当前暂无可推荐的患者问题，请先选择产品加载 GEO 问题，或添加自定义问题。',
      agent: PATIENT_INSIGHT_AGENT,
      engine: 'rules',
      generatedAt,
      contextSignature,
      ...(options.note ? { note: options.note } : {}),
    };
  }
  const coreTerms = new Map<string, number>();
  addTextTerms(
    coreTerms,
    [
      input.coreInfo.productName,
      input.coreInfo.diseaseArea,
      input.coreInfo.educationPurposes.join(' '),
      input.coreInfo.educationPurposeOther,
      input.coreInfo.coreMessagePoints.map((point: PreparationCoreMessagePoint) => point.content).join(' '),
      input.coreInfo.patientAction,
      input.coreInfo.patientEducationMessage,
      input.coreInfo.applicableScenarios.join(' '),
    ].join(' '),
    3,
  );
  addTextTerms(
    coreTerms,
    [input.coreInfo.targetAudiences.join(' '), input.coreInfo.targetAudienceDetail].join(' '),
    2,
  );
  const evidenceTerms = new Map<string, number>();
  for (const reference of evidence) {
    addTextTerms(evidenceTerms, `${reference.title} ${reference.content || ''}`, 1);
  }
  const evidenceText = evidence
    .map((reference: PreparationReference) => `${reference.title} ${reference.content || ''}`)
    .join(' ')
    .toLowerCase();
  const evidenceIds = new Set(evidence.map((reference: PreparationReference) => reference.id));
  const scored = pool
    .map((question: PreparationQuestion, index: number) => ({
      question,
      index,
      ...questionScore(question, coreTerms),
    }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(a.question.selected) - Number(b.question.selected) ||
        a.index - b.index,
    );
  const count = Math.min(PATIENT_INSIGHT_MAX_RECOMMENDATIONS, scored.length);
  const chosen = scored.slice(0, count);
  const duplicateGroups = detectDuplicateGroups(pool);
  const recommendedQuestions: PatientInsightQuestion[] = chosen.map((row) => {
    const question = row.question;
    const qTerms = bigramSet(question.text);
    const related = corePoints
      .map((point: PreparationCoreMessagePoint) => ({
        point,
        overlap: overlapCount(point.content, qTerms),
      }))
      .filter((item: { overlap: number }) => item.overlap > 0)
      .sort((a: { overlap: number }, b: { overlap: number }) => b.overlap - a.overlap)
      .slice(0, 2)
      .map((item: { point: PreparationCoreMessagePoint }) => item.point);
    const relatedMessageIds = related.map(
      (point: PreparationCoreMessagePoint) => point.id,
    );
    const relatedHasEvidence = related.some((point: PreparationCoreMessagePoint) =>
      point.referenceIds.some((id: string) => evidenceIds.has(id)),
    );
    const matchedEvidence =
      evidence.length > 0 && (relatedHasEvidence || overlapCount(evidenceText, qTerms) > 0);
    const requiresAdditionalEvidence = !matchedEvidence;
    const category = question.category || '疾病管理';
    const matchedTerm = row.matched[0];
    const reason = matchedTerm
      ? `与当前核心信息或患教目标中的「${matchedTerm}」相关`
      : '属于与本次患教主题相关的患者关切，建议优先回应';
    return {
      questionId: question.id,
      originalQuestion: question.text,
      patientIntent: `想了解${category}相关知识，判断自身或家人的情况并知道下一步怎么做`,
      knowledgeGap: `需要帮助患者厘清${category}中的常见认知误区与关键行动边界`,
      decisionStage: inferDecisionStage(question.text, question.category),
      relatedMessageIds,
      recommendationReason: reason,
      suggestedAngle: `从患者关心的「${question.text.slice(0, 24)}」切入，先回应真实关切，再结合已核实资料说明医学边界`,
      requiresAdditionalEvidence,
    };
  });
  const matchedMessages = new Set<string>();
  for (const item of recommendedQuestions) {
    for (const id of item.relatedMessageIds) matchedMessages.add(id);
  }
  const unmatchedCoreMessages = corePoints
    .map((point: PreparationCoreMessagePoint) => point.id)
    .filter((id: string) => !matchedMessages.has(id))
    .slice(0, 12);
  const categories = [
    ...new Set(
      chosen
        .map((row) => row.question.category || '')
        .filter((value: string) => Boolean(value)),
    ),
  ].slice(0, 3);
  const summaryParts = [
    `根据当前核心信息与可用资料，从 ${pool.length} 条候选问题中推荐 ${recommendedQuestions.length} 条与患教目标、目标人群和疾病领域相关的患者问题。`,
  ];
  if (categories.length) summaryParts.push(`涉及方向：${categories.join('、')}。`);
  if (!evidence.length) {
    summaryParts.push('当前没有已完成预审的可用医学依据，推荐问题均标记为需补充资料。');
  } else if (recommendedQuestions.some((item) => item.requiresAdditionalEvidence)) {
    summaryParts.push('部分问题与现有可用医学依据匹配不足，已标记为需补充资料。');
  }
  summaryParts.push('该结果由规则匹配生成，仅用于选题参考，不构成医学结论。');
  return {
    recommendedQuestions,
    duplicateGroups,
    unmatchedCoreMessages,
    summary: summaryParts.join(''),
    agent: PATIENT_INSIGHT_AGENT,
    engine: 'rules',
    generatedAt,
    contextSignature,
    ...(options.note ? { note: options.note } : {}),
  };
}

export function patientInsightEvidencePromptPayload(
  references: PreparationReference[],
): Array<{
  id: string;
  title: string;
  kind: string;
  publisher: string;
  precheckStatus: string;
  excerpt: string;
}> {
  return patientInsightEvidence(references)
    .slice(0, PATIENT_INSIGHT_EVIDENCE_LIMIT)
    .map((reference: PreparationReference) => ({
      id: reference.id,
      title: reference.title,
      kind: reference.kind,
      publisher: reference.publisher || reference.sourceName || '',
      precheckStatus: reference.precheck.status,
      excerpt: String(reference.content || '')
        .replace(/\s+/gu, ' ')
        .trim()
        .slice(0, PATIENT_INSIGHT_EVIDENCE_EXCERPT),
    }));
}

export function patientInsightMessageCode(index: number): string {
  return messageCode(index);
}

export function patientInsightQuestionCode(index: number): string {
  return questionCode(index);
}
