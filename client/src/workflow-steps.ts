import type { Project, ScriptPlan } from "@/types/workshop";
import { getWorkflowDisplayState } from "@shared/workflow-display-state";
import {
  includedReferences,
  normalizePreparation,
  selectedQuestions,
  type PreparationState,
} from "@shared/preparation";

export type WorkflowStepKey = "preparation" | "strategy" | "script" | "storyboard" | "images" | "videos" | "compose";
export type WorkflowStepBaseState = "done" | "in_progress" | "pending" | "attention";
export type WorkflowStepTone = "done" | "live" | "failed" | "attention" | "";

export interface WorkflowStepMeta {
  key: WorkflowStepKey;
  number: string;
  label: string;
  ariaLabel: string;
}

export const WORKFLOW_STEPS: readonly WorkflowStepMeta[] = [
  { key: "preparation", number: "00", label: "创作准备", ariaLabel: "STEP 00 创作准备" },
  { key: "strategy", number: "01", label: "患教策略", ariaLabel: "患教策略工作台" },
  { key: "script", number: "02", label: "科普剧本", ariaLabel: "科普剧本工作台" },
  { key: "storyboard", number: "03", label: "分镜脚本", ariaLabel: "分镜 Agent 工作台" },
  { key: "images", number: "04", label: "分镜参考图", ariaLabel: "分镜参考图" },
  { key: "videos", number: "05", label: "有声片段", ariaLabel: "有声视频" },
  { key: "compose", number: "06", label: "AI 剪辑", ariaLabel: "剪辑成片" },
];

export interface WorkflowStepModel extends WorkflowStepMeta {
  state: WorkflowStepBaseState;
  statusLabel: string;
  statusTone: WorkflowStepTone;
  summary: string;
  present: boolean;
}

export type WorkflowStepCollapseMap = Record<WorkflowStepKey, boolean>;

const validDuration = (value: unknown): number | null => {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 10) / 10;
};

export const scriptDuration = (plan?: ScriptPlan | null, fallback?: number | null): number | null => {
  if (!plan) return validDuration(fallback);
  const explicit = validDuration(plan.totalDuration);
  if (explicit) return explicit;
  const sceneSum = (plan.scenes || []).reduce((sum, scene) => sum + (validDuration(scene.duration) ?? 0), 0);
  if (sceneSum > 0) return Math.round(sceneSum * 10) / 10;
  const shotDuration = validDuration(plan.shotDuration);
  if (shotDuration && plan.scenes?.length) return Math.round(shotDuration * plan.scenes.length * 10) / 10;
  return validDuration(fallback);
};

export const projectDuration = (p: Project): number | null => {
  const clips = p.clips ?? [];
  const clipSum = clips.reduce((sum, clip) => sum + (validDuration(clip.duration) ?? 0), 0);
  return (
    validDuration(p.artifact?.duration)
    ?? scriptDuration(p.scriptPlan, p.duration)
    ?? validDuration(p.duration)
    ?? (clipSum > 0 ? Math.round(clipSum * 10) / 10 : null)
    ?? validDuration(p.storyboardPlan?.duration)
  );
};

export function workflowStepPresence(
  p: Project,
  running: boolean,
  prepared?: PreparationState | null,
): Record<WorkflowStepKey, boolean> {
  const clips = p.clips ?? [];
  const total = clips.length;
  const images = clips.filter((clip) => Boolean(clip.image)).length;
  const videos = clips.filter((clip) => Boolean(clip.video)).length;
  const imagesStarted =
    images > 0 ||
    (p.phase === "images" && running) ||
    clips.some((clip) => clip.state === "generating");
  const videosStarted = videos > 0 || p.phase === "videos";
  const hasVideos = total > 0 && videos === total;
  const prepForPresence =
    prepared !== undefined
      ? prepared
      : p.preparation
        ? normalizePreparation(p.preparation)
        : null;
  const preparationConfirmed = Boolean(prepForPresence?.demand.confirmed);
  return {
    preparation: Boolean(p.preparation),
    strategy: Boolean(
      preparationConfirmed ||
        p.ingestion ||
        p.strategyPlan ||
        p.materials ||
        p.selectedStrategyId ||
        p.scriptPlan ||
        (running && p.phase === "strategy"),
    ),
    script: Boolean(p.selectedStrategyId || p.scriptPlan || p.strategyPlan),
    storyboard: Boolean(p.scriptPlan),
    images: total > 0 && imagesStarted,
    videos: videosStarted,
    compose: hasVideos || Boolean(p.artifact) || Boolean(p.editPlan),
  };
}

