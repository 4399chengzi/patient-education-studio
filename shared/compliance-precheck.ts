export const PRECHECK_CATEGORIES = [
  "absolute",
  "verification",
  "disclaimer",
  "medication",
] as const;
export type PrecheckCategory = (typeof PRECHECK_CATEGORIES)[number];

export const PRECHECK_CATEGORY_LABELS: Record<PrecheckCategory, string> = {
  absolute: "绝对化 / 夸大 / 恐吓",
  verification: "医学待核实项",
  disclaimer: "必备免责声明",
  medication: "疾病与用药边界",
};

export const PRECHECK_LEVELS = ["high", "medium"] as const;
export type PrecheckLevel = (typeof PRECHECK_LEVELS)[number];

export const PRECHECK_LEVEL_LABELS: Record<PrecheckLevel, string> = {
  high: "高风险",
  medium: "中风险",
};

export const PRECHECK_STAGES = ["script", "storyboard"] as const;
export type PrecheckStage = (typeof PRECHECK_STAGES)[number];

export const PRECHECK_DIMENSION_COUNT = 4;

export const PRECHECK_DISCLAIMER =
  "本内容仅供健康科普，不能替代专业医生诊疗建议";

export const PRECHECK_HIGH_RISK_SUBMIT_MESSAGE =
  "医学合规自检仍有高风险项未处理，请填写忽略原因并二次确认后再提交审核";

export const PRECHECK_MEDICATION_REPLACEMENT =
  "具体用药剂量请遵医嘱或咨询医生/药师，请勿自行调整用药";

const DISCLAIMER_PATTERN =
  /本内容仅供(?:健康)?科普[^。！？!?；;\n]{0,30}(?:不能|不可|无法)替代[^。！？!?；;\n]{0,24}(?:医生|医师|专业人员?)[^。！？!?；;\n]{0,20}(?:诊疗|诊断|治疗|建议)/u;

export function hasPrecheckDisclaimer(text: string): boolean {
  return DISCLAIMER_PATTERN.test(text);
}

export type PrecheckFixMode = "replace" | "append" | "confirm-verification";

export interface PrecheckFinding {
  id: string;
  level: PrecheckLevel;
  category: PrecheckCategory;
  stage: PrecheckStage;
  sceneIndex?: number;
  shotIndex?: number;
  field: string;
  fieldLabel: string;
  locationLabel: string;
  original: string;
  match?: string;
  replacement?: string;
  suggestion: string;
  fixMode: PrecheckFixMode;
  appendText?: string;
  verificationIndex?: number;
  reason: string;
  fixable: boolean;
  source: "rule" | "llm";
}

export interface PrecheckSummary {
  high: number;
  medium: number;
  highOpen: number;
  mediumOpen: number;
  passed: number;
  total: number;
}

export interface PrecheckEngine {
  rules: boolean;
  llm: boolean;
  llmNote?: string;
}

export interface PrecheckReport {
  id: string;
  ranAt: string;
  contentSignature: string;
  scope: PrecheckStage[];
  findings: PrecheckFinding[];
  summary: PrecheckSummary;
  engine: PrecheckEngine;
}

export interface PrecheckIgnoredRisk {
  findingId: string;
  reportId: string;
  stage?: PrecheckStage;
  sceneIndex?: number;
  shotIndex?: number;
  category: PrecheckCategory;
  level: PrecheckLevel;
  original: string;
  reason: string;
  at: string;
  by?: string;
}

export interface PrecheckSubmissionRecord {
  reportId: string;
  at: string;
  by?: string;
  contentVersion: number;
  high: number;
  medium: number;
  passed: number;
  ignored: PrecheckIgnoredRisk[];
  ignoreReason: string;
}

export interface PrecheckState {
  report?: PrecheckReport | null;
  ignoredHighRisks?: PrecheckIgnoredRisk[];
  submission?: PrecheckSubmissionRecord | null;
}

export function summarizePrecheck(
  findings: PrecheckFinding[],
  fixedIds?: Iterable<string>,
): PrecheckSummary {
  const fixed = new Set(fixedIds || []);
  const open = findings.filter((finding) => !fixed.has(finding.id));
  const highOpen = open.filter((finding) => finding.level === "high").length;
  const mediumOpen = open.filter((finding) => finding.level === "medium").length;
  const openCategories = new Set(open.map((finding) => finding.category));
  return {
    high: findings.filter((finding) => finding.level === "high").length,
    medium: findings.filter((finding) => finding.level === "medium").length,
    highOpen,
    mediumOpen,
    passed: Math.max(0, PRECHECK_DIMENSION_COUNT - openCategories.size),
    total: findings.length,
  };
}

export function precheckStatusText(summary: PrecheckSummary): string {
  if (summary.highOpen > 0) return `有 ${summary.highOpen} 项高风险需处理`;
  if (summary.mediumOpen > 0) return `有 ${summary.mediumOpen} 项中风险建议`;
  return "全部通过，可提交审核";
}
