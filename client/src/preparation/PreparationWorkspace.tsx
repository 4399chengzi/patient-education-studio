import { useEffect, useMemo, useRef, useState } from "react";
import {
  complianceScopeFingerprint,
  confirmableComplianceReferences,
  createEmptyPreparation,
  normalizeCoreInfo,
  normalizePreparation,
  preparationReadiness,
  selectedQuestions,
  type PreparationCoreMessagePoint,
  type PreparationCoreInfo,
  type PreparationQuestion,
  type PreparationReference,
  type PreparationState,
} from "@shared/preparation";
import type {
  MaterialComplianceIssue,
  MaterialIssueResolutionAction,
} from "@shared/material-compliance";
import { requestJson } from "@/lib/http";
import type { Perform } from "@/types/workshop";
import type { Project } from "@/types/workshop";
import type { WorkflowStepModel } from "@/workflow-steps";
import { WorkflowStepCard } from "@/workflow-step-card";
import { Modal } from "@/pages/Home/Modal";
import { CoreInfoSection, type CoreInfoDraft } from "./CoreInfoSection";
import { PatientQuestionsSection } from "./PatientQuestionsSection";
import { ReferencesSection } from "./ReferencesSection";
import { PrecheckSection } from "./PrecheckSection";
import { InternalMaterialLibrary } from "./InternalMaterialLibrary";
import { preparationApi, type PreparationMeta } from "./api";
import { PreparationVersionNotice } from "./PreparationVersionNotice";

