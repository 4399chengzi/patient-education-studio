import { useCallback, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { requestJson } from "@/lib/http";
import { getConversationDisplayTitle } from "@shared/project-title";
import type {
  PrecheckFinding,
  PrecheckReport,
  PrecheckStage,
} from "@shared/compliance-precheck";
import type { Notify, Perform, Project } from "@/types/workshop";
import type { PrecheckWorkspaceHandle } from "./workspace";

interface PrecheckRunPayload {
  script?: unknown;
  storyboard?: unknown;
  persist?: boolean;
}

export interface UseWorkflowPrecheckOptions {
  p: Project;
  perform: Perform;
  notify?: Notify;
  scriptRef: RefObject<PrecheckWorkspaceHandle | null>;
  storyboardRef: RefObject<PrecheckWorkspaceHandle | null>;
  expandStep?: (stage: PrecheckStage) => void;
}

const messageOf = (error: unknown, fallback = "医学合规自检未完成，请稍后重试"): string =>
  error instanceof Error && error.message ? error.message : fallback;

const isHighRiskSubmitError = (error: unknown): boolean => {
  const message = messageOf(error, "");
  if (!message) return false;
  return (
    message.includes("高风险项") ||
    message.includes("合规自检") ||
    message.includes("重新自检")
  );
};

export function useWorkflowPrecheck({
  p,
  perform,
  notify,
  scriptRef,
  storyboardRef,
  expandStep,
}: UseWorkflowPrecheckOptions) {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<PrecheckReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [fixedIds, setFixedIds] = useState<Set<string>>(new Set());
  const [actionId, setActionId] = useState("");
  const [forSubmit, setForSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [preparingSubmit, setPreparingSubmit] = useState(false);
  const [ignoreOpen, setIgnoreOpen] = useState(false);
  const [ignoreReason, setIgnoreReason] = useState("");
  const [ignoreError, setIgnoreError] = useState("");
  const runLock = useRef(false);
  const actionLock = useRef(false);
  const submitLock = useRef(false);
  const continueLock = useRef(false);
  const forSubmitRef = useRef(false);
  const ignoreOpenRef = useRef(false);
  ignoreOpenRef.current = ignoreOpen;

  const runPrecheck = useCallback(
    async (mode: "manual" | "submit" | "rerun" = "manual"): Promise<void> => {
      if (runLock.current) return;
      runLock.current = true;
      setLoading(true);
      setError("");
      if (mode !== "rerun") {
        forSubmitRef.current = mode === "submit";
        setForSubmit(mode === "submit");
      }
      try {
        const payload: PrecheckRunPayload = {};
        const scriptSnap = scriptRef.current?.getPrecheckSnapshot();
        const storyboardSnap = storyboardRef.current?.getPrecheckSnapshot();
        let hasOverride = false;
        if (scriptSnap?.dirty) {
          payload.script = scriptSnap.data;
          hasOverride = true;
        }
        if (storyboardSnap?.dirty) {
          payload.storyboard = storyboardSnap.data;
          hasOverride = true;
        }
        if (hasOverride) payload.persist = false;
        const result = await requestJson<PrecheckReport>(
          `/api/projects/${p.id}/compliance-precheck`,
          { method: "POST", data: payload },
        );
        setReport(result);
        setFixedIds(new Set());
        setActionId("");
        setIgnoreOpen(false);
        setOpen(true);
      } catch (runError) {
        setError(messageOf(runError));
        setOpen(true);
      } finally {
        runLock.current = false;
        setLoading(false);
      }
    },
    [p.id, scriptRef, storyboardRef],
  );

  const handle = useCallback(
    (stage: PrecheckStage): PrecheckWorkspaceHandle | null =>
      stage === "script" ? scriptRef.current : storyboardRef.current,
    [scriptRef, storyboardRef],
  );

  const openPrecheck = useCallback(
    (stage?: PrecheckStage): void => {
      if (stage) expandStep?.(stage);
      void runPrecheck("manual");
    },
    [expandStep, runPrecheck],
  );

  const locate = useCallback(
    (finding: PrecheckFinding): void => {
      expandStep?.(finding.stage);
      const target = handle(finding.stage);
      if (!target) {
        setError("当前工作区暂不可定位，请展开对应步骤后重试");
        return;
      }
      setError("");
      target.focusFinding(finding);
    },
    [expandStep, handle],
  );

  const fix = useCallback(
    async (finding: PrecheckFinding): Promise<void> => {
      if (actionLock.current) return;
      expandStep?.(finding.stage);
      const target = handle(finding.stage);
      if (!target) {
        setError("当前工作区暂不可修改，请展开对应步骤后重试");
        return;
      }
      actionLock.current = true;
      setActionId(finding.id);
      setError("");
      try {
        const fixed = await target.applyFindingFix(finding);
        if (fixed) {
          setFixedIds((current) => {
            const next = new Set(current);
            next.add(finding.id);
            return next;
          });
        } else if (finding.fixMode === "confirm-verification") {
          setError("待核实项尚未确认，请完成核实确认后再重试");
        } else {
          setError("未能在正文中找到对应原句，请手动定位后修改");
        }
      } catch (fixError) {
        setError(messageOf(fixError, "一键替换失败，请定位到正文手动修改"));
      } finally {
        actionLock.current = false;
        setActionId("");
      }
    },
    [expandStep, handle],
  );

  const submitReview = useCallback(
    async (ignoreReasonText: string): Promise<boolean> => {
      if (submitLock.current) return false;
      submitLock.current = true;
      setSubmitting(true);
      setIgnoreError("");
      try {
        const reason = ignoreReasonText.trim();
        const payload = reason ? { ignoreReason: reason } : {};
        await perform(
          () =>
            requestJson<Project>(`/api/projects/${p.id}/review/submit`, {
              method: "POST",
              data: payload,
            }),
          true,
        );
        notify?.(`「${getConversationDisplayTitle(p)}」已提交审核`, "success");
        setOpen(false);
        setIgnoreOpen(false);
        setReport(null);
        setFixedIds(new Set());
        setError("");
        return true;
      } catch (submitError) {
        const message = messageOf(submitError, "提交审核失败，请稍后重试");
        if (!ignoreReasonText.trim() && isHighRiskSubmitError(submitError)) {
          setIgnoreOpen(false);
          setError("保存后的内容出现新的高风险项，正在重新自检…");
          void runPrecheck("rerun");
        } else if (ignoreOpenRef.current || ignoreReasonText.trim()) {
          setIgnoreError(message);
        } else {
          setError(message);
        }
        return false;
      } finally {
        submitLock.current = false;
        setSubmitting(false);
      }
    },
    [notify, p, perform, runPrecheck],
  );

  const openHigh = useMemo(
    () =>
      (report?.findings || []).filter(
        (finding) => finding.level === "high" && !fixedIds.has(finding.id),
      ),
    [report, fixedIds],
  );

  const continueSubmit = useCallback(async (): Promise<void> => {
    if (continueLock.current || loading || submitting || !report) return;
    continueLock.current = true;
    setPreparingSubmit(true);
    setError("");
    try {
      const scriptOk = scriptRef.current
        ? await scriptRef.current.saveIfDirty()
        : true;
      if (!scriptOk) {
        setError("当前剧本修改尚未保存成功，请先处理编辑区提示后重试。");
        return;
      }
      const storyboardOk = storyboardRef.current
        ? await storyboardRef.current.saveIfDirty()
        : true;
      if (!storyboardOk) {
        setError("当前分镜修改尚未保存成功，请先处理编辑区提示后重试。");
        return;
      }
      if (openHigh.length > 0) {
        setIgnoreReason("");
        setIgnoreError("");
        setIgnoreOpen(true);
        return;
      }
      await submitReview("");
    } catch (continueError) {
      setError(messageOf(continueError, "提交前保存修改失败，请稍后重试"));
    } finally {
      continueLock.current = false;
      setPreparingSubmit(false);
    }
  }, [loading, submitting, report, scriptRef, storyboardRef, openHigh, submitReview]);

  const confirmIgnore = useCallback(async (): Promise<void> => {
    const reason = ignoreReason.trim();
    if (reason.length < 2 || submitting) return;
    await submitReview(reason);
  }, [ignoreReason, submitting, submitReview]);

  const rerun = useCallback((): void => {
    if (loading || submitting) return;
    void runPrecheck("rerun");
  }, [loading, submitting, runPrecheck]);

  return {
    open,
    report,
    loading,
    error,
    fixedIds,
    actionId,
    forSubmit,
    submitting: submitting || preparingSubmit,
    submittingReview: submitting,
    ignoreOpen,
    ignoreFindings: openHigh,
    ignoreReason,
    setIgnoreReason,
    ignoreError,
    requestSubmit: () => {
      void runPrecheck("submit");
    },
    openPrecheck,
    rerun,
    close: () => {
      if (!submitting) setOpen(false);
    },
    locate,
    fix,
    continueSubmit,
    cancelIgnore: () => {
      if (!submitting) setIgnoreOpen(false);
    },
    confirmIgnore,
  };
}
