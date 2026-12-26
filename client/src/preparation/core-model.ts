import {
  CORE_MESSAGE_MAX_CHARS,
  ENTERPRISE_MANDATORY_PROHIBITIONS,
  coreInfoHasContent,
  isMeaningfulCoreMessage,
  normalizeCoreInfo,
  normalizeFieldMeta,
  type PatientEducationStatus,
  type PreparationCoreInfo,
  type PreparationCoreMessagePoint,
  type PreparationCreationType,
  type PreparationFieldKey,
  type PreparationFieldMeta,
  type PreparationMessagePriority,
  type PreparationProduct,
} from "@shared/preparation";

export interface CoreMessagePointDraft {
  id: string;
  content: string;
  priority: PreparationMessagePriority;
  referenceIds: string[];
}

export interface CoreInfoDraft {
  creationType: PreparationCreationType | "";
  productId: string;
  productName: string;
  diseaseArea: string;
  targetAudiences: string[];
  targetAudienceDetail: string;
  educationPurposes: string[];
  educationPurposeOther: string;
  coreMessagePoints: CoreMessagePointDraft[];
  patientAction: string;
  internalCommunicationGoal: string;
  patientEducationMessage: string;
  patientEducationStatus: PatientEducationStatus;
  patientEducationNote: string;
  prohibitedContents: string[];
  mandatoryProhibitions: string[];
  channels: string[];
  channelOther: string;
  applicableScenarios: string[];
  fieldMeta: PreparationFieldMeta;
}

const unique = (values: string[], limit = 50): string[] =>
  [...new Set(values.map((item: string) => item.trim()).filter(Boolean))].slice(0, limit);

const blankPoint = (index: number, usedIds: Set<string>): CoreMessagePointDraft => {
  let id = `blank-point-${index + 1}`;
  while (usedIds.has(id)) id = `${id}-x`;
  usedIds.add(id);
  return { id, content: "", priority: "key", referenceIds: [] };
};

export function pointsToDraft(points: PreparationCoreMessagePoint[]): CoreMessagePointDraft[] {
  const usedIds = new Set<string>();
  const rows: CoreMessagePointDraft[] = points.map((point: PreparationCoreMessagePoint, index: number) => {
    let id = point.id || `point-${index + 1}`;
    while (usedIds.has(id)) id = `${id}-${index + 1}`;
    usedIds.add(id);
    return {
      id,
      content: point.content,
      priority: point.priority,
      referenceIds: [...point.referenceIds],
    };
  });
  while (rows.length < 3) rows.push(blankPoint(rows.length, usedIds));
  return rows;
}

export function coreDraftFromInfo(
  core: PreparationCoreInfo,
  fieldMeta?: PreparationFieldMeta,
): CoreInfoDraft {
  return {
    creationType: core.creationType,
    productId: core.productId,
    productName: core.productName,
    diseaseArea: core.diseaseArea,
    targetAudiences: [...core.targetAudiences],
    targetAudienceDetail: core.targetAudienceDetail,
    educationPurposes: [...core.educationPurposes],
    educationPurposeOther: core.educationPurposeOther,
    coreMessagePoints: pointsToDraft(core.coreMessagePoints),
    patientAction: core.patientAction,
    internalCommunicationGoal: core.internalCommunicationGoal,
    patientEducationMessage: core.patientEducationMessage,
    patientEducationStatus: core.patientEducationStatus,
    patientEducationNote: core.patientEducationNote,
    prohibitedContents: [...core.prohibitedContents],
    mandatoryProhibitions: core.mandatoryProhibitions.length
      ? [...core.mandatoryProhibitions]
      : [...ENTERPRISE_MANDATORY_PROHIBITIONS],
    channels: [...core.channels],
    channelOther: core.channelOther,
    applicableScenarios: [...core.applicableScenarios],
    fieldMeta: normalizeFieldMeta(fieldMeta),
  };
}

export function emptyCoreDraft(): CoreInfoDraft {
  return coreDraftFromInfo(normalizeCoreInfo({}));
}