interface PreparationWorkspaceProps {
  p: Project;
  step: WorkflowStepModel;
  collapsed: boolean;
  onToggleCollapse: () => void;
  perform: Perform;
  autoMode: boolean;
  onForked?: (projectId: string) => void;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : "操作未完成，请稍后重试";

const splitLines = (value: string): string[] =>
  value
    .split(/\r?\n/u)
    .map((item: string) => item.trim())
    .filter(Boolean);

const toDraft = (core: PreparationCoreInfo): CoreInfoDraft => ({
  productName: core.productName,
  coreMessagesText: core.coreMessages.join("\n"),
  targetPatients: core.targetPatients,
  educationPurpose: core.educationPurpose,
  medicalBoundariesText: core.medicalBoundaries.join("\n"),
});

const fromDraft = (draft: CoreInfoDraft, base: PreparationCoreInfo): PreparationCoreInfo => {
  const lines = splitLines(draft.coreMessagesText);
  const messagesChanged = lines.join("\n") !== base.coreMessages.join("\n");
  const points: PreparationCoreMessagePoint[] = messagesChanged
    ? lines.map((content: string, index: number) => {
        const existing = base.coreMessagePoints.find(
          (point: PreparationCoreMessagePoint) => point.content === content,
        );
        return (
          existing || {
            id: `legacy-point-${index + 1}-${Date.now()}`,
            content,
            priority: "key" as const,
            referenceIds: [],
          }
        );
      })
    : base.coreMessagePoints;
  const patientsChanged = draft.targetPatients.trim() !== base.targetPatients.trim();
  const purposeChanged = draft.educationPurpose.trim() !== base.educationPurpose.trim();
  const boundaries = splitLines(draft.medicalBoundariesText);
  const boundariesChanged = boundaries.join("\n") !== base.medicalBoundaries.join("\n");
  return normalizeCoreInfo({
    ...base,
    productName: draft.productName.trim(),
    coreMessagePoints: points,
    coreMessages: points.map((point: PreparationCoreMessagePoint) => point.content),
    ...(patientsChanged
      ? {
          targetAudiences: draft.targetPatients.trim() ? [draft.targetPatients.trim()] : [],
          targetAudienceDetail: "",
        }
      : {}),
    ...(purposeChanged
      ? {
          educationPurposes: draft.educationPurpose.trim() ? ["其他"] : [],
          educationPurposeOther: draft.educationPurpose.trim(),
        }
      : {}),
    ...(boundariesChanged
      ? {
          prohibitedContents: boundaries.filter(
            (item: string) => !base.mandatoryProhibitions.includes(item),
          ),
        }
      : {}),
  });
};

interface RunOptions {
  resetCore?: boolean;
  notice?: string;
}

export function PreparationWorkspace({
  p,
  step,
  collapsed,
  onToggleCollapse,
  perform,
  autoMode,
  onForked,
}: PreparationWorkspaceProps) {
  const projectId = p.id || "";
  const initialPrep = useMemo(
    () => normalizePreparation(p.preparation || createEmptyPreparation()),
    [projectId],
  );
  const [prep, setPrep] = useState<PreparationState>(initialPrep);
  const [draft, setDraft] = useState<CoreInfoDraft>(() => toDraft(initialPrep.coreInfo));
  const [baseline, setBaseline] = useState<CoreInfoDraft>(() => toDraft(initialPrep.coreInfo));
  const [note, setNote] = useState(initialPrep.demand.note || "");
  const [meta, setMeta] = useState<PreparationMeta | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [geoMessage, setGeoMessage] = useState("");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [forkPrompt, setForkPrompt] = useState(false);
  const [forkBusy, setForkBusy] = useState(false);
  const [forkError, setForkError] = useState("");
  const performRef = useRef(perform);
  performRef.current = perform;
  const notifiedPrecheckJobRef = useRef("");
  const baselineRef = useRef(baseline);
  baselineRef.current = baseline;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const analyzedRef = useRef<string>("");
  const hasDownstream = Boolean(
    p.scriptPlan ||
      p.storyboardPlan ||
      (p.clips?.length ?? 0) > 0 ||
      p.editPlan ||
      p.characterImage ||
      p.artifact ||
      p.review,
  );
  const strategyOnly = Boolean(p.strategyPlan) && !hasDownstream;
  const locked = p.status === "running" || hasDownstream;
  const coreDirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  const readiness = useMemo(() => preparationReadiness(prep), [prep]);

  // 其他写操作刷新项目时，服务端核心信息变化后同步表单；用户正在编辑核心信息时不覆盖输入。
  useEffect(() => {
    const next = normalizePreparation(p.preparation || createEmptyPreparation());
    setPrep(next);
    if (JSON.stringify(draftRef.current) === JSON.stringify(baselineRef.current)) {
      const nextDraft = toDraft(next.coreInfo);
      setBaseline(nextDraft);
      setDraft(nextDraft);
      setNote(next.demand.note || "");
    }
  }, [p.preparation?.updatedAt, p.id]);

  const activePrecheckJobId =
    prep.precheckJob?.status === "running" ? prep.precheckJob.jobId : "";

  useEffect(() => {
    if (!projectId || !activePrecheckJobId) return undefined;
    let cancelled = false;
    let timer = 0;
    const poll = async (): Promise<void> => {
      try {
        const project = await requestJson<Project>(`/api/projects/${projectId}`);
        if (cancelled) return;
        const next = normalizePreparation(project.preparation || createEmptyPreparation());
        setPrep(next);
        if (next.precheckJob?.status === "running") {
          timer = window.setTimeout(() => void poll(), 1000);
          return;
        }
        if (notifiedPrecheckJobRef.current !== activePrecheckJobId) {
          notifiedPrecheckJobRef.current = activePrecheckJobId;
          if (next.precheckJob?.status === "failed") {
            setError("资料合规预审失败，请重试资料合规预审");
          } else if (preparationReadiness(next).ready) {
            setNotice("资料合规预审已通过，可以确认创作需求。");
          } else {
            const nextReadiness = preparationReadiness(next);
            setNotice(
              next.precheck.blocked > 0
                ? `资料合规预审完成：${next.precheck.blocked} 份资料存在需处理的风险。`
                : `资料合规预审完成，还需补充：${nextReadiness.blockers.slice(0, 3).join("；")}`,
            );
          }
          await performRef.current(async () => project, true);
        }
      } catch {
        if (!cancelled) timer = window.setTimeout(() => void poll(), 1500);
      }
    };
    timer = window.setTimeout(() => void poll(), 700);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [projectId, activePrecheckJobId]);

  useEffect(() => {
    let cancelled = false;
    preparationApi
      .meta()
      .then((result) => {
        if (!cancelled) setMeta(result);
      })
      .catch(() => {
        if (!cancelled) setMeta(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const runProject = async (
    key: string,
    task: () => Promise<Project>,
    options: RunOptions = {},
  ): Promise<Project | null> => {
    if (!projectId || busy) return null;
    setBusy(key);
    setError("");
    setNotice("");
    try {
      const project = await task();
      const next = normalizePreparation(project.preparation || createEmptyPreparation());
      setPrep(next);
      if (options.resetCore) {
        const nextDraft = toDraft(next.coreInfo);
        setBaseline(nextDraft);
        setDraft(nextDraft);
        setNote(next.demand.note || "");
      }
      if (options.notice) setNotice(options.notice);
      await performRef.current(async () => project, true);
      return project;
    } catch (err) {
      const message = messageOf(err);
      if (message.includes("创建新版本继续修改")) setForkPrompt(true);
      setError(message);
      return null;
    } finally {
      setBusy("");
    }
  };

  const forkVersion = async (): Promise<void> => {
    if (forkBusy || !projectId) return;
    setForkBusy(true);
    setForkError("");
    try {
      const result = await preparationApi.fork(projectId, "new-version");
      const newId = result.project?.id;
      if (!newId) throw new Error("创建新版本失败，未返回工作流编号");
      setForkPrompt(false);
      onForked?.(newId);
    } catch (err) {
      setForkError(messageOf(err));
    } finally {
      setForkBusy(false);
    }
  };

  // 新建工作流第一次进入时，若还没有任何核心信息，自动解析一次输入与资料并预填。
  useEffect(() => {
    if (!projectId || locked || analyzedRef.current === projectId) return;
    const prepNow = normalizePreparation(p.preparation || createEmptyPreparation());
    if (prepNow.aiPrefill || prepNow.demand.confirmed) return;
    const core = prepNow.coreInfo;
    const emptyCore =
      !core.productName &&
      !core.coreMessages.length &&
      !core.targetPatients &&
      !core.educationPurpose;
    const hasSource = Boolean(String(p.brief || "").trim() || (p.sources?.length || 0) > 0);
    if (!emptyCore || !hasSource) return;
    analyzedRef.current = projectId;
    setBusy("analyze");
    setError("");
    preparationApi
      .analyze(projectId)
      .then(async (response) => {
        const project = response.project;
        const next = normalizePreparation(project.preparation || createEmptyPreparation());
        setPrep(next);
        const nextDraft = toDraft(next.coreInfo);
        setBaseline(nextDraft);
        setDraft(nextDraft);
        setNote(next.demand.note || "");
        setNotice(
          response.extraction.conflicts.length
            ? `已自动解析并预填核心信息；有 ${response.extraction.conflicts.length} 项与手工内容不一致，请在核心信息点中核对。`
            : "已自动解析输入与资料并预填核心信息，请核对后保存。",
        );
        await performRef.current(async () => project, true);
      })
      .catch((err: unknown) => {
        setError(messageOf(err));
      })
      .finally(() => {
        setBusy("");
      });
  }, [projectId, locked, p.brief, p.sources?.length, p.preparation?.aiPrefill?.ranAt]);

  if (!p.id) return null;

  const saveCore = (): void => {
    void runProject(
      "core",
      () =>
        preparationApi.update(projectId, {
          coreInfo: fromDraft(draft, prep.coreInfo),
        }),
      { resetCore: true, notice: "核心信息已保存" },
    );
  };

  const analyze = (): void => {
    void runProject(
      "analyze",
      async () => {
        const response = await preparationApi.analyze(projectId);
        return response.project;
      },
      {
        resetCore: true,
        notice: "已重新解析输入与资料并预填核心信息",
      },
    );
  };

  const changeQuestions = (next: PreparationQuestion[]): void => {
    void runProject("questions", () =>
      preparationApi.update(projectId, { questions: next }),
    );
  };

  const fetchGeo = (): void => {
    void runProject("geo", async () => {
      const response = await preparationApi.fetchGeoQuestions(projectId);
      setGeoMessage(response.message);
      if (!response.connected) setNotice(response.message);
      return response.project;
    });
  };

  const addReference = (payload: Record<string, unknown>): void => {
    void runProject("ref", () => preparationApi.addReference(projectId, payload), {
      notice: "参考资料已添加，请运行资料合规预审",
    });
  };

  const uploadMaterials = (files: File[]): void => {
    void runProject(
      "upload",
      async () => {
        await preparationApi.uploadMaterials(projectId, files);
        return requestJson<Project>(`/api/projects/${projectId}`);
      },
      { notice: "资料已上传并自动加入参考资料，请运行资料合规预审" },
    );
  };

  const citeInternal = (materialId: string): void => {
    void runProject(
      "ref",
      () => preparationApi.addReference(projectId, { kind: "internal", internalMaterialId: materialId }),
      { notice: "已引用内部资料并保存授权快照，请运行资料合规预审" },
    ).then((project) => {
      if (project) setLibraryOpen(false);
    });
  };

  const confirmCompliance = (payload: {
    confirmedSourceAuthenticity: boolean;
    confirmedUsagePermission: boolean;
    confirmedInternalScenario?: boolean;
  }): void => {
    const currentPrep = normalizePreparation(p.preparation || createEmptyPreparation());
    const referenceIds = confirmableComplianceReferences(currentPrep).map(
      (reference: PreparationReference) => reference.id,
    );
    void runProject(
      "compliance",
      () =>
        preparationApi.confirmReferenceCompliance(projectId, {
          ...payload,
          referenceIds,
          expectedScopeSignature: complianceScopeFingerprint(currentPrep),
        }),
      { notice: "已记录资料使用确认，可开始资料合规预审" },
    );
  };

  const revalidateReference = (referenceId: string): void => {
    void runProject("ref", () => preparationApi.revalidateReference(projectId, referenceId), {
      notice: "已重新核验并更新至内部资料最新可用版本，请重新运行资料合规预审",
    });
  };

  const updateReference = (referenceId: string, patch: Record<string, unknown>): void => {
    void runProject(
      "ref",
      () => preparationApi.updateReference(projectId, referenceId, patch),
      { notice: "参考资料已更新，请重新确认资料使用声明并运行资料合规预审" },
    );
  };

  const runPrecheck = (): void => {
    const currentPrep = normalizePreparation(p.preparation || createEmptyPreparation());
    const needsInternal = currentPrep.references.some(
      (reference: PreparationReference) =>
        reference.kind === "internal" ||
        reference.sourceType.startsWith("INTERNAL_") ||
        reference.sourceType === "APPROVED_PRODUCT_INFO",
    );
    const confirmation = currentPrep.complianceConfirmation;
    if (
      !confirmation ||
      !confirmation.confirmedSourceAuthenticity ||
      !confirmation.confirmedUsagePermission ||
      (needsInternal && confirmation.confirmedInternalScenario !== true)
    ) {
      setError(
        "提交预审前请先阅读资料使用提醒，并确认资料来源真实性、使用权限" +
          (needsInternal ? "以及企业内部资料允许用于本次创作和所选投放场景" : ""),
      );
      return;
    }
    void runProject("precheck", () => preparationApi.runPrecheck(projectId), {
      notice: "资料合规预审已开始，正在按真实阶段审核，页面切换后可恢复进度。",
    });
  };

  const applyComplianceSuggestion = (issueId: string): Promise<boolean> => {
    const promise = runProject(
      "compliance",
      async () => {
        const applied = await preparationApi.applyComplianceSuggestion(projectId, issueId);
        try {
          return await preparationApi.runPrecheck(projectId);
        } catch (err) {
          setError(messageOf(err));
          return applied;
        }
      },
      {
        notice: "已应用建议修改，旧预审结果已作废，正在重新检查受影响的信息…",
      },
    );
    return promise.then((project) => Boolean(project));
  };

  const locateComplianceIssue = (
    issue: MaterialComplianceIssue,
    _action: "locate" | "supplement" | "edit",
  ): void => {
    const target = issue.materialId
      ? document.getElementById("prep-references")
      : document.getElementById("prep-core");
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
    target?.classList.add("mc-target-flash");
    window.setTimeout(() => target?.classList.remove("mc-target-flash"), 2200);
  };

  const resolveComplianceIssue = (
    issueId: string,
    action: MaterialIssueResolutionAction,
    note?: string,
  ): Promise<boolean> => {
    const notice =
      action === "excluded"
        ? "已将该资料移出策略依据，请使用其余有效资料重新运行资料合规预审"
        : action === "manual_review"
          ? "已提交资料复核申请，等待审核人员处理"
          : "已记录风险处理结果，请确认剩余风险或重新运行资料合规预审";
    return runProject(
      "compliance",
      () => preparationApi.resolveComplianceIssue(projectId, issueId, action, note),
      { notice },
    ).then((project) => Boolean(project));
  };

  const confirm = (): void => {
    if (coreDirty) {
      setError("请先保存核心信息点，再确认创作需求");
      return;
    }
    if (!readiness.ready) {
      setError(`创作准备尚未完成：${readiness.blockers.join("；")}`);
      return;
    }
    void runProject(
      "confirm",
      async () => {
        const saved = await preparationApi.update(projectId, { demandNote: note });
        let confirmed = saved;
        if (!normalizePreparation(saved.preparation).demand.confirmed) {
          confirmed = await preparationApi.confirm(projectId);
        }
        await requestJson<unknown>(
          autoMode ? `/api/projects/${projectId}/auto` : `/api/projects/${projectId}/strategy`,
          {
            method: "POST",
            data: autoMode ? {} : { requirement: p.brief || "" },
          },
        );
        return confirmed;
      },
      {
        resetCore: true,
        notice: autoMode
          ? "创作需求已确认，自动模式开始生成三套患教策略并推进后续流程"
          : "创作需求已确认，正在调用患教策略智能体生成三套策略",
      },
    );
  };

  const selected = selectedQuestions(prep).length;
  const included = prep.references.filter((item: PreparationReference) => item.included).length;
  const confirmed = prep.demand.confirmed;

  return (
    <>
      <WorkflowStepCard
        step={step}
        kicker="STEP 00 · 创作准备"
        heading="先确认讲什么、对谁讲、依据是什么"
        description="核心信息 + 患者关注问题 + 经核验的医学依据 + 合规边界，确认后才会调用患教策略智能体。"
        showStatus={false}
        className="preparation-workspace"
        collapsed={collapsed}
        onToggleCollapse={onToggleCollapse}
        actions={
          <>
            <span className={`prep-head-state ${confirmed ? "is-confirmed" : ""}`}>
              <span className="prep-dot" aria-hidden="true" />
              {confirmed ? "创作需求已确认" : `已选 ${selected} 个问题 · 纳入 ${included} 份资料`}
            </span>
            {hasDownstream && p.status !== "running" ? (
              <button
                type="button"
                className="prep-btn prep-btn-ghost prep-head-fork"
                onClick={() => setForkPrompt(true)}
              >
                修改创作准备
              </button>
            ) : null}
          </>
        }
      >
        <div className="prep-shell">
          {locked ? (
            <div className="prep-locked-banner" role="status">
              <span>
                {p.status === "running"
                  ? "工作流正在运行，创作准备暂时只读。"
                  : "当前项目已生成剧本、分镜、图片、视频或成片。修改创作准备信息可能影响当前策略及后续内容，建议基于当前项目创建新版本继续修改。"}
              </span>
              {hasDownstream && p.status !== "running" ? (
                <button
                  type="button"
                  className="prep-btn prep-btn-ghost"
                  onClick={() => setForkPrompt(true)}
                >
                  创建新版本
                </button>
              ) : null}
            </div>
          ) : null}
          {strategyOnly ? (
            <div className="prep-confirmed-banner" role="status">
              <span className="prep-dot" aria-hidden="true" />
              患教策略已生成。修改创作准备会创建新的准备版本，原策略将标记为过期，需重新完成资料预审并重新生成患教策略。
            </div>
          ) : null}
          {confirmed && !p.strategyPlan ? (
            <div className="prep-confirmed-banner" role="status">
              <span className="prep-dot" aria-hidden="true" />
              创作需求已确认（{prep.demand.confirmedBy || "当前用户"} ·{" "}
              {prep.demand.confirmedAt ? new Date(prep.demand.confirmedAt).toLocaleString("zh-CN") : ""}）。
              如策略生成失败，可在 00.5 重新触发。
            </div>
          ) : null}
          {error ? (
            <p className="prep-error prep-global-error" role="alert">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p className="prep-notice" role="status">
              {notice}
            </p>
          ) : null}
          <PreparationVersionNotice prep={prep} />

          <CoreInfoSection
            draft={draft}
            baseline={baseline}
            onChange={setDraft}
            onSave={saveCore}
            saving={busy === "core"}
            analyzing={busy === "analyze"}
            locked={locked}
            aiPrefill={prep.aiPrefill}
            onAnalyze={analyze}
          />

          <PatientQuestionsSection
            prep={prep}
            meta={meta}
            busy={busy === "questions" || busy === "geo"}
            locked={locked}
            onChange={changeQuestions}
            onFetchGeo={fetchGeo}
            geoMessage={geoMessage}
          />

          <ReferencesSection
            project={p}
            prep={prep}
            busyKey={busy}
            locked={locked}
            onAddPublic={(payload) => addReference(payload)}
            onAddUploaded={(sourceId) => addReference({ kind: "uploaded", sourceId })}
            onToggleIncluded={(reference, includedValue) => {
              void runProject("ref", () =>
                preparationApi.updateReference(projectId, reference.id, { included: includedValue }),
              );
            }}
            onRemove={(referenceId) => {
              void runProject("ref", () => preparationApi.removeReference(projectId, referenceId));
            }}
            onUpload={uploadMaterials}
            onOpenLibrary={() => setLibraryOpen(true)}
            onConfirmCompliance={confirmCompliance}
            onRevalidate={revalidateReference}
            onUpdateReference={updateReference}
          />

          <PrecheckSection
            prep={prep}
            busy={busy === "precheck"}
            locked={locked}
            onRun={runPrecheck}
            onResolveIssue={resolveComplianceIssue}
            onApplySuggestion={applyComplianceSuggestion}
            onLocateIssue={locateComplianceIssue}
          />

          <section className="prep-section prep-confirm" id="prep-confirm" aria-labelledby="prep-confirm-title">
            <header className="prep-section-head">
              <div>
                <span className="prep-index">00.5</span>
                <h3 id="prep-confirm-title">创作需求确认</h3>
                <p>确认后将把核心信息、已选患者问题与通过核验的参考资料一并交给患教策略智能体，生成三套策略。</p>
              </div>
            </header>
            <div className="prep-confirm-body">
              <div className="prep-readiness">
                {readiness.blockers.length ? (
                  <>
                    <strong>还需完成 {readiness.blockers.length} 项</strong>
                    <ul>
                      {readiness.blockers.map((item: string) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <>
                    <strong>准备就绪，可以确认</strong>
                    <p>
                      核心信息 {prep.coreInfo.coreMessages.length} 条 · 患者问题 {selected} 个 · 纳入资料{" "}
                      {included} 份（通过 {prep.precheck.passed} / 提醒 {prep.precheck.warning} / 需处理{" "}
                      {prep.precheck.blocked}）
                    </p>
                  </>
                )}
                {readiness.warnings.length ? (
                  <ul className="prep-warning-list">
                    {readiness.warnings.map((item: string) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
              <label className="prep-field prep-field-full">
                <span>给患教策略智能体的补充确认说明（可选）</span>
                <textarea
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  rows={2}
                  maxLength={2000}
                  placeholder="例如：本次优先回应家长对就医时机的疑问，语气温和，不出现产品促销话术"
                  disabled={locked || Boolean(busy)}
                />
              </label>
              <div className="prep-confirm-actions">
                {coreDirty ? <span className="prep-dirty-hint">请先保存 00.1 核心信息点</span> : null}
                <button
                  type="button"
                  className="prep-btn prep-btn-primary prep-confirm-btn"
                  onClick={confirm}
                  disabled={locked || Boolean(busy) || !readiness.ready || coreDirty}
                  aria-busy={busy === "confirm"}
                  title={!readiness.ready ? readiness.blockers.join("；") : undefined}
                >
                  {busy === "confirm"
                    ? "正在确认并生成策略…"
                    : confirmed
                      ? "已确认 · 重新生成患教策略"
                      : autoMode
                        ? "确认创作需求并自动制作"
                        : "确认创作需求并生成患教策略"}
                </button>
              </div>
            </div>
          </section>
        </div>
      </WorkflowStepCard>

      {forkPrompt ? (
        <Modal
          title="创建新版本"
          variant="confirm"
          onClose={() => {
            if (forkBusy) return;
            setForkPrompt(false);
            setForkError("");
          }}
        >
          <div className="prep-fork-dialog">
            <p>修改创作准备信息可能影响当前策略及后续内容，建议基于当前项目创建新版本继续修改。</p>
            <p className="prep-fork-note">
              新版本会复制当前核心信息、患者问题与参考资料，需重新完成资料使用确认与合规预审；当前项目的策略、成片与审核记录保持不变。
            </p>
            {forkError ? (
              <p className="prep-error" role="alert">
                {forkError}
              </p>
            ) : null}
            <div className="prep-fork-actions">
              <button
                type="button"
                className="prep-btn prep-btn-ghost"
                disabled={forkBusy}
                onClick={() => {
                  setForkPrompt(false);
                  setForkError("");
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="prep-btn prep-btn-primary"
                disabled={forkBusy}
                aria-busy={forkBusy}
                onClick={() => {
                  void forkVersion();
                }}
              >
                {forkBusy ? "正在创建…" : "创建新版本"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
      {libraryOpen ? (
        <InternalMaterialLibrary
          categories={meta?.internalMaterialCategories}
          citing={busy === "ref"}
          onCite={citeInternal}
          onClose={() => setLibraryOpen(false)}
        />
      ) : null}
    </>
  );
}
