import {
  MATERIAL_COMPLIANCE_STATUS_LABELS,
  MATERIAL_PRECHECK_STAGE_LABELS,
  unresolvedMaterialComplianceIssues,
  type MaterialComplianceIssue,
} from "@shared/material-compliance";
import {
  includedReferences,
  preparationReadiness,
  preparationReferenceDisplayStatus,
  selectedQuestions,
  type PreparationCoreInfo,
  type PreparationState,
} from "@shared/preparation";
import { productShortName } from "@shared/product-identity";
import {
  coreDraftComplete,
  coreDraftFromInfo,
  coreInfoFromDraft,
  draftEquals,
  draftHasAnyContent,
  emptyCoreDraft,
  type CoreInfoDraft,
} from "./core-model";

export {
  coreDraftComplete,
  coreDraftFromInfo,
  coreInfoFromDraft,
  draftEquals,
  draftHasAnyContent,
  emptyCoreDraft,
};
export type { CoreInfoDraft };

export type PrepModuleKey = "core" | "questions" | "references" | "precheck" | "private";

export type WorkbenchTone = "idle" | "ok" | "warn" | "danger" | "busy";

export interface PrepModuleStatus {
  label: string;
  tone: WorkbenchTone;
  icon: string;
}

export interface WorkbenchProfileSnapshot {
  prep: PreparationState;
  saved: boolean;
  dirty: boolean;
  precheckBusy: boolean;
  analyzing?: boolean;
  activeModule?: string | null;
  hasDraft: boolean;
}

export interface WorkbenchFocusRequest {
  section: PrepModuleKey;
  tick: number;
}

export interface WorkbenchRecentWorkflow {
  id: string;
  title: string;
}

export interface WorkbenchProfilePanelData extends WorkbenchProfileSnapshot {
  recentWorkflow?: WorkbenchRecentWorkflow | null;
  onJump: (section: PrepModuleKey) => void;
}

export const PREP_MODULES: Array<{
  key: PrepModuleKey;
  index: string;
  title: string;
  hint: string;
}> = [
  { key: "core", index: "01", title: "核心信息点", hint: "产品希望传递的核心信息、目标患者与患教目的" },
  { key: "questions", index: "02", title: "患者关注问题", hint: "从 GEO 监测系统获取或手动补充患者真实关切" },
  { key: "references", index: "03", title: "参考资料", hint: "上传资料、添加公开文章或引用内部患教资料" },
  { key: "precheck", index: "04", title: "合规预审", hint: "核验资料来源、医学依据、合规表达与授权边界" },
];

export function validEvidenceCount(prep: PreparationState): number {
  return includedReferences(prep).filter((reference) => {
    const status = reference.precheck.complianceStatus;
    if (status) return status === "PASS";
    return (
      Boolean(reference.precheck.checkedAt) &&
      (reference.precheck.status === "passed" || reference.precheck.status === "warning")
    );
  }).length;
}

export function referencePendingIssues(
  prep: PreparationState,
  referenceId: string,
): MaterialComplianceIssue[] {
  if (!prep.materialCompliance) return [];
  return unresolvedMaterialComplianceIssues(prep.materialCompliance, prep.references).filter(
    (issue) =>
      (issue.materialId || issue.targetId) === referenceId &&
      (issue.severity === "BLOCKING" || issue.severity === "WARNING"),
  );
}

export function pendingRiskCount(prep: PreparationState): number {
  if (prep.materialCompliance) {
    const includedIds = new Set(includedReferences(prep).map((reference) => reference.id));
    return unresolvedMaterialComplianceIssues(prep.materialCompliance, prep.references).filter(
      (issue) => {
        const target = issue.materialId || issue.targetId;
        return (
          Boolean(target && includedIds.has(target)) &&
          (issue.severity === "BLOCKING" || issue.severity === "WARNING")
        );
      },
    ).length;
  }
  return includedReferences(prep).reduce((total, reference) => {
    return (
      total +
      reference.precheck.findings.filter(
        (finding) =>
          !finding.resolved && (finding.level === "high" || finding.level === "medium"),
      ).length
    );
  }, 0);
}