export function coreInfoFromDraft(draft: CoreInfoDraft): PreparationCoreInfo {
  const points: PreparationCoreMessagePoint[] = draft.coreMessagePoints
    .map((point: CoreMessagePointDraft, index: number) => ({
      id: point.id || `point-${index + 1}`,
      content: point.content.trim().slice(0, CORE_MESSAGE_MAX_CHARS),
      priority: point.priority,
      referenceIds: unique(point.referenceIds, 20),
    }))
    .filter((point: PreparationCoreMessagePoint) => Boolean(point.content));
  const mandatory = draft.mandatoryProhibitions.length
    ? unique(draft.mandatoryProhibitions, 20)
    : [...ENTERPRISE_MANDATORY_PROHIBITIONS];
  const prohibitedContents = unique(draft.prohibitedContents, 40);
  const targetAudiences = unique(draft.targetAudiences, 12);
  const targetAudienceDetail = draft.targetAudienceDetail.trim();
  const educationPurposes = unique(draft.educationPurposes, 12);
  const educationPurposeOther = draft.educationPurposeOther.trim();
  const patientEducationMessage = draft.patientEducationMessage.trim();
  const rawStatus = draft.patientEducationStatus;
  const patientEducationStatus: PatientEducationStatus = !patientEducationMessage
    ? "empty"
    : rawStatus === "draft" || rawStatus === "empty"
      ? "confirmed"
      : rawStatus;
  return {
    creationType: draft.creationType,
    productId: draft.productId.trim(),
    productName: draft.productName.trim(),
    diseaseArea: draft.diseaseArea.trim(),
    targetAudiences,
    targetAudienceDetail,
    targetPatients: [targetAudiences.join("、"), targetAudienceDetail].filter(Boolean).join("；"),
    educationPurposes,
    educationPurposeOther,
    educationPurpose: educationPurposes
      .map((item: string) =>
        item === "其他" && educationPurposeOther ? `其他：${educationPurposeOther}` : item,
      )
      .join("；"),
    coreMessagePoints: points,
    coreMessages: points.map((point: PreparationCoreMessagePoint) => point.content),
    patientAction: draft.patientAction.trim(),
    internalCommunicationGoal: draft.internalCommunicationGoal.trim(),
    patientEducationMessage,
    patientEducationStatus,
    patientEducationNote: draft.patientEducationNote.trim(),
    prohibitedContents,
    mandatoryProhibitions: mandatory,
    medicalBoundaries: unique([...mandatory, ...prohibitedContents], 50),
    channels: unique(draft.channels, 20),
    channelOther: draft.channelOther.trim(),
    applicableScenarios: unique(draft.applicableScenarios, 20),
  };
}

export function pointIssue(point: CoreMessagePointDraft): string {
  const content = point.content.trim();
  if (!content) return "";
  if (content.length > CORE_MESSAGE_MAX_CHARS) {
    return `单条最多 ${CORE_MESSAGE_MAX_CHARS} 个字符，当前 ${content.length} 字`;
  }
  if (!isMeaningfulCoreMessage(content)) return "不能只输入空格、标点或重复无意义内容";
  return "";
}

export function coreDraftIssues(draft: CoreInfoDraft): string[] {
  const issues: string[] = [];
  if (!draft.creationType) issues.push("请选择创作类型");
  if (draft.creationType === "product") {
    if (!draft.productId.trim() || !draft.productName.trim()) {
      issues.push("请选择关联产品并带出产品 ID");
    }
    if (!draft.internalCommunicationGoal.trim()) {
      issues.push("请填写内部产品传播诉求");
    }
    if (!draft.patientEducationMessage.trim()) {
      issues.push("请填写面向患者的患教表达");
    } else if (draft.patientEducationStatus === "not_allowed") {
      issues.push("内部产品传播诉求无法转化为合规的患者表达，请调整诉求或表达");
    } else if (
      draft.patientEducationStatus === "suggested" ||
      draft.patientEducationStatus === "needs_confirmation"
    ) {
      issues.push("请确认面向患者的患教表达");
    }
  }
  if (!draft.diseaseArea.trim()) issues.push("请填写疾病领域");
  if (!draft.targetAudiences.length) issues.push("请选择或填写目标人群");
  if (!draft.educationPurposes.length) issues.push("请至少选择 1 项患教目的");
  const pointErrors = draft.coreMessagePoints
    .map((point: CoreMessagePointDraft) => pointIssue(point))
    .filter(Boolean);
  if (pointErrors.length) {
    issues.push(pointErrors[0]);
  } else if (
    !draft.coreMessagePoints.some(
      (point: CoreMessagePointDraft) =>
        point.content.trim() && isMeaningfulCoreMessage(point.content),
    )
  ) {
    issues.push("请至少填写 1 条有效的核心传播信息点");
  }
  return [...new Set(issues)];
}

