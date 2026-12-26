import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  PREPARATION_SELECTED_QUESTION_LIMIT,
  createEmptyPreparation,
  normalizeCoreInfo,
  normalizePreparation,
  preparationAutoGenerationGate,
  preparationReadiness,
  preparationReferenceDisplayStatus,
  preparationSignatureHash,
  referenceHasUsableContent,
  selectedQuestions,
  type PreparationAutoGenerationGate,
  type PreparationCoreMessagePoint,
  type PreparationExtractionResult,
  type PreparationProduct,
  type PreparationQuestion,
  type PreparationReference,
  type PreparationState,
} from "@shared/preparation";
import type { GeoQuestionReconfirm } from "@shared/geo";
import {
  MATERIAL_PRECHECK_STAGE_LABELS,
  materialComplianceMetrics,
} from "@shared/material-compliance";
import { friendlyStep00Error, referenceAccessState } from "@shared/step00-feedback";
import { cleanTitleText, shortenTitle } from "@shared/project-title";
import { Icon } from "@/icons";
import { requestJson } from "@/lib/http";
import type { Project, WorkshopSettings } from "@/types/workshop";
import { Modal } from "@/pages/Home/Modal";
import { InfoTip } from "@/components/workbench/InfoTip";
import { preparationApi, type AutoOrganizeResponse, type PreparationMeta } from "./api";
import {
  workbenchModuleStatuses,
  type PrepModuleStatus,
  type WorkbenchFocusRequest,
  type WorkbenchProfileSnapshot,
} from "./workbench-model";
import { Step00CoreModule, type Step00CorePoint } from "./step00/Step00CoreModule";
import {
  AUTO_WORKBENCH_VIDEO_STYLE,
  WorkbenchBriefPreview,
  isWorkbenchVideoStyle,
  type WorkbenchVideoStyle,
} from "./WorkbenchCoreModule";
import { Step00GeoModule } from "./step00/Step00GeoModule";
import { Step00ReferencesModule } from "./step00/Step00ReferencesModule";
import { ProductKnowledgeBaseSection } from "./step00/ProductKnowledgeBaseSection";
import { useKnowledgeBase } from "./useKnowledgeBase";
import { Step00PrivateLibrary } from "./step00/Step00PrivateLibrary";
import {
  Step00FeedbackBar,
  Step00Toast,
  type Step00Issue,
} from "./step00/Step00FeedbackBar";

interface NewWorkflowWorkbenchProps {
  settings: WorkshopSettings;
  initialDraftId?: string | null;
  resetKey?: string | number;
  focusRequest?: WorkbenchFocusRequest | null;
  onProfileChange: (snapshot: WorkbenchProfileSnapshot) => void;
  onDraftSaved?: () => void;
  onGenerated: (projectId: string) => Promise<void> | void;
}

const DEFAULT_DRAFT_TITLE = "未命名创作准备";

const messageOf = (error: unknown): string => friendlyStep00Error(error);

type GenerateStage = "idle" | "saving" | "organizing" | "starting";

const gateOfOrganized = (organized: AutoOrganizeResponse): PreparationAutoGenerationGate => {
  if (organized.autoGate) return organized.autoGate;
  const nextPrep = normalizePreparation(
    organized.project.preparation || createEmptyPreparation(),
  );
  return preparationAutoGenerationGate(
    nextPrep,
    organized.readiness,
    organized.needsEvidenceSupplement,
  );
};

const blockerTarget = (
  gate: PreparationAutoGenerationGate,
): { targetId: string; referenceId?: string } => {
  const blocker = gate.blockers[0];
  if (!blocker) {
    return { targetId: gate.needsEvidenceSupplement ? "s0-refs" : "s0-refs" };
  }
  const targetId =
    blocker.target === "core"
      ? "s0-core"
      : blocker.target === "questions"
        ? "s0-geo"
        : "s0-refs";
  return {
    targetId,
    ...(blocker.referenceId ? { referenceId: blocker.referenceId } : {}),
  };
};

const syncProjectQuery = (id: string): void => {
  if (!id || typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get("project") === id) return;
    url.searchParams.set("project", id);
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  } catch {
    return;
  }
};

const pointsOfPrep = (prep: PreparationState): Step00CorePoint[] =>
  prep.coreInfo.coreMessagePoints
    .filter((point) => (point.content ?? "").trim())
    .map((point) => ({ id: point.id, content: point.content }));

const nonEmptyPoints = (points: Step00CorePoint[]): Step00CorePoint[] =>
  points
    .map((point) => ({ id: point.id, content: (point.content ?? "").trim() }))
    .filter((point) => point.content.length > 0);

const pointsEqual = (left: Step00CorePoint[], right: Step00CorePoint[]): boolean =>
  JSON.stringify(nonEmptyPoints(left)) === JSON.stringify(nonEmptyPoints(right));

type Step00ModuleKey = "core" | "geo" | "refs" | "private";

const PRIVATE_MODULE_STATUS: PrepModuleStatus = {
  label: "建设中",
  tone: "idle",
  icon: "clock",
};

const moduleOfTarget = (targetId: string): Step00ModuleKey => {
  if (targetId === "s0-core") return "core";
  if (targetId === "s0-geo") return "geo";
  if (targetId === "s0-library") return "private";
  return "refs";
};

interface Step00AccordionProps {
  moduleKey: Step00ModuleKey;
  icon: string;
  index: string;
  title: string;
  summary: string;
  tip: string;
  status: PrepModuleStatus;
  open: boolean;
  highlighted: boolean;
  onToggle: (key: Step00ModuleKey) => void;
  children: ReactNode;
}

function Step00Accordion({
  moduleKey,
  icon,
  index,
  title,
  summary,
  tip,
  status,
  open,
  highlighted,
  onToggle,
  children,
}: Step00AccordionProps) {
  const triggerId = `s0-acc-${moduleKey}-trigger`;
  const bodyId = `s0-acc-${moduleKey}-body`;
  return (
    <section
      id={`s0-acc-${moduleKey}`}
      className={`s0-acc${open ? " is-open" : ""}${highlighted ? " is-located" : ""}`}
      tabIndex={-1}
    >
      <div className="s0-acc-headrow">
        <button
          type="button"
          id={triggerId}
          className="s0-acc-head"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => onToggle(moduleKey)}
        >
          <span className="s0-acc-icon" aria-hidden="true">
            <Icon name={icon} size={18} />
          </span>
          <span className="s0-acc-title">{title}</span>
          <span className={`s0-acc-badge tone-${status.tone}`}>
            <Icon name={status.icon} size={13} />
            {status.label}
          </span>
          <span className="s0-acc-chevron" aria-hidden="true">
            <Icon name="chevron" size={16} />
          </span>
        </button>
      </div>
      <div
        id={bodyId}
        className="s0-acc-body"
        role="region"
        aria-labelledby={triggerId}
        hidden={!open}
      >
        <div className="s0-acc-meta">
          <span className="s0-index">{index}</span>
          <span className="s0-acc-meta-summary">{summary}</span>
          <InfoTip text={tip} label={`${title}说明`} className="s0-acc-tip" />
        </div>
        {children}
      </div>
    </section>
  );
}