export function createCollapsedMap(value = false): WorkflowStepCollapseMap {
  return {
    preparation: value,
    strategy: value,
    script: value,
    storyboard: value,
    images: value,
    videos: value,
    compose: value,
  };
}

export function buildWorkflowStepModels(p: Project, running: boolean): Record<WorkflowStepKey, WorkflowStepModel> {
  const clips = p.clips ?? [];
  const total = clips.length;
  const images = clips.filter((clip) => Boolean(clip.image)).length;
  const videos = clips.filter((clip) => Boolean(clip.video)).length;
  const imagesDone = total > 0 && images === total;
  const videosDone = total > 0 && videos === total;
  const shots = p.storyboardPlan?.shots ?? [];
  const shotCount = validDuration(p.storyboardPlan?.shotCount) ?? shots.length;
  const prep = p.preparation ? normalizePreparation(p.preparation) : null;
  const presence = workflowStepPresence(p, running, prep);
  const selectedStrategyId = p.selectedStrategyId || p.strategyPlan?.selectedId;
  const selectedStrategy = p.strategyPlan?.options?.find((option) => option.id === selectedStrategyId);
  const filmDur = projectDuration(p);
  const displayState = getWorkflowDisplayState({
    ...p,
    composing: running && (p.phase === "compose" || p.taskKind === "compose"),
    composeFailed: p.status === "failed" && p.phase === "compose",
    hasClips: total > 0,
    videosReady: videosDone,
  });
  const phaseError = (phase: string): boolean =>
    Boolean(p.error) && p.phase === phase && p.status === "failed";
  const prepConfirmed = Boolean(prep?.demand.confirmed);
  const preparation: WorkflowStepModel = {
    ...WORKFLOW_STEPS[0],
    present: presence.preparation,
    state: prepConfirmed ? "done" : "in_progress",
    statusLabel: prepConfirmed ? "已确认" : "待确认",
    statusTone: prepConfirmed ? "done" : "live",
    summary: prep
      ? prepConfirmed
        ? `核心信息 ${prep.coreInfo.coreMessages.length} 条 · 患者问题 ${selectedQuestions(prep).length} 个 · 资料 ${includedReferences(prep).length} 份`
        : `待确认核心信息、患者问题与 ${prep.references.length} 份参考资料`
      : "准备核心信息、患者问题与合规资料",
  };

  const strategyDone = Boolean(selectedStrategyId);
  const strategyError = phaseError("strategy");
  const strategyState: WorkflowStepBaseState = strategyDone
    ? "done"
    : strategyError
      ? "attention"
      : presence.strategy
        ? "in_progress"
        : "pending";
  const strategy: WorkflowStepModel = {
    ...WORKFLOW_STEPS[1],
    present: presence.strategy,
    state: strategyState,
    statusLabel: strategyDone
      ? "已选择"
      : strategyError
        ? "需处理"
        : running && p.phase === "strategy"
          ? "分析中"
          : p.strategyPlan
            ? "待选择"
            : p.ingestion?.status === "ready"
              ? "资料就绪"
              : p.ingestion
                ? "解析中"
                : "未开始",
    statusTone: strategyDone
      ? "done"
      : strategyError
        ? "attention"
        : running && p.phase === "strategy"
          ? "live"
          : "",
    summary: strategyDone
      ? `已选「${selectedStrategy?.name || "患教策略"}」`
      : strategyError
        ? p.error || "策略生成失败，需处理"
        : p.strategyPlan
          ? `${p.strategyPlan.options?.length || 0} 套方案待选择`
          : running && p.phase === "strategy"
            ? "正在梳理资料与患教策略…"
            : p.ingestion?.status === "ready"
              ? "资料已就绪，待生成 3 套策略"
              : p.ingestion?.message || "等待生成患教策略",
  };

  const scriptDone = Boolean(p.scriptPlan);
  const scriptError = Boolean(p.error) && (p.phase === "script" || p.phase === "story") && p.status === "failed";
  const scriptRunning = running && (p.phase === "script" || p.phase === "story");
  const scriptState: WorkflowStepBaseState = scriptDone
    ? "done"
    : scriptError
      ? "attention"
      : presence.script || scriptRunning
        ? "in_progress"
        : "pending";
  const script: WorkflowStepModel = {
    ...WORKFLOW_STEPS[2],
    present: presence.script,
    state: scriptState,
    statusLabel: scriptDone ? "已生成" : scriptError ? "需处理" : scriptRunning ? "创作中" : presence.script ? "待生成" : "未开始",
    statusTone: scriptDone ? "done" : scriptError ? "attention" : scriptRunning ? "live" : "",
    summary: scriptDone
      ? ""
      : scriptError
        ? p.error || "剧本生成失败，需处理"
        : scriptRunning
          ? "正在撰写科普剧本…"
          : presence.script
            ? "等待生成科普剧本"
            : "等待选择患教策略",
  };

  const storyboardDone = Boolean(p.storyboardPlan);
  const storyboardError = phaseError("storyboard");
  const storyboardRunning = running && p.phase === "storyboard";
  const storyboardState: WorkflowStepBaseState = storyboardDone
    ? "done"
    : storyboardError
      ? "attention"
      : presence.storyboard || storyboardRunning
        ? "in_progress"
        : "pending";
  const storyboard: WorkflowStepModel = {
    ...WORKFLOW_STEPS[3],
    present: presence.storyboard,
    state: storyboardState,
    statusLabel: storyboardDone
      ? `${shotCount} 个镜头`
      : storyboardError
        ? "需处理"
        : storyboardRunning
          ? "生成中"
          : presence.storyboard
            ? "待生成"
            : "未开始",
    statusTone: storyboardDone ? "done" : storyboardError ? "attention" : storyboardRunning ? "live" : "",
    summary: storyboardDone
      ? ""
      : storyboardError
        ? p.error || "分镜生成失败，需处理"
        : storyboardRunning
          ? "正在拆解分镜与提示词…"
          : presence.storyboard
            ? "等待生成分镜脚本"
            : "等待生成科普剧本",
  };

  const imagesError = phaseError("images");
  const imagesRunning = running && p.phase === "images";
  const imagesState: WorkflowStepBaseState = imagesDone
    ? "done"
    : imagesError
      ? "attention"
      : presence.images || imagesRunning
        ? "in_progress"
        : "pending";
  const imagesModel: WorkflowStepModel = {
    ...WORKFLOW_STEPS[4],
    present: presence.images,
    state: imagesState,
    statusLabel: imagesError
      ? "生成异常"
      : imagesRunning
        ? "生成中"
        : `${images}/${total || 0} 张`,
    statusTone: imagesDone ? "done" : imagesError ? "failed" : imagesRunning ? "live" : "",
    summary: imagesError
      ? p.error || "参考图生成失败，需处理"
      : imagesRunning
        ? `正在生成参考图 ${images}/${total || 0} 张…`
        : imagesDone
          ? `${images}/${total} 张参考图 · 已全部生成`
          : presence.images
            ? `${images}/${total || 0} 张参考图 · 待补齐`
            : "等待生成分镜",
  };

  const videoFailed = clips.filter((clip) => clip.state === "failed");
  const videoBusy =
    (running && p.phase === "videos") ||
    clips.some((clip) => clip.state === "generating" || clip.state === "submitting");
  const videosError = videoFailed.length > 0 || phaseError("videos");
  const videosState: WorkflowStepBaseState = videosDone
    ? "done"
    : videosError
      ? "attention"
      : videoBusy || presence.videos || videos > 0
        ? "in_progress"
        : "pending";
  const videoStatusText = videoBusy
    ? `生成中 ${videos}/${total}`
    : videosDone
      ? `已完成 ${videos}/${total}`
      : videoFailed.length
        ? `生成失败 ${videos}/${total}`
        : p.status === "paused"
          ? `已暂停 ${videos}/${total}`
          : `${videos}/${total || 0} 段`;
  const videosModel: WorkflowStepModel = {
    ...WORKFLOW_STEPS[5],
    present: presence.videos,
    state: videosState,
    statusLabel: videoStatusText,
    statusTone: videosDone ? "done" : videoFailed.length ? "failed" : videoBusy ? "live" : "",
    summary: videosDone
      ? `${videos}/${total} 段有声片段 · 已完成`
      : videoBusy
        ? `正在生成有声片段 ${videos}/${total} 段…`
        : videoFailed.length
          ? `${videos}/${total} 段 · ${videoFailed.length} 段生成失败`
          : phaseError("videos")
            ? p.error || "有声片段生成失败，需处理"
            : presence.videos
              ? `${videos}/${total || 0} 段有声片段 · 待补齐`
              : "等待生成参考图",
  };

  const reviewChanges = p.review?.decision === "changes" || p.status === "changes" || displayState.status === "changes";
  const composeFailed =
    displayState.status === "compose_failed" ||
    displayState.status === "stale" ||
    phaseError("compose");
  const composeRunning = running && (p.phase === "compose" || p.taskKind === "compose");
  const composeDone = Boolean(p.artifact) && !reviewChanges && !composeFailed;
  const composeState: WorkflowStepBaseState = reviewChanges || composeFailed
    ? "attention"
    : composeDone
      ? "done"
      : composeRunning || displayState.status === "composing" || presence.compose
        ? "in_progress"
        : "pending";
  const reviewLabel = reviewChanges
    ? "已退回修改"
    : displayState.status === "approved"
      ? "已通过审核"
      : displayState.status === "in_review"
        ? "审核中"
        : displayState.status === "ready_to_submit"
          ? "待提交审核"
          : displayState.name;
  const compose: WorkflowStepModel = {
    ...WORKFLOW_STEPS[6],
    present: presence.compose,
    state: composeState,
    statusLabel: reviewChanges
      ? "已退回修改"
      : displayState.status === "compose_failed"
        ? "合成失败"
        : displayState.status === "stale"
          ? "需重做"
          : composeRunning || displayState.status === "composing"
            ? "合成中"
            : p.artifact
              ? `成片 v${p.artifact.version}`
              : presence.compose
                ? "等待出片"
                : "未开始",
    statusTone: reviewChanges || composeFailed
      ? "attention"
      : composeDone
        ? "done"
        : composeRunning || displayState.status === "composing"
          ? "live"
          : "",
    summary: reviewChanges
      ? p.review?.note || "医学审核退回修改，请处理后重新出片"
      : displayState.status === "compose_failed"
        ? p.error || "成片合成失败，需处理"
        : displayState.status === "stale"
          ? "内容已更新，成片需重新生成"
          : composeRunning || displayState.status === "composing"
            ? "正在合成成片…"
            : p.artifact
              ? `成片 v${p.artifact.version} · ${filmDur ? `${filmDur} 秒` : "时长待定"} · ${reviewLabel}`
              : presence.compose
                ? `${videos}/${total || 0} 段有声片段就绪 · 等待一键出片`
                : "等待生成有声片段",
  };

  return {
    preparation,
    strategy,
    script,
    storyboard,
    images: imagesModel,
    videos: videosModel,
    compose,
  };
}

export function defaultExpandedStep(
  p: Project,
  running: boolean,
  models?: Record<WorkflowStepKey, WorkflowStepModel>,
): WorkflowStepKey {
  const resolved = models ?? buildWorkflowStepModels(p, running);
  const present = WORKFLOW_STEPS.filter((step) => resolved[step.key].present);
  if (!present.length) return "preparation";
  const attention = present.find((step) => resolved[step.key].state === "attention");
  if (attention) return attention.key;
  const inProgress = present.find((step) => resolved[step.key].state === "in_progress");
  if (inProgress) return inProgress.key;
  return present[present.length - 1].key;
}

export function defaultCollapsedSteps(
  p: Project,
  running: boolean,
  models?: Record<WorkflowStepKey, WorkflowStepModel>,
): WorkflowStepCollapseMap {
  const resolved = models ?? buildWorkflowStepModels(p, running);
  const expanded = defaultExpandedStep(p, running, resolved);
  const collapsed = createCollapsedMap(false);
  WORKFLOW_STEPS.forEach((step) => {
    const model = resolved[step.key];
    if (model.present && model.state === "done" && step.key !== expanded) {
      collapsed[step.key] = true;
    }
  });
  return collapsed;
}