export function coreDraftComplete(draft: CoreInfoDraft): boolean {
  return coreDraftIssues(draft).length === 0;
}

export function draftHasAnyContent(draft: CoreInfoDraft): boolean {
  return Boolean(
    draft.creationType ||
      draft.productId.trim() ||
      draft.productName.trim() ||
      draft.diseaseArea.trim() ||
      draft.targetAudiences.length ||
      draft.targetAudienceDetail.trim() ||
      draft.educationPurposes.length ||
      draft.educationPurposeOther.trim() ||
      draft.coreMessagePoints.some((point: CoreMessagePointDraft) => point.content.trim()) ||
      draft.patientAction.trim() ||
      draft.internalCommunicationGoal.trim() ||
      draft.patientEducationMessage.trim() ||
      draft.prohibitedContents.length ||
      draft.channels.length ||
      draft.channelOther.trim() ||
      draft.applicableScenarios.length,
  );
}

export function coreDraftIsEmpty(core: PreparationCoreInfo): boolean {
  return !coreInfoHasContent(core);
}

export function draftEquals(left: CoreInfoDraft, right: CoreInfoDraft): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function markFieldManual(
  meta: PreparationFieldMeta,
  field: PreparationFieldKey,
): PreparationFieldMeta {
  const aiFields = meta.aiFields.filter((item: PreparationFieldKey) => item !== field);
  const manualFields = [...new Set([...meta.manualFields, field])];
  const details = {
    ...(meta.details || {}),
    [field]: {
      source: "user" as const,
      confidence: 1,
      requiresConfirmation: false,
      userEdited: true,
    },
  };
  return normalizeFieldMeta({ aiFields, manualFields, details });
}

export function markFieldAi(
  meta: PreparationFieldMeta,
  field: PreparationFieldKey,
  options: { confidence?: number; requiresConfirmation?: boolean } = {},
): PreparationFieldMeta {
  const manualFields = meta.manualFields.filter((item: PreparationFieldKey) => item !== field);
  const aiFields = [...new Set([...meta.aiFields, field])];
  const previous = meta.details?.[field];
  const details = {
    ...(meta.details || {}),
    [field]: {
      source: "ai" as const,
      confidence: options.confidence ?? previous?.confidence ?? 0.8,
      requiresConfirmation: options.requiresConfirmation ?? previous?.requiresConfirmation ?? false,
      userEdited: false,
    },
  };
  return normalizeFieldMeta({ aiFields, manualFields, details });
}

export function patchDraftField<K extends keyof CoreInfoDraft>(
  draft: CoreInfoDraft,
  key: K,
  value: CoreInfoDraft[K],
  field?: PreparationFieldKey,
): CoreInfoDraft {
  const next: CoreInfoDraft = { ...draft, [key]: value };
  if (field) next.fieldMeta = markFieldManual(draft.fieldMeta, field);
  return next;
}