export function NewWorkflowWorkbench({
  settings,
  initialDraftId = null,
  resetKey,
  focusRequest = null,
  onProfileChange,
  onDraftSaved,
  onGenerated,
}: NewWorkflowWorkbenchProps) {
  const [loading, setLoading] = useState(Boolean(initialDraftId));
  const [loadError, setLoadError] = useState("");
  const [loadTick, setLoadTick] = useState(0);
  const [draftId, setDraftId] = useState<string | null>(initialDraftId);
  const [project, setProject] = useState<Project | null>(null);
  const [style, setStyle] = useState<WorkbenchVideoStyle>(AUTO_WORKBENCH_VIDEO_STYLE);
  const [styleSaving, setStyleSaving] = useState(false);
  const [prep, setPrep] = useState<PreparationState>(() => createEmptyPreparation());
  const [meta, setMeta] = useState<PreparationMeta | null>(null);
  const [coreInput, setCoreInput] = useState("");
  const [points, setPoints] = useState<Step00CorePoint[]>([]);
  const [questions, setQuestions] = useState<PreparationQuestion[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [addingLinks, setAddingLinks] = useState(false);
  const [savingText, setSavingText] = useState(false);
  const [refBusy, setRefBusy] = useState(false);
  const [geoBusy, setGeoBusy] = useState(false);
  const [recommendBusy, setRecommendBusy] = useState(false);
  const [suggestBusy, setSuggestBusy] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generateStage, setGenerateStage] = useState<GenerateStage>("idle");
  const [questionsSaving, setQuestionsSaving] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState("");
  const [saveAt, setSaveAt] = useState("");
  const [error, setErrorState] = useState("");
  const [retryAction, setRetryAction] = useState<(() => void) | null>(null);
  const setError = useCallback((message: string, retry?: () => void): void => {
    setRetryAction(() => retry ?? null);
    setErrorState(message);
  }, []);
  const [notice, setNotice] = useState("");
  const [geoMessage, setGeoMessage] = useState("");
  const [questionReconfirm, setQuestionReconfirm] = useState<GeoQuestionReconfirm | null>(null);
  const [autoConfirmOpen, setAutoConfirmOpen] = useState(false);
  const [autoConfirmGate, setAutoConfirmGate] = useState<PreparationAutoGenerationGate | null>(null);
  const [accessDialogOpen, setAccessDialogOpen] = useState(false);
  const [openModule, setOpenModule] = useState<Step00ModuleKey | null>("core");
  const [highlight, setHighlight] = useState<{ targetId: string; referenceId?: string } | null>(null);
  const [desktopViewport, setDesktopViewport] = useState(() =>
    typeof window === "undefined" ? true : !window.matchMedia("(max-width: 760px)").matches,
  );
  const highlightTimerRef = useRef<number | null>(null);
  const locateTimerRef = useRef<number | null>(null);

  const draftIdRef = useRef<string | null>(initialDraftId);
  const projectRef = useRef<Project | null>(null);
  const styleRef = useRef<WorkbenchVideoStyle>(AUTO_WORKBENCH_VIDEO_STYLE);
  const styleManualRef = useRef(false);
  const styleRequestRef = useRef(0);
  const prepRef = useRef<PreparationState>(prep);
  const coreInputRef = useRef("");
  const pointsRef = useRef<Step00CorePoint[]>([]);
  const questionsRef = useRef<PreparationQuestion[]>([]);
  const coreInputSavedRef = useRef("");
  const pointsSavedRef = useRef<Step00CorePoint[]>([]);
  const questionsDirtyRef = useRef(false);
  const questionsSavePromiseRef = useRef<Promise<boolean> | null>(null);
  const createPromiseRef = useRef<Promise<Project> | null>(null);
  const savingCorePromiseRef = useRef<Promise<Project | null> | null>(null);
  const analyzingRef = useRef(false);
  const uploadingRef = useRef(false);
  const addingLinksRef = useRef(false);
  const savingTextRef = useRef(false);
  const refBusyRef = useRef(false);
  const generatingRef = useRef(false);
  const geoAutoFetchRef = useRef("");
  const fetchGeoRef = useRef<(refresh?: boolean) => void>(() => {});
  const autoPrecheckBusyRef = useRef(false);
  const autoPrecheckTimerRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const precheckPollRef = useRef<number | null>(null);
  const onDraftSavedRef = useRef(onDraftSaved);
  onDraftSavedRef.current = onDraftSaved;
  const onGeneratedRef = useRef(onGenerated);
  onGeneratedRef.current = onGenerated;

  const referencesWithContent = useMemo(
    () =>
      prep.references.filter(
        (reference) =>
          referenceHasUsableContent(reference) || Boolean(String(reference.content || "").trim()),
      ),
    [prep.references],
  );
  const readiness = useMemo(() => preparationReadiness(prep), [prep]);
  const referenceAccessEntries = useMemo(
    () =>
      prep.references.map((reference) => ({
        reference,
        access: referenceAccessState(reference, prep),
      })),
    [prep],
  );
  const complianceMetrics = useMemo(
    () =>
      prep.materialCompliance
        ? materialComplianceMetrics(
            prep.materialCompliance,
            prep.references,
            prep.coreInfo.coreMessagePoints,
          )
        : null,
    [prep],
  );
  const hasReferences = referencesWithContent.length > 0;
  const precheckRunning = prep.precheckJob?.status === "running";
  const precheckStageLabel =
    precheckRunning && prep.precheckJob
      ? MATERIAL_PRECHECK_STAGE_LABELS[prep.precheckJob.stage] || "正在整理资料…"
      : "";
  const moduleStatuses = useMemo(
    () => workbenchModuleStatuses(prep, prep.coreInfo, precheckRunning || analyzing, coreInput),
    [prep, precheckRunning, analyzing, coreInput],
  );
  const coreDirty =
    coreInput.trim() !== coreInputSavedRef.current ||
    !pointsEqual(points, pointsSavedRef.current);
  const questionsDirty = questions.some((question, index) => {
    const saved = prepRef.current.questions.find((item) => item.id === question.id);
    return (
      question.selected !== saved?.selected ||
      question.text !== saved?.text ||
      question.category !== saved?.category
    );
  });
  const busyKey = uploading
    ? "upload"
    : addingLinks
      ? "links"
      : savingText
        ? "text"
        : refBusy
          ? "ref"
          : "";

  const applyProject = (
    next: Project,
    options: { syncCore?: boolean; syncQuestions?: boolean } = {},
  ): void => {
    const id = next.id || draftIdRef.current || "";
    if (id) {
      draftIdRef.current = id;
      setDraftId(id);
      syncProjectQuery(id);
    }
    projectRef.current = next;
    setProject(next);
    const nextPrep = normalizePreparation(next.preparation || createEmptyPreparation());
    prepRef.current = nextPrep;
    setPrep(nextPrep);
    if (options.syncQuestions || !questionsDirtyRef.current) {
      questionsRef.current = nextPrep.questions;
      setQuestions(nextPrep.questions);
    }
    if (options.syncCore) {
      const nextInput = String(nextPrep.coreInput || "").trim();
      const nextPoints = pointsOfPrep(nextPrep);
      coreInputRef.current = nextInput;
      coreInputSavedRef.current = nextInput;
      pointsRef.current = nextPoints;
      pointsSavedRef.current = nextPoints;
      setCoreInput(nextInput);
      setPoints(nextPoints);
    }
  };

  const kbUpload = useKnowledgeBase();

  const persistStyle = async (
    id: string,
    nextStyle: WorkbenchVideoStyle,
    previousStyle: WorkbenchVideoStyle,
  ): Promise<void> => {
    const token = ++styleRequestRef.current;
    setStyleSaving(true);
    try {
      const updated = await preparationApi.updateProject(id, { style: nextStyle });
      if (token !== styleRequestRef.current || draftIdRef.current !== id) return;
      if (isWorkbenchVideoStyle(updated.style)) {
        styleRef.current = updated.style;
        setStyle(updated.style);
      }
      applyProject(updated, { syncCore: false, syncQuestions: false });
    } catch (err: unknown) {
      if (token !== styleRequestRef.current || draftIdRef.current !== id) return;
      styleRef.current = previousStyle;
      setStyle(previousStyle);
      setError(messageOf(err));
    } finally {
      if (token === styleRequestRef.current) setStyleSaving(false);
    }
  };

  const handleStyleChange = (nextStyle: WorkbenchVideoStyle): void => {
    if (nextStyle === styleRef.current) return;
    styleManualRef.current = true;
    const previousStyle = styleRef.current;
    styleRef.current = nextStyle;
    setStyle(nextStyle);
    const id = draftIdRef.current;
    if (!id) return;
    void persistStyle(id, nextStyle, previousStyle);
  };

  const applySuggestedStyle = async (id: string, suggested?: string): Promise<void> => {
    if (styleRef.current === AUTO_WORKBENCH_VIDEO_STYLE) return;
    if (styleManualRef.current || !isWorkbenchVideoStyle(suggested)) return;
    if (suggested === AUTO_WORKBENCH_VIDEO_STYLE) return;
    if (suggested === styleRef.current) return;
    const previousStyle = styleRef.current;
    styleRef.current = suggested;
    setStyle(suggested);
    await persistStyle(id, suggested, previousStyle);
  };

  const refreshKnowledgeBases = kbUpload.refresh;

  useEffect(() => {
    void refreshKnowledgeBases();
  }, [refreshKnowledgeBases, initialDraftId, resetKey]);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 760px)");
    const update = () => setDesktopViewport(!query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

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

  useEffect(() => {
    if (precheckPollRef.current !== null) {
      window.clearTimeout(precheckPollRef.current);
      precheckPollRef.current = null;
    }
    if (autoPrecheckTimerRef.current !== null) {
      window.clearTimeout(autoPrecheckTimerRef.current);
      autoPrecheckTimerRef.current = null;
    }
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    questionsDirtyRef.current = false;
    questionsSavePromiseRef.current = null;
    styleRequestRef.current += 1;
    styleManualRef.current = false;
    styleRef.current = AUTO_WORKBENCH_VIDEO_STYLE;
    setStyle(AUTO_WORKBENCH_VIDEO_STYLE);
    setStyleSaving(false);
    setQuestionsSaving(false);
    setQuestionReconfirm(null);
    setGeoMessage("");
    setError("");
    setNotice("");
    setSaveState("idle");
    setSaveError("");
    setSaveAt("");
    generatingRef.current = false;
    setGenerating(false);
    setGenerateStage("idle");
    setAutoConfirmOpen(false);
    setAutoConfirmGate(null);
    setAccessDialogOpen(false);
    setOpenModule("core");
    setHighlight(null);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    if (locateTimerRef.current !== null) {
      window.clearTimeout(locateTimerRef.current);
      locateTimerRef.current = null;
    }
    if (!initialDraftId) {
      setLoading(false);
      setLoadError("");
      draftIdRef.current = null;
      setDraftId(null);
      projectRef.current = null;
      setProject(null);
      const emptyPrep = createEmptyPreparation();
      prepRef.current = emptyPrep;
      setPrep(emptyPrep);
      coreInputRef.current = "";
      coreInputSavedRef.current = "";
      setCoreInput("");
      pointsRef.current = [];
      pointsSavedRef.current = [];
      setPoints([]);
      questionsRef.current = [];
      setQuestions([]);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    requestJson<Project>(`/api/projects/${initialDraftId}`)
      .then((loaded) => {
        if (cancelled) return;
        const nextPrep = normalizePreparation(loaded.preparation || createEmptyPreparation());
        const nextInput = String(nextPrep.coreInput || loaded.brief || "").trim();
        const nextPoints = pointsOfPrep(nextPrep);
        draftIdRef.current = loaded.id || initialDraftId;
        setDraftId(draftIdRef.current);
        projectRef.current = loaded;
        setProject(loaded);
        const loadedStyle: WorkbenchVideoStyle = isWorkbenchVideoStyle(loaded.style)
          ? loaded.style
          : AUTO_WORKBENCH_VIDEO_STYLE;
        styleRef.current = loadedStyle;
        setStyle(loadedStyle);
        styleManualRef.current = false;
        prepRef.current = nextPrep;
        setPrep(nextPrep);
        coreInputRef.current = nextInput;
        coreInputSavedRef.current = nextInput;
        setCoreInput(nextInput);
        pointsRef.current = nextPoints;
        pointsSavedRef.current = nextPoints;
        setPoints(nextPoints);
        questionsRef.current = nextPrep.questions;
        setQuestions(nextPrep.questions);
        questionsDirtyRef.current = false;
        setGeoMessage(nextPrep.geo.message || "");
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(messageOf(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialDraftId, loadTick, resetKey]);

  useEffect(
    () => () => {
      if (precheckPollRef.current !== null) window.clearTimeout(precheckPollRef.current);
      if (autoPrecheckTimerRef.current !== null) window.clearTimeout(autoPrecheckTimerRef.current);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      if (locateTimerRef.current !== null) window.clearTimeout(locateTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(""), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const toggleModule = useCallback((key: Step00ModuleKey): void => {
    setOpenModule((current) => (current === key ? null : key));
  }, []);

  const locateIssue = useCallback(
    (target: { targetId: string; referenceId?: string }): void => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
      if (locateTimerRef.current !== null) {
        window.clearTimeout(locateTimerRef.current);
        locateTimerRef.current = null;
      }
      const moduleKey = moduleOfTarget(target.targetId);
      setHighlight(null);
      // 先展开对应手风琴模块，等展开后的布局就绪再滚动定位
      setOpenModule(moduleKey);
      locateTimerRef.current = window.setTimeout(() => {
        locateTimerRef.current = null;
        window.requestAnimationFrame(() => {
          const referenceNode = target.referenceId
            ? document.querySelector<HTMLElement>(
                `[data-reference-id="${CSS.escape(target.referenceId)}"]`,
              )
            : null;
          const node =
            referenceNode ||
            document.getElementById(`s0-acc-${moduleKey}`) ||
            document.getElementById(target.targetId) ||
            document.getElementById("s0-refs");
          if (!node) return;
          setHighlight({
            targetId: target.targetId,
            ...(target.referenceId ? { referenceId: target.referenceId } : {}),
          });
          const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
          node.scrollIntoView({
            behavior: reduce ? "auto" : "smooth",
            block: target.referenceId ? "center" : "start",
          });
          window.requestAnimationFrame(() => node.focus({ preventScroll: true }));
          highlightTimerRef.current = window.setTimeout(() => {
            setHighlight(null);
            highlightTimerRef.current = null;
          }, 2050);
        });
      }, 90);
    },
    [],
  );

  useEffect(() => {
    if (!focusRequest) return;
    const targetId =
      focusRequest.section === "core"
        ? "s0-core"
        : focusRequest.section === "questions"
          ? "s0-geo"
          : focusRequest.section === "private"
            ? "s0-library"
            : "s0-refs";
    const timer = window.setTimeout(() => {
      locateIssue({ targetId });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [focusRequest?.section, focusRequest?.tick, locateIssue]);

  const ensureDraft = async (options: { allowEmpty?: boolean } = {}): Promise<Project> => {
    const existingId = draftIdRef.current;
    if (existingId) {
      if (projectRef.current && projectRef.current.id === existingId) return projectRef.current;
      const loaded = await requestJson<Project>(`/api/projects/${existingId}`);
      applyProject(loaded, { syncCore: false, syncQuestions: false });
      return loaded;
    }
    if (createPromiseRef.current) return createPromiseRef.current;
    const input = coreInputRef.current.trim().slice(0, 12000);
    const payloadPoints = nonEmptyPoints(pointsRef.current);
    const hasContext = Boolean(
      input ||
        payloadPoints.length ||
        prepRef.current.references.length ||
        selectedQuestions(prepRef.current).length,
    );
    if (!hasContext && !options.allowEmpty) {
      throw new Error("先写下患教主题或上传一份资料，再保存草稿");
    }
    const firstPoint = payloadPoints[0]?.content || "";
    const title =
      shortenTitle(cleanTitleText(input || firstPoint)) ||
      shortenTitle(cleanTitleText(prepRef.current.coreInfo.productName)) ||
      shortenTitle(cleanTitleText(prepRef.current.references[0]?.title || "")) ||
      DEFAULT_DRAFT_TITLE;
    const promise = (async () => {
      const created = await requestJson<{ id: string }>("/api/projects", {
        method: "POST",
        data: {
          title,
          brief: input,
          materials: "",
          style: styleRef.current,
          ratio: "16:9",
          chatMode: "side",
        },
      });
      draftIdRef.current = created.id;
      setDraftId(created.id);
      syncProjectQuery(created.id);
      onDraftSavedRef.current?.();
      const loaded = await requestJson<Project>(`/api/projects/${created.id}`);
      // 新建草稿的 preparation 为空，不能用服务端空值覆盖用户正在输入的内容。
      applyProject(loaded, { syncCore: false, syncQuestions: false });
      return loaded;
    })();
    createPromiseRef.current = promise;
    try {
      return await promise;
    } finally {
      createPromiseRef.current = null;
    }
  };

  const saveCoreDraft = (
    options: { allowCreate?: boolean; advance?: boolean } = {},
  ): Promise<Project | null> => {
    if (savingCorePromiseRef.current) return savingCorePromiseRef.current;
    const input = coreInputRef.current.trim().slice(0, 12000);
    const payloadPoints = nonEmptyPoints(pointsRef.current);
    const dirty =
      input !== coreInputSavedRef.current ||
      !pointsEqual(payloadPoints, pointsSavedRef.current);
    const savedStyle: WorkbenchVideoStyle = isWorkbenchVideoStyle(projectRef.current?.style)
      ? projectRef.current.style
      : AUTO_WORKBENCH_VIDEO_STYLE;
    const styleDirty = styleRef.current !== savedStyle;
    if (!dirty && !styleDirty) {
      if (draftIdRef.current) return Promise.resolve(projectRef.current);
      if (!options.allowCreate) {
        return Promise.reject(new Error("先写下患教主题或上传一份资料，再保存草稿"));
      }
    }
    const hasContext = Boolean(
      input ||
        payloadPoints.length ||
        prepRef.current.references.length ||
        selectedQuestions(prepRef.current).length,
    );
    if (!draftIdRef.current && !hasContext && !options.allowCreate) {
      return Promise.reject(new Error("先写下患教主题或上传一份资料，再保存草稿"));
    }
    const promise = (async (): Promise<Project | null> => {
      setSaveState("saving");
      setSaveError("");
      const current = await ensureDraft({ allowEmpty: Boolean(options.allowCreate) });
      const id = draftIdRef.current;
      if (!id) throw new Error("草稿尚未保存");
      if ((input && current.brief !== input) || styleDirty) {
        try {
          const patched = await preparationApi.updateProject(id, {
            ...(input && current.brief !== input ? { brief: input } : {}),
            ...(styleDirty ? { style: styleRef.current } : {}),
          });
          if (isWorkbenchVideoStyle(patched.style)) {
            styleRef.current = patched.style;
            setStyle(patched.style);
          }
        } catch {
          // 草稿正文仍会保存在创作准备中，不阻塞保存
        }
      }
      const baseCore = prepRef.current.coreInfo;
      const existingById = new Map<string, PreparationCoreMessagePoint>(
        baseCore.coreMessagePoints.map((point) => [point.id, point]),
      );
      const nextPoints: PreparationCoreMessagePoint[] = payloadPoints.map((point) => {
        const existing = existingById.get(point.id);
        return {
          id: point.id,
          content: point.content,
          priority: existing?.priority || "key",
          referenceIds: existing?.referenceIds || [],
        };
      });
      const nextCore = normalizeCoreInfo({
        ...baseCore,
        coreMessagePoints: nextPoints,
        coreMessages: nextPoints.map((point) => point.content),
      });
      const updated = await preparationApi.update(id, {
        coreInput: input,
        coreInfo: nextCore,
      });
      const localUnchanged =
        coreInputRef.current.trim() === input &&
        pointsEqual(pointsRef.current, payloadPoints);
      const serverPrep = normalizePreparation(updated.preparation || createEmptyPreparation());
      coreInputSavedRef.current = String(serverPrep.coreInput || "").trim();
      pointsSavedRef.current = pointsOfPrep(serverPrep);
      applyProject(updated, { syncCore: localUnchanged, syncQuestions: false });
      setSaveState("saved");
      setSaveAt(
        new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }),
      );
      onDraftSavedRef.current?.();
      if (options.advance) {
        // 核心信息保存成功后自动展开下一模块（core → geo）
        setOpenModule((current) => (current === "core" ? "geo" : current));
      }
      return updated;
    })()
      .catch((err: unknown) => {
        setSaveState("error");
        setSaveError(messageOf(err));
        throw err;
      })
      .finally(() => {
        savingCorePromiseRef.current = null;
      });
    savingCorePromiseRef.current = promise;
    return promise;
  };

  const flushQuestions = async (): Promise<boolean> => {
    if (questionsSavePromiseRef.current) return questionsSavePromiseRef.current;
    if (!questionsDirtyRef.current) return true;
    const id = draftIdRef.current;
    if (!id) return false;
    const snapshot = questionsRef.current;
    const promise = (async (): Promise<boolean> => {
      setQuestionsSaving(true);
      try {
        const updated = await preparationApi.update(id, { questions: snapshot });
        const unchanged = JSON.stringify(questionsRef.current) === JSON.stringify(snapshot);
        if (unchanged) {
          questionsDirtyRef.current = false;
          const serverQuestions = normalizePreparation(
            updated.preparation || createEmptyPreparation(),
          ).questions;
          questionsRef.current = serverQuestions;
          setQuestions(serverQuestions);
        }
        applyProject(updated, { syncQuestions: false, syncCore: false });
        if (!unchanged) window.setTimeout(() => void flushQuestions(), 200);
        return true;
      } catch (err: unknown) {
        questionsDirtyRef.current = false;
        const baseline = prepRef.current.questions;
        questionsRef.current = baseline;
        setQuestions(baseline);
        setError(messageOf(err));
        return false;
      } finally {
        setQuestionsSaving(false);
        questionsSavePromiseRef.current = null;
      }
    })();
    questionsSavePromiseRef.current = promise;
    return promise;
  };

  useEffect(() => {
    if (loading || loadError || generating) return undefined;
    if (!coreDirty) return undefined;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      if (!coreInputRef.current.trim() && !pointsRef.current.some((point) => (point.content ?? "").trim())) {
        if (!draftIdRef.current) return;
      }
      void saveCoreDraft({ allowCreate: true }).catch(() => {});
    }, 900);
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [coreInput, points, loading, loadError, generating, coreDirty]);

  useEffect(() => {
    if (!questionsDirtyRef.current) return undefined;
    const timer = window.setTimeout(() => {
      void flushQuestions();
    }, 600);
    return () => window.clearTimeout(timer);
  }, [questions]);

  const scheduleAutoPrecheck = (delay = 900): void => {
    if (autoPrecheckTimerRef.current !== null) {
      window.clearTimeout(autoPrecheckTimerRef.current);
    }
    autoPrecheckTimerRef.current = window.setTimeout(() => {
      autoPrecheckTimerRef.current = null;
      void runAutoPrecheck();
    }, delay);
  };

  const startPrecheckPoll = (id: string): void => {
    if (precheckPollRef.current !== null) {
      window.clearTimeout(precheckPollRef.current);
      precheckPollRef.current = null;
    }
    const tick = async (): Promise<void> => {
      if (document.hidden) {
        precheckPollRef.current = window.setTimeout(() => void tick(), 1500);
        return;
      }
      if (draftIdRef.current !== id) return;
      try {
        const loaded = await requestJson<Project>(`/api/projects/${id}`, {
          method: "GET",
          quietGatewayErrors: true,
        });
        if (draftIdRef.current !== id) return;
        applyProject(loaded, { syncCore: false, syncQuestions: false });
        const nextPrep = normalizePreparation(loaded.preparation || createEmptyPreparation());
        if (nextPrep.precheckJob?.status === "running") {
          precheckPollRef.current = window.setTimeout(() => void tick(), 1000);
        } else {
          precheckPollRef.current = null;
        }
      } catch {
        if (draftIdRef.current === id) {
          precheckPollRef.current = window.setTimeout(() => void tick(), 1500);
        }
      }
    };
    precheckPollRef.current = window.setTimeout(() => void tick(), 700);
  };

  const runAutoPrecheck = async (): Promise<void> => {
    const id = draftIdRef.current;
    if (!id || autoPrecheckBusyRef.current) return;
    const currentPrep = prepRef.current;
    const hasRefs = currentPrep.references.some(
      (reference) =>
        referenceHasUsableContent(reference) || Boolean(String(reference.content || "").trim()),
    );
    if (!hasRefs) return;
    if (currentPrep.precheckJob?.status === "running") {
      startPrecheckPoll(id);
      return;
    }
    const signature = preparationSignatureHash(currentPrep);
    const upToDate =
      Boolean(currentPrep.precheck.ranAt) &&
      currentPrep.precheck.signature === signature &&
      !currentPrep.recheck?.required &&
      currentPrep.precheckJob?.status !== "failed";
    if (upToDate) return;
    autoPrecheckBusyRef.current = true;
    try {
      const updated = await preparationApi.runPrecheck(id);
      if (draftIdRef.current !== id) return;
      applyProject(updated, { syncCore: false, syncQuestions: false });
      const nextPrep = normalizePreparation(updated.preparation || createEmptyPreparation());
      if (nextPrep.precheckJob?.status === "running") startPrecheckPoll(id);
    } catch (err: unknown) {
      setError(messageOf(err), () => {
        void runAutoPrecheck();
      });
    } finally {
      autoPrecheckBusyRef.current = false;
    }
  };

  useEffect(() => {
    if (!draftId) return undefined;
    if (prep.precheckJob?.status !== "running") return undefined;
    startPrecheckPoll(draftId);
    return () => {
      if (precheckPollRef.current !== null) {
        window.clearTimeout(precheckPollRef.current);
        precheckPollRef.current = null;
      }
    };
  }, [draftId, prep.precheckJob?.jobId, prep.precheckJob?.status]);

  const runAnalyze = async (
    id: string,
    options: { silent?: boolean; text?: string } = {},
  ): Promise<PreparationExtractionResult | null> => {
    if (analyzingRef.current) return null;
    analyzingRef.current = true;
    setAnalyzing(true);
    const beforeInput = coreInputRef.current.trim();
    const beforePoints = nonEmptyPoints(pointsRef.current);
    try {
      const text = options.text ?? coreInputRef.current.trim();
      const result = await preparationApi.analyze(id, text || undefined);
      if (draftIdRef.current !== id) return null;
      const unchanged =
        coreInputRef.current.trim() === beforeInput &&
        pointsEqual(pointsRef.current, beforePoints);
      applyProject(result.project, { syncCore: unchanged, syncQuestions: true });
      await applySuggestedStyle(id, result.extraction.suggestedVideo?.style);
      if (!options.silent) {
        const count = normalizePreparation(result.project.preparation || createEmptyPreparation())
          .coreInfo.coreMessagePoints.filter((point) => (point.content ?? "").trim()).length;
        setNotice(
          result.extraction.conflicts.length
            ? `已整理 ${count} 条核心信息点，并保留了此前手动填写的内容，可继续修改。`
            : count
              ? `噜噜已整理 ${count} 条核心信息点，可以继续修改或补充。`
              : result.extraction.note || "暂未提取到核心信息点，可以直接输入你的想法。",
        );
        setError("");
      }
      if (prepRef.current.references.some((reference) => referenceHasUsableContent(reference))) {
        scheduleAutoPrecheck(1000);
      }
      return result.extraction;
    } catch (err: unknown) {
      if (!options.silent) {
        setError(messageOf(err), () => {
          void runAnalyze(id, options);
        });
      } else {
        setNotice("资料已添加，但暂时没有提取到核心信息点，可以手动补充。");
      }
      return null;
    } finally {
      analyzingRef.current = false;
      setAnalyzing(false);
    }
  };

  const handleAnalyze = (): void => {
    void (async () => {
      setError("");
      if (
        !coreInputRef.current.trim() &&
        !pointsRef.current.some((point) => (point.content ?? "").trim()) &&
        !prepRef.current.references.some((reference) => referenceHasUsableContent(reference))
      ) {
        setError("请先写下创作想法，或添加一份资料");
        return;
      }
      try {
        if (draftIdRef.current) {
          await saveCoreDraft({ allowCreate: true }).catch(() => null);
        } else {
          await ensureDraft({ allowEmpty: true });
        }
        const id = draftIdRef.current;
        if (!id) throw new Error("草稿尚未保存");
        await runAnalyze(id);
      } catch (err: unknown) {
        setError(messageOf(err), () => handleAnalyze());
      }
    })();
  };

  const handleUpload = (files: File[]): void => {
    if (uploadingRef.current) return;
    void (async () => {
      uploadingRef.current = true;
      setUploading(true);
      setError("");
      try {
        const draft = await ensureDraft({ allowEmpty: true });
        const id = draft.id || draftIdRef.current;
        if (!id) throw new Error("草稿尚未保存");
        const existingNames = new Set(
          prepRef.current.references
            .filter((reference) => reference.kind === "uploaded")
            .map((reference) => (reference.sourceName || reference.title || "").toLowerCase()),
        );
        const fresh = files.filter((file) => {
          const name = file.name.toLowerCase();
          if (existingNames.has(name)) return false;
          existingNames.add(name);
          return true;
        });
        const skipped = files.length - fresh.length;
        if (!fresh.length) {
          setNotice("文件已在资料列表中，无需重复添加。");
          return;
        }
        setNotice("正在读取资料…");
        const uploadResult = await preparationApi.uploadMaterials(id, fresh, (progress) => {
          const prefix =
            progress.fileCount > 1 ? `${progress.fileIndex + 1}/${progress.fileCount} ` : "";
          setNotice(`正在上传 ${prefix}${progress.fileName}（${progress.percent}%）…`);
        });
        const loaded = await requestJson<Project>(`/api/projects/${id}`);
        applyProject(loaded, { syncCore: false, syncQuestions: false });
        const parseFailed = uploadResult.ingestion?.status === "failed";
        setNotice(
          parseFailed
            ? uploadResult.ingestion?.message ||
                "资料已上传，但解析未全部完成，请在资料卡片查看原因。"
            : skipped
              ? `已添加 ${fresh.length} 份资料，${skipped} 份重复文件已跳过，噜噜正在整理可用内容。`
              : `已添加 ${fresh.length} 份资料，噜噜正在整理可用内容。`,
        );
        if (
          !coreInputRef.current.trim() &&
          !nonEmptyPoints(pointsRef.current).length
        ) {
          const extraction = await runAnalyze(id, { silent: true });
          if (extraction) {
            const count = extraction.extractedCore.coreMessagePoints.filter(
              (point) => (point.content ?? "").trim(),
            ).length;
            if (count) {
              setNotice(`已读取资料并整理 ${count} 条核心信息点，可继续修改。`);
            }
          }
        }
        scheduleAutoPrecheck(500);
        onDraftSavedRef.current?.();
      } catch (err: unknown) {
        setError(messageOf(err), () => handleUpload(files));
      } finally {
        uploadingRef.current = false;
        setUploading(false);
      }
    })();
  };

  const handleAddLinks = async (
    urls: string[],
  ): Promise<{ ok: boolean; message: string }> => {
    if (addingLinksRef.current) return { ok: false, message: "正在处理链接，请稍候" };
    addingLinksRef.current = true;
    setAddingLinks(true);
    setError("");
    try {
      const draft = await ensureDraft({ allowEmpty: true });
      const id = draft.id || draftIdRef.current;
      if (!id) throw new Error("草稿尚未保存");
      const errors: string[] = [];
      let added = 0;
      for (let index = 0; index < urls.length; index += 1) {
        const url = urls[index];
        try {
          await preparationApi.addReference(id, {
            kind: "public",
            url,
            sourceType: "PUBLIC_ARTICLE",
          });
          added += 1;
        } catch (err: unknown) {
          const message = messageOf(err);
          errors.push(
            /已在参考资料/u.test(message)
              ? `第 ${index + 1} 行链接已添加过`
              : `第 ${index + 1} 行：${message}`,
          );
        }
      }
      const loaded = await requestJson<Project>(`/api/projects/${id}`);
      applyProject(loaded, { syncCore: false, syncQuestions: false });
      if (added) {
        if (
          !coreInputRef.current.trim() &&
          !nonEmptyPoints(pointsRef.current).length
        ) {
          await runAnalyze(id, { silent: true });
        }
        scheduleAutoPrecheck(600);
        setNotice(
          errors.length
            ? `已添加 ${added} 个链接；${errors[0]}${errors.length > 1 ? ` 等 ${errors.length} 个未添加` : ""}`
            : `已添加 ${added} 个链接，噜噜正在整理可用内容。`,
        );
        onDraftSavedRef.current?.();
        return { ok: true, message: "" };
      }
      const message = errors.join("；") || "链接添加失败，请检查后重试";
      return { ok: false, message };
    } catch (err: unknown) {
      const message = messageOf(err);
      return { ok: false, message };
    } finally {
      addingLinksRef.current = false;
      setAddingLinks(false);
    }
  };

  const handleAddText = async (payload: {
    title?: string;
    url?: string;
    sourceAnnotation?: string;
    content: string;
  }): Promise<{ ok: boolean; message?: string }> => {
    if (savingTextRef.current) return { ok: false, message: "正在保存正文，请稍候" };
    savingTextRef.current = true;
    setSavingText(true);
    setError("");
    try {
      const draft = await ensureDraft({ allowEmpty: true });
      const id = draft.id || draftIdRef.current;
      if (!id) throw new Error("草稿尚未保存");
      const url = (payload.url || "").trim();
      const sourceAnnotation = (payload.sourceAnnotation || "").trim();
      const body: Record<string, unknown> = url
        ? {
            kind: "public",
            url,
            sourceType: "PUBLIC_ARTICLE",
            ...(payload.title ? { title: payload.title } : {}),
            ...(sourceAnnotation ? { sourceAnnotation } : {}),
            content: payload.content,
          }
        : {
            kind: "text",
            ...(payload.title ? { title: payload.title } : {}),
            ...(sourceAnnotation ? { sourceAnnotation } : {}),
            content: payload.content,
          };
      await preparationApi.addReference(id, body);
      const loaded = await requestJson<Project>(`/api/projects/${id}`);
      applyProject(loaded, { syncCore: false, syncQuestions: false });
      setNotice(
        url || sourceAnnotation
          ? "正文和来源已保存，噜噜正在整理可用内容。"
          : "正文已保存；补充原文链接或来源说明后即可用于本次创作。",
      );
      if (
        !coreInputRef.current.trim() &&
        !nonEmptyPoints(pointsRef.current).length
      ) {
        await runAnalyze(id, { silent: true });
      }
      scheduleAutoPrecheck(600);
      onDraftSavedRef.current?.();
      return { ok: true };
    } catch (err: unknown) {
      return { ok: false, message: messageOf(err) };
    } finally {
      savingTextRef.current = false;
      setSavingText(false);
    }
  };

  const handleUpdateReference = async (
    referenceId: string,
    patch: Record<string, unknown>,
  ): Promise<boolean> => {
    if (refBusyRef.current) return false;
    refBusyRef.current = true;
    setRefBusy(true);
    setError("");
    try {
      const draft = await ensureDraft({ allowEmpty: true });
      const id = draft.id || draftIdRef.current;
      if (!id) throw new Error("草稿尚未保存");
      const updated = await preparationApi.updateReference(id, referenceId, patch);
      applyProject(updated, { syncCore: false, syncQuestions: false });
      setNotice("资料已更新，噜噜会自动重新整理受影响内容。");
      if (
        typeof patch.content === "string" &&
        !coreInputRef.current.trim() &&
        !nonEmptyPoints(pointsRef.current).length
      ) {
        await runAnalyze(id, { silent: true });
      }
      scheduleAutoPrecheck(600);
      onDraftSavedRef.current?.();
      return true;
    } catch {
      return false;
    } finally {
      refBusyRef.current = false;
      setRefBusy(false);
    }
  };

  const handleRemoveReference = (referenceId: string): void => {
    if (refBusyRef.current) return;
    void (async () => {
      refBusyRef.current = true;
      setRefBusy(true);
      setError("");
      try {
        const draft = await ensureDraft({ allowEmpty: true });
        const id = draft.id || draftIdRef.current;
        if (!id) return;
        const target = prepRef.current.references.find(
          (reference) => reference.id === referenceId,
        );
        const updated = await preparationApi.removeReference(id, referenceId);
        applyProject(updated, { syncCore: false, syncQuestions: false });
        setNotice(
          target?.kind === "internal"
            ? "已从本次创作移出，原始资料和历史记录会保留。"
            : "已从本次创作移出，噜噜正在整理其余有效资料。",
        );
        onDraftSavedRef.current?.();
        scheduleAutoPrecheck(400);
      } catch (err: unknown) {
        setError(messageOf(err), () => handleRemoveReference(referenceId));
      } finally {
        refBusyRef.current = false;
        setRefBusy(false);
      }
    })();
  };

  const handleConfirmAccess = async (payload: {
    referenceIds: string[];
    expectedScopeSignature: string;
    confirmedSourceAuthenticity: boolean;
    confirmedUsagePermission: boolean;
    confirmedInternalScenario?: boolean;
  }): Promise<void> => {
    if (refBusyRef.current) throw new Error("正在处理其他资料，请稍候");
    if (!payload.referenceIds.length) {
      throw new Error("当前没有需要确认使用权限的受限资料");
    }
    if (
      payload.referenceIds.some(
        (referenceId) =>
          !prepRef.current.references.some(
            (reference) => reference.id === referenceId && reference.included !== false,
          ),
      )
    ) {
      throw new Error("待确认资料已发生变化，请重新核对当前列表。");
    }
    refBusyRef.current = true;
    setRefBusy(true);
    setError("");
    let confirmedId = "";
    try {
      const draft = await ensureDraft({ allowEmpty: true });
      const id = draft.id || draftIdRef.current;
      if (!id) throw new Error("草稿尚未保存");
      confirmedId = id;
      try {
        const updated = await preparationApi.confirmReferenceCompliance(id, {
          confirmedSourceAuthenticity: payload.confirmedSourceAuthenticity,
          confirmedUsagePermission: payload.confirmedUsagePermission,
          ...(payload.confirmedInternalScenario !== undefined
            ? { confirmedInternalScenario: payload.confirmedInternalScenario }
            : {}),
          referenceIds: payload.referenceIds,
          expectedScopeSignature: payload.expectedScopeSignature,
        });
        applyProject(updated, { syncCore: false, syncQuestions: false });
        setNotice("已确认资料使用权限，噜噜正在重新检查当前创作准备。");
        onDraftSavedRef.current?.();
      } catch (error: unknown) {
        const status = (error as { status?: number } | null)?.status;
        if (status === 409) {
          try {
            const latest = await requestJson<Project>(`/api/projects/${id}`);
            applyProject(latest, { syncCore: false, syncQuestions: false });
          } catch {
            // 刷新失败时保留当前列表，弹窗会提示用户重新核对后重试
          }
        }
        throw error;
      }
    } finally {
      refBusyRef.current = false;
      setRefBusy(false);
    }
    if (!confirmedId) return;
    scheduleAutoPrecheck(200);
  };

  const handleVerifySource = async (referenceId: string): Promise<void> => {
    if (refBusyRef.current) throw new Error("正在处理其他资料，请稍候");
    refBusyRef.current = true;
    setRefBusy(true);
    try {
      const draft = await ensureDraft({ allowEmpty: true });
      const id = draft.id || draftIdRef.current;
      if (!id) throw new Error("草稿尚未保存");
      const updated = await preparationApi.verifyReferenceSource(id, referenceId);
      applyProject(updated, { syncCore: false, syncQuestions: false });
      const target = normalizePreparation(updated.preparation || createEmptyPreparation())
        .references.find((reference) => reference.id === referenceId);
      if (target?.sourceVerification.status === "verified") {
        setNotice("来源核验通过，已更新文章信息与正文。");
      } else {
        setNotice(
          `来源待核验：${target?.sourceVerification.message || "可以粘贴文章正文或上传原文 PDF 后继续整理"}`,
        );
      }
      scheduleAutoPrecheck(600);
      onDraftSavedRef.current?.();
    } finally {
      refBusyRef.current = false;
      setRefBusy(false);
    }
  };

  const handleReparse = async (referenceId: string): Promise<void> => {
    if (refBusyRef.current) throw new Error("正在处理其他资料，请稍候");
    refBusyRef.current = true;
    setRefBusy(true);
    try {
      const draft = await ensureDraft({ allowEmpty: true });
      const id = draft.id || draftIdRef.current;
      if (!id) throw new Error("草稿尚未保存");
      const updated = await preparationApi.reparseReference(id, referenceId);
      applyProject(updated, { syncCore: false, syncQuestions: false });
      setNotice("已重新解析资料，噜噜正在整理可用内容。");
      if (
        !coreInputRef.current.trim() &&
        !nonEmptyPoints(pointsRef.current).length
      ) {
        await runAnalyze(id, { silent: true });
      }
      scheduleAutoPrecheck(600);
      onDraftSavedRef.current?.();
    } finally {
      refBusyRef.current = false;
      setRefBusy(false);
    }
  };

  const handleSupplementFile = async (
    referenceId: string,
    file: File,
  ): Promise<void> => {
    if (refBusyRef.current) throw new Error("正在处理其他资料，请稍候");
    refBusyRef.current = true;
    setRefBusy(true);
    try {
      const draft = await ensureDraft({ allowEmpty: true });
      const id = draft.id || draftIdRef.current;
      if (!id) throw new Error("草稿尚未保存");
      const updated = await preparationApi.supplementReferenceFile(id, referenceId, file);
      applyProject(updated, { syncCore: false, syncQuestions: false });
      setNotice("已保存上传的原文，噜噜正在继续整理。");
      if (
        !coreInputRef.current.trim() &&
        !nonEmptyPoints(pointsRef.current).length
      ) {
        await runAnalyze(id, { silent: true });
      }
      scheduleAutoPrecheck(600);
      onDraftSavedRef.current?.();
    } catch (err: unknown) {
      throw new Error(messageOf(err));
    } finally {
      refBusyRef.current = false;
      setRefBusy(false);
    }
  };

  const handleSelectProduct = (product: PreparationProduct): void => {
    void (async () => {
      if (geoBusy) return;
      setGeoBusy(true);
      setError("");
      try {
        await flushQuestions();
        await saveCoreDraft({ allowCreate: true }).catch(() => null);
        const draft = await ensureDraft({ allowEmpty: true });
        const id = draft.id || draftIdRef.current;
        if (!id) throw new Error("草稿尚未保存");
        const baseCore = normalizeCoreInfo({
          ...prepRef.current.coreInfo,
          coreMessagePoints: nonEmptyPoints(pointsRef.current).map((point, index) => ({
            id: point.id,
            content: point.content,
            priority: prepRef.current.coreInfo.coreMessagePoints.find(
              (item) => item.id === point.id,
            )?.priority || (index === 0 ? "must" : "key"),
            referenceIds:
              prepRef.current.coreInfo.coreMessagePoints.find(
                (item) => item.id === point.id,
              )?.referenceIds || [],
          })),
        });
        const nextCore = normalizeCoreInfo({
          ...baseCore,
          creationType: "product",
          productId: product.id,
          productName: product.name,
          diseaseArea: product.diseaseArea || baseCore.diseaseArea,
        });
        const updated = await preparationApi.update(id, { coreInfo: nextCore });
        applyProject(updated, { syncCore: true, syncQuestions: false });
        setNotice(`已选择产品「${product.name}」，正在获取患者问题…`);
        geoAutoFetchRef.current = product.id;
        try {
          const geo = await preparationApi.fetchGeoQuestions(id);
          applyProject(geo.project, { syncCore: false, syncQuestions: true });
          setGeoMessage(geo.message || "");
          setQuestionReconfirm(geo.questionReconfirm || null);
          if (geo.questionCount) {
            setNotice(`已带出 ${geo.questionCount} 个 GEO 患者问题，可勾选关注的问题。`);
          } else {
            setNotice(geo.message || "当前产品暂无可用 GEO 问题，可以跳过直接填写核心信息点或添加资料。");
          }
        } catch (geoError: unknown) {
          setGeoMessage("");
          setError(messageOf(geoError), () => handleFetchGeo());
        }
        scheduleAutoPrecheck(1200);
        onDraftSavedRef.current?.();
      } catch (err: unknown) {
        setError(messageOf(err), () => handleSelectProduct(product));
      } finally {
        setGeoBusy(false);
      }
    })();
  };

  const handleSelectGeneric = (): void => {
    void (async () => {
      if (geoBusy) return;
      setGeoBusy(true);
      setError("");
      try {
        await flushQuestions();
        await saveCoreDraft({ allowCreate: true }).catch(() => null);
        const draft = await ensureDraft({ allowEmpty: true });
        const id = draft.id || draftIdRef.current;
        if (!id) throw new Error("草稿尚未保存");
        const nextCore = normalizeCoreInfo({
          ...prepRef.current.coreInfo,
          creationType: "disease",
          productId: "",
          productName: "",
        });
        const updated = await preparationApi.update(id, { coreInfo: nextCore });
        applyProject(updated, { syncCore: true, syncQuestions: false });
        setGeoMessage("");
        setQuestionReconfirm(null);
        geoAutoFetchRef.current = "";
        setNotice("已跳过产品选择，可以直接填写核心信息点或添加科普资料继续。");
        onDraftSavedRef.current?.();
      } catch (err: unknown) {
        setError(messageOf(err), () => handleSelectGeneric());
      } finally {
        setGeoBusy(false);
      }
    })();
  };

  const handleFetchGeo = (refresh = false): void => {
    void (async () => {
      if (geoBusy) return;
      const productId = (prepRef.current.coreInfo.productId ?? "").trim();
      if (!productId) {
        setGeoMessage("没有对应 GEO 产品时可以跳过，直接填写核心信息点或添加资料继续。");
        return;
      }
      geoAutoFetchRef.current = productId;
      setGeoBusy(true);
      setError("");
      try {
        await flushQuestions();
        const draft = await ensureDraft({ allowEmpty: true });
        const id = draft.id || draftIdRef.current;
        if (!id) throw new Error("草稿尚未保存");
        const geo = await preparationApi.fetchGeoQuestions(id, { refresh });
        applyProject(geo.project, { syncCore: false, syncQuestions: true });
        setGeoMessage(geo.message || "");
        setQuestionReconfirm(geo.questionReconfirm || null);
      } catch (err: unknown) {
        setGeoMessage("");
        setError(messageOf(err), () => handleFetchGeo(refresh));
      } finally {
        setGeoBusy(false);
      }
    })();
  };
  fetchGeoRef.current = handleFetchGeo;

  useEffect(() => {
    if (loading || loadError || generating || geoBusy) return;
    const productId = (prep.coreInfo.productId ?? "").trim();
    if (!productId) return;
    const hasGeoQuestions = questions.some(
      (question: PreparationQuestion) =>
        question.source === "geo" &&
        (!question.productId || question.productId === productId),
    );
    const synced =
      prep.geo.productId === productId && Boolean(prep.geo.lastSyncAt);
    if (hasGeoQuestions && synced) return;
    if (geoAutoFetchRef.current === productId) return;
    geoAutoFetchRef.current = productId;
    fetchGeoRef.current(false);
  }, [
    loading,
    loadError,
    generating,
    geoBusy,
    prep.coreInfo.productId,
    prep.geo.lastSyncAt,
    prep.geo.productId,
    questions,
  ]);

  const updateQuestionsLocal = (next: PreparationQuestion[]): void => {
    questionsRef.current = next;
    setQuestions(next);
    questionsDirtyRef.current = true;
  };

  const notifyQuestionLimit = (): void => {
    setNotice(
      `最多选择 ${PREPARATION_SELECTED_QUESTION_LIMIT} 个患者问题，请先取消一个已选问题。`,
    );
  };

  const handleToggleQuestion = (questionId: string, selected: boolean): void => {
    const current = questionsRef.current;
    const target = current.find((question) => question.id === questionId);
    if (!target) return;
    if (
      selected &&
      !target.selected &&
      current.filter((question) => question.selected).length >=
        PREPARATION_SELECTED_QUESTION_LIMIT
    ) {
      notifyQuestionLimit();
      return;
    }
    updateQuestionsLocal(
      current.map((question) =>
        question.id === questionId ? { ...question, selected } : question,
      ),
    );
  };

  const handleBulkToggle = (questionIds: string[], selected: boolean): void => {
    const current = questionsRef.current;
    const ids = new Set(questionIds);
    if (!ids.size) return;
    if (!selected) {
      updateQuestionsLocal(
        current.map((question) =>
          ids.has(question.id) ? { ...question, selected: false } : question,
        ),
      );
      return;
    }
    const selectedCount = current.filter((question) => question.selected).length;
    const remaining = Math.max(0, PREPARATION_SELECTED_QUESTION_LIMIT - selectedCount);
    const candidates = current.filter(
      (question) => ids.has(question.id) && !question.selected,
    );
    if (!candidates.length) return;
    if (!remaining) {
      notifyQuestionLimit();
      return;
    }
    const chosen = new Set(
      candidates.slice(0, remaining).map((question) => question.id),
    );
    updateQuestionsLocal(
      current.map((question) =>
        chosen.has(question.id) ? { ...question, selected: true } : question,
      ),
    );
    if (candidates.length > remaining) {
      setNotice(
        `最多选择 ${PREPARATION_SELECTED_QUESTION_LIMIT} 个患者问题，已选择前 ${remaining} 个。`,
      );
    }
  };

  const handleApplyRecommendations = (questionIds: string[]): void => {
    const current = questionsRef.current;
    const ids = new Set(questionIds);
    const selectedCount = current.filter((question) => question.selected).length;
    const remaining = Math.max(0, PREPARATION_SELECTED_QUESTION_LIMIT - selectedCount);
    const candidates = current.filter(
      (question) => ids.has(question.id) && !question.selected,
    );
    if (!candidates.length) return;
    if (!remaining) {
      notifyQuestionLimit();
      return;
    }
    const chosen = new Set(
      candidates.slice(0, remaining).map((question) => question.id),
    );
    updateQuestionsLocal(
      current.map((question) =>
        chosen.has(question.id) ? { ...question, selected: true } : question,
      ),
    );
    if (candidates.length > remaining) {
      setNotice(
        `最多选择 ${PREPARATION_SELECTED_QUESTION_LIMIT} 个患者问题，已采用前 ${remaining} 个推荐问题。`,
      );
    }
  };

  const handleAddCustomQuestion = (rawText: string, rawCategory: string): void => {
    const text = rawText.trim().slice(0, 300);
    if (!text) return;
    const current = questionsRef.current;
    if (
      current.some(
        (question) => (question.text ?? "").trim().toLowerCase() === text.toLowerCase(),
      )
    ) {
      setNotice("这个问题已经在列表里了。");
      return;
    }
    const selectedCount = current.filter((question) => question.selected).length;
    const selected = selectedCount < PREPARATION_SELECTED_QUESTION_LIMIT;
    const core = prepRef.current.coreInfo;
    const question: PreparationQuestion = {
      id: `manual-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      text,
      questionText: text,
      source: "manual",
      dataSource: "manual",
      selected,
      category: rawCategory.trim().slice(0, 40) || "自定义",
      ...((core.productId ?? "").trim() ? { productId: (core.productId ?? "").trim() } : {}),
      ...((core.productName ?? "").trim() ? { productName: (core.productName ?? "").trim() } : {}),
      ...((core.diseaseArea ?? "").trim() ? { diseaseArea: (core.diseaseArea ?? "").trim() } : {}),
    };
    updateQuestionsLocal([...current, question]);
    if (!selected) {
      setNotice(
        `已添加自定义问题；当前已选满 ${PREPARATION_SELECTED_QUESTION_LIMIT} 个，如需使用请先取消一个已选问题。`,
      );
    }
  };

  const handleRemoveQuestion = (questionId: string): void => {
    const current = questionsRef.current;
    const target = current.find((question) => question.id === questionId);
    if (!target || target.source !== "manual") return;
    updateQuestionsLocal(current.filter((question) => question.id !== questionId));
  };

  const handleSuggestQuestions = (): void => {
    if (suggestBusy) return;
    void (async () => {
      setSuggestBusy(true);
      setError("");
      try {
        await flushQuestions();
        const draft = await ensureDraft({ allowEmpty: true });
        const id = draft.id || draftIdRef.current;
        if (!id) throw new Error("草稿尚未保存");
        const result = await preparationApi.suggestQuestions(id);
        const loaded = await requestJson<Project>(`/api/projects/${id}`);
        applyProject(loaded, { syncCore: false, syncQuestions: true });
        setNotice(
          result.questions.length
            ? result.message || "已生成 AI 推荐问题，可自行选择；AI 建议不代表真实患者数据。"
            : result.message || "当前已有相近的问题，可以直接在列表中选择。",
        );
      } catch (err: unknown) {
        setError(messageOf(err), () => handleSuggestQuestions());
      } finally {
        setSuggestBusy(false);
      }
    })();
  };

  const handleRecommend = (): void => {
    if (recommendBusy) return;
    void (async () => {
      setRecommendBusy(true);
      setError("");
      try {
        await flushQuestions();
        const draft = await ensureDraft({ allowEmpty: true });
        const id = draft.id || draftIdRef.current;
        if (!id) throw new Error("草稿尚未保存");
        const result = await preparationApi.recommendQuestions(id);
        const loaded = await requestJson<Project>(`/api/projects/${id}`);
        applyProject(loaded, { syncCore: false, syncQuestions: false });
        setNotice(
          result.recommendedQuestions.length
            ? result.summary || "噜噜已结合当前内容给出患者问题推荐，仅供参考。"
            : result.summary || "当前暂无可推荐的问题，可以先选择产品加载 GEO 问题。",
        );
      } catch (err: unknown) {
        setError(messageOf(err), () => handleRecommend());
      } finally {
        setRecommendBusy(false);
      }
    })();
  };

  const startGeneration = async (id: string, autoMode: boolean): Promise<void> => {
    if (generatingRef.current) return;
    generatingRef.current = true;
    setGenerating(true);
    setGenerateStage("starting");
    setError("");
    try {
      await requestJson<unknown>(
        autoMode ? `/api/projects/${id}/auto` : `/api/projects/${id}/strategy`,
        {
          method: "POST",
          data: autoMode
            ? {}
            : { requirement: coreInputRef.current.trim() || projectRef.current?.brief || "" },
        },
      );
      setNotice(
        autoMode
          ? "创作需求已确认，噜噜正在自动生成患教视频…"
          : "创作需求已确认，噜噜正在生成三套患教策略…",
      );
      await onGeneratedRef.current(id);
    } catch (err: unknown) {
      setError(messageOf(err), () => {
        void startGeneration(id, autoMode);
      });
    } finally {
      generatingRef.current = false;
      setGenerating(false);
      setGenerateStage("idle");
    }
  };

  const closeAutoConfirm = (): void => {
    if (generatingRef.current) return;
    setAutoConfirmOpen(false);
    setAutoConfirmGate(null);
  };

  const handleReturnToSupplement = (
    gate: PreparationAutoGenerationGate,
  ): void => {
    setAutoConfirmOpen(false);
    setAutoConfirmGate(null);
    const target = blockerTarget(gate);
    window.setTimeout(() => locateIssue(target), 80);
  };

  const handleGenerate = (): void => {
    if (generatingRef.current) return;
    void (async () => {
      generatingRef.current = true;
      setGenerating(true);
      setGenerateStage("saving");
      setError("");
      setNotice("");
      try {
        await flushQuestions();
        const draft = await ensureDraft({ allowEmpty: false });
        const id = draft.id || draftIdRef.current;
        if (!id) throw new Error("草稿尚未保存");
        await saveCoreDraft({ allowCreate: false });
        await flushQuestions();
        setGenerateStage("organizing");
        const autoMode = Boolean(settings.mode?.auto);
        const organized = await preparationApi.autoOrganize(
          id,
          autoMode ? { confirm: false } : undefined,
        );
        applyProject(organized.project, { syncCore: true, syncQuestions: true });
        const gate = gateOfOrganized(organized);
        if (autoMode) {
          setAutoConfirmGate(gate);
          setAutoConfirmOpen(true);
          return;
        }
        const manualBlocked = gate.status === "blocked" && gate.manualCanContinue !== true;
        if (manualBlocked || !organized.readiness.ready) {
          locateIssue(blockerTarget(gate));
          setNotice("");
          setError("请先处理噜噜在页面中标出的问题，再继续生成。");
          return;
        }
        setNotice(
          gate.status === "blocked"
            ? "创作准备已完成整理。"
            : organized.notice || "创作准备已完成整理。",
        );
        generatingRef.current = false;
        setGenerating(false);
        setGenerateStage("idle");
        await startGeneration(id, false);
      } catch (err: unknown) {
        setError(messageOf(err), () => handleGenerate());
      } finally {
        generatingRef.current = false;
        setGenerating(false);
        setGenerateStage("idle");
      }
    })();
  };

  const handleManualSave = (): void => {
    void (async () => {
      setError("");
      try {
        await flushQuestions();
        await saveCoreDraft({ allowCreate: false, advance: true });
        setNotice("草稿已保存。");
      } catch {
        setNotice("");
      }
    })();
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      onProfileChange({
        prep,
        saved: saveState === "saved",
        dirty: coreDirty || questionsDirty || questionsDirtyRef.current,
        precheckBusy: precheckRunning || analyzing,
        analyzing,
        activeModule: openModule,
        hasDraft: Boolean(draftId),
      });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [
    prep,
    saveState,
    coreDirty,
    questionsDirty,
    precheckRunning,
    analyzing,
    openModule,
    draftId,
    onProfileChange,
  ]);

  if (loading) {
    return (
      <section className="wb-page wz-page s0-page" aria-label="STEP 00 创作准备" aria-busy="true">
        <div className="wb-scroll">
          <div className="s0-frame s0-skeleton" aria-label="正在打开创作准备">
            <div />
            <div />
            <div />
          </div>
        </div>
      </section>
    );
  }

  if (loadError) {
    return (
      <section className="wb-page wz-page s0-page" aria-label="STEP 00 创作准备">
        <div className="wb-scroll">
          <div className="s0-frame">
            <div className="s0-banner is-error" role="alert">
              <span>创作准备暂时无法打开：{loadError}</span>
              <button
                type="button"
                className="s0-btn s0-btn-secondary"
                onClick={() => setLoadTick((value) => value + 1)}
              >
                重新加载
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const corePointsForModule = points;
  const coreFilledCount = corePointsForModule.filter((point) => (point.content ?? "").trim()).length;
  const coreParagraphText = (coreInput.trim() || (prep.coreInput ?? "").trim());
  const coreCharCount = coreParagraphText
    ? Array.from(coreParagraphText.replace(/\s+/gu, "")).length
    : 0;
  const coreProductLabel =
    (prep.coreInfo.productName ?? "").trim() ||
    (prep.coreInfo.creationType === "disease" ? "通用疾病科普" : "未选择产品");
  const firstCorePointSummary =
    corePointsForModule
      .find((point) => (point.content ?? "").trim())
      ?.content?.trim()
      .slice(0, 16) ||
    coreParagraphText.slice(0, 16);
  const coreTargetPatients = (prep.coreInfo.targetPatients ?? "").trim();
  const coreCountLabel =
    coreFilledCount > 0
      ? `已填 ${coreFilledCount} 条信息点`
      : coreCharCount > 0
        ? `已填 ${coreCharCount} 字`
        : "尚未填写信息点";
  const coreSummaryParts: string[] = [coreProductLabel, coreCountLabel];
  if (firstCorePointSummary) coreSummaryParts.push(firstCorePointSummary);
  if (coreTargetPatients) coreSummaryParts.push(coreTargetPatients);
  const coreSummary = coreSummaryParts.join(" · ");
  const selectedQuestionCount = questions.filter((question) => question.selected).length;
  const geoProductName =
    (prep.coreInfo.productName ?? "").trim() || (prep.coreInfo.productId ?? "").trim();
  const geoSummary = geoProductName
    ? `${geoProductName} · 已选 ${selectedQuestionCount}/${PREPARATION_SELECTED_QUESTION_LIMIT} 个问题`
    : `已选 ${selectedQuestionCount}/${PREPARATION_SELECTED_QUESTION_LIMIT} 个问题`;
  const referenceDisplayStatuses = prep.references.map((reference) =>
    preparationReferenceDisplayStatus(reference, prep),
  );
  const referenceReadCount = referenceDisplayStatuses.filter(
    (display) => display.status === "ready",
  ).length;
  const referenceReadingCount = referenceDisplayStatuses.filter(
    (display) => display.status === "reading" || display.status === "organizing",
  ).length;
  const knowledgeBaseReferenceCount = prep.references.filter(
    (reference) => reference.kind === "knowledge-base",
  ).length;
  const refsSummaryParts: string[] = [
    `${prep.references.length} 份资料 · ${referenceReadCount} 份已读`,
  ];
  if (referenceReadingCount > 0) {
    refsSummaryParts.push(`${referenceReadingCount} 份读取中`);
  }
  if (knowledgeBaseReferenceCount > 0) {
    refsSummaryParts.push(`含产品知识库 ${knowledgeBaseReferenceCount} 份`);
  }
  const refsSummary = refsSummaryParts.join(" · ");
  const analyzeLabel = coreInput.trim()
    ? "噜噜智能整理"
    : hasReferences
      ? "从资料中提取"
      : "噜噜智能整理";
  const canAnalyze = Boolean(
    coreInput.trim() ||
      points.some((point) => (point.content ?? "").trim()) ||
      hasReferences,
  );
  const analyzeHint = !coreInput.trim() && hasReferences
    ? "已添加资料，点击「从资料中提取」让噜噜帮你整理核心信息点。"
    : "输入一段话、多条想法或直接粘贴长文都可以，噜噜会帮你整理成清晰的信息点。";
  const hasInput = Boolean(
    coreInput.trim() ||
      points.some((point) => (point.content ?? "").trim()) ||
      questions.some((question) => question.selected) ||
      hasReferences,
  );
  const autoMode = Boolean(settings.mode?.auto);
  const saveLine =
    saveState === "saving"
      ? "正在保存草稿…"
      : saveState === "error"
        ? "草稿尚未保存"
        : coreDirty || questionsDirty
          ? "有未保存修改"
          : draftId
            ? `已自动保存${saveAt ? ` · ${saveAt}` : ""}`
            : "填写后将自动保存草稿";
  const generateLabel = autoMode ? "一键生成患教视频" : "生成患教策略 →";
  const generateButtonLabel = generating
    ? generateStage === "saving"
      ? "正在保存…"
      : generateStage === "organizing"
        ? "噜噜正在整理资料…"
        : generateStage === "starting"
          ? autoMode
            ? "正在启动工作流…"
            : "正在启动策略生成…"
          : "噜噜正在整理…"
    : generateLabel;
  const pendingAccessEntries = referenceAccessEntries.filter(
    (entry) => entry.access.needsConfirmation,
  );
  const deniedAccessEntries = referenceAccessEntries.filter(
    (entry) => entry.access.denied,
  );
  const supplementReferences = prep.references.filter(
    (reference) =>
      preparationReferenceDisplayStatus(reference, prep).status === "needs_supplement",
  );
  const hasCoreRequest = Boolean(
    coreInput.trim() || points.some((point) => (point.content ?? "").trim()),
  );
  const evidenceNeedsAttention = Boolean(
    complianceMetrics
      ? complianceMetrics.totalCoreMessages > 0 &&
          (complianceMetrics.usableEvidence === 0 ||
            complianceMetrics.coveredCoreMessages < complianceMetrics.totalCoreMessages)
      : hasCoreRequest && !hasReferences,
  );
  const feedbackIssues: Step00Issue[] = [];
  if (!hasInput && desktopViewport) {
    feedbackIssues.push({
      id: "empty-input",
      tone: "info",
      title: "告诉噜噜你想向患者传递什么，或直接添加已有资料。",
    });
  }
  if (error) {
    feedbackIssues.push({
      id: "action-error",
      tone: "danger",
      title: error,
      ...(retryAction
        ? { actionLabel: "重新尝试", onAction: retryAction }
        : {}),
    });
  }
  if (deniedAccessEntries.length) {
    const first = deniedAccessEntries[0];
    feedbackIssues.push({
      id: `access-denied-${first.reference.id}`,
      tone: "danger",
      title: `有 ${deniedAccessEntries.length} 份资料不能用于患者教育`,
      detail: "请将资料移出本次创作，或更换为允许患者教育的资料。",
      actionLabel: "去处理 →",
      onAction: () => locateIssue({ targetId: "s0-refs", referenceId: first.reference.id }),
    });
  }
  if (pendingAccessEntries.length) {
    const first = pendingAccessEntries[0];
    feedbackIssues.push({
      id: `access-confirm-${first.reference.id}`,
      tone: "warning",
      title: `有 ${pendingAccessEntries.length} 份受限资料需要确认使用权限`,
      detail: "确认资料是否可以用于本次患者教育创作。",
      actionLabel: "去处理 →",
      onAction: () => locateIssue({ targetId: "s0-refs", referenceId: first.reference.id }),
    });
  }
  if (supplementReferences.length) {
    const first = supplementReferences[0];
    feedbackIssues.push({
      id: `refs-supplement-${first.id}`,
      tone: "warning",
      title: `有 ${supplementReferences.length} 份资料需要补充正文`,
      detail: "补充正文或上传原文后，噜噜会继续整理。",
      actionLabel: "去处理 →",
      onAction: () => locateIssue({ targetId: "s0-refs", referenceId: first.id }),
    });
  }
  if (prep.precheckJob?.status === "failed") {
    feedbackIssues.push({
      id: "precheck-failed",
      tone: "warning",
      title: "资料整理暂时没完成",
      detail: "噜噜没能完成整理，可以重新尝试。",
      actionLabel: "重新尝试",
      onAction: () => {
        setError("");
        void runAutoPrecheck();
      },
    });
  }
  if (saveState === "error") {
    feedbackIssues.push({
      id: "save-error",
      tone: "danger",
      title: "草稿暂时没保存成功",
      detail: friendlyStep00Error(saveError, "请稍后重新尝试保存。"),
      actionLabel: "重新尝试",
      onAction: handleManualSave,
    });
  }
  if (
    hasInput &&
    readiness.blockers.length &&
    !pendingAccessEntries.length &&
    !deniedAccessEntries.length
  ) {
    feedbackIssues.push({
      id: "readiness-blocker",
      tone: "warning",
      title: "创作准备还没完成",
      detail: readiness.blockers[0],
      actionLabel: "去处理 →",
      onAction: () =>
        locateIssue({
          targetId: hasReferences ? "s0-refs" : "s0-core",
        }),
    });
  }
  if (evidenceNeedsAttention) {
    feedbackIssues.push({
      id: "evidence-warning",
      tone: "info",
      title: "部分内容有资料提醒",
      detail: "提醒仅作参考，不影响继续生成；噜噜会使用全部上传资料完成后续内容，最终以成片审核为准。",
      actionLabel: "去补充 →",
      onAction: () => locateIssue({ targetId: "s0-refs" }),
    });
  }
  if (precheckRunning && !generating) {
    feedbackIssues.push({
      id: "precheck-running",
      tone: "info",
      title: precheckStageLabel || "噜噜正在整理资料…",
      detail: "噜噜会自动完成，不需要手动确认。",
    });
  }

  return (
    <section className="wb-page wz-page s0-page" aria-label="STEP 00 创作准备">
      <div className="wb-scroll">
        <div className="s0-frame">
          <header className="s0-hero">
            <p className="s0-hero-kicker">STEP 00 · 创作准备</p>
            <div className="s0-hero-title">
              <h1>创作准备</h1>
              <InfoTip
                text="告诉噜噜你想向患者传递什么，或直接添加已有资料，噜噜会帮你整理创作内容。后续策划、分析、剧本和分镜交给对应的智能体完成。"
                label="创作准备说明"
              />
            </div>
          </header>

          <Step00Accordion
            moduleKey="core"
            icon="spark"
            index="01"
            title="核心信息点"
            summary={coreSummary}
            tip="这次希望患者了解什么？可以直接描述你的想法，也可以让噜噜从资料中提取。"
            status={moduleStatuses.core}
            open={openModule === "core"}
            highlighted={highlight?.targetId === "s0-core"}
            onToggle={toggleModule}
          >
            <Step00CoreModule
              coreInput={coreInput}
              onCoreInput={(value) => {
                coreInputRef.current = value;
                setCoreInput(value);
                if (saveState === "error") setSaveState("idle");
              }}
              points={corePointsForModule}
              onPointsChange={(next) => {
                pointsRef.current = next;
                setPoints(next);
                if (saveState === "error") setSaveState("idle");
              }}
              onAnalyze={handleAnalyze}
              analyzing={analyzing}
              canAnalyze={canAnalyze}
              analyzeLabel={analyzeLabel}
              analyzeHint={analyzeHint}
              highlighted={highlight?.targetId === "s0-core"}
              disabled={generating}
            />
            <WorkbenchBriefPreview
              projectStyle={style}
              projectRatio={project?.ratio || "16:9"}
              projectDuration={project?.duration}
              onStyleChange={handleStyleChange}
              styleSaving={styleSaving}
              styleDisabled={generating}
            />
          </Step00Accordion>

          <Step00Accordion
            moduleKey="geo"
            icon="search"
            index="02"
            title="GEO 已有产品及问题"
            summary={geoSummary}
            tip={`默认展示 GEO 数据库中的患者问题，也可以选择 AI 推荐问题或自定义输入，最多选择 ${PREPARATION_SELECTED_QUESTION_LIMIT} 个。`}
            status={moduleStatuses.questions}
            open={openModule === "geo"}
            highlighted={highlight?.targetId === "s0-geo"}
            onToggle={toggleModule}
          >
            <Step00GeoModule
              prep={prep}
              moduleOpen={openModule === "geo"}
              selectedProductId={prep.coreInfo.productId}
              selectedProductName={prep.coreInfo.productName}
              selectedDiseaseArea={prep.coreInfo.diseaseArea}
              onSelectProduct={handleSelectProduct}
              onSelectGeneric={handleSelectGeneric}
              geoBusy={geoBusy}
              geoMessage={geoMessage}
              onFetchGeo={handleFetchGeo}
              questions={questions}
              onToggleQuestion={handleToggleQuestion}
              onBulkToggle={handleBulkToggle}
              onRecommend={handleRecommend}
              recommendBusy={recommendBusy}
              onApplyRecommendations={handleApplyRecommendations}
              onSuggestQuestions={handleSuggestQuestions}
              suggestBusy={suggestBusy}
              onAddCustomQuestion={handleAddCustomQuestion}
              onRemoveQuestion={handleRemoveQuestion}
              questionsSaving={questionsSaving}
              questionReconfirm={questionReconfirm}
              onDismissReconfirm={() => setQuestionReconfirm(null)}
              highlighted={highlight?.targetId === "s0-geo"}
              disabled={generating}
            />
          </Step00Accordion>

          <Step00Accordion
            moduleKey="refs"
            icon="file"
            index="03"
            title="已发表科普资料"
            summary={refsSummary}
            tip="上传已有科普文章、公众号文章或其他参考资料，噜噜会自动读取并整理可用内容。"
            status={moduleStatuses.references}
            open={openModule === "refs"}
            highlighted={highlight?.targetId === "s0-refs" && !highlight.referenceId}
            onToggle={toggleModule}
          >
            <Step00ReferencesModule
              prep={prep}
              busyKey={busyKey}
              onUpload={handleUpload}
              onAddLinks={handleAddLinks}
              onAddText={handleAddText}
              onRemove={handleRemoveReference}
              onUpdateReference={handleUpdateReference}
              onVerifySource={handleVerifySource}
              onReparse={handleReparse}
              onSupplementFile={handleSupplementFile}
              onConfirmAccess={handleConfirmAccess}
              onAccessDialogOpenChange={setAccessDialogOpen}
              highlighted={highlight?.targetId === "s0-refs" && !highlight.referenceId}
              highlightReferenceId={
                highlight?.targetId === "s0-refs" ? highlight.referenceId || null : null
              }
              disabled={generating}
              knowledgeBaseSection={
                <ProductKnowledgeBaseSection
                  prep={prep}
                  items={kbUpload.items}
                  loading={kbUpload.loading}
                  error={kbUpload.error}
                  disabled={generating}
                  onRefresh={() => {
                    void refreshKnowledgeBases();
                  }}
                />
              }
            />
          </Step00Accordion>

          <Step00Accordion
            moduleKey="private"
            icon="folder"
            index="04"
            title="私域资料库"
            summary="即将上线"
            tip="企业专属医学资料中心，未来可直接选用产品资料、医学文献、培训课件及已审核内容。"
            status={PRIVATE_MODULE_STATUS}
            open={openModule === "private"}
            highlighted={false}
            onToggle={toggleModule}
          >
            <Step00PrivateLibrary />
          </Step00Accordion>
        </div>
      </div>

      <footer className="s0-bottom-bar" aria-label="创作准备操作">
        <Step00FeedbackBar
          issues={feedbackIssues}
          hidden={autoConfirmOpen || accessDialogOpen}
        />
        <div className="s0-bottom-main">
          <div className="s0-bottom-status">
            <span
              className={`s0-save-line ${saveState === "error" ? "is-error" : coreDirty || questionsDirty ? "is-dirty" : ""}`}
            >
              {saveLine}
            </span>
          </div>
          <div className="s0-bottom-actions">
            <button
              type="button"
              className="s0-btn s0-btn-ghost s0-save-btn"
              onClick={handleManualSave}
              disabled={generating || uploading || addingLinks || savingText}
            >
              保存草稿
            </button>
            <button
              type="button"
              className="s0-btn s0-btn-primary s0-generate-btn"
              onClick={handleGenerate}
              disabled={
                generating ||
                analyzing ||
                uploading ||
                addingLinks ||
                savingText ||
                !hasInput
              }
              aria-busy={generating}
            >
              {generateButtonLabel}
            </button>
          </div>
        </div>
      </footer>

      <Step00Toast message={notice} />

      {autoConfirmOpen && autoConfirmGate ? (
        <Modal
          title={
            autoConfirmGate.status === "blocked"
              ? autoConfirmGate.blockers[0]?.code === "required_evidence_missing"
                ? "需要补充关键医学依据"
                : "还需要补充一点资料"
              : "确认一键生成患教视频"
          }
          onClose={closeAutoConfirm}
          className="s0-auto-confirm-dialog"
          busy={generating}
        >
          <div className="s0-detail">
            {autoConfirmGate.status === "blocked" ? (
              <>
                <p className="s0-detail-summary">
                  当前资料暂时不足以支持以下内容：
                </p>
                <ul className="s0-auto-blockers">
                  {(autoConfirmGate.blockers.length
                    ? autoConfirmGate.blockers
                    : [
                        {
                          code: "other" as const,
                          title: "还需要补充一些资料",
                          detail: "补充后噜噜会继续帮你整理。",
                          target: "references" as const,
                        },
                      ]
                  ).map((blocker) => (
                    <li key={`${blocker.code}-${blocker.referenceId || blocker.title}`}>
                      <strong>{blocker.title}</strong>
                      <span>{blocker.detail}</span>
                      {blocker.requirement ? (
                        <span>涉及内容：{blocker.requirement}</span>
                      ) : null}
                      {blocker.suggestion ? (
                        <span>建议：{blocker.suggestion}</span>
                      ) : null}
                      {blocker.canRemove ? (
                        <span>如该项要求不是必须保留，可移除或改写该要求后继续。</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {autoConfirmGate.missingMaterialTypes.length ? (
                  <p className="s0-hint">
                    建议补充：{autoConfirmGate.missingMaterialTypes.join("、")}。
                  </p>
                ) : null}
                <p className="s0-hint">
                  补充相关资料后，噜噜将继续为你整理。
                </p>
                <div className="s0-form-actions">
                  <button
                    type="button"
                    className="s0-btn s0-btn-primary"
                    onClick={() => handleReturnToSupplement(autoConfirmGate)}
                    disabled={generating}
                  >
                    返回补充资料
                  </button>
                </div>
              </>
            ) : (
              <>
                {autoConfirmGate.status === "supplement" ? (
                  <div className="s0-auto-warning" role="status">
                    <div className="s0-auto-warning-head">
                      <Icon name="alert" size={17} />
                      <strong>部分内容有资料提醒</strong>
                    </div>
                    <p>
                      这些提醒仅作参考，不影响继续生成；噜噜会使用全部上传资料完成后续内容，最终以成片审核为准。
                    </p>
                    <p>补充相关资料可以让内容依据更充分。</p>
                    {autoConfirmGate.omittedClaims?.length ? (
                      <p className="s0-auto-warning-detail">
                        以下内容暂未匹配到直接原文依据，仅作提醒：
                        {autoConfirmGate.omittedClaims.slice(0, 3).join("；")}
                        {autoConfirmGate.omittedClaims.length > 3
                          ? ` 等 ${autoConfirmGate.omittedClaims.length} 项`
                          : ""}
                      </p>
                    ) : autoConfirmGate.missingCoreMessages.length ? (
                      <p className="s0-auto-warning-detail">
                        有 {autoConfirmGate.missingCoreMessages.length} 条核心信息点暂未匹配到直接原文依据，仅作提醒，不会影响资料使用与继续生成。
                      </p>
                    ) : null}
                  </div>
                ) : null}
                <p className="s0-detail-summary">
                  一键生成会连续完成患教策略、科普剧本、分镜设计、分镜生图、有声视频与成片合成。其中图片和视频生成会调用模型服务，可能产生相应费用。
                </p>
                <p className="s0-hint">
                  创作准备内容已经保存，接下来噜噜会自动推进后续流程，你可以在工作流页面查看进度。
                </p>
                <div className="s0-form-actions">
                  {autoConfirmGate.status === "supplement" ? (
                    <button
                      type="button"
                      className="s0-btn s0-btn-ghost"
                      onClick={() => handleReturnToSupplement(autoConfirmGate)}
                      disabled={generating}
                    >
                      返回补充资料
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="s0-btn s0-btn-ghost"
                      onClick={closeAutoConfirm}
                      disabled={generating}
                    >
                      取消
                    </button>
                  )}
                  {autoConfirmGate.canContinue ? (
                    <button
                      type="button"
                      className="s0-btn s0-btn-primary"
                      onClick={() => {
                        const id = draftIdRef.current;
                        if (!id) return;
                        setAutoConfirmOpen(false);
                        setAutoConfirmGate(null);
                        void startGeneration(id, true);
                      }}
                      disabled={generating}
                      aria-busy={generating}
                    >
                      {generating
                        ? "正在启动工作流…"
                        : autoConfirmGate.status === "supplement"
                          ? "继续生成"
                          : "确认生成"}
                    </button>
                  ) : null}
                </div>
              </>
            )}
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