export function workbenchModuleStatuses(
  prep: PreparationState,
  liveCore: PreparationCoreInfo,
  precheckBusy: boolean,
  liveCoreInput?: string,
): Record<PrepModuleKey, PrepModuleStatus> {
  const coreDraft = coreDraftFromInfo(liveCore, prep.fieldMeta);
  const coreFilledCount = liveCore.coreMessagePoints.filter(
    (point) => (point.content ?? "").trim().length > 0,
  ).length;
  const coreInputText = String(liveCoreInput ?? prep.coreInput ?? "").trim();
  const coreCharCount = coreInputText
    ? Array.from(coreInputText.replace(/\s+/gu, "")).length
    : 0;
  const coreHasContent = draftHasAnyContent(coreDraft) || coreCharCount > 0;
  const coreComplete = coreDraftComplete(coreDraft);
  const coreLabel =
    coreFilledCount > 0
      ? coreComplete
        ? "已填写"
        : `已填 ${coreFilledCount} 条`
      : coreCharCount > 0
        ? `已填 ${coreCharCount} 字`
        : coreComplete
          ? "已填写"
          : "已填写";
  const coreStatus: PrepModuleStatus = coreHasContent
    ? {
        label: coreLabel,
        tone: coreComplete ? "ok" : "warn",
        icon: coreComplete ? "checkMark" : "alert",
      }
    : { label: "待填写", tone: "idle", icon: "edit" };

  const questionCount = selectedQuestions(prep).length;
  const hasProductContext = Boolean(
    liveCore.productName.trim() || liveCore.productId.trim(),
  );
  const shortProductName = productShortName(
    prep.geo?.productIdentity,
    liveCore.productName.trim() || liveCore.productId.trim(),
  );
  const questionStatus: PrepModuleStatus = questionCount
    ? {
        label: `已关联${questionCount}条`,
        tone: questionCount > 5 ? "warn" : "ok",
        icon: questionCount > 5 ? "alert" : "checkMark",
      }
    : hasProductContext
      ? {
          label: shortProductName ? `${shortProductName} · 0 个问题` : "0 个问题",
          tone: "idle",
          icon: "users",
        }
      : { label: "待选择", tone: "idle", icon: "users" };

  const referenceCount = prep.references.length;
  const referenceDisplays = prep.references.map((reference) =>
    preparationReferenceDisplayStatus(reference, prep),
  );
  const referenceReadingCount = referenceDisplays.filter(
    (display) => display.status === "reading" || display.status === "organizing",
  ).length;
  const referenceStatus: PrepModuleStatus = referenceCount
    ? referenceReadingCount > 0
      ? { label: `读取中 ${referenceReadingCount} 份`, tone: "busy", icon: "refresh" }
      : { label: `已添加 ${referenceCount} 份`, tone: "ok", icon: "checkMark" }
    : { label: "待补充", tone: "idle", icon: "file" };

  let precheckStatus: PrepModuleStatus;
  if (precheckBusy || prep.precheckJob?.status === "running") {
    precheckStatus = { label: "预审中", tone: "busy", icon: "refresh" };
  } else if (prep.precheckJob?.status === "failed") {
    precheckStatus = { label: "预审失败", tone: "danger", icon: "alert" };
  } else if (!referenceCount) {
    precheckStatus = { label: "待补充", tone: "idle", icon: "clock" };
  } else {
    const included = includedReferences(prep);
    const readiness = preparationReadiness(prep);
    const blocked =
      included.some((reference) => reference.precheck.status === "blocked") ||
      prep.materialCompliance?.status === "BLOCKED" ||
      prep.materialCompliance?.status === "ERROR";
    const ran = Boolean(prep.precheck.ranAt);
    if (ran && blocked) {
      precheckStatus = { label: "存在风险", tone: "danger", icon: "alert" };
    } else if (ran && readiness.ready) {
      precheckStatus = { label: "已通过", tone: "ok", icon: "check" };
    } else if (ran) {
      precheckStatus = { label: "待补充", tone: "warn", icon: "alert" };
    } else {
      precheckStatus = { label: "待检查", tone: "idle", icon: "clock" };
    }
  }

  return {
    core: coreStatus,
    questions: questionStatus,
    references: referenceStatus,
    precheck: precheckStatus,
    private: { label: "即将上线", tone: "idle", icon: "clock" },
  };
}

export function workbenchModuleSummary(
  key: PrepModuleKey,
  prep: PreparationState,
  liveCore: PreparationCoreInfo,
): string {
  if (key === "core") {
    const draft = coreDraftFromInfo(liveCore, prep.fieldMeta);
    if (!draftHasAnyContent(draft)) return "";
    const parts = [
      liveCore.creationType === "product"
        ? liveCore.productName || "产品相关患教"
        : liveCore.creationType === "disease"
          ? "通用疾病科普"
          : "",
      liveCore.coreMessagePoints.length
        ? `${liveCore.coreMessagePoints.length} 条核心信息`
        : "",
      liveCore.targetPatients || "",
    ].filter(Boolean);
    return parts.join(" · ");
  }
  if (key === "questions") {
    const selected = selectedQuestions(prep);
    if (!selected.length) return "";
    const preview = selected
      .slice(0, 2)
      .map((question) => question.text)
      .join(" / ");
    return `已关联${selected.length}条患者问题${preview ? ` · ${preview}` : ""}`;
  }
  if (key === "references") {
    if (!prep.references.length) return "";
    const included = includedReferences(prep).length;
    return `${prep.references.length} 份资料 · 纳入 ${included} 份`;
  }
  if (key === "private") {
    return "即将上线";
  }
  if (prep.precheckJob?.status === "running") {
    return `预审中 · ${MATERIAL_PRECHECK_STAGE_LABELS[prep.precheckJob.stage]}`;
  }
  if (prep.precheckJob?.status === "failed") {
    const reason = prep.precheckJob.error || "可点击重试资料预审";
    return `预审失败 · ${reason.length > 60 ? `${reason.slice(0, 60)}…` : reason}`;
  }
  if (!prep.precheck.ranAt) return "";
  if (prep.materialCompliance) {
    const label = MATERIAL_COMPLIANCE_STATUS_LABELS[prep.materialCompliance.status];
    if (prep.materialCompliance.status === "PASS") {
      return `无明显提醒 · ${validEvidenceCount(prep)} 条资料依据已纳入`;
    }
    const risks = pendingRiskCount(prep);
    return `${label} ${risks} 项 · 仅作提醒，资料全部纳入`;
  }
  return `无明显提醒 ${prep.precheck.passed} · 提醒 ${prep.precheck.warning} · 重点提醒 ${prep.precheck.blocked}`;
}

export function workbenchDoneCount(prep: PreparationState, liveCore: PreparationCoreInfo): number {
  const statuses = workbenchModuleStatuses(prep, liveCore, false);
  return Object.values(statuses).filter((status) => status.tone === "ok").length;
}