export function applyProductToDraft(
  draft: CoreInfoDraft,
  product: PreparationProduct,
): CoreInfoDraft {
  const productChanged = draft.productId !== product.id;
  let meta = draft.fieldMeta;
  meta = markFieldManual(meta, "creationType");
  meta = markFieldManual(meta, "productName");
  if (product.diseaseArea.trim()) meta = markFieldManual(meta, "diseaseArea");
  if (productChanged) {
    const details = { ...(meta.details || {}) };
    for (const key of ["internalCommunicationGoal", "patientEducationMessage"] as PreparationFieldKey[]) {
      delete details[key];
      meta = {
        aiFields: meta.aiFields.filter((item: PreparationFieldKey) => item !== key),
        manualFields: meta.manualFields.filter((item: PreparationFieldKey) => item !== key),
      };
    }
    meta = normalizeFieldMeta({ aiFields: meta.aiFields, manualFields: meta.manualFields, details });
  }
  return {
    ...draft,
    creationType: "product",
    productId: product.id,
    productName: product.name,
    diseaseArea: product.diseaseArea.trim() || draft.diseaseArea,
    ...(productChanged
      ? {
          internalCommunicationGoal: "",
          patientEducationMessage: "",
          patientEducationStatus: "empty" as PatientEducationStatus,
          patientEducationNote: "",
        }
      : {}),
    fieldMeta: normalizeFieldMeta(meta),
  };
}

export function applyExtractedFieldToDraft(
  draft: CoreInfoDraft,
  field: PreparationFieldKey,
  extracted: PreparationCoreInfo,
): CoreInfoDraft {
  let meta = markFieldAi(draft.fieldMeta, field);
  const next: CoreInfoDraft = { ...draft, fieldMeta: meta };
  switch (field) {
    case "creationType":
      next.creationType = extracted.creationType;
      break;
    case "productName":
      next.productName = extracted.productName;
      next.productId = extracted.productId;
      if (!next.diseaseArea.trim() && extracted.diseaseArea) {
        next.diseaseArea = extracted.diseaseArea;
      }
      break;
    case "diseaseArea":
      next.diseaseArea = extracted.diseaseArea;
      break;
    case "targetAudiences":
      next.targetAudiences = [...extracted.targetAudiences];
      break;
    case "targetAudienceDetail":
      next.targetAudienceDetail = extracted.targetAudienceDetail;
      break;
    case "educationPurposes":
      next.educationPurposes = [...extracted.educationPurposes];
      break;
    case "educationPurposeOther":
      next.educationPurposeOther = extracted.educationPurposeOther;
      break;
    case "coreMessagePoints":
      next.coreMessagePoints = pointsToDraft(extracted.coreMessagePoints);
      break;
    case "patientAction":
      next.patientAction = extracted.patientAction;
      break;
    case "internalCommunicationGoal":
      next.internalCommunicationGoal = extracted.internalCommunicationGoal;
      break;
    case "patientEducationMessage":
      next.patientEducationMessage = extracted.patientEducationMessage;
      next.patientEducationStatus = extracted.patientEducationStatus;
      next.patientEducationNote = extracted.patientEducationNote;
      break;
    case "prohibitedContents":
      next.prohibitedContents = [...extracted.prohibitedContents];
      break;
    case "channels":
      next.channels = [...extracted.channels];
      break;
    case "channelOther":
      next.channelOther = extracted.channelOther;
      break;
    case "applicableScenarios":
      next.applicableScenarios = [...extracted.applicableScenarios];
      break;
    default:
      break;
  }
  meta = next.fieldMeta;
  return next;
}

export function mergeCoreInfoIntoDraft(
  draft: CoreInfoDraft,
  extracted: PreparationCoreInfo,
): CoreInfoDraft {
  let next = draft;
  const keys: PreparationFieldKey[] = [
    "creationType",
    "productName",
    "diseaseArea",
    "targetAudiences",
    "targetAudienceDetail",
    "educationPurposes",
    "educationPurposeOther",
    "coreMessagePoints",
    "patientAction",
    "internalCommunicationGoal",
    "patientEducationMessage",
    "prohibitedContents",
    "channels",
    "channelOther",
    "applicableScenarios",
  ];
  for (const key of keys) {
    const value = extracted[key];
    const empty = Array.isArray(value)
      ? value.length === 0
      : typeof value === "string"
        ? !value.trim()
        : false;
    if (empty) continue;
    const current = next[key];
    const currentEmpty = Array.isArray(current)
      ? current.length === 0
      : typeof current === "string"
        ? !current.trim()
        : false;
    if (currentEmpty) next = applyExtractedFieldToDraft(next, key, extracted);
  }
  return next;
}

export function newMessagePoint(): CoreMessagePointDraft {
  return {
    id: `point-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    content: "",
    priority: "key",
    referenceIds: [],
  };
}
