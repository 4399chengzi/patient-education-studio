import { Fragment, forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Dispatch, FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode, SetStateAction, SyntheticEvent } from "react";
import { BookOpen, ChevronDown, ChevronRight, ExternalLink, History, List, Settings as SettingsIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Icon } from "@/icons";
import { MediaConfirmDialog } from "@/media-confirm";
import { approvedVersions, isCurrentApproved } from "@shared/approved-version";
import type { ApprovedVersionInfo } from "@shared/approved-version";
import { getWorkflowDisplayState } from "@shared/workflow-display-state";
import { cleanTitleText, getConversationDisplayTitle, shortenTitle } from "@shared/project-title";
import { ApprovedGuard, type ApprovedGuardRequest } from "@/pages/Home/ApprovedGuard";
import { LuluCharacter } from "@/pages/Home/LuluHero";
import {
  LULU_ACTION_META,
  resolveLuluAction,
  type LuluActionKey,
} from "@/lib/lulu-state";
import { AppearanceSwitch } from "@/pages/Home/AppearanceSwitch";
import { applyAppearance, readAppearance, writeAppearance } from "@/pages/Home/appearance";
import type { AppearanceMode } from "@/pages/Home/appearance";
import type { MediaRequest, MediaRequestKind } from "@/media-confirm";
import { ContentSkeleton, RealProgress } from "@/motion";
import { countChangedFields, dirtyErrorMessage, type DirtyGuardEntry } from "@/dirty-form";
import { DirtyConfirmDialog, Modal } from "@/pages/Home/Modal";
import { preparationApi } from "@/preparation/api";
import { PrecheckDrawer } from "@/precheck/PrecheckDrawer";
import { PrecheckIgnoreDialog } from "@/precheck/PrecheckIgnoreDialog";
import { useWorkflowPrecheck } from "@/precheck/useWorkflowPrecheck";
import { PreparationWorkspace } from "@/preparation/PreparationWorkspace";
import { preparationReferenceDisplayStatus, selectedQuestions } from "@shared/preparation";
import type { PreparationReference, PreparationState } from "@shared/preparation";
import {
  REFERENCE_SOURCE_TYPE_LABELS,
  REFERENCE_VERIFICATION_STATUS_LABELS,
  isReferenceSourceType,
  isReferenceVerificationStatus,
} from "@shared/reference-governance";
import {
  pendingRiskCount,
  validEvidenceCount,
  workbenchModuleStatuses,
  type WorkbenchProfilePanelData,
} from "@/preparation/workbench-model";
import {
  applyFindingToText,
  locatePrecheckAnchor,
  type PrecheckWorkspaceHandle,
} from "@/precheck/workspace";
import { WorkflowStepCard } from "@/workflow-step-card";
import { StrategyComparison, type StrategyDetailKind } from "@/workflow-panels/StrategyComparison";
import { StrategyDetailDialog, type StrategyDetailRequest } from "@/workflow-panels/StrategyDetailDialog";
import { StrategyDrawer, type StrategyDrawerRequest } from "@/workflow-panels/StrategyDrawer";
import { ScriptReader } from "@/workflow-panels/ScriptReader";
import { StoryboardDirectorBoard, type StoryboardPromptField } from "@/workflow-panels/StoryboardDirectorBoard";
import { StoryboardGuideDrawer } from "@/workflow-panels/StoryboardGuideDrawer";
import { CharacterReferenceBanner, CharacterReferenceDialog, Step04ImageGallery } from "@/workflow-panels/Step04ImageGallery";
import { Step05VideoCinema } from "@/workflow-panels/Step05VideoCinema";
import { Step06Cinema } from "@/workflow-panels/Step06Cinema";
import { ReviewTodoBar } from "@/review-annotations/ReviewTodoBar";
import { CreatorAnnotationDrawer } from "@/review-annotations/CreatorAnnotationDrawer";
import {
  annotationShotKey,
  annotationTargetStep,
} from "@/review-annotations/timeline";
import type { ReviewAnnotation } from "@shared/review-annotations";
import { ClipVersionDialog } from "@/clip-versions/ClipVersionDialog";
import type { ClipVersionKind } from "@shared/clip-versions";
import {
  WORKFLOW_STEPS,
  buildWorkflowStepModels,
  createCollapsedMap,
  defaultCollapsedSteps,
  defaultExpandedStep,
  scriptDuration,
  type WorkflowStepKey,
  type WorkflowStepModel,
  type WorkflowStepCollapseMap,
} from "@/workflow-steps";
import { requestJson, uploadFiles } from "@/lib/http";
import { useVoiceInput } from "@/lib/voice-input";
import { predictChatSuggestion, type ChatPrediction } from "@/lib/chat-prediction";
import { buildChatEntries, formatMediaDuration, fullTimeLabel, timeSeparatorLabel } from "@/lib/chat-groups";
import type {
  ArtifactTarget,
  ChatMessage,
  ChatMessageAttachment,
  ChatMode,
  Clip,
  MessageAsset,
  NewConversationForm,
  Notify,
  Perform,
  Project,
  ProjectEvent,
  ProjectSource,
  ProjectSummary,
  WorkshopSettings,
} from "@/types/workshop";
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';
import { Image } from '@client/src/components/ui/image';
import { Tooltip, TooltipContent, TooltipTrigger } from '@client/src/components/ui/tooltip';

const stamp = (at?: string): string => {
  const parsed = new Date(at ?? "");
  if (Number.isNaN(parsed.getTime())) return "时间未记录";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
};

// 把 Agent 的完成播报归类到对应步骤
const NOTICE_RULES: Array<[string, RegExp]> = [
  ["compose", /成片|合成/],
  ["videos", /视频片段|片段已生成|生成视频|有声视频/],
  ["images", /参考图|分镜图|生图/],
  ["script", /剧本/],
  ["storyboard", /分镜/],
  ["strategy", /策略/],
];
function classifyNotice(text: unknown): string | null {
  const value = String(text || "");
  for (const [key, re] of NOTICE_RULES) if (re.test(value)) return key;
  return null;
}

/** 录音时长展示：mm:ss，最长 60 秒。 */
function recordingClock(total: number): string {
  const safe = Math.max(0, Math.min(3599, Math.floor(total)));
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}
const phaseText: Record<string, string> = {
  brief: "正在整理需求",
  strategy: "正在梳理教育重点",
  story: "正在构思患者故事",
  script: "正在撰写对白与镜头",
  storyboard: "正在准备制作方案",
  images: "正在生成画面",
  videos: "正在生成有声片段",
  compose: "正在合成成片",
  review: "成片已就绪",
};

export const luluActions = LULU_ACTION_META;
export function luluAction(p: Project | null, configured: boolean): LuluActionKey {
  return resolveLuluAction({
    configured,
    project: p,
    nav: "projects",
    blankChat: !(p?.messages?.length),
  });
}

async function request<T = unknown>(
  url: string,
  data?: unknown,
  options: { signal?: AbortSignal } = {},
): Promise<T> {
  return requestJson<T>(url, { method: "POST", data, signal: options.signal });
}

interface PipelineStep {
  key: string;
  label: string;
  icon: string;
  done: boolean;
  meta: string;
  open?: ArtifactTarget;
  active?: boolean;
  stateLabel?: string;
  tone?: "done" | "live" | "warn" | "idle";
}

function pipelineSteps(p: Project, running: boolean): PipelineStep[] {
  const clips: Clip[] = Array.isArray(p.clips) ? p.clips : [];
  const total = clips.length;
  const images = clips.filter((c) => c.image).length;
  const videos = clips.filter((c) => c.state === "done").length;
  const display = getWorkflowDisplayState({
    ...p,
    composing: running && (p.phase === "compose" || p.taskKind === "compose"),
    composeFailed: p.status === "failed" && p.phase === "compose",
    hasClips: total > 0,
    videosReady: total > 0 && videos === total,
  });
  const artifactVersion = display.artifactVersion;
  const contentVersion = display.contentVersion;
  const composeStep: Pick<PipelineStep, "done" | "active" | "meta" | "stateLabel" | "tone"> = (() => {
    switch (display.status) {
      case "composing":
        return { done: false, active: true, meta: contentVersion ? `正在合成 v${contentVersion}` : "正在合成", stateLabel: "合成中", tone: "live" };
      case "compose_failed":
        return { done: false, active: false, meta: contentVersion ? `v${contentVersion} 合成失败` : "成片合成失败", stateLabel: "失败", tone: "warn" };
      case "approved":
        return { done: true, active: false, meta: `成片 v${artifactVersion ?? contentVersion} · 已通过审核`, stateLabel: "已通过", tone: "done" };
      case "in_review":
        return { done: true, active: false, meta: `成片 v${artifactVersion ?? contentVersion} · 审核中`, stateLabel: "审核中", tone: "live" };
      case "changes":
        return { done: true, active: false, meta: `成片 v${artifactVersion ?? contentVersion} · 已退回修改`, stateLabel: "已退回", tone: "warn" };
      case "ready_to_submit":
        return { done: true, active: false, meta: `成片 v${artifactVersion ?? contentVersion} · 待提交审核`, stateLabel: "待提交", tone: "done" };
      case "stale":
        return { done: false, active: false, meta: `成片 v${artifactVersion ?? "—"} 已过期（当前 v${contentVersion ?? "—"}）`, stateLabel: "需重做", tone: "warn" };
      case "draft_with_history": {
        const latest = display.approvedVersions[0];
        return { done: false, active: false, meta: latest ? `历史获批 v${latest.version} · 待重新出片` : "待重新出片", stateLabel: "待出片", tone: "idle" };
      }
      default:
        return { done: false, active: false, meta: "等待视频", stateLabel: "待运行", tone: "idle" };
    }
  })();
  const prepConfirmed = Boolean(p.preparation?.demand?.confirmed);
  const prepStep: PipelineStep[] = p.preparation
    ? [{
        key: "preparation",
        label: "创作准备",
        icon: "spark",
        done: prepConfirmed,
        active: !prepConfirmed && running,
        meta: prepConfirmed
          ? `核心信息 ${p.preparation.coreInfo?.coreMessages?.length || 0} 条 · 患者问题 ${(p.preparation.questions || []).filter((item) => item.selected).length} 个`
          : `待确认 · ${(p.preparation.references || []).length} 份参考资料`,
        stateLabel: prepConfirmed ? "已确认" : "待确认",
        tone: prepConfirmed ? "done" : "idle",
      }]
    : [];
  const steps: PipelineStep[] = [
    ...prepStep,
    {
      key: "strategy",
      label: "患教策略",
      icon: "file",
      done: Boolean(p.raw.strategy),
      meta: p.raw.strategy ? "原文已保存" : "等待运行",
      open: { tab: "content", rawTab: "strategy", title: "患教策略原文" },
    },
    {
      key: "script",
      label: "科普剧本",
      icon: "chat",
      done: Boolean(p.scriptPlan),
      meta: p.scriptPlan ? `${p.scriptPlan.style || p.style || "写实短剧"} · ${(p.scriptPlan.scenes ?? []).length} 场` : "等待策略",
      open: { tab: "content", rawTab: "script", title: "科普剧本原文" },
    },
    {
      key: "storyboard",
      label: "脚本分镜",
      icon: "edit",
      done: p.clips.length > 0,
      meta: p.clips.length ? `${p.clips.length} 个分镜` : "等待剧本",
      open: { tab: "clips", title: "分镜与片段 " },
    },
    {
      key: "images",
      label: "分镜生图",
      icon: "image",
      done: total > 0 && images === total,
      meta: total ? `${images}/${total} 张` : "等待脚本",
      open: { tab: "clips", title: "分镜与片段 " },
    },
    {
      key: "videos",
      label: "有声视频",
      icon: "play",
      done: total > 0 && videos === total,
      meta: total ? `${videos}/${total} 段` : "等待图片",
      open: { tab: "clips", title: "分镜与片段 " },
    },
    {
      key: "compose",
      label: "合成成片",
      icon: "film",
      ...composeStep,
      open: { tab: "edit", title: "剪辑成片" },
    },
  ];
  const current = steps.find((s) => !s.done)?.key;
  return steps.map((s) => ({
    ...s,
    active: s.active ?? (Boolean(running) && s.key === current),
  }));
}

/** 面板日志与当前有效版本对齐：忽略引用未来版本（已被回退/作废）的孤儿事件与未开始的尾部合成记录。 */
function consistentProfileEvents(p: Project): ProjectEvent[] {
  const currentVersion = Number(p.contentVersion);
  const checkVersion = Number.isFinite(currentVersion) && currentVersion > 0;
  const events = (p.events || []).filter((event) => {
    if (!checkVersion) return true;
    const refs: string[] = String(event.message || "").match(/v(\d+)/gu) || [];
    return refs.every((ref) => Number(ref.slice(1)) <= currentVersion);
  });
  const runningCompose =
    p.status === "running" && (p.phase === "compose" || p.taskKind === "compose");
  const last = events[events.length - 1];
  if (!runningCompose && last && String(last.message || "").trim() === "开始合成成片") {
    return events.slice(0, -1);
  }
  return events;
}

const isWorkflowStepKey = (value: unknown): value is WorkflowStepKey =>
  typeof value === "string" && WORKFLOW_STEPS.some((step) => step.key === value);

export interface ProfileProgress {
  done: number;
  total: number;
  active: boolean;
}

/** Header 噜噜按钮的进度徽标：与右侧面板的 6 步进度使用同一份派生。 */
export function profileProgress(p: Project | null): ProfileProgress {
  if (!p || !Array.isArray(p.clips)) return { done: 0, total: 6, active: false };
  const steps = pipelineSteps(p, p.status === "running");
  return {
    done: steps.filter((step) => step.done).length,
    total: steps.length || 6,
    active: steps.some((step) => step.active),
  };
}

const A2A_STAGE_KEYS = ["strategy", "script", "storyboard", "images", "videos", "compose"] as const;
type A2AStageKey = (typeof A2A_STAGE_KEYS)[number];

interface A2AStage {
  key: A2AStageKey;
  short: string;
  title: string;
  duty: string;
  hints: [string, string, string];
}

const a2aStages: A2AStage[] = [
  {
    key: "strategy",
    short: "策略",
    title: "梳理患教策略",
    duty: "提炼患者需求、核心信息与医学重点，确定患教切入角度。",
    hints: [
      "对齐产品信息与目标患者…",
      "提炼最值得讲清的核心信息点…",
      "为三套策略匹配证据与边界…",
    ],
  },
  {
    key: "script",
    short: "剧本",
    title: "撰写科普剧本",
    duty: "把策略转译为口语化、可拍摄的科普叙事与分场对白。",
    hints: [
      "安排 60 秒节奏与分场时长…",
      "把医学结论改写成日常对话…",
      "检查口播字数与开场钩子…",
    ],
  },
  {
    key: "storyboard",
    short: "分镜",
    title: "拆解分镜脚本",
    duty: "拆解镜头画面、对白节奏与运镜提示，准备进入生图。",
    hints: [
      "锁定冷暖光影与角色服装…",
      "将文字卡片转为无字抽象图标…",
      "编写 0-3s / 3-7s / 7-10s 运镜…",
    ],
  },
  {
    key: "images",
    short: "生图",
    title: "绘制分镜参考图",
    duty: "按分镜描述并行生成参考图，并保持角色与画风一致。",
    hints: [
      "保持角色外观与服装连续…",
      "按分镜描述并行出图…",
      "检查画面构图与无字要求…",
    ],
  },
  {
    key: "videos",
    short: "视频",
    title: "生成有声片段",
    duty: "把参考图与分镜提示词转为有声动态片段。",
    hints: [
      "为每个镜头生成动态运镜…",
      "匹配对白节奏与口型动作…",
      "检查片段时长与画面衔接…",
    ],
  },
  {
    key: "compose",
    short: "剪辑",
    title: "自动剪辑成片",
    duty: "对齐分镜顺序、拼接片段并输出可审核成片。",
    hints: [
      "对齐全部镜头与时间线…",
      "拼接片段并检查转场衔接…",
      "输出成片并准备医学审核…",
    ],
  },
];

const isA2AStageKey = (value: unknown): value is A2AStageKey =>
  typeof value === "string" && (A2A_STAGE_KEYS as readonly string[]).includes(value);

const a2aStageOf = (key: A2AStageKey): A2AStage =>
  a2aStages[A2A_STAGE_KEYS.indexOf(key)] || a2aStages[0];

const a2aAutoRunStage = (p: Project): A2AStageKey | null => {
  const run = p.autoRun;
  if (!run || run.status !== "running") return null;
  const step: unknown = Reflect.get(run, "step");
  return isA2AStageKey(step) ? step : null;
};

const a2aActiveStageKey = (p: Project): A2AStageKey => {
  const autoStep = a2aAutoRunStage(p);
  if (autoStep) return autoStep;
  if (p.phase === "story") return "script";
  if (isA2AStageKey(p.phase)) return p.phase;
  const clips = Array.isArray(p.clips) ? p.clips : [];
  const generating = clips.some((clip) => clip.state === "generating" || clip.state === "submitting");
  if (generating) {
    return clips.some((clip) => !clip.image) ? "images" : "videos";
  }
  if (!p.strategyPlan) return "strategy";
  if (!p.scriptPlan) return "script";
  if (!clips.length) return "storyboard";
  if (clips.some((clip) => !clip.image)) return "images";
  if (clips.some((clip) => !clip.video)) return "videos";
  return "compose";
};

const a2aBatchLabel = (stage: A2AStageKey, clips: Clip[]): string | null => {
  if (!clips.length) return null;
  const total = clips.length;
  if (stage === "images") {
    const doneImages = clips.filter((clip) => Boolean(clip.image)).length;
    return `已完成 ${doneImages} / ${total} 镜`;
  }
  if (stage === "videos") {
    const doneVideos = clips.filter((clip) => Boolean(clip.video)).length;
    return `已完成 ${doneVideos} / ${total} 镜`;
  }
  if (stage === "compose") return `${total} / ${total} 镜已对齐`;
  return null;
};

function A2AStageIcon({ stage }: { stage: A2AStageKey }) {
  if (stage === "strategy") {
    return (
      <svg className="a2a-icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="8" className="a2a-svg-ring" />
        <path d="M12 6.4l1.45 4.15L17.6 12l-4.15 1.45L12 17.6l-1.45-4.15L6.4 12l4.15-1.45Z" className="a2a-svg-star" />
      </svg>
    );
  }
  if (stage === "script") {
    return (
      <svg className="a2a-icon" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="5.5" y="4.5" width="13" height="15" rx="2" />
        <path d="M8.5 9h7" />
        <path d="M8.5 12h4.5" className="a2a-svg-write" />
        <path d="M8.5 15h6" opacity="0.45" />
      </svg>
    );
  }
  if (stage === "storyboard") {
    return (
      <svg className="a2a-icon" viewBox="0 0 24 24" aria-hidden="true">
        <g className="a2a-svg-frame">
          <path d="M4.5 8V5.5H7" />
          <path d="M17 5.5h2.5V8" />
          <path d="M19.5 16v2.5H17" />
          <path d="M7 18.5H4.5V16" />
        </g>
        <circle cx="12" cy="12" r="2.2" className="a2a-svg-focus" />
      </svg>
    );
  }
  if (stage === "images") {
    return (
      <svg className="a2a-icon" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="5.5" width="16" height="13" rx="2" />
        <path d="M6.5 15.5l3.2-3.2 2.6 2.4 2.3-2.8 3.1 3.6" />
        <circle cx="8.5" cy="9.2" r="1.1" />
        <path d="M5.5 7.5l12.5 9" className="a2a-svg-sweep" />
      </svg>
    );
  }
  if (stage === "videos") {
    return (
      <svg className="a2a-icon" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="6" width="16" height="12" rx="2" />
        <line x1="9" y1="10" x2="9" y2="14" className="a2a-svg-wave a2a-wave-1" />
        <line x1="12" y1="8.5" x2="12" y2="15.5" className="a2a-svg-wave a2a-wave-2" />
        <line x1="15" y1="10.5" x2="15" y2="13.5" className="a2a-svg-wave a2a-wave-3" />
      </svg>
    );
  }
  return (
    <svg className="a2a-icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="8" width="4.5" height="5" rx="1" />
      <rect x="9.5" y="6.5" width="5" height="8" rx="1" />
      <rect x="15.5" y="9" width="4.5" height="4" rx="1" />
      <line x1="6" y1="5" x2="6" y2="19" className="a2a-svg-cursor" />
    </svg>
  );
}

interface A2AWorkflowTheatreProps {
  p: Project;
}

function A2AWorkflowTheatre({ p }: A2AWorkflowTheatreProps) {
  const clips = Array.isArray(p.clips) ? p.clips : [];
  const activeKey = a2aActiveStageKey(p);
  const activeStage = a2aStageOf(activeKey);
  const activeIndex = A2A_STAGE_KEYS.indexOf(activeKey);
  const finished = p.phase === "review" || Boolean(p.artifact);
  const doneCount = finished ? A2A_STAGE_KEYS.length : activeIndex;
  const batchLabel = a2aBatchLabel(activeKey, clips);
  const [elapsed, setElapsed] = useState(0);
  const [hintIndex, setHintIndex] = useState(0);
  const [hoveredKey, setHoveredKey] = useState<A2AStageKey | null>(null);
  const [pinnedKey, setPinnedKey] = useState<A2AStageKey | null>(null);

  useEffect(() => {
    setElapsed(0);
    if (finished) return;
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [activeKey, finished]);

  useEffect(() => {
    setHintIndex(0);
    if (finished) return;
    const timer = window.setInterval(() => setHintIndex((value) => (value + 1) % 3), 3000);
    return () => window.clearInterval(timer);
  }, [activeKey, finished]);

  useEffect(() => {
    setHoveredKey(null);
    setPinnedKey(null);
  }, [activeKey]);

  const inspectedKey = hoveredKey ?? pinnedKey;
  const footerStage = inspectedKey ? a2aStageOf(inspectedKey) : activeStage;
  const hint = activeStage.hints[hintIndex] || activeStage.hints[0];
  const elapsedLabel = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;

  return (
    <section className={`a2a-theatre ${finished ? "is-finished" : "is-live"}`} aria-label="A2A 智能体协作过程">
      <span className="a2a-shimmer-top" aria-hidden="true" />
      <div className="a2a-main">
        <span className={`a2a-badge a2a-badge-${activeKey}`} aria-hidden="true">
          <A2AStageIcon stage={activeKey} />
        </span>
        <div className="a2a-copy">
          <div className="a2a-title-row">
            <h2 className="a2a-title">{activeStage.title}</h2>
            {batchLabel && <span className="a2a-batch">{batchLabel}</span>}
          </div>
          <p className="a2a-hint" key={`${activeKey}-${hintIndex}`} title={hint}>{hint}</p>
        </div>
        <div className="a2a-status">
          <span className="a2a-dots" aria-hidden="true"><i /><i /><i /></span>
          <span className="a2a-timer" aria-label={`当前阶段耗时 ${elapsedLabel}`}>{elapsedLabel}</span>
        </div>
      </div>
      <div className="a2a-segments" role="group" aria-label="制作阶段进度">
        {a2aStages.map((stage, index) => {
          const state = finished || index < activeIndex ? "done" : index === activeIndex ? "active" : "queued";
          const stateLabel = state === "done" ? "已完成" : state === "active" ? "执行中" : "未开始";
          const inspected = pinnedKey === stage.key;
          return (
            <button
              type="button"
              className={`a2a-segment ${state}${inspected ? " is-inspected" : ""}`}
              key={stage.key}
              data-state={state}
              aria-label={`${stage.short}，${stateLabel}，${stage.duty}`}
              aria-pressed={inspected}
              onMouseEnter={() => setHoveredKey(stage.key)}
              onMouseLeave={() => setHoveredKey((current) => (current === stage.key ? null : current))}
              onFocus={() => setHoveredKey(stage.key)}
              onBlur={() => setHoveredKey((current) => (current === stage.key ? null : current))}
              onClick={() => setPinnedKey((current) => (current === stage.key ? null : stage.key))}
            >
              <span className="a2a-segment-track" aria-hidden="true" />
              <span className="a2a-segment-label">{stage.short}</span>
            </button>
          );
        })}
      </div>
      <div className="a2a-foot">
        <span className="a2a-foot-left">
          <i className="a2a-foot-dot" aria-hidden="true" />
          <span className="a2a-foot-duty" title={footerStage.duty}>{footerStage.duty}</span>
        </span>
        <span className="a2a-foot-count">{doneCount} / 6 步已交付</span>
      </div>
    </section>
  );
}

interface ComposerProps {
  value: string;
  setValue: Dispatch<SetStateAction<string>>;
  onSend: (event: FormEvent<HTMLFormElement>) => void;
  busy?: boolean;
  running?: boolean;
  configured?: boolean;
  onPause?: () => void;
  home?: boolean;
  style?: string;
  setStyle?: Dispatch<SetStateAction<string>>;
  ratio?: string;
  setRatio?: Dispatch<SetStateAction<string>>;
  onContext?: () => void;
  files?: File[];
  setFiles?: Dispatch<SetStateAction<File[]>>;
  /** 会话/新建切换标识：变化时自动停止录音并清空计时。 */
  resetKey?: string;
}

function Composer({
  value,
  setValue,
  onSend,
  busy = false,
  running = false,
  configured,
  onPause,
  home = false,
  style,
  setStyle,
  ratio,
  setRatio,
  onContext,
  files = [],
  setFiles,
  resetKey,
}: ComposerProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [voiceError, setVoiceError] = useState<string>("");
  const voice = useVoiceInput({
    onText: (text: string) => {
      setVoiceError("");
      setValue((current: string) => (current ? `${current} ${text}` : text));
    },
    onError: (message: string) => setVoiceError(message),
  });
  useEffect(() => {
    setVoiceError("");
    voice.cancel();
  }, [resetKey, voice.cancel]);
  const toggleVoice = (): void => {
    setVoiceError("");
    voice.toggle();
  };
  const send = () => input.current.form.requestSubmit();
  return (
    <form className="composer" onSubmit={onSend}>
      <label
        htmlFor={home ? "new-conversation-input" : "conversation-input"}
        className="sr-only"
      >
        {home ? "视频创作需求" : "发送给总控的消息"}
      </label>
      {home && files.length > 0 && (
        <div className="composer-attachments" aria-label="已添加的资料">
          {files.map((file, index) => (
            <span key={`${file.name}-${file.size}-${index}`}>
              <span className="composer-attachment-icon"><Icon name="file" size={15} /></span>
              <span className="composer-attachment-copy">
                <b>{file.name}</b>
                <small>{file.size > 1024 * 1024 ? `${(file.size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.ceil(file.size / 1024))} KB`} · 已添加</small>
              </span>
              <button type="button" onClick={() => setFiles?.((current) => current.filter((_, itemIndex) => itemIndex !== index))} aria-label={`移除 ${file.name}`}>
                <Icon name="close" size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      {home && (
        <input
          ref={fileInput}
          type="file"
          hidden
          multiple
          accept=".zip,.pdf,.doc,.docx,.md,.txt,.csv,.json,.png,.jpg,.jpeg,.webp,.mp4,.mov,.mp3,.wav,.m4a,.aac"
          onChange={(event) => {
            setFiles?.((current) => [...current, ...Array.from(event.target.files || [])].slice(0, 20));
            event.target.value = "";
          }}
        />
      )}
      <div className="composer-row">
        <button
          type="button"
          className="composer-plus"
          aria-label={home ? "上传本地资料" : "查看创作资料"}
          title={home ? "上传本地资料" : "查看创作资料"}
          onClick={() => home ? fileInput.current?.click() : onContext && onContext()}
        >
          <Icon name="plus" size={20} />
        </button>
        <textarea
          ref={input}
          id={home ? "new-conversation-input" : "conversation-input"}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={12000}
          rows={1}
          placeholder={
            home
              ? "描述你想做的患教视频"
              : running
                ? "制作进行中，可以先写下一条想法"
                : "发消息给患教工坊"
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!busy && !running && value.trim()) send();
            }
          }}
        />
        {running ? (
          <button
            type="button"
            className="composer-stop"
            onClick={onPause}
            disabled={busy}
          >
            停止
          </button>
        ) : !value.trim() || voice.state !== "idle" ? (
          <button
            type="button"
            className={`composer-mic composer-voice-action ${voice.state === "recording" ? "live" : ""}`}
            onClick={toggleVoice}
            disabled={!voice.supported || busy || voice.state === "transcribing"}
            aria-label={voice.state === "recording" ? "停止语音输入" : "语音输入"}
            aria-pressed={voice.state === "recording"}
            aria-busy={voice.state === "transcribing"}
            title={
              !voice.supported
                ? "当前浏览器不支持录音，无法使用语音输入"
                : voice.state === "recording"
                  ? "正在录音…再点一下停止并识别"
                  : voice.state === "transcribing"
                    ? "正在识别语音…"
                    : "语音输入：点一下开始录音，再点一下结束"
            }
          >
            <Icon name="mic" size={19} />
          </button>
        ) : (
          <button
            className="composer-send"
            disabled={busy || !value.trim()}
            aria-label={busy ? "正在提交" : !configured ? "保存需求" : "发送"}
            title={!configured ? "保存到本地；连接总控后可执行" : "发送"}
          >
            {busy ? (
              <span className="composer-dot" />
            ) : (
              <Icon name="arrowUp" size={19} />
            )}
          </button>
        )}
      </div>
      {voiceError && <p className="main-chat-error" role="alert">{voiceError}</p>}
    </form>
  );
}

export interface ConversationHomeProps {
  settings: WorkshopSettings;
  projects: ProjectSummary[];
  chatMode?: ChatMode;
  /** 外层新建/切换会话时递增的标识，用于停止旧录音。 */
  resetKey?: string | number;
  onCreate: (form: NewConversationForm) => Promise<void>;
  onOpen: (id: string) => void;
  onSettings: () => void;
}

export function ConversationHome({ settings, projects, chatMode = "main", resetKey, onCreate, onOpen, onSettings }: ConversationHomeProps) {
  const [text, setText] = useState<string>("");
  const [style, setStyle] = useState<string>("写实短剧");
  const [ratio, setRatio] = useState<string>("16:9");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const recentProject = projects.find((item) => !item.archived) || null;
  const starters: Array<[string, string]> = [
    ["从一个问题开始", "先帮我确认疾病主题、受众和想讲清楚的一件事，再构思一条约 60 秒的患教短剧。"],
    ["把资料讲成故事", "我想把这份资料里的教育重点变成卡通故事，先帮我梳理需要提供哪些资料。"],
    ["已有想法，一起完善", "我有一个患者故事的想法，想和你一起完善对白和镜头，再制作成视频。"],
  ];
  return (
    <section className="empty-chat" aria-label="开始创作">
      <div className="empty-inner">
        <p className="empty-kicker">
          {chatMode === "side" ? "工作流 · 患教成片制作" : chatMode === "aside" ? "旁聊 · 独立对话" : "主聊天 · 患教项目主线"}
        </p>
        <h1>{chatMode === "side" ? "先做 STEP 00 创作准备，再生成患教成片" : chatMode === "aside" ? "想从什么话题开始聊？" : "今天想做哪条患教视频？"}</h1>
        <p className="empty-sub">
          {chatMode === "side"
            ? "输入创作需求或上传资料后，先完成 STEP 00 创作准备：核心信息点、GEO 患者问题、参考资料、合规预审与需求确认；确认后才会调用患教策略智能体，并进入原有六步制作流程。"
            : chatMode === "aside"
              ? "旁聊是独立的普通对话，可以聊天、整理内容、生成图片或视频，不会启动患教成片工作流。"
            : "说清主题、患者和要讲的重点。总控会依次调用策略、剧情与脚本智能体，再生成分镜、参考图和有声视频。"}
        </p>
        <Composer
          home
          value={text}
          setValue={setText}
          style={style}
          setStyle={setStyle}
          ratio={ratio}
          setRatio={setRatio}
          files={files}
          setFiles={setFiles}
          resetKey={`${chatMode}:${String(resetKey ?? "")}`}
          busy={busy}
          configured={settings.deepseek.configured}
          onSend={async (e) => {
            e.preventDefault();
            if (busy || !text.trim()) return;
            setBusy(true);
            setError("");
            try {
              await onCreate({
                title: shortenTitle(cleanTitleText(text)) || text.trim().slice(0, 24),
                brief: text.trim(),
                materials: "",
                style,
                ratio,
                chatMode,
                files,
              });
            } catch (err) {
              setError(err.message);
            } finally {
              setBusy(false);
            }
          }}
        />
        {error && (
          <p className="chat-error" role="alert">
            {error}
          </p>
        )}
        {!settings.deepseek.configured && (
          <div className="empty-hint">
            <span />
            连接总控后即可开始制作
            <button onClick={onSettings}>连接服务 ↗</button>
          </div>
        )}
        {recentProject && (
          <button
            className="empty-recent"
            onClick={() => onOpen(recentProject.id)}
            title={getConversationDisplayTitle(recentProject)}
          >
            继续最近：{getConversationDisplayTitle(recentProject)}
            <Icon name="chevron" size={14} />
          </button>
        )}
      </div>
    </section>
  );
}

const messageKey = (message: ChatMessage, index: number): string =>
  message.clientMessageId
    ? `client-${message.role}-${message.clientMessageId}`
    : `${message.at || index}-${index}`;

interface ChatScrollAnchor {
  key: string;
  offset: number;
  atBottom: boolean;
}

const readScrollAnchor = (box: HTMLDivElement): ChatScrollAnchor => {
  const boxTop = box.getBoundingClientRect().top;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
  if (atBottom) return { key: "", offset: 0, atBottom: true };
  const items = Array.from(box.querySelectorAll<HTMLElement>("[data-message-key]"));
  const first = items.find((item: HTMLElement) => item.getBoundingClientRect().bottom > boxTop + 4);
  return first
    ? { key: first.dataset.messageKey || "", offset: first.getBoundingClientRect().top - boxTop, atBottom: false }
    : { key: "", offset: 0, atBottom: false };
};
const PROFILE_DATE_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  month: "short",
  day: "numeric",
});

// 历史数据里 shot.dialogue 可能是 [{speaker,line}] 这类对象数组，
// 直接插进 JSX 会渲染成 [object Object]，这里统一压成可读文本。
interface DialogueTextItem {
  speaker?: unknown;
  role?: unknown;
  name?: unknown;
  line?: unknown;
  text?: unknown;
  content?: unknown;
  quote?: unknown;
}

function dialogueText(value: DialogueTextItem | string | Array<DialogueTextItem | string> | null | undefined): string {
  if (Array.isArray(value))
    return value
      .map((item) =>
        item && typeof item === "object"
          ? [item.speaker || item.role || item.name, item.line || item.text || item.content || item.quote]
              .filter(Boolean)
              .join("：")
          : String(item || ""))
      .filter(Boolean)
      .join("\n");
  if (value && typeof value === "object") return String(value.text || value.line || value.content || "");
  return String(value || "");
}

interface InlineMarkdownProps {
  children?: ReactNode;
}

function InlineMarkdown({ children }: InlineMarkdownProps): ReactNode {
  const source = String(children || "");
  const tokens = source.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/g);
  return tokens.map((token, index) => {
    if (/^\*\*[^*]+\*\*$/.test(token)) return <strong key={index}>{token.slice(2, -2)}</strong>;
    if (/^`[^`]+`$/.test(token)) return <code key={index}>{token.slice(1, -1)}</code>;
    const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (link) return <UniversalLink key={index} to={link[2]} target="_blank" rel="noreferrer">{link[1]}</UniversalLink>;
    return token;
  });
}

type HeadingTag = "h2" | "h3" | "h4";

interface MarkdownAnswerProps {
  text?: string;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/u, "")
    .replace(/\|$/u, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/u.test(line);
}

const MarkdownAnswer = memo(function MarkdownAnswer({ text }: MarkdownAnswerProps) {
  const lines = String(text || "").split("\n");
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let ordered = false;
  const flushList = () => {
    if (!list.length) return;
    const Tag: "ol" | "ul" = ordered ? "ol" : "ul";
    blocks.push(<Tag key={`list-${blocks.length}`}>{list.map((item, index) => <li key={index}><InlineMarkdown>{item}</InlineMarkdown></li>)}</Tag>);
    list = [];
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*```/.test(line)) {
      flushList();
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```/.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      blocks.push(<pre className="main-answer-pre" key={`pre-${blocks.length}`}><code>{codeLines.join("\n")}</code></pre>);
      continue;
    }
    if (/\|/.test(line) && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      flushList();
      const header = splitTableRow(line);
      const aligns = splitTableRow(lines[index + 1]).map((cell: string) => {
        if (cell.startsWith(":") && cell.endsWith(":")) return "center";
        if (cell.endsWith(":")) return "right";
        return "left";
      });
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].trim() && /\|/.test(lines[index])) {
        rows.push(splitTableRow(lines[index]));
        index += 1;
      }
      index -= 1;
      const tableMinWidth = Math.min(header.length * 116, 960);
      blocks.push(
        <div className="main-answer-table" key={`table-${blocks.length}`}>
          <table style={{ minWidth: `${tableMinWidth}px` }}>
            <thead>
              <tr>
                {header.map((cell: string, cellIndex: number) => (
                  <th key={cellIndex} style={{ textAlign: aligns[cellIndex] === "center" ? "center" : aligns[cellIndex] === "right" ? "right" : "left" }}><InlineMarkdown>{cell}</InlineMarkdown></th>
                ))}
              </tr>
            </thead>
            {rows.length > 0 && (
              <tbody>
                {rows.map((row: string[], rowIndex: number) => (
                  <tr key={rowIndex}>
                    {header.map((_: string, cellIndex: number) => (
                      <td key={cellIndex} style={{ textAlign: aligns[cellIndex] === "center" ? "center" : aligns[cellIndex] === "right" ? "right" : "left" }}><InlineMarkdown>{row[cellIndex] || ""}</InlineMarkdown></td>
                    ))}
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        </div>,
      );
      continue;
    }
    const item = line.match(/^\s*(?:(\d+)[.)]|[-•*])\s+(.+)$/);
    if (item) {
      const nextOrdered = Boolean(item[1]);
      if (list.length && ordered !== nextOrdered) flushList();
      ordered = nextOrdered;
      list.push(item[2]);
      continue;
    }
    flushList();
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      const Tag: HeadingTag = `h${heading[1].length + 1}` as HeadingTag;
      blocks.push(<Tag key={index}><InlineMarkdown>{heading[2]}</InlineMarkdown></Tag>);
      continue;
    }
    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      blocks.push(<blockquote key={index}><InlineMarkdown>{quote[1]}</InlineMarkdown></blockquote>);
      continue;
    }
    if (line.trim()) {
      blocks.push(<p key={index}><InlineMarkdown>{line}</InlineMarkdown></p>);
    } else if (blocks.length) {
      blocks.push(<span className="main-answer-space" key={index} aria-hidden="true" />);
    }
  }
  flushList();
  return blocks;
});

interface TypewriterAnswerProps {
  text?: string;
  animate?: boolean;
  onProgress?: () => void;
}

interface TypewriterState {
  before: string;
  last: string;
  count: number;
}

const TypewriterAnswer = memo(function TypewriterAnswer({ text, animate, onProgress }: TypewriterAnswerProps) {
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const characters = useMemo(() => Array.from(String(text || "")), [text]);
  const formatted = useMemo(
    () => /\*\*|^#{1,3}\s|^\s*(?:\d+[.)]|[-•])\s|`[^`]+`/m.test(String(text || "")),
    [text],
  );
  const [typed, setTyped] = useState<TypewriterState>(() => ({
    before: "",
    last: "",
    count: animate && !formatted ? 0 : characters.length,
  }));

  useEffect(() => {
    if (!animate || formatted) {
      setTyped({ before: "", last: "", count: characters.length });
      return undefined;
    }
    let count = 0;
    let tick = 0;
    let state: TypewriterState = { before: "", last: "", count: 0 };
    setTyped(state);
    const step = Math.max(1, Math.ceil(characters.length / 120));
    const timer = window.setInterval(() => {
      const next = Math.min(characters.length, count + step);
      if (next === count) {
        window.clearInterval(timer);
        return;
      }
      const chunk = characters.slice(count, next).join("");
      const combined = state.last + chunk;
      state = {
        before: state.before + combined.slice(0, -1),
        last: combined.slice(-1),
        count: next,
      };
      count = next;
      setTyped(state);
      tick += 1;
      if (tick % 4 === 0 || count >= characters.length) onProgressRef.current?.();
      if (count >= characters.length) window.clearInterval(timer);
    }, 16);
    return () => window.clearInterval(timer);
  }, [text, animate, formatted, characters.length]);

  if (!animate || formatted || typed.count >= characters.length) return <MarkdownAnswer text={text} />;
  return (
    <>
      {typed.before}
      {typed.last && <span key={typed.count} className="main-typed-character">{typed.last}</span>}
      {animate && typed.count < characters.length && <span className="main-typing-caret" aria-hidden="true" />}
    </>
  );
}, (previous, next) => previous.text === next.text && previous.animate === next.animate);

interface MoodCategory {
  key: string;
  icon: string;
  label: string;
  items: string[];
}

const MOOD_CATEGORIES: MoodCategory[] = [
  { key: "smile", icon: "😀", label: "笑脸和人物", items: ["😀","😃","😄","😁","😆","😅","🤣","😂","🙂","😊","😇","🥰","😍","🤩","😘","😗","☺️","😚","😋","😛","😜","🤪","🤨","🧐","🤓","😎","🥳","😏","😒","😞","😔","😟","😕","🙁","☹️","😣","😖","😫","😩","🥺","😢","😭","😤","😠","😡","🤬","🤯","😳","🥵","🥶","😱","😨","😰","😥","🤗","🤔","🫡","🤭","🫢","🤫","🤥","😶","😐","😑","😬","🙄","😯","😴"] },
  { key: "gesture", icon: "👋", label: "手势", items: ["👋","🤚","🖐️","✋","🖖","👌","🤌","🤏","✌️","🤞","🫰","🤟","🤘","🤙","👈","👉","👆","👇","☝️","👍","👎","✊","👊","🤛","🤜","👏","🙌","🫶","👐","🤲","🙏","✍️","💪"] },
  { key: "heart", icon: "❤️", label: "爱心", items: ["❤️","🧡","💛","💚","💙","💜","🖤","🤍","🤎","💔","❤️‍🔥","❤️‍🩹","❣️","💕","💞","💓","💗","💖","💘","💝","💟"] },
  { key: "animal", icon: "🐶", label: "动物", items: ["🐶","🐱","🐭","🐹","🐰","🦊","🐻","🐼","🐻‍❄️","🐨","🐯","🦁","🐮","🐷","🐸","🐵","🙈","🙉","🙊","🐔","🐧","🐦","🦄"] },
  { key: "food", icon: "🍕", label: "食物", items: ["🍎","🍊","🍋","🍉","🍇","🍓","🫐","🍒","🥭","🍍","🥑","🍔","🍟","🍕","🌭","🥪","🌮","🍜","🍣","🍰","🎂","🍫","☕"] },
  { key: "activity", icon: "⚽", label: "活动", items: ["⚽","🏀","🏈","⚾","🎾","🏐","🏓","🏸","🥊","🎯","🎮","🎲","🎸","🎹","🎤","🎧","🎬","🎨","🏆","🥇"] },
  { key: "travel", icon: "🚀", label: "旅行", items: ["🚗","🚕","🚌","🚎","🏎️","🚓","🚑","🚒","🚲","✈️","🚁","🚀","🛸","🚢","🗺️","🏖️","🏔️","🌋","🏕️","🏠"] },
  { key: "symbol", icon: "✨", label: "符号", items: ["✨","⭐","🌟","💫","⚡","🔥","💥","💯","✅","❌","❓","❗","💡","🎉","🎊","🎁","🔔","📌","📎","🔗","💬","👀"] },
];
const QUICK_MOODS: string[] = ["😀", "👋", "❤️", "🐶", "🍕", "⚽", "🚀", "✨"];
const MOOD_PICKER_WIDTH = 344;
const MOOD_PICKER_HEIGHT = 304;
const MOOD_VIEWPORT_GAP = 12;

interface MoodPickerPosition {
  left: number;
  top: number;
  width: number;
  placement: "above" | "below";
}

interface AnswerActionsProps {
  message: ChatMessage;
  messageId: string;
  onReply: () => void;
  onNotify?: (message: string) => void;
}

function AnswerActions({ message, messageId, onReply, onNotify }: AnswerActionsProps) {
  // v2：旧版 `workshop-reaction:<messageId>` 遗留的测试反馈（如 😗）不再回放。
  const reactionKey = `workshop-reaction:v2:${messageId}`;
  const legacyReactionKey = `workshop-reaction:${messageId}`;
  const [reaction, setReaction] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem(reactionKey) || "";
      return saved === "1" ? "👍" : saved;
    } catch { return ""; }
  });
  useEffect(() => {
    try { window.localStorage.removeItem(legacyReactionKey); } catch { /* 浏览器禁用本地存储时忽略 */ }
  }, [legacyReactionKey]);
  const [moodOpen, setMoodOpen] = useState<boolean>(false);
  const [moodCategory, setMoodCategory] = useState<string>("smile");
  const [pickerPos, setPickerPos] = useState<MoodPickerPosition | null>(null);
  const moodRef = useRef<HTMLDivElement>(null);
  const moodButtonRef = useRef<HTMLButtonElement>(null);
  const moodPickerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!moodOpen) {
      setPickerPos(null);
      return undefined;
    }
    const button = moodButtonRef.current;
    const content = button?.closest(".main-assistant-answer") as HTMLElement | null;
    if (!button || !content) return undefined;
    const place = () => {
      const buttonRect = button.getBoundingClientRect();
      const contentRect = content.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(MOOD_PICKER_WIDTH, vw - MOOD_VIEWPORT_GAP * 2);
      const height = moodPickerRef.current?.offsetHeight || MOOD_PICKER_HEIGHT;
      const spaceBelow = vh - contentRect.bottom - MOOD_VIEWPORT_GAP;
      const spaceAbove = contentRect.top - MOOD_VIEWPORT_GAP;
      const placement: "above" | "below" =
        spaceBelow >= height + 8 || spaceBelow >= spaceAbove ? "below" : "above";
      const rawTop = placement === "below" ? contentRect.bottom + 8 : contentRect.top - height - 8;
      const top = Math.min(
        Math.max(MOOD_VIEWPORT_GAP, rawTop),
        Math.max(MOOD_VIEWPORT_GAP, vh - height - MOOD_VIEWPORT_GAP),
      );
      const preferredRight = Math.max(buttonRect.right, contentRect.right);
      const right = Math.min(preferredRight, vw - MOOD_VIEWPORT_GAP);
      const left = Math.min(
        Math.max(MOOD_VIEWPORT_GAP, right - width),
        Math.max(MOOD_VIEWPORT_GAP, vw - width - MOOD_VIEWPORT_GAP),
      );
      setPickerPos({ left, top, width, placement });
    };
    place();
    window.addEventListener("resize", place);
    const scrollBox = button.closest(".main-assistant-scroll");
    const closeOnScroll = () => setMoodOpen(false);
    scrollBox?.addEventListener("scroll", closeOnScroll, { passive: true });
    return () => {
      window.removeEventListener("resize", place);
      scrollBox?.removeEventListener("scroll", closeOnScroll);
    };
  }, [moodOpen]);

  useEffect(() => {
    if (!moodOpen) return undefined;
    const close = (event: Event) => {
      const target = event.target as Node;
      if (moodRef.current?.contains(target) || moodPickerRef.current?.contains(target)) return;
      setMoodOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setMoodOpen(false);
      moodButtonRef.current?.focus();
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", onKeyDown);
    const article = moodButtonRef.current?.closest(".main-message");
    article?.setAttribute("data-mood-open", "true");
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", onKeyDown);
      article?.removeAttribute("data-mood-open");
    };
  }, [moodOpen]);
  const copyAnswer = async () => {
    if (message.asset?.type === "image" && window.ClipboardItem) {
      const blob = await fetch(message.asset.url).then((response) => response.blob());
      await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
    } else {
      await navigator.clipboard.writeText(message.text || message.asset?.url || "");
    }
    onNotify?.("已复制到剪贴板");
  };
  const downloadable = message.asset?.type === "video" || message.asset?.type === "document";
  const chooseMood = (emoji: string) => {
    const next = reaction === emoji ? "" : emoji;
    setReaction(next);
    try {
      if (next) window.localStorage.setItem(reactionKey, next);
      else window.localStorage.removeItem(reactionKey);
    } catch { /* 浏览器禁用本地存储时只保留当前会话状态 */ }
    setMoodOpen(false);
  };
  const category = MOOD_CATEGORIES.find((item) => item.key === moodCategory) || MOOD_CATEGORIES[0];
  const moodPicker = moodOpen && pickerPos
    ? createPortal(
        <div
          ref={moodPickerRef}
          className="main-mood-picker"
          role="dialog"
          aria-label="选择心情"
          data-placement={pickerPos.placement}
          style={{ left: pickerPos.left, top: pickerPos.top, width: pickerPos.width }}
        >
          <div className="main-mood-quick">
            {QUICK_MOODS.map((emoji) => (
              <button type="button" key={emoji} className={reaction === emoji ? "selected" : ""} aria-label={`心情 ${emoji}`} onClick={() => chooseMood(emoji)}>{emoji}</button>
            ))}
          </div>
          <div className="main-mood-tabs" role="tablist" aria-label="心情分类">
            {MOOD_CATEGORIES.map((item) => (
              <button
                type="button"
                key={item.key}
                role="tab"
                aria-selected={moodCategory === item.key}
                aria-label={item.label}
                className={moodCategory === item.key ? "selected" : ""}
                title={item.label}
                onClick={() => setMoodCategory(item.key)}
              >{item.icon}</button>
            ))}
          </div>
          <div className="main-mood-grid" role="tabpanel" aria-label={category.label}>
            <strong>{category.label}</strong>
            <div>
              {category.items.map((emoji, index) => (
                <button type="button" key={`${emoji}-${index}`} className={reaction === emoji ? "selected" : ""} aria-label={`心情 ${emoji}`} onClick={() => chooseMood(emoji)}>{emoji}</button>
              ))}
            </div>
          </div>
        </div>,
        document.body,
      )
    : null;
  return (
    <>
    <div className="main-answer-actions" aria-label="回答操作">
      <div className="main-mood-wrap" ref={moodRef}>
        <button
          ref={moodButtonRef}
          type="button"
          className={reaction || moodOpen ? "active" : ""}
          onClick={() => setMoodOpen((value) => !value)}
          aria-label={reaction ? `留下心情（当前：${reaction}）` : "留下心情"}
          title={reaction ? `当前心情：${reaction}，点击更换` : "留下心情"}
          aria-expanded={moodOpen}
          aria-haspopup="dialog"
        >
          <Icon name="smile" size={18} />
        </button>
      </div>
      <button type="button" onClick={onReply} aria-label="回复" title="回复">
        <Icon name="reply" size={18} />
      </button>
      {downloadable ? (
        <UniversalLink className="main-answer-direct" to={message.asset.url} download={message.asset.name} aria-label={message.asset.type === "video" ? "下载视频" : "下载文档"} title={message.asset.type === "video" ? "下载视频" : "下载文档"}><Icon name="download" size={18} /></UniversalLink>
      ) : (
        <button type="button" onClick={copyAnswer} aria-label={message.asset?.type === "image" ? "复制图片" : "复制"} title={message.asset?.type === "image" ? "复制图片" : "复制"}><Icon name="copy" size={17} /></button>
      )}
    </div>
    {moodPicker}
    {reaction && <button type="button" className="main-reaction-badge" onClick={() => setMoodOpen(true)} aria-label={`当前心情 ${reaction}`} title="更换心情">{reaction}</button>}
    </>
  );
}

interface UserActionsProps {
  text: string;
  onNotify?: (message: string) => void;
}

function UserActions({ text, onNotify }: UserActionsProps) {
  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(text || "");
      onNotify?.("已复制到剪贴板");
    } catch {
      onNotify?.("复制失败，请手动选择文本");
    }
  };
  return (
    <div className="main-user-actions" aria-label="消息操作">
      <button type="button" onClick={copyText} aria-label="复制" title="复制"><Icon name="copy" size={17} /></button>
    </div>
  );
}

interface ChatVideoProps {
  asset: MessageAsset;
}

function ChatVideo({ asset }: ChatVideoProps) {
  const [duration, setDuration] = useState<number | null>(null);
  const onLoaded = (event: SyntheticEvent<HTMLVideoElement>) => {
    const value = event.currentTarget.duration;
    if (Number.isFinite(value) && value > 0) setDuration(value);
  };
  return (
    <div className="main-message-media is-video">
      <video src={asset.url} controls preload="metadata" onLoadedMetadata={onLoaded} />
      {duration !== null && <span className="main-media-duration">{formatMediaDuration(duration)}</span>}
    </div>
  );
}

interface ChatFileLimits {
  count: number;
  total: number;
  image: number;
  video: number;
  document: number;
}

const CHAT_FILE_LIMITS: ChatFileLimits = { count: 10, total: 120 * 1024 * 1024, image: 15 * 1024 * 1024, video: 80 * 1024 * 1024, document: 25 * 1024 * 1024 };
type ChatFileKind = "image" | "video" | "document" | "unsupported";
const chatFileKind = (file: File): ChatFileKind => {
  const suffix = String(file.name || "").toLowerCase().split(".").pop();
  if (file.type?.startsWith("image/") || ["png", "jpg", "jpeg", "webp", "gif"].includes(suffix)) return "image";
  if (file.type?.startsWith("video/") || ["mp4", "mov", "webm", "m4v"].includes(suffix)) return "video";
  if (["zip", "rar", "7z", "pdf", "doc", "docx", "md", "txt", "csv", "json"].includes(suffix)) return "document";
  return "unsupported";
};
const pendingAttachmentsFromFiles = (files: File[]): ChatMessageAttachment[] =>
  files.flatMap((file) => {
    const kind = chatFileKind(file);
    if (kind === "unsupported") return [];
    return [{
      name: file.name,
      mime: file.type || "application/octet-stream",
      size: file.size,
      kind,
    }];
  });
const videoDuration = (file: File): Promise<number> => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  const finish = (value: number, error?: Error) => { URL.revokeObjectURL(url); video.remove(); if (error) reject(error); else resolve(value); };
  video.preload = "metadata";
  video.onloadedmetadata = () => finish(video.duration || 0);
  video.onerror = () => finish(0, new Error(`无法读取视频 ${file.name}`));
  video.src = url;
});

interface ChatResponse {
  project?: Project;
  messages?: ChatMessage[];
}

interface UploadMaterialsResponse {
  sources?: Array<{ id?: string }>;
}

interface ReplyTarget {
  text: string;
  type: string;
}

interface ConfirmationReferenceImage {
  name: string;
  url: string;
  index?: number;
  role?: string;
}

function ConfirmationReferenceImages({ images }: { images: ConfirmationReferenceImage[] }) {
  const [preview, setPreview] = useState<ConfirmationReferenceImage | null>(null);
  if (!images.length) return null;
  return (
    <>
      <div className="main-confirm-refs" aria-label={`确认单参考图片，共 ${images.length} 张`}>
        <div className="main-confirm-refs-head">参考图片：{images.length}张</div>
        <div className="main-confirm-refs-grid">
          {images.map((image, index) => {
            const labelIndex = image.index ?? index + 1;
            const label = `图${labelIndex}${image.role ? ` · ${image.role}` : ""}`;
            return (
              <button
                type="button"
                key={`${image.name}-${labelIndex}-${index}`}
                className="main-confirm-ref"
                onClick={() => setPreview(image)}
                aria-label={`预览参考图片 ${labelIndex}${image.role ? `（${image.role}）` : ""}`}
              >
                <Image
                  className="main-confirm-ref-thumb"
                  src={image.url}
                  alt={`参考图片 ${labelIndex}${image.role ? `：${image.role}` : ""}`}
                  sizes="96px"
                  style={{ backgroundImage: "none" }}
                />
                <span className="main-confirm-ref-meta">{label}</span>
              </button>
            );
          })}
        </div>
      </div>
      {preview && (
        <Modal
          hideHeader
          ariaLabel={`参考图片预览：图${preview.index ?? 1}`}
          className="main-confirm-ref-dialog"
          onClose={() => setPreview(null)}
        >
          <div className="main-confirm-ref-preview">
            <Image
              className="main-confirm-ref-preview-img"
              src={preview.url}
              alt={`参考图片 ${preview.index ?? 1}${preview.role ? `：${preview.role}` : ""}`}
              sizes="720px"
              style={{ backgroundImage: "none" }}
            />
            <div className="main-confirm-ref-preview-meta">
              图{preview.index ?? 1}
              {preview.role ? ` · ${preview.role}` : ""} · {preview.name}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

interface MainChatHistoryProps {
  entries: ReturnType<typeof buildChatEntries>;
  freshKey: string;
  animatedMessage: string;
  onFollowBottom: () => void;
  confirmationBusy: string;
  canGenerate: boolean;
  onNotify: (message: string) => void;
  onDecideGeneration: (message: ChatMessage, action: "confirm" | "cancel") => void;
  onReply: (target: ReplyTarget) => void;
  onStartWorkflow?: (workflowId?: string) => void;
}

const MainChatHistory = memo(function MainChatHistory({
  entries,
  freshKey,
  animatedMessage,
  onFollowBottom,
  confirmationBusy,
  canGenerate,
  onNotify,
  onDecideGeneration,
  onReply,
  onStartWorkflow,
}: MainChatHistoryProps) {
  return (
    <div className="main-assistant-history">
      {entries.map(({ message, position, showTime }, index) => {
        const key = messageKey(message, index);
        const deletedAsset = message.deletedAsset || (!message.asset && message.mode === "image" && /^图片已生成[。.]?$/u.test(String(message.text || "").trim()) ? { type: "image", legacy: true } : null);
        const generatedOnly = Boolean(deletedAsset && /^(图片|视频)已生成[。.]?$/u.test(String(message.text || "").trim()));
        const showText = Boolean(message.text && !generatedOnly);
        const mediaLike = message.asset?.type === "image" || message.asset?.type === "video" || Boolean(deletedAsset);
        const hasBubbleExtras = Boolean(message.generationConfirmation) || message.mode === "workflow";
        const fresh = freshKey === key || Boolean(message.pending);
        const bubbleContent = (
          <>
            {showText && (
              <div className={`main-answer-text ${message.mode === "document" ? "document" : ""}`}>
                <TypewriterAnswer
                  text={message.text}
                  animate={animatedMessage === key}
                  onProgress={onFollowBottom}
                />
              </div>
            )}
            {message.generationConfirmation?.referenceImages?.length ? (
              <ConfirmationReferenceImages images={message.generationConfirmation.referenceImages} />
            ) : null}
            {message.generationConfirmation && (
              <div className={`main-generation-confirm ${message.generationConfirmation.status}`}>
                {message.generationConfirmation.status === "pending" ? (
                  <>
                    <button type="button" className="cancel" disabled={Boolean(confirmationBusy)} onClick={() => onDecideGeneration(message, "cancel")}>取消</button>
                    <button type="button" className="confirm" disabled={!canGenerate || Boolean(confirmationBusy)} aria-busy={confirmationBusy === message.generationConfirmation.id} onClick={() => onDecideGeneration(message, "confirm")} title={canGenerate ? undefined : "访问者不可生成图片和视频"}>
                      {confirmationBusy === message.generationConfirmation.id ? "处理中…" : "确认生成"}
                    </button>
                    {!canGenerate && <span>访问者需用户权限才能生成</span>}
                  </>
                ) : (
                  <span>{message.generationConfirmation.status === "cancelled" ? "已取消" : message.generationConfirmation.status === "generating" ? "正在生成…" : "已确认生成"}</span>
                )}
              </div>
            )}
            {message.mode === "workflow" && (
              <div className="main-workflow-entry">
                <button
                  type="button"
                  className="main-secondary-action"
                  aria-label={message.workflowEntry ? "进入 STEP 00 创作准备" : "新建工作流"}
                  onClick={() => onStartWorkflow?.(message.workflowEntry?.workflowId)}
                >
                  {message.workflowEntry ? "进入 STEP 00 创作准备" : "新建工作流"}
                </button>
              </div>
            )}
          </>
        );
        const answerActions = (
          <AnswerActions
            message={message}
            messageId={key}
            onNotify={onNotify}
            onReply={() => onReply({ text: message.text || "", type: message.asset?.type || "text" })}
          />
        );
        return (
          <Fragment key={key}>
            {showTime && message.at && (
              <div className="main-time-separator" title={fullTimeLabel(message.at)}>{timeSeparatorLabel(message.at)}</div>
            )}
            <article data-message-key={key} data-group={position} className={`main-message ${message.role}${fresh ? " is-fresh" : ""}`}>
              {message.role === "user" ? (
                <div className="main-user-row">
                  <div className={`main-user-bubble${message.pending ? " pending" : ""}`}>
                    {message.attachments?.length ? (
                      <div className="main-user-files" aria-label="本条消息上传的文件">
                        {message.attachments.map((file, fileIndex) => (
                          <span
                            className="main-user-file"
                            key={`${file.sourceId || file.name}-${fileIndex}`}
                            title={file.name}
                          >
                            {file.kind === "image" && file.url ? (
                              <Image
                                className="main-user-file-thumb"
                                src={file.url}
                                alt={file.name}
                                width={24}
                                height={24}
                                sizes="24px"
                                style={{ backgroundImage: "none" }}
                              />
                            ) : (
                              <span className="main-user-file-icon" aria-hidden="true">
                                <Icon
                                  name={file.kind === "image" ? "image" : file.kind === "video" ? "film" : "file"}
                                  size={13}
                                />
                              </span>
                            )}
                            <span className="main-user-file-name">{file.name}</span>
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <p>{message.text}</p>
                    {!message.pending && message.text && <UserActions text={message.text} onNotify={onNotify} />}
                    {!message.pending && message.clientMessageId && <span className="main-received-badge" title="噜噜已收到" aria-label="噜噜已收到">👍</span>}
                  </div>
                </div>
              ) : (
                <div className={`main-assistant-answer${mediaLike ? " has-media" : ""}`}>
                  {mediaLike ? (
                    <>
                      <div className="main-answer-media">
                        {message.asset?.type === "image" && (
                          <div className="main-message-media is-image">
                            <Image src={message.asset.url} alt={message.asset.name || message.text || "生成图片"} sizes="220px" style={{ backgroundImage: "none" }} />
                          </div>
                        )}
                        {message.asset?.type === "video" && <ChatVideo asset={message.asset} />}
                        {deletedAsset && (
                          <div className="main-deleted-asset" role="status">
                            <span><Icon name={deletedAsset.type === "video" ? "film" : "image"} size={21} /></span>
                            <span><b>{deletedAsset.type === "video" ? "视频已删除" : "图片已删除"}</b><small>该内容已从资源库移除</small></span>
                          </div>
                        )}
                        {answerActions}
                      </div>
                      {(showText || hasBubbleExtras) && <div className="main-answer-bubble">{bubbleContent}</div>}
                    </>
                  ) : (
                    <>
                      {bubbleContent}
                      {answerActions}
                    </>
                  )}
                </div>
              )}
            </article>
          </Fragment>
        );
      })}
    </div>
  );
});

// 输入框文本区高度：单行 24px，最多 8 行（192px），由 scrollHeight 自适应。
const COMPOSER_TEXT_MIN_HEIGHT = 24;
const COMPOSER_TEXT_MAX_HEIGHT = 192;
const fitComposerTextarea = (node: HTMLTextAreaElement | null): void => {
  if (!node) return;
  // 先重置再量，删除文字后才能自然缩小；重置会打断内部滚动，先记住位置
  const { scrollTop } = node;
  const caretAtEnd =
    node.selectionStart === node.value.length && node.selectionEnd === node.value.length;
  node.style.height = "auto";
  const next = Math.min(
    COMPOSER_TEXT_MAX_HEIGHT,
    Math.max(COMPOSER_TEXT_MIN_HEIGHT, node.scrollHeight),
  );
  node.style.height = `${next}px`;
  // 超过 8 行后内部滚动：光标在末尾就滚到底，保证光标始终可见
  node.scrollTop = caretAtEnd ? node.scrollHeight : scrollTop;
};

const replyIconName = (type: string): string => {
  if (type === "video") return "film";
  if (type === "image") return "image";
  if (type === "document") return "file";
  return "voice";
};

const replyLabelText = (target: ReplyTarget): string => {
  if (target.type === "video") return "视频";
  if (target.type === "image") return "图片";
  if (target.type === "document") return "文档";
  return String(target.text || "").replace(/\s+/g, " ").slice(0, 120);
};

/** 按会话保存的输入框草稿：文本、未发送附件、回复引用。 */
export interface ComposerDraft {
  text: string;
  files: File[];
  replyingTo: ReplyTarget | null;
}

/** 草稿仓库：外层持有，切视图 / 切会话都不丢。 */
export interface ComposerDraftStore {
  current: Map<string, ComposerDraft>;
}

export interface MainChatProps {
  p: Project;
  settings: WorkshopSettings;
  perform: Perform;
  onSettings: () => void;
  createOnSend?: () => Promise<string | undefined>;
  /** 聊天接口返回的最新项目，直接回写详情，避免等轮询造成消息消失又重现。 */
  onProject?: (project: Project) => void;
  canGenerate?: boolean;
  /** 当前是否停在空白欢迎页（无消息）；外层据此隐藏悬浮噜噜，避免与欢迎形象重复。 */
  onBlankChange?: (blank: boolean) => void;
  /** 后端识别到「完整患教成片」需求时，消息气泡下方「新建工作流」的入口。 */
  onStartWorkflow?: (workflowId?: string) => void;
  /** 草稿仓库（外层持有，切到资源库 / 设置 / 面板开合都不丢）。 */
  drafts?: ComposerDraftStore;
  /** 当前草稿 key：账号 + 会话 id（新建会话用 chatMode 占位）。 */
  draftKey?: string;
  /** 页面级噜噜真实状态（欢迎/输入/等待/搜索/写作等） */
  luluActionKey?: LuluActionKey;
  onLuluActivity?: (activity: "input" | "thinking" | null) => void;
  onLuluSuccess?: () => void;
}

export function MainChat({
  p,
  settings,
  perform,
  onSettings,
  createOnSend,
  onProject,
  onBlankChange,
  onStartWorkflow,
  drafts,
  draftKey,
  canGenerate = true,
  luluActionKey,
  onLuluActivity,
  onLuluSuccess,
}: MainChatProps) {
  const initialDraft = drafts?.current.get(draftKey ?? "");
  const [text, setText] = useState<string>(() => initialDraft?.text ?? "");
  /** 只有非空白文本才算有效输入：纯空格 / 换行 / 制表符都不显示发送按钮。 */
  const hasText = text.trim().length > 0;
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [animatedMessage, setAnimatedMessage] = useState<string>("");
  const [freshKey, setFreshKey] = useState<string>("");
  const freshTimer = useRef<number | null>(null);
  const [pendingMessage, setPendingMessage] = useState<Omit<ChatMessage, "role"> | null>(null);
  const [thinkingStep, setThinkingStep] = useState<number>(0);
  const [thinkingMode, setThinkingMode] = useState<"chat" | "task">("chat");
  const [chatViewportHeight, setChatViewportHeight] = useState<number | null>(null);
  const conversationKey = draftKey ?? p.id ?? `${p.chatMode}:new`;
  const [caret, setCaret] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  const [inputFocused, setInputFocused] = useState(false);
  const [composingState, setComposingState] = useState(false);
  const onLuluActivityRef = useRef(onLuluActivity);
  onLuluActivityRef.current = onLuluActivity;
  const onLuluSuccessRef = useRef(onLuluSuccess);
  onLuluSuccessRef.current = onLuluSuccess;
  const [dismissedPredictionKey, setDismissedPredictionKey] = useState("");
  const [predictionConversation, setPredictionConversation] = useState(conversationKey);
  const ghostMirror = useRef<HTMLDivElement>(null);
  const pendingCaretRef = useRef<number | null>(null);
  const suppressedPredictionTextRef = useRef("");
  const hasConfirmation = useMemo(
    () => (p.messages || []).some((message) => {
      const status = message.generationConfirmation?.status;
      return status === "pending" || status === "generating";
    }),
    [p.messages],
  );
  const [welcomeState, setWelcomeState] = useState<{ key: string | null; mounted: boolean }>(() => ({
    key: p.messages.length ? null : conversationKey,
    mounted: true,
  }));
  const hasMessages = p.messages.length > 0 || Boolean(pendingMessage);
  const rootRef = useRef<HTMLElement>(null);
  const previousConversationKey = useRef<string>(conversationKey);
  const scrollMemory = useRef(new Map<string, ChatScrollAnchor>());
  const [replyingTo, setReplyingTo] = useState<ReplyTarget | null>(
    () => initialDraft?.replyingTo ?? null,
  );
  const [toast, setToast] = useState<string>("");
  const [files, setFiles] = useState<File[]>(() => initialDraft?.files ?? []);
  const [confirmationBusy, setConfirmationBusy] = useState<string>("");
  const confirmationLock = useRef<string>("");
  const stream = useRef<HTMLDivElement>(null);
  const scrollAnchor = useRef<ChatScrollAnchor | null>(null);
  const lastAutoScrollTop = useRef<number | null>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const answerController = useRef<AbortController | null>(null);
  const pendingStop = useRef<{ projectId: string; clientMessageId: string } | null>(null);
  const lastClientMessageId = useRef<string>("");
  const composing = useRef<boolean>(false);
  const activeDraftKey = useRef<string>(draftKey ?? "");
  const restoringDraft = useRef<boolean>(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<number | null>(null);
  const voice = useVoiceInput({
    onText: (text: string) => {
      setError("");
      setText((current: string) => (current ? `${current} ${text}` : text));
    },
    onError: (message: string) => setError(message),
  });
  const configured = settings.deepseek.configured;
  /** 录音态下右侧让给波形与时长，不显示发送按钮。 */
  const sendVisible = hasText && !busy && voice.state !== "recording";
  useEffect(() => {
    onLuluActivityRef.current?.(busy ? "thinking" : inputFocused ? "input" : null);
  }, [busy, inputFocused]);
  useEffect(() => () => {
    onLuluActivityRef.current?.(null);
  }, []);
  const syncCaret = (): void => {
    const node = composerInput.current;
    if (!node) return;
    const start = node.selectionStart ?? 0;
    const end = node.selectionEnd ?? 0;
    setCaret((previous) => (
      previous.start === start && previous.end === end
        ? previous
        : { start, end }
    ));
  };
  const syncGhostScroll = (): void => {
    const node = composerInput.current;
    const mirror = ghostMirror.current;
    if (!node || !mirror) return;
    mirror.scrollTop = node.scrollTop;
    mirror.scrollLeft = node.scrollLeft;
  };

  // 切换会话或进入 AI 生成态时，自动停止麦克风并清空录音计时，避免跨会话残留与按钮重叠。
  useEffect(() => {
    voice.cancel();
    setError("");
  }, [draftKey, p?.id, voice.cancel]);

  useEffect(() => {
    if (busy) voice.cancel();
  }, [busy, voice.cancel]);

  useEffect(() => {
    const previous = previousConversationKey.current;
    const box = stream.current;
    if (previous === conversationKey) return;
    if (box && scrollAnchor.current) {
      scrollMemory.current.set(previous, { ...scrollAnchor.current });
    }
    previousConversationKey.current = conversationKey;
    lastAutoScrollTop.current = null;
    if (busy || pendingMessage) {
      scrollAnchor.current = { key: "", offset: 0, atBottom: true };
      return;
    }
    setFreshKey("");
    setAnimatedMessage("");
    if (freshTimer.current !== null) {
      window.clearTimeout(freshTimer.current);
      freshTimer.current = null;
    }
    const saved = scrollMemory.current.get(conversationKey);
    scrollAnchor.current = saved ? { ...saved } : { key: "", offset: 0, atBottom: true };
    window.requestAnimationFrame(() => {
      const targetBox = stream.current;
      if (!targetBox) return;
      const anchor = scrollAnchor.current;
      if (!anchor || anchor.atBottom) {
        targetBox.scrollTop = targetBox.scrollHeight;
        lastAutoScrollTop.current = targetBox.scrollTop;
      } else if (anchor.key) {
        const target = targetBox.querySelector<HTMLElement>(
          `[data-message-key="${CSS.escape(anchor.key)}"]`,
        );
        if (target) {
          targetBox.scrollTop +=
            target.getBoundingClientRect().top -
            targetBox.getBoundingClientRect().top -
            anchor.offset;
        }
      }
    });
  }, [conversationKey, busy, pendingMessage]);

  useEffect(() => {
    if (!hasMessages) {
      setWelcomeState((previous) =>
        previous.key === conversationKey && previous.mounted
          ? previous
          : { key: conversationKey, mounted: true },
      );
      return undefined;
    }
    if (!welcomeState.mounted) return undefined;
    if (welcomeState.key !== conversationKey) {
      setWelcomeState({ key: null, mounted: false });
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setWelcomeState((previous) =>
        previous.key === conversationKey ? { key: null, mounted: false } : previous,
      );
    }, 190);
    return () => window.clearTimeout(timer);
  }, [hasMessages, conversationKey, welcomeState.key, welcomeState.mounted]);

  useEffect(() => {
    const box = stream.current;
    if (!box) return;
    const saved = scrollAnchor.current;
    if (saved && saved.atBottom === false) return;
    if (
      saved &&
      saved.atBottom &&
      lastAutoScrollTop.current !== null &&
      box.scrollTop < lastAutoScrollTop.current - 4
    ) {
      scrollAnchor.current = readScrollAnchor(box);
      return;
    }
    box.scrollTop = box.scrollHeight;
    lastAutoScrollTop.current = box.scrollTop;
  }, [p?.messages?.length, busy]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return undefined;
    let frame = 0;
    const sync = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const node = rootRef.current;
        if (!node) return;
        const keyboardOpen = window.innerHeight - viewport.height > 100;
        if (!keyboardOpen) {
          setChatViewportHeight(null);
          return;
        }
        const top = Math.max(0, node.getBoundingClientRect().top);
        setChatViewportHeight(Math.max(220, Math.round(viewport.height - top)));
      });
    };
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    sync();
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", sync);
      viewport.removeEventListener("scroll", sync);
    };
  }, []);

  const prediction = useMemo<ChatPrediction | null>(() => {
    if (predictionConversation !== conversationKey) return null;
    if (p.chatMode !== "main" && p.chatMode !== "aside") return null;
    if (suppressedPredictionTextRef.current && suppressedPredictionTextRef.current === text) return null;
    const attachments = files.map((file) => {
      const kind = chatFileKind(file);
      return {
        kind: kind === "document" && /\.(zip|rar|7z)$/iu.test(file.name) ? "archive" : kind,
        name: file.name,
      };
    });
    const atEnd = inputFocused
      ? caret.start === text.length && caret.end === text.length
      : text.length === 0;
    const result = predictChatSuggestion({
      conversationKey,
      mode: p.chatMode,
      text,
      cursorAtEnd: atEnd,
      hasSelection: caret.start !== caret.end,
      composing: composing.current || composingState,
      busy: busy || Boolean(pendingMessage),
      hasConfirmation,
      messages: p.messages,
      attachments,
      replyingTo,
    });
    if (!result || result.key === dismissedPredictionKey) return null;
    return result;
  }, [
    predictionConversation,
    conversationKey,
    p.chatMode,
    p.messages,
    text,
    files,
    caret.start,
    caret.end,
    inputFocused,
    composingState,
    busy,
    pendingMessage,
    hasConfirmation,
    replyingTo,
    dismissedPredictionKey,
  ]);
  const predictionRef = useRef<ChatPrediction | null>(null);
  predictionRef.current = prediction;

  // 文本、附件、回复预览变化后重新量高；容器宽度变化（面板开合、窗口缩放）时文本会重新折行，也需重新测量。
  useEffect(() => {
    fitComposerTextarea(composerInput.current);
    const frame = window.requestAnimationFrame(syncGhostScroll);
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, files, replyingTo, prediction?.suffix]);

  useEffect(() => {
    const position = pendingCaretRef.current;
    if (position === null) return;
    const node = composerInput.current;
    if (!node) return;
    pendingCaretRef.current = null;
    node.focus();
    node.setSelectionRange(position, position);
    setCaret({ start: position, end: position });
    fitComposerTextarea(node);
    syncGhostScroll();
  }, [text]);

  useEffect(() => {
    if (predictionConversation === conversationKey) return;
    setPredictionConversation(conversationKey);
    setDismissedPredictionKey("");
    suppressedPredictionTextRef.current = "";
  }, [conversationKey, predictionConversation]);

  useEffect(() => {
    if (suppressedPredictionTextRef.current && suppressedPredictionTextRef.current !== text) {
      suppressedPredictionTextRef.current = "";
    }
  }, [text]);

  // 宽度变化用 rAF 合并：面板动画期间每帧都会回调，直接量高会反复强制重排。
  useEffect(() => {
    const node = composerInput.current;
    if (!node) return undefined;
    let lastWidth = node.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (node.clientWidth === lastWidth) return;
      lastWidth = node.clientWidth;
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        fitComposerTextarea(node);
      });
    });
    observer.observe(node);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  // 字体加载完成后行高可能变化，需要重量一次。
  useEffect(() => {
    const node = composerInput.current;
    if (!node || typeof document === "undefined" || !document.fonts) return undefined;
    let alive = true;
    document.fonts.ready
      .then(() => {
        if (alive) fitComposerTextarea(node);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // 草稿按会话隔离：切换会话时先从仓库恢复，当前会话的输入持续写回仓库。
  useEffect(() => {
    const key = draftKey ?? "";
    if (activeDraftKey.current === key) return;
    activeDraftKey.current = key;
    restoringDraft.current = true;
    const saved = drafts?.current.get(key);
    setText(saved?.text ?? "");
    setFiles(saved?.files ?? []);
    setReplyingTo(saved?.replyingTo ?? null);
    setDismissedPredictionKey("");
    suppressedPredictionTextRef.current = "";
    setCaret({ start: saved?.text?.length ?? 0, end: saved?.text?.length ?? 0 });
  }, [draftKey, drafts]);

  useEffect(() => {
    if (restoringDraft.current) {
      restoringDraft.current = false;
      return;
    }
    if (!drafts || !draftKey) return;
    drafts.current.set(draftKey, { text, files, replyingTo });
  }, [drafts, draftKey, text, files, replyingTo]);

  useEffect(() => {
    onBlankChange?.(!p.messages.length && !pendingMessage);
    return () => onBlankChange?.(false);
  }, [p.messages.length, pendingMessage, onBlankChange]);

  // 面板开合、窗口缩放、媒体加载会让消息高度变化：用「顶部可见消息 + 相对偏移」保持阅读位置，
  // 位于底部时继续跟随最新消息；用户主动上滚后立即转为阅读锚点，不再被流式输出拉回。
  useEffect(() => {
    const box = stream.current;
    if (!box) return undefined;
    const capture = () => {
      const next = readScrollAnchor(box);
      scrollAnchor.current = next;
      if (next.atBottom) lastAutoScrollTop.current = box.scrollTop;
    };
    const restore = () => {
      const saved = scrollAnchor.current;
      if (!saved) return;
      if (saved.atBottom) {
        if (
          lastAutoScrollTop.current !== null &&
          box.scrollTop < lastAutoScrollTop.current - 4
        ) {
          scrollAnchor.current = readScrollAnchor(box);
          return;
        }
        box.scrollTop = box.scrollHeight;
        lastAutoScrollTop.current = box.scrollTop;
      } else if (saved.key) {
        const target = box.querySelector<HTMLElement>(`[data-message-key="${CSS.escape(saved.key)}"]`);
        if (target) box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top - saved.offset;
      }
    };
    const onScroll = () => { capture(); };
    box.addEventListener("scroll", onScroll, { passive: true });
    let lastWidth = box.clientWidth;
    let lastHeight = box.clientHeight;
    const inner = box.querySelector<HTMLElement>(".main-assistant-inner");
    let lastContentHeight = inner ? inner.scrollHeight : 0;
    const observer = new ResizeObserver(() => {
      const width = box.clientWidth;
      const height = box.clientHeight;
      const contentHeight = inner ? inner.scrollHeight : 0;
      const widthChanged = width !== lastWidth;
      const heightChanged = height !== lastHeight;
      const contentChanged = contentHeight !== lastContentHeight;
      lastWidth = width;
      lastHeight = height;
      lastContentHeight = contentHeight;
      if (!widthChanged && !heightChanged && !contentChanged) return;
      restore();
    });
    observer.observe(box);
    if (inner) observer.observe(inner);
    capture();
    return () => {
      box.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, []);

  useEffect(() => () => answerController.current?.abort(), []);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  useEffect(() => () => {
    if (freshTimer.current) window.clearTimeout(freshTimer.current);
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    const onPointerDown = () => root.removeAttribute("data-keyboard");
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") root.setAttribute("data-keyboard", "true");
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      root.removeAttribute("data-keyboard");
    };
  }, []);

  const notify = (message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 1800);
  };

  const addFiles = async (incoming: FileList | File[] | null | undefined) => {
    const candidates = Array.from(incoming || []);
    if (!candidates.length) return;
    const accepted: File[] = [];
    for (const file of candidates) {
      const kind = chatFileKind(file);
      if (kind === "unsupported") { setError(`${file.name}：暂不支持此文件类型`); return; }
      if (file.size > CHAT_FILE_LIMITS[kind]) {
        setError(`${file.name} 过大：图片限 15MB，文档/压缩包限 25MB，视频限 80MB`);
        return;
      }
      if (kind === "video") {
        try {
          if (await videoDuration(file) > 10.05) { setError(`${file.name} 超过 10 秒，请裁剪后再粘贴`); return; }
        } catch (uploadError) { setError(uploadError.message); return; }
      }
      accepted.push(file);
    }
    const merged = [...files, ...accepted];
    if (merged.length > CHAT_FILE_LIMITS.count) { setError("一次最多添加 10 个文件"); return; }
    if (merged.reduce((sum, file) => sum + file.size, 0) > CHAT_FILE_LIMITS.total) { setError("本次材料总大小不能超过 120MB"); return; }
    setFiles(merged);
    setError("");
    notify(`已添加 ${accepted.length} 个材料`);
  };

  useEffect(() => {
    if (!busy) {
      setThinkingStep(0);
      return undefined;
    }
    const timer = window.setInterval(() => setThinkingStep((value) => value + 1), 1800);
    return () => window.clearInterval(timer);
  }, [busy]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!text.trim() || busy) return;
    if (!configured) {
      setError("请先在服务设置中配置模型 API Key");
      return;
    }
    const submittedText = text.trim();
    const submittedFiles = files;
    const submittedReply = replyingTo;
    const clientMessageId = globalThis.crypto?.randomUUID?.() || `local-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    lastClientMessageId.current = clientMessageId;
    setText("");
    setFiles([]);
    setReplyingTo(null);
    setFreshKey("");
    if (freshTimer.current !== null) {
      window.clearTimeout(freshTimer.current);
      freshTimer.current = null;
    }
    setThinkingMode(
      submittedFiles.length > 0 ||
        /生成|图片|视频|工作流|上传|解析|文件|资料|分析/u.test(submittedText)
        ? "task"
        : "chat",
    );
    scrollAnchor.current = { key: "", offset: 0, atBottom: true };
    lastAutoScrollTop.current = null;
    const pendingAttachments = pendingAttachmentsFromFiles(submittedFiles);
    setPendingMessage({
      text: submittedText,
      clientMessageId,
      at: new Date().toISOString(),
      ...(pendingAttachments.length ? { attachments: pendingAttachments } : {}),
    });
    setBusy(true);
    setError("");
    const controller = new AbortController();
    answerController.current = controller;
    try {
      const projectId = p.id || await createOnSend?.();
      if (!projectId) throw new Error("对话创建失败，请重试");
      pendingStop.current = { projectId, clientMessageId };
      let attachmentSourceIds: string[] = [];
      if (submittedFiles.length) {
        const payload = new FormData();
        submittedFiles.forEach((file) => payload.append("files", file, file.name));
        const uploaded = await uploadFiles<UploadMaterialsResponse>(
          `/api/projects/${projectId}/materials`,
          payload,
        );
        attachmentSourceIds = (uploaded?.sources || [])
          .map((source) => source.id)
          .filter((id): id is string => Boolean(id));
      }
      const result = await perform(() => request<ChatResponse>(`/api/projects/${projectId}/chat`, {
        text: submittedText,
        clientMessageId,
        replyTo: submittedReply,
        ...(attachmentSourceIds.length ? { attachmentSourceIds } : {}),
      }, { signal: controller.signal }), true);
      if (result?.project) onProject?.(result.project);
      const messages: ChatMessage[] = result?.project?.messages || result?.messages || [];
      const lastIndex = messages.length - 1;
      const reply = messages[lastIndex];
      if (reply?.role === "assistant" && reply.text) {
        const replyKey = messageKey(reply, lastIndex);
        setAnimatedMessage(replyKey);
        setFreshKey(replyKey);
        if (freshTimer.current) window.clearTimeout(freshTimer.current);
        freshTimer.current = window.setTimeout(() => setFreshKey(""), 240);
      }
      setPendingMessage(null);
      if (result) onLuluSuccessRef.current?.();
    } catch (err) {
      setPendingMessage(null);
      if (err.name === "AbortError") {
        setError("");
      } else {
        setError(err.message);
        setText((current) => current || submittedText);
        setFiles((current) => current.length ? current : submittedFiles);
        setReplyingTo((current) => current || submittedReply);
      }
    } finally {
      pendingStop.current = null;
      if (answerController.current === controller) answerController.current = null;
      setBusy(false);
    }
  }

  async function decideGeneration(message: ChatMessage, action: "confirm" | "cancel") {
    const confirmation = message.generationConfirmation;
    if (!confirmation || confirmationBusy || confirmationLock.current) return;
    if (action === "confirm" && !canGenerate) {
      setError("当前是访问者角色，只能使用聊天；生成图片和视频需要用户及以上权限");
      return;
    }
    confirmationLock.current = confirmation.id;
    setConfirmationBusy(confirmation.id);
    setError("");
    try {
      const result = await perform(() => request<ChatResponse>(`/api/projects/${p.id}/chat`, {
        text: confirmation.prompt,
        ...(action === "confirm" ? { confirmGenerationId: confirmation.id } : { cancelGenerationId: confirmation.id }),
      }), true);
      if (result?.project) onProject?.(result.project);
      if (action === "cancel") notify("已取消生成");
      else notify("已开始生成，完成后会出现在对话里");
    } catch (generationError) {
      setError(generationError.message);
    } finally {
      confirmationLock.current = "";
      setConfirmationBusy("");
    }
  }

  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const stableNotify = useCallback((message: string): void => {
    notifyRef.current(message);
  }, []);
  const decideGenerationRef = useRef(decideGeneration);
  decideGenerationRef.current = decideGeneration;
  const stableDecideGeneration = useCallback(
    (message: ChatMessage, action: "confirm" | "cancel"): void => {
      void decideGenerationRef.current(message, action);
    },
    [],
  );
  const startWorkflowRef = useRef(onStartWorkflow);
  startWorkflowRef.current = onStartWorkflow;
  const stableStartWorkflow = useCallback((workflowId?: string): void => {
    startWorkflowRef.current?.(workflowId);
  }, []);
  const stableReply = useCallback((target: ReplyTarget): void => {
    setReplyingTo(target);
    composerInput.current?.focus();
  }, []);
  const visibleMessages = useMemo<ChatMessage[]>(() => [
    ...p.messages,
    ...(pendingMessage && !p.messages.some((message) =>
      message.role === "user" && (
        message.clientMessageId === pendingMessage.clientMessageId ||
        (!pendingMessage.clientMessageId && message.text === pendingMessage.text)
      )
    ) ? [{ ...pendingMessage, role: "user" as const, pending: true }] : []),
  ], [p.messages, pendingMessage]);
  const entries = useMemo(() => buildChatEntries(visibleMessages), [visibleMessages]);
  const followBottom = useCallback((): void => {
    const box = stream.current;
    if (!box) return;
    const saved = scrollAnchor.current;
    if (saved && saved.atBottom === false) return;
    if (
      saved &&
      saved.atBottom &&
      lastAutoScrollTop.current !== null &&
      box.scrollTop < lastAutoScrollTop.current - 4
    ) {
      scrollAnchor.current = readScrollAnchor(box);
      return;
    }
    box.scrollTop = box.scrollHeight;
    lastAutoScrollTop.current = box.scrollTop;
  }, []);

  const welcomeContent = (
    <div
      className={`main-assistant-welcome${
        hasMessages && welcomeState.mounted && welcomeState.key === conversationKey
          ? " is-leaving"
          : ""
      }`}
      aria-hidden={hasMessages ? "true" : undefined}
    >
      <div className="main-welcome-avatar">
        <LuluCharacter size={100} actionKey={luluActionKey ?? "greet"} decorated={false} />
      </div>
      <p>{p.chatMode === "aside" || p.archiveSourceId ? "旁聊 · 独立创作" : "主聊天 · 独立创作"}</p>
      <h1>嘿，我是噜噜</h1>
      <span>你的患教 AI 创作伙伴，可以陪你聊天、整理内容、画图和做视频。</span>
    </div>
  );

  return (
    <section
      ref={rootRef}
      className="main-assistant"
      aria-label="主聊天多模态助手"
      style={chatViewportHeight ? { height: `${chatViewportHeight}px` } : undefined}
    >
      {toast && <div className="main-system-toast" role="status"><span><Icon name="checkMark" size={20} /></span><b>{toast}</b></div>}
      <div className="main-assistant-scroll" ref={stream}>
        <div className={`main-assistant-inner${hasMessages ? " has-thread" : " is-welcome"}`}>
          {!hasMessages ? welcomeContent : null}
          {hasMessages && welcomeState.mounted && welcomeState.key === conversationKey
            ? welcomeContent
            : null}
          {hasMessages ? (
            <div className="main-assistant-stream">
              <MainChatHistory
                entries={entries}
                freshKey={freshKey}
                animatedMessage={animatedMessage}
                onFollowBottom={followBottom}
                confirmationBusy={confirmationBusy}
                canGenerate={canGenerate}
                onNotify={stableNotify}
                onDecideGeneration={stableDecideGeneration}
                onReply={stableReply}
                onStartWorkflow={stableStartWorkflow}
              />
              {busy && (
                <div
                  className={`main-thinking${thinkingMode === "task" ? " is-task" : " is-chat"}`}
                  role="status"
                  aria-label="正在思考"
                >
                  <span className="main-thinking-dots" aria-hidden="true"><i /><i /><i /></span>
                  {thinkingMode === "task" ? (
                    <span className="main-thinking-copy">
                      <b>{["已收到，正在理解需求", "正在读取对话与资料", "正在组织回答", "正在检查回答内容"][Math.min(thinkingStep, 3)]}</b>
                      <small>处理进度会在这里持续更新</small>
                    </span>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>

      <div className="main-composer-wrap">
        {files.length > 0 && (
          <div className="main-file-list" aria-label="待上传资料">
            {files.map((file, index) => (
              <span key={`${file.name}-${file.size}-${index}`}>
                <Icon name="file" size={14} />
                <b>{file.name}</b>
                <button type="button" onClick={() => setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))} aria-label={`移除 ${file.name}`}>×</button>
              </span>
            ))}
          </div>
        )}
        {replyingTo && (
          <div className="main-reply-preview">
            <span className="main-reply-kind">
              <Icon name={replyIconName(replyingTo.type)} size={21} />
            </span>
            <span className="main-reply-copy">
              <small>正在回复噜噜</small>
              <b>{replyLabelText(replyingTo)}</b>
            </span>
            <button type="button" onClick={() => setReplyingTo(null)} aria-label="取消回复" title="取消回复"><Icon name="close" size={14} /></button>
          </div>
        )}
        <form className="main-composer" onSubmit={send}>
          <div
            className="main-composer-field"
            data-shifted={hasText || busy ? "true" : "false"}
            data-recording={voice.state === "recording" ? "true" : "false"}
            data-busy={busy ? "true" : "false"}
            data-suggestion={prediction ? "true" : "false"}
          >
            <input
              ref={fileInput}
              type="file"
              hidden
              multiple
              accept=".zip,.rar,.7z,.pdf,.doc,.docx,.md,.txt,.csv,.json,.png,.jpg,.jpeg,.webp,.gif,.mp4,.mov,.webm,.m4v"
              onChange={(event) => {
                addFiles(event.target.files);
                event.target.value = "";
              }}
            />
            <button
              type="button"
              className="main-upload-trigger"
              onClick={() => fileInput.current?.click()}
              title="添加图片、视频或文档"
              aria-label="添加图片、视频或文档"
            >
              <svg
                width={18}
                height={18}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M12 5v14" />
                <path d="M5 12h14" />
              </svg>
            </button>
            <div className="main-composer-input-wrap">
              <textarea
                ref={composerInput}
                className="main-composer-input"
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  setCaret({
                    start: event.target.selectionStart ?? event.target.value.length,
                    end: event.target.selectionEnd ?? event.target.value.length,
                  });
                }}
                onSelect={syncCaret}
                onKeyUp={syncCaret}
                onClick={syncCaret}
                onFocus={() => {
                  setInputFocused(true);
                  syncCaret();
                }}
                onBlur={() => setInputFocused(false)}
                onScroll={syncGhostScroll}
                onPaste={(event) => {
                  const pastedFiles = Array.from(event.clipboardData?.files || []);
                  if (!pastedFiles.length) return;
                  event.preventDefault();
                  addFiles(pastedFiles);
                }}
                aria-label="消息"
                rows={1}
                maxLength={12000}
                onCompositionStart={() => {
                  composing.current = true;
                  setComposingState(true);
                }}
                onCompositionEnd={() => {
                  composing.current = false;
                  setComposingState(false);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && predictionRef.current) {
                    event.preventDefault();
                    event.stopPropagation();
                    setDismissedPredictionKey(predictionRef.current.key);
                    return;
                  }
                  if (
                    event.key === "Tab" &&
                    !event.shiftKey &&
                    !event.ctrlKey &&
                    !event.metaKey &&
                    !event.altKey
                  ) {
                    const node = event.currentTarget;
                    const current = predictionRef.current;
                    const imeComposing =
                      composing.current ||
                      event.nativeEvent.isComposing ||
                      event.nativeEvent.keyCode === 229;
                    const atEnd =
                      node.selectionStart === node.value.length &&
                      node.selectionEnd === node.value.length;
                    const noSelection = node.selectionStart === node.selectionEnd;
                    if (
                      current &&
                      atEnd &&
                      noSelection &&
                      !imeComposing &&
                      !busy &&
                      !hasConfirmation
                    ) {
                      event.preventDefault();
                      const accepted = `${node.value}${current.suffix}`;
                      suppressedPredictionTextRef.current = accepted;
                      pendingCaretRef.current = accepted.length;
                      setText(accepted);
                      setCaret({ start: accepted.length, end: accepted.length });
                      return;
                    }
                  }
                  if (event.key !== "Enter" || event.shiftKey) return;
                  // 中文输入法选词期间的 Enter 只确认候选词，不能发送
                  if (
                    composing.current ||
                    event.nativeEvent.isComposing ||
                    event.nativeEvent.keyCode === 229
                  ) {
                    return;
                  }
                  event.preventDefault();
                  event.currentTarget.form.requestSubmit();
                }}
              />
              {prediction ? (
                <div className="main-composer-ghost" ref={ghostMirror} aria-hidden="true">
                  <span className="main-composer-ghost-prefix">{text}</span>
                  <span className="main-composer-ghost-suffix">{prediction.suffix}</span>
                </div>
              ) : null}
            </div>
            <div className="main-composer-actions">
              {voice.state === "recording" && (
                <span className="main-recording-time" aria-live="off">{recordingClock(voice.seconds)}</span>
              )}
              {voice.state === "recording" && (
                <button
                  type="button"
                  className="main-voice-cancel"
                  onClick={() => { setError(""); voice.cancel(); }}
                  aria-label="取消录音"
                  title="取消录音：丢弃这段录音"
                >
                  <svg
                    width={16}
                    height={16}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.8}
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M6 6l12 12" />
                    <path d="M18 6L6 18" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                className={`main-send main-voice${voice.state === "recording" ? " live" : ""}`}
                onClick={() => { setError(""); voice.toggle(); }}
                disabled={busy || voice.state === "transcribing"}
                aria-label={voice.state === "recording" ? "停止录音并识别" : "语音输入一条消息"}
                aria-pressed={voice.state === "recording"}
                aria-busy={voice.state === "transcribing"}
                title={
                  !voice.supported
                    ? "当前浏览器不支持录音，无法使用语音输入"
                    : voice.state === "recording"
                      ? "正在录音…再点一下停止并识别"
                      : voice.state === "transcribing"
                        ? "正在识别语音…"
                        : "语音输入一条消息"
                }
              >
                {voice.state === "recording" ? (
                  <span className="main-voice-wave" aria-hidden="true">
                    {voice.levels.map((level: number, index: number) => (
                      <i key={index} style={{ transform: `scaleY(${0.18 + level * 0.82})` }} />
                    ))}
                  </span>
                ) : (
                  <svg
                    width={18}
                    height={18}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <rect x="9" y="2" width="6" height="12" rx="3" />
                    <path d="M5 10v1a7 7 0 0 0 14 0v-1" />
                    <path d="M12 18v4" />
                    <path d="M9 22h6" />
                  </svg>
                )}
              </button>
              <button
                type="submit"
                className={`main-send main-send-primary${sendVisible ? " is-visible" : ""}`}
                disabled={!sendVisible}
                tabIndex={sendVisible ? 0 : -1}
                aria-hidden={!sendVisible}
                aria-label="发送"
                title="发送"
              >
                <svg
                  width={18}
                  height={18}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 20V4" />
                  <path d="M5 11L12 4L19 11" />
                </svg>
              </button>
              {busy && (
                <button
                  type="button"
                  className="main-send main-stop"
                  onClick={() => {
                    answerController.current?.abort();
                    const target = pendingStop.current;
                    const projectId = target?.projectId ?? p.id;
                    const clientMessageId = target?.clientMessageId || lastClientMessageId.current;
                    if (projectId) {
                      void request(`/api/projects/${projectId}/chat/stop`, {
                        clientMessageId,
                      }).catch(() => undefined);
                    }
                    notify("已停止生成");
                  }}
                  aria-label="停止生成"
                  title="停止生成"
                >
                  <span aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </form>
        {prediction ? (
          <span className="main-composer-suggestion-hint" role="note">
            <kbd>Tab</kbd>
            <span>采纳建议</span>
            <span className="main-composer-hint-sep" aria-hidden="true">·</span>
            <kbd>Esc</kbd>
            <span>隐藏</span>
          </span>
        ) : null}
        {!configured && (
          <div className="main-composer-note">
            <button onClick={onSettings}>连接服务</button>
          </div>
        )}
        {error && <p className="main-chat-error" role="alert">{error}</p>}
      </div>
    </section>
  );
}

/** 已获批作品的修改保护：执行前二次确认，取消不发起任何请求。 */
type GuardedAction = (label: string, action: () => void) => void;
type GuardedSave = (label: string, action: () => Promise<void>) => Promise<boolean>;
type RegisterDirtyGuard = (id: string, guard: DirtyGuardEntry | null) => void;

interface PlanSaveBarProps {
  changedFields: number;
  saving: boolean;
  disabled?: boolean;
  error?: string;
  onDiscard: () => void;
  onSave: () => void;
}

function PlanSaveBar({ changedFields, saving, disabled = false, error = "", onDiscard, onSave }: PlanSaveBarProps) {
  const dirty = changedFields > 0;
  return (
    <div className="plan-save-bar" data-dirty={dirty ? "true" : "false"} data-changed-fields={changedFields}>
      <div className="plan-save-status" aria-live="polite">
        <span className={`plan-save-dot ${dirty ? "dirty" : ""}`} aria-hidden="true" />
        <span>{dirty ? `有未保存修改 · ${changedFields} 项` : "暂无未保存修改"}</span>
      </div>
      <div className="plan-save-actions">
        <button type="button" className="ghost" onClick={onDiscard} disabled={saving}>
          放弃修改
        </button>
        <button
          type="button"
          className="primary"
          onClick={onSave}
          disabled={saving || disabled || !dirty}
          aria-busy={saving}
        >
          {saving ? "保存中…" : "保存本步修改"}
        </button>
      </div>
      {error ? <p className="plan-save-error" role="alert">{error}</p> : null}
    </div>
  );
}

interface PlanEditorGuardOptions<T> {
  editing: boolean;
  draft: T | null;
  baseline: T | null;
  guardId: string;
  guardLabel: string;
  onRegisterGuard?: RegisterDirtyGuard;
  discardRef: { current: () => void };
  saveRef: { current: () => Promise<boolean> };
}

function usePlanEditorGuard<T>({
  editing,
  draft,
  baseline,
  guardId,
  guardLabel,
  onRegisterGuard,
  discardRef,
  saveRef,
}: PlanEditorGuardOptions<T>): { changedFields: number; isDirty: boolean } {
  const changedFields = useMemo(
    () => (baseline !== null && draft !== null ? countChangedFields(baseline, draft) : 0),
    [baseline, draft],
  );
  const isDirty = editing && changedFields > 0;
  useEffect(() => {
    if (!onRegisterGuard) return undefined;
    onRegisterGuard(
      guardId,
      editing
        ? {
            id: guardId,
            label: guardLabel,
            dirty: isDirty,
            changedFields,
            discard: () => discardRef.current(),
            save: async () => {
              const saved = await saveRef.current();
              if (!saved) throw new Error("保存未完成，请重试");
            },
          }
        : null,
    );
    return () => onRegisterGuard(guardId, null);
  }, [editing, isDirty, changedFields, guardId, guardLabel, onRegisterGuard, discardRef, saveRef]);
  return { changedFields, isDirty };
}

interface RunPanelProps {
  p: Project;
  running: boolean;
  openArtifact: (target: ArtifactTarget) => void;
  perform: Perform;
  notify?: Notify;
  onMediaRequest?: (request: { kind: "images" | "videos" | "all"; clipId?: string; regenerate?: boolean }) => void;
  onCompose?: () => void;
  onRequestSubmit?: () => void;
  submitting?: boolean;
  precheckLoading?: boolean;
  notices?: Record<string, string | undefined>;
  stepModels: Record<WorkflowStepKey, WorkflowStepModel>;
  collapsed: Record<WorkflowStepKey, boolean>;
  onToggleCollapse: (key: WorkflowStepKey) => void;
}

function RunPanel({ p, running, openArtifact, perform, notify, onMediaRequest, onCompose, onRequestSubmit, submitting = false, precheckLoading = false, notices = {}, stepModels, collapsed, onToggleCollapse }: RunPanelProps) {
  const [characterOpen, setCharacterOpen] = useState(false);
  const [versionTarget, setVersionTarget] = useState<{ clipId: string; kind: ClipVersionKind } | null>(null);
  const [characterImage, setCharacterImage] = useState<string | null>(p.characterImage || null);
  useEffect(() => {
    setCharacterImage(p.characterImage || null);
  }, [p.id, p.characterImage]);
  const characterSrc = characterImage || p.characterImage;
  const images = p.clips.filter((c) => c.image);
  const videos = p.clips.filter((c) => c.video);
  const shots = p.storyboardPlan?.shots || [];
  const composeFilm = () => onCompose?.();
  // 生成请求走总控流水线：images / videos
  const runKind = (kind: "images" | "videos") => onMediaRequest?.({ kind });
  const total = p.clips.length;
  const hasImages = images.length > 0;
  const hasVideos = total > 0 && videos.length === total;
  const showStep04 = stepModels.images.present;
  const showStep05 = stepModels.videos.present;
  const showStep06 = stepModels.compose.present;
  const displayState = getWorkflowDisplayState({
    ...p,
    composing: running && (p.phase === "compose" || p.taskKind === "compose"),
    composeFailed: p.status === "failed" && p.phase === "compose",
    hasClips: total > 0,
    videosReady: hasVideos,
  });
  if (!showStep04 && !showStep05 && !showStep06) return null;
  const videoBusy =
    (running && p.phase === "videos") ||
    p.clips.some((c) => c.state === "generating" || c.state === "submitting");
  const versionClip = versionTarget
    ? p.clips.find((item) => item.id === versionTarget.clipId) || null
    : null;

  return (
    <>
      {showStep04 && (
      <WorkflowStepCard
        step={stepModels.images}
        kicker="STEP 04 · 分镜参考图"
        heading="给每个镜头生成参考图"
        description="统一人物形象与服装，每个镜头一张大画幅参考图，作为下一步生视频的首帧参考。"
        showStatus={false}
        className="strategy-workspace muse-step04"
        collapsed={collapsed.images}
        onToggleCollapse={() => onToggleCollapse("images")}
      >
        <CharacterReferenceBanner
          src={characterSrc}
          characterPrompt={p.storyboardPlan?.characterPrompt}
          onOpen={() => setCharacterOpen(true)}
        />
        {characterOpen && (
          <CharacterReferenceDialog
            project={p}
            image={characterSrc || ""}
            onClose={() => setCharacterOpen(false)}
            perform={perform}
            onUpdated={(nextImage) => setCharacterImage(nextImage)}
          />
        )}
        {total > 0 ? (
          <Step04ImageGallery
            clips={p.clips}
            shots={shots}
            running={running}
            fallbackCreatedAt={p.updatedAt}
            onOpenVersion={(clipId) => setVersionTarget({ clipId, kind: "image" })}
            onRegenerate={(clip) => onMediaRequest?.({ kind: "images", clipId: clip.id, regenerate: Boolean(clip.image) })}
          />
        ) : (
          <p className="stage-empty">先完成分镜，再生成参考图。</p>
        )}
        {hasImages && videos.length < total && (
          <button
            className="script-generate"
            type="button"
            onClick={() => runKind("videos")}
            disabled={running || videos.length >= images.length}
          >
            <Icon name="spark" size={17} />
            {videos.length ? "确认参考图，补齐视频" : "确认参考图，生成视频"}
          </button>
        )}
      </WorkflowStepCard>
      )}

      {showStep05 && (
      <WorkflowStepCard
        step={stepModels.videos}
        kicker="STEP 05 · 有声片段"
        heading="逐段生成有声镜头"
        description="以参考图为首帧，按各段视频提示词生成带对白的片段，人物与场景保持连续。"
        showStatus={false}
        className="strategy-workspace muse-step05"
        collapsed={collapsed.videos}
        onToggleCollapse={() => onToggleCollapse("videos")}
      >
        {!videoBusy && p.error && <p className="step-error">{p.error}</p>}
        {total > 0 ? (
          <Step05VideoCinema
            clips={p.clips}
            shots={shots}
            running={running}
            fallbackCreatedAt={p.updatedAt}
            onOpenVersion={(clipId) => setVersionTarget({ clipId, kind: "video" })}
            onRegenerate={(clip) => onMediaRequest?.({ kind: "videos", clipId: clip.id, regenerate: Boolean(clip.video) })}
          />
        ) : (
          <p className="stage-empty">先完成分镜，再生成视频。</p>
        )}
      </WorkflowStepCard>
      )}

      {showStep06 && (
      <WorkflowStepCard
        step={stepModels.compose}
        kicker="STEP 06 · AI 剪辑"
        heading="一键生成成片"
        description="自动按分镜顺序把全部镜头拼成一条成片，不加字幕，无需手动剪辑。"
        notice={notices.compose}
        showStatus={false}
        className="strategy-workspace muse-step06"
        collapsed={collapsed.compose}
        onToggleCollapse={() => onToggleCollapse("compose")}
      >
        <Step06Cinema
          p={p}
          displayState={displayState}
          running={running}
          onCompose={composeFilm}
          onRequestSubmit={onRequestSubmit}
          submitting={submitting}
          precheckLoading={precheckLoading}
          notify={notify}
        />
      </WorkflowStepCard>
      )}
      {versionTarget && versionClip ? (
        <ClipVersionDialog
          key={`${versionClip.id}-${versionTarget.kind}`}
          projectId={p.id || ""}
          clipId={versionClip.id}
          clip={versionClip}
          initialKind={versionTarget.kind}
          fallbackCreatedAt={p.updatedAt}
          perform={perform}
          notify={notify}
          onClose={() => setVersionTarget(null)}
          onUpdated={() => undefined}
        />
      ) : null}
    </>
  );
}

export interface ProfilePanelProps {
  p: Project | null;
  recent?: boolean;
  /** 非工作流会话（主聊 / 旁聊）只在「历史」Tab 展示的最近工作流快捷入口，不作为当前进度 */
  recentProject?: Project | null;
  settings: WorkshopSettings;
  openArtifact: (target: ArtifactTarget) => void;
  onOpenRecent?: (id: string) => void;
  onSettings?: () => void;
  /** 新建工作流 / STEP 00 草稿：右侧展示当前创作准备进度，不复用上一个项目的进度 */
  prepWorkbench?: WorkbenchProfilePanelData | null;
  /** 当前账号 ID：设置 Tab 的明暗外观按账号隔离，未传时隐藏外观开关 */
  userId?: string;
  /** 面板是否展开；收起时只释放布局宽度，噜噜形象交给聊天区顶部入口 */
  open: boolean;
  onClose: () => void;
  /** Home 传入的真实页面状态；未传时按项目状态兑底 */
  luluActionKey?: LuluActionKey;
}

export type ProfileTabKey = "progress" | "references" | "history" | "settings";

interface ProfileTabMeta {
  key: ProfileTabKey;
  label: string;
  icon: LucideIcon;
}

const PROFILE_TABS: ProfileTabMeta[] = [
  { key: "progress", label: "进度", icon: List },
  { key: "references", label: "资料", icon: BookOpen },
  { key: "history", label: "历史", icon: History },
  { key: "settings", label: "设置", icon: SettingsIcon },
];

const PROFILE_EXCERPT_MAX = 160;

type ProfileBadgeTone = "ok" | "warn" | "bad" | "neutral";

interface ProfileReferenceItem {
  id: string;
  title: string;
  sourceLabel: string;
  verifyLabel: string;
  verifyTone: ProfileBadgeTone;
  displayLabel: string;
  displayTone: ProfileBadgeTone;
  summary: string;
  url?: string;
  sourceAnnotation?: string;
  excerpt: string;
}

const profileVerifyTone = (status: string): ProfileBadgeTone => {
  if (status === "verified" || status === "not_required") return "ok";
  if (status === "failed") return "bad";
  if (status === "pending" || status === "manual_review" || status === "unverified") return "warn";
  return "neutral";
};

const profileDisplayTone = (status: string): ProfileBadgeTone => {
  if (status === "ready") return "ok";
  if (status === "unusable") return "bad";
  if (
    status === "reading" ||
    status === "organizing" ||
    status === "partial" ||
    status === "needs_supplement"
  ) {
    return "warn";
  }
  return "neutral";
};

const profileReferenceItems = (
  prep: PreparationState | null | undefined,
  sources: ProjectSource[] | undefined,
): ProfileReferenceItem[] => {
  const references: PreparationReference[] = Array.isArray(prep?.references) ? prep.references : [];
  if (references.length) {
    return references.map((reference: PreparationReference) => {
      const display = preparationReferenceDisplayStatus(reference, prep ?? undefined);
      const verificationStatus = reference.sourceVerification?.status ?? "";
      const verifyLabel = isReferenceVerificationStatus(verificationStatus)
        ? REFERENCE_VERIFICATION_STATUS_LABELS[verificationStatus]
        : "来源未核验";
      const sourceLabel = isReferenceSourceType(reference.sourceType)
        ? REFERENCE_SOURCE_TYPE_LABELS[reference.sourceType]
        : "其他来源";
      const content = String(reference.content || "").trim();
      return {
        id: reference.id,
        title: reference.title || "未命名资料",
        sourceLabel,
        verifyLabel,
        verifyTone: profileVerifyTone(verificationStatus),
        displayLabel: display.label,
        displayTone: profileDisplayTone(display.status),
        summary: display.summary,
        url: reference.url || undefined,
        sourceAnnotation: reference.sourceAnnotation?.trim() || undefined,
        excerpt:
          content.length > PROFILE_EXCERPT_MAX
            ? `${content.slice(0, PROFILE_EXCERPT_MAX)}…`
            : content,
      };
    });
  }
  const fallback: ProjectSource[] = Array.isArray(sources) ? sources : [];
  return fallback.map((source: ProjectSource) => ({
    id: source.id,
    title: source.name || "上传资料",
    sourceLabel: "上传资料",
    verifyLabel: "来源信息未记录",
    verifyTone: "neutral",
    displayLabel: "已添加",
    displayTone: "neutral",
    summary: "历史项目上传的资料文件。",
    excerpt: "",
  }));
};

interface PrepProfileRow {
  key: "core" | "questions" | "references" | "private";
  title: string;
  detail: string;
}

interface PrepProfileSummaryRow {
  label: string;
  value: string;
}

interface PrepProfileView {
  rows: PrepProfileRow[];
  labels: Record<PrepProfileRow["key"], string>;
  tones: Record<PrepProfileRow["key"], string>;
  icons: Record<PrepProfileRow["key"], string>;
  done: number;
  saveLabel: string;
  saveClass: string;
  summaryRows: PrepProfileSummaryRow[];
}

const prepToneClass = (tone: string): string =>
  tone === "ok" ? "done" : tone === "warn" ? "warn" : tone === "danger" ? "bad" : tone === "busy" ? "live" : "";

const prepStateClass = (tone: string): string =>
  tone === "ok" ? "done" : tone === "warn" || tone === "danger" ? "warn" : tone === "busy" ? "live" : "";

const buildPrepProfileView = (data: WorkbenchProfilePanelData): PrepProfileView => {
  const prep = data.prep;
  const statuses = workbenchModuleStatuses(prep, prep.coreInfo, data.precheckBusy);
  const rows: PrepProfileRow[] = [
    {
      key: "core",
      title: "核心信息点",
      detail:
        prep.coreInfo.creationType === "product"
          ? prep.coreInfo.productName || "填写产品传播信息"
          : prep.coreInfo.creationType === "disease"
            ? prep.coreInfo.diseaseArea || "填写疾病领域"
            : "填写核心传播信息",
    },
    {
      key: "questions",
      title: "GEO 已有产品及问题",
      detail: selectedQuestions(prep).length
        ? selectedQuestions(prep)
            .slice(0, 2)
            .map((item) => item.text)
            .join(" / ")
        : "从 GEO 获取或手动补充",
    },
    {
      key: "references",
      title: "已发表科普资料",
      detail: prep.references.length
        ? `${prep.references.length} 份资料`
        : "上传、公开文章或内部资料",
    },
    {
      key: "private",
      title: "私域资料库",
      detail: "即将上线",
    },
  ];
  const labels: Record<PrepProfileRow["key"], string> = {
    core: statuses.core.label === "已填写" ? "已完成" : statuses.core.label,
    questions: statuses.questions.label,
    references: statuses.references.label,
    private: statuses.private.label,
  };
  const tones: Record<PrepProfileRow["key"], string> = {
    core: statuses.core.tone,
    questions: statuses.questions.tone,
    references: statuses.references.tone,
    private: statuses.private.tone,
  };
  const icons: Record<PrepProfileRow["key"], string> = {
    core: statuses.core.icon,
    questions: statuses.questions.icon,
    references: statuses.references.icon,
    private: statuses.private.icon,
  };
  const done = rows.filter((row) => statuses[row.key].tone === "ok").length;
  const saveLabel = data.saved ? "草稿已保存" : data.hasDraft ? "有未保存修改" : "尚未保存草稿";
  const saveClass = data.dirty ? "is-dirty" : data.saved ? "is-saved" : "";
  const summaryRows: PrepProfileSummaryRow[] = [
    {
      label: "关联产品 / 疾病领域",
      value: prep.coreInfo.productName
        ? `${prep.coreInfo.productName}${
            prep.coreInfo.diseaseArea ? ` · ${prep.coreInfo.diseaseArea}` : ""
          }`
        : prep.coreInfo.diseaseArea || "待填写",
    },
    { label: "目标患者", value: prep.coreInfo.targetPatients || "待填写" },
    { label: "已选问题数量", value: String(selectedQuestions(prep).length) },
    {
      label: "上传资料数量",
      value: String(prep.references.filter((item) => item.kind === "uploaded").length),
    },
    { label: "有效依据数量", value: String(validEvidenceCount(prep)) },
    { label: "待处理风险数量", value: String(pendingRiskCount(prep)) },
  ];
  return { rows, labels, tones, icons, done, saveLabel, saveClass, summaryRows };
};

export function ProfilePanel({ p, recent = false, recentProject = null, settings, open, onClose, openArtifact, onOpenRecent, onSettings, prepWorkbench = null, userId, luluActionKey }: ProfilePanelProps) {
  const recentTarget = recentProject ?? (recent ? p : null);
  const configured = Boolean(settings.deepseek.configured);
  const actionKey = luluActionKey ?? luluAction(p, configured);
  const action = luluActions[actionKey];
  const [tab, setTab] = useState<ProfileTabKey>("progress");
  const [expandedRef, setExpandedRef] = useState<string | null>(null);
  const [modeAuto, setModeAuto] = useState<boolean>(Boolean(settings.mode?.auto));
  const [modeBusy, setModeBusy] = useState(false);
  const [modeError, setModeError] = useState("");
  const modeLockRef = useRef(false);
  const [appearance, setAppearance] = useState<AppearanceMode>(() => readAppearance(userId ?? null).mode);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const steps = useMemo(
    () => (p && Array.isArray(p.clips) ? pipelineSteps(p, p.status === "running") : []),
    [p],
  );
  const events = useMemo(() => (p ? consistentProfileEvents(p) : []), [p]);
  const approved = useMemo<ApprovedVersionInfo[]>(() => (p ? approvedVersions(p) : []), [p]);
  const prepView = useMemo<PrepProfileView | null>(
    () => (prepWorkbench ? buildPrepProfileView(prepWorkbench) : null),
    [prepWorkbench],
  );
  const references = useMemo<ProfileReferenceItem[]>(
    () => profileReferenceItems(prepWorkbench ? prepWorkbench.prep : p?.preparation, p?.sources),
    [prepWorkbench, p],
  );
  useEffect(() => {
    setModeAuto(Boolean(settings.mode?.auto));
  }, [settings.mode?.auto]);
  useEffect(() => {
    setAppearance(readAppearance(userId ?? null).mode);
  }, [userId]);
  const done = steps.filter((s) => s.done).length;
  const today = PROFILE_DATE_FORMAT.format(new Date());

  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number): void => {
    const count = PROFILE_TABS.length;
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % count;
    else if (event.key === "ArrowLeft") next = (index - 1 + count) % count;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    else return;
    event.preventDefault();
    setTab(PROFILE_TABS[next].key);
    tabRefs.current[next]?.focus();
  };

  const jumpToStep = (key: string): void => {
    window.dispatchEvent(new CustomEvent("workflow-jump-step", { detail: { key } }));
  };

  const changeMode = async (next: boolean): Promise<void> => {
    if (modeLockRef.current || next === modeAuto) return;
    modeLockRef.current = true;
    setModeBusy(true);
    setModeError("");
    const previous = modeAuto;
    setModeAuto(next);
    try {
      await requestJson<WorkshopSettings>(
        "/api/settings",
        { method: "PUT", data: { mode: { auto: next } } },
        "保存工作流模式失败",
      );
    } catch (error) {
      setModeAuto(previous);
      setModeError(error instanceof Error ? error.message : "保存工作流模式失败，请稍后重试");
    } finally {
      modeLockRef.current = false;
      setModeBusy(false);
    }
  };

  const changeAppearance = (mode: AppearanceMode): void => {
    if (!userId) return;
    writeAppearance(userId, { mode });
    applyAppearance(mode);
    setAppearance(mode);
  };

  const activeTabIndex = Math.max(0, PROFILE_TABS.findIndex((item) => item.key === tab));

  return (
    <aside id="profile-panel" className={`profile ${open ? "open" : "closed"}`} data-open={open} aria-label="工作档案" aria-hidden={!open}>
      <button type="button" className="profile-close" onClick={onClose} aria-label="关闭面板" title="关闭面板">
        <Icon name="close" size={18} />
      </button>
      <div className="profile-head">
        <div className="profile-hero" aria-label={`噜噜正在${action.label}`}>
          <LuluCharacter size={88} actionKey={actionKey} />
        </div>
        <p className="ptabs-status">
          <span className="ptabs-status-action">
            <Icon name={action.icon} size={13} />
            {action.label}
          </span>
          <span className="ptabs-status-sep" aria-hidden="true">·</span>
          <span className={`ptabs-status-conn${configured ? "" : " is-offline"}`}>
            {configured ? "总控已连接" : "待连接总控"}
          </span>
        </p>
      </div>
      <div className="ptabs-bar" role="tablist" aria-label="工作档案内容切换">
        <span
          className="ptab-indicator"
          aria-hidden="true"
          style={{ transform: `translateX(${activeTabIndex * 100}%)` }}
        />
        {PROFILE_TABS.map((item: ProfileTabMeta, index: number) => {
          const TabIcon = item.icon;
          const active = tab === item.key;
          return (
            <Tooltip key={item.key}>
              <TooltipTrigger asChild>
                <button
                  ref={(node: HTMLButtonElement | null) => {
                    tabRefs.current[index] = node;
                  }}
                  type="button"
                  role="tab"
                  id={`profile-tab-${item.key}`}
                  aria-selected={active}
                  aria-controls={`profile-tabpanel-${item.key}`}
                  tabIndex={active ? 0 : -1}
                  aria-label={item.label}
                  className={`ptab${active ? " is-active" : ""}`}
                  onClick={() => setTab(item.key)}
                  onKeyDown={(event: ReactKeyboardEvent<HTMLButtonElement>) => onTabKeyDown(event, index)}
                >
                  <TabIcon size={20} aria-hidden="true" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{item.label}</TooltipContent>
            </Tooltip>
          );
        })}
      </div>
      <div className="profile-scroll">
        <div
          className="ptabs-panel"
          role="tabpanel"
          id={`profile-tabpanel-${tab}`}
          aria-labelledby={`profile-tab-${tab}`}
        >
          {tab === "progress" ? (
            prepWorkbench && prepView ? (
              <>
                <section className="profile-section prep-profile-section" aria-label="创作准备进度">
                  <div className="section-head">
                    创作准备进度
                    <span className="section-meta">{prepView.done}/4</span>
                  </div>
                  <p className={`prep-profile-save ${prepView.saveClass}`}>{prepView.saveLabel}</p>
                  <div className="task-list">
                    {prepView.rows.map((row: PrepProfileRow) => {
                      const tone = prepView.tones[row.key];
                      return (
                        <button
                          key={row.key}
                          type="button"
                          className="task-row prep-profile-row"
                          onClick={() => prepWorkbench.onJump(row.key)}
                          aria-label={`定位到${row.title}模块，当前状态：${prepView.labels[row.key]}`}
                        >
                          <span className={`task-ico ${prepToneClass(tone)}`}>
                            <Icon name={tone === "ok" ? "checkMark" : prepView.icons[row.key]} size={15} />
                          </span>
                          <span className="task-main">
                            <strong>{row.title}</strong>
                            <span>{row.detail}</span>
                          </span>
                          <span className={`task-state ${prepStateClass(tone)}`}>{prepView.labels[row.key]}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
                <section className="profile-section" aria-label="创作准备摘要">
                  <div className="section-head">创作准备摘要</div>
                  <dl className="prep-profile-summary">
                    {prepView.summaryRows.map((row: PrepProfileSummaryRow) => (
                      <div key={row.label}>
                        <dt>{row.label}</dt>
                        <dd>{row.value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              </>
            ) : (
              <section className="profile-section" aria-label="制作进度">
                <div className="section-head">
                  制作进度
                  <span className="section-meta">{p ? `${done}/${steps.length || 6}` : ""}</span>
                </div>
                {p ? (
                  <div className="task-list">
                    {steps.map((s) => {
                      const live = s.tone === "live" || (Boolean(s.active) && s.tone !== "warn");
                      return (
                        <div key={s.key} className={`task-row ptabs-step-row${live ? " is-live" : ""}`}>
                          <button
                            type="button"
                            className="ptabs-step-main"
                            onClick={() => jumpToStep(s.key)}
                            aria-label={`跳转到步骤：${s.label}`}
                          >
                            <span className={`task-ico ${s.tone === "done" ? "done" : ""} ${live ? "live" : ""} ${s.tone === "warn" ? "warn" : ""}`}>
                              <Icon name={s.done ? "check" : s.icon} size={15} />
                            </span>
                            <span className="task-main">
                              <strong>{s.label}</strong>
                            </span>
                            <span className={`task-state ${s.tone ?? ""}`}>
                              {s.stateLabel ?? (s.done ? "完成" : s.active ? "进行中" : "待运行")}
                            </span>
                          </button>
                          {s.open ? (
                            <button
                              type="button"
                              className="ptabs-step-open"
                              onClick={() => {
                                if (s.open) openArtifact(s.open);
                              }}
                              aria-label={`打开${s.label}内容`}
                              title={`打开${s.label}`}
                            >
                              <ExternalLink size={14} aria-hidden="true" />
                            </button>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="profile-empty">
                    {prepWorkbench
                      ? "发送第一条需求后，这里会显示三个 Agent 与制作的进度。"
                      : "当前会话不是工作流，暂无制作进度。打开工作流后，这里会显示各阶段进度。"}
                  </p>
                )}
              </section>
            )
          ) : null}
          {tab === "references" ? (
            <section className="profile-section" aria-label="参考资料">
              <div className="section-head">
                参考资料
                <span className="section-meta">{references.length}</span>
              </div>
              {references.length ? (
                <div className="ptabs-ref-list">
                  {references.map((item: ProfileReferenceItem) => {
                    const expanded = expandedRef === item.id;
                    return (
                      <div key={item.id} className={`ptabs-ref${expanded ? " is-open" : ""}`}>
                        <button
                          type="button"
                          className="ptabs-ref-head"
                          aria-expanded={expanded}
                          aria-controls={`profile-ref-${item.id}`}
                          onClick={() => setExpandedRef(expanded ? null : item.id)}
                        >
                          <span className="ptabs-ref-caret" aria-hidden="true">
                            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          </span>
                          <span className="ptabs-ref-main">
                            <strong title={item.title}>{item.title}</strong>
                            <span className="ptabs-ref-meta">
                              <span className="ptabs-badge">{item.sourceLabel}</span>
                              <span className={`ptabs-badge is-${item.verifyTone}`}>{item.verifyLabel}</span>
                              <span className={`ptabs-badge is-${item.displayTone}`}>{item.displayLabel}</span>
                            </span>
                            {item.sourceAnnotation ? (
                              <span className="ptabs-ref-summary">来源标注：{item.sourceAnnotation}</span>
                            ) : null}
                          </span>
                        </button>
                        {expanded ? (
                          <div className="ptabs-ref-detail" id={`profile-ref-${item.id}`}>
                            {item.summary ? <p className="ptabs-ref-summary">{item.summary}</p> : null}
                            {item.url ? (
                              <UniversalLink
                                className="ptabs-ref-link"
                                to={item.url}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {item.url}
                              </UniversalLink>
                            ) : null}
                            <p className="ptabs-ref-excerpt">
                              {item.excerpt || "暂无可展示的正文摘录。"}
                            </p>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="profile-empty">当前项目还没有参考资料，可在 STEP 00 中添加公开文章、上传文件或内部资料。</p>
              )}
            </section>
          ) : null}
          {tab === "history" ? (
            <>
              {prepWorkbench?.recentWorkflow ? (
                <section className="profile-recent" aria-label="最近工作流">
                  <div className="profile-recent-head">
                    <Icon name="film" size={14} />
                    <span>最近工作流（非当前创作准备）</span>
                  </div>
                  <strong title={prepWorkbench.recentWorkflow.title}>{prepWorkbench.recentWorkflow.title}</strong>
                  {onOpenRecent ? (
                    <button
                      type="button"
                      className="profile-recent-open"
                      onClick={() => onOpenRecent(prepWorkbench.recentWorkflow?.id || "")}
                      aria-label={`打开工作流 ${prepWorkbench.recentWorkflow.title}`}
                    >
                      打开该工作流
                      <Icon name="chevron" size={13} />
                    </button>
                  ) : null}
                </section>
              ) : null}
              {recentTarget ? (
                <section className="profile-recent" aria-label="最近工作流">
                  <div className="profile-recent-head">
                    <Icon name="film" size={14} />
                    <span>最近工作流（非当前对话）</span>
                  </div>
                  <strong title={getConversationDisplayTitle(recentTarget)}>
                    {getConversationDisplayTitle(recentTarget)}
                  </strong>
                  {onOpenRecent && recentTarget.id ? (
                    <button
                      type="button"
                      className="profile-recent-open"
                      onClick={() => onOpenRecent(recentTarget.id as string)}
                      aria-label={`打开工作流 ${getConversationDisplayTitle(recentTarget)}`}
                    >
                      打开该工作流
                      <Icon name="chevron" size={13} />
                    </button>
                  ) : null}
                </section>
              ) : null}
              {p ? (
                <>
                  <section className="profile-section" aria-label="获批历史版本">
                    <div className="section-head">
                      获批历史版本
                      <span className="section-meta">{approved.length}</span>
                    </div>
                    {approved.length ? (
                      <div className="task-list">
                        {approved.map((info: ApprovedVersionInfo) => (
                          <div key={info.version} className="task-row ptabs-version-row">
                            <span className={`task-ico ${info.current ? "done" : ""}`}>
                              <Icon name="check" size={15} />
                            </span>
                            <span className="task-main">
                              <strong>
                                成片 v{info.version}
                                {info.current ? " · 当前版本" : ""}
                              </strong>
                              <span>{info.at ? stamp(info.at) : "时间未记录"}</span>
                            </span>
                            {info.current ? (
                              <button
                                type="button"
                                className="ptabs-step-open"
                                onClick={() => openArtifact({ tab: "edit", title: "剪辑成片" })}
                                aria-label={`打开当前成片 v${info.version}`}
                                title="打开当前成片"
                              >
                                <ExternalLink size={14} aria-hidden="true" />
                              </button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="profile-empty">还没有通过医学审核的成片版本。</p>
                    )}
                  </section>
                  <section className="profile-section" aria-label="项目事件动态">
                    <div className="section-head">
                      项目动态
                      <span className="section-meta">{today}</span>
                    </div>
                    {events.length
                      ? events
                          .slice(-8)
                          .reverse()
                          .map((e) => (
                            <div key={e.id} className="task-row">
                              <span className={`task-ico ${e.kind === "error" ? "bad" : ""}`}>
                                <Icon name="check" size={14} />
                              </span>
                              <span className="task-main">
                                <strong>{e.message}</strong>
                                <span>{stamp(e.at)}</span>
                              </span>
                            </div>
                          ))
                      : <p className="profile-empty">还没有工作流操作记录。</p>}
                  </section>
                </>
              ) : !prepWorkbench?.recentWorkflow && !recentTarget ? (
                <p className="profile-empty">
                  {prepWorkbench ? "还没有工作流操作记录。" : "当前会话不是工作流，暂无项目动态。"}
                </p>
              ) : null}
            </>
          ) : null}
          {tab === "settings" ? (
            <>
              <section className="profile-section" aria-label="工作流模式">
                <div className="section-head">工作流模式</div>
                <div className="ptabs-mode" role="radiogroup" aria-label="工作流模式" aria-busy={modeBusy}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!modeAuto}
                    className={`ptabs-mode-opt${!modeAuto ? " is-active" : ""}`}
                    disabled={modeBusy}
                    onClick={() => { void changeMode(false); }}
                  >
                    手动
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={modeAuto}
                    className={`ptabs-mode-opt${modeAuto ? " is-active" : ""}`}
                    disabled={modeBusy}
                    onClick={() => { void changeMode(true); }}
                  >
                    自动
                  </button>
                </div>
                <p className="ptabs-hint">
                  {modeBusy
                    ? "正在保存…"
                    : modeAuto
                      ? "自动模式：确认创作准备后按步骤自动推进到成片。"
                      : "手动模式：每一步确认后再继续。"}
                </p>
                {modeError ? <p className="ptabs-inline-error" role="alert">{modeError}</p> : null}
              </section>
              {userId ? (
                <section className="profile-section" aria-label="明暗外观">
                  <div className="section-head">明暗外观</div>
                  <div className="ptabs-appearance">
                    <AppearanceSwitch mode={appearance} onChange={changeAppearance} />
                  </div>
                </section>
              ) : null}
              <section className="profile-section" aria-label="完整设置">
                <button
                  type="button"
                  className="ptabs-more-settings"
                  onClick={() => onSettings?.()}
                  disabled={!onSettings}
                >
                  完整设置
                </button>
              </section>
            </>
          ) : null}
        </div>
      </div>
    </aside>
  );
}

interface StrategyDraftOption {
  id: string;
  name: string;
  tagline: string;
  coreMessage: string;
  objective: string;
  bestFor: string;
  facts: string;
  boundaries: string;
}

interface StrategyWorkspaceProps {
  p: Project;
  running: boolean;
  perform: Perform;
  onGuard: GuardedAction;
  onSaveGuarded: GuardedSave;
  onRegisterGuard?: RegisterDirtyGuard;
  step: WorkflowStepModel;
  collapsed: boolean;
  onToggleCollapse: () => void;
  notice?: string;
}

function StrategyWorkspace({ p, running, perform, onGuard, onSaveGuarded, onRegisterGuard, step, collapsed, onToggleCollapse, notice }: StrategyWorkspaceProps) {
  const plan = p.strategyPlan;
  const ingestion = p.ingestion;
  const [drawer, setDrawer] = useState<StrategyDrawerRequest | null>(null);
  const [linkedDetail, setLinkedDetail] = useState<StrategyDetailRequest | null>(null);
  const openStrategyDetail = (optionId: string, detail: StrategyDetailKind): void => {
    if (detail === "coverage" || detail === "questions") {
      setLinkedDetail({ kind: detail, optionId });
      return;
    }
    setDrawer({ kind: "evidence", optionId, tab: detail });
  };
  const selected = p.selectedStrategyId || plan?.selectedId;
  const [editing, setEditing] = useState<boolean>(false);
  const [draft, setDraft] = useState<StrategyDraftOption[] | null>(null);
  const [baseline, setBaseline] = useState<StrategyDraftOption[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [leaveOpen, setLeaveOpen] = useState(false);
  const savingRef = useRef(false);
  const discardRef = useRef<() => void>(() => {});
  const saveRef = useRef<() => Promise<boolean>>(async () => false);
  const { changedFields, isDirty } = usePlanEditorGuard<StrategyDraftOption[]>({
    editing,
    draft,
    baseline,
    guardId: `strategy:${p.id}`,
    guardLabel: "患教策略",
    onRegisterGuard,
    discardRef,
    saveRef,
  });
  const switchLocked = Boolean(
    selected &&
      (p.scriptPlan ||
        p.storyboardPlan ||
        (p.clips?.length ?? 0) > 0 ||
        p.editPlan ||
        p.characterImage ||
        p.artifact ||
        p.review),
  );
  const switchLockReason =
    "当前工作流已基于所选策略生成剧本、分镜、图片/视频或成片。为避免清空后续内容，暂不支持切换患教策略；如需更换策略，请先保留当前成果，再新建工作流。";
  const generate = () =>
    onGuard("重新生成患教策略", () => {
      void perform(
        () =>
          request(`/api/projects/${p.id}/strategy`, {
            requirement: p.preparation ? "" : p.brief,
          }),
        true,
      );
    });
  const choose = (strategyId: string) => {
    if (switchLocked) return;
    void perform(() => request(`/api/projects/${p.id}/strategy/select`, { strategyId }), true);
  };
  const closeEditor = () => {
    setEditing(false);
    setDraft(null);
    setBaseline(null);
    setLeaveOpen(false);
    setSaveError("");
  };
  const startEdit = () => {
    const next = (plan?.options || []).map((option) => ({
      id: option.id,
      name: option.name || "",
      tagline: option.tagline || "",
      coreMessage: option.coreMessage || "",
      objective: option.objective || "",
      bestFor: option.bestFor || "",
      facts: (option.facts || []).join("\n"),
      boundaries: (option.boundaries || []).join("\n"),
    }));
    setDraft(next);
    setBaseline(next.map((option) => ({ ...option })));
    setEditing(true);
    setSaveError("");
    setLeaveOpen(false);
  };
  const saveDraft = async (): Promise<boolean> => {
    const current = draft;
    if (!current || savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    setSaveError("");
    try {
      const saved = await onSaveGuarded("修改患教策略", async () => {
        await perform(async () => {
          await request(`/api/projects/${p.id}/plan`, {
            kind: "strategy",
            data: {
              options: current.map((option) => ({
                ...option,
                facts: option.facts.split("\n").map((x) => x.trim()).filter(Boolean),
                boundaries: option.boundaries.split("\n").map((x) => x.trim()).filter(Boolean),
              })),
            },
          });
        }, true);
      });
      if (!saved) return false;
      closeEditor();
      return true;
    } catch (error) {
      setSaveError(dirtyErrorMessage(error));
      throw error;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  discardRef.current = closeEditor;
  saveRef.current = saveDraft;
  const requestCloseEdit = () => {
    if (saving) return;
    if (isDirty) {
      setLeaveOpen(true);
      return;
    }
    closeEditor();
  };
  const handleSave = () => {
    void saveDraft().catch(() => {});
  };
  const patchDraft = (index: number, key: keyof StrategyDraftOption, value: string) =>
    setDraft((prev) => prev.map((option, i) => (i === index ? { ...option, [key]: value } : option)));
  if (!ingestion && !plan && !p.materials && !(running && p.phase === "strategy")) return null;
  return (
    <WorkflowStepCard
      step={step}
      kicker="STEP 01 · 患教策略"
      heading="从资料到可执行策略"
      description="噜噜会先整理证据，再给出三套不同方向。选择后才进入剧情与脚本。"
      notice={notice}
      showStatus={false}
      className="strategy-workspace"
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
      actions={plan ? (
        <div className="plan-head-actions">
          <button
            type="button"
            className="plan-edit-toggle strategy-source-btn"
            onClick={() => setDrawer({ kind: "sources" })}
          >
            <Icon name="file" size={14} />
            资料理解
          </button>
          {!running && (
            <button type="button" className="plan-edit-toggle" onClick={() => (editing ? requestCloseEdit() : startEdit())} disabled={saving}>
              {editing ? "取消编辑" : "编辑"}
            </button>
          )}
        </div>
      ) : undefined}
    >
      {editing && draft && (
        <>
        <div className="plan-editor">
          {draft.map((option, index) => (
            <fieldset key={option.id}>
              <legend>方案 {String(index + 1).padStart(2, "0")}</legend>
              <label>名称<input value={option.name} onChange={(e) => patchDraft(index, "name", e.target.value)} /></label>
              <label>副标题<input value={option.tagline} onChange={(e) => patchDraft(index, "tagline", e.target.value)} /></label>
              <label>一句话主张<textarea rows={2} value={option.coreMessage} onChange={(e) => patchDraft(index, "coreMessage", e.target.value)} /></label>
              <label>教育目标<textarea rows={2} value={option.objective} onChange={(e) => patchDraft(index, "objective", e.target.value)} /></label>
              <label>适合<textarea rows={2} value={option.bestFor} onChange={(e) => patchDraft(index, "bestFor", e.target.value)} /></label>
              <label>事实依据<small>每行一条</small><textarea rows={4} value={option.facts} onChange={(e) => patchDraft(index, "facts", e.target.value)} /></label>
              <label>医学边界<small>每行一条</small><textarea rows={3} value={option.boundaries} onChange={(e) => patchDraft(index, "boundaries", e.target.value)} /></label>
            </fieldset>
          ))}
          <PlanSaveBar
            changedFields={changedFields}
            saving={saving}
            disabled={running}
            error={saveError}
            onDiscard={requestCloseEdit}
            onSave={handleSave}
          />
        </div>
        <DirtyConfirmDialog
          open={leaveOpen}
          changedFields={changedFields}
          contextLabel="患教策略"
          onContinue={() => setLeaveOpen(false)}
          onDiscard={closeEditor}
          onSaveAndLeave={async () => {
            const saved = await saveDraft();
            if (!saved) return false;
          }}
        />
        </>
      )}
      {ingestion && (
        <div className="ingestion-card">
          <div className="ingestion-line">
            <span className="ingestion-icon"><Icon name={ingestion.status === "ready" ? "check" : "refresh"} size={16} /></span>
            <div><strong>{ingestion.message}</strong><small>{ingestion.status === "ready" ? "已建立可追溯证据索引" : "请保持页面打开，完成后会自动进入策略分析"}</small></div>
            <b>{ingestion.progress || 0}%</b>
          </div>
          <RealProgress value={ingestion.progress} />
          {p.sources?.length > 0 && (
            <div className="source-summary">
              {p.sources.map((source) => (
                <span key={source.id}><Icon name="file" size={14} /><b>{source.name}</b><em>{source.files?.length || 1} 个文件</em></span>
              ))}
            </div>
          )}
        </div>
      )}
      {plan?.preparationOutdated ? (
        <div className="strategy-switch-lock strategy-outdated-banner" role="status">
          创作准备信息已更新（准备版本 v{plan.generatedWithPreparationVersion || p.preparation?.preparationVersion || 1}），当前患教策略基于旧版本生成并已标记为过期；请先完成 STEP 00 资料合规预审，再重新生成患教策略。
        </div>
      ) : null}
      {plan && (plan.preparation || p.preparation) && (
        <div className="strategy-prep-link" role="note">
          <span className="prep-chip is-info">STEP 00 已确认</span>
          <div>
            <strong>本策略已关联创作准备</strong>
            <p>
              核心信息 {(plan.preparation?.coreInfo.coreMessages || p.preparation?.coreInfo.coreMessages || []).length} 条
              {" · "}患者问题 {(plan.preparation?.patientQuestions || []).filter((item) => p.preparation?.questions?.some((q) => q.id === item.id && q.selected)).length || (plan.preparation?.patientQuestions || []).length} 个
              {" · "}参考资料 {(plan.preparation?.references || p.preparation?.references || []).filter((item) => "included" in item ? item.included : true).length} 份
            </p>
            {(plan.preparation?.patientQuestions || []).length > 0 && (
              <div className="strategy-prep-tags">
                {(plan.preparation?.patientQuestions || []).slice(0, 4).map((item) => (
                  <span key={item.id || item.text}>{item.text}</span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {!plan && ingestion?.status === "ready" && !running && (
        <button className="strategy-generate" onClick={generate}>
          <span><Icon name="spark" size={18} /></span>
          <div><strong>生成 3 套患教策略</strong><small>噜噜 · 严格引用上传资料</small></div>
          <Icon name="chevron" size={18} />
        </button>
      )}
      {!plan && running && p.phase === "strategy" && <ContentSkeleton />}
      {plan && (
        <>
          {switchLocked && (
            <p className="strategy-switch-lock" id="strategy-switch-lock-reason" role="status">
              {switchLockReason}
            </p>
          )}
          <StrategyComparison
            plan={plan}
            preparation={p.preparation}
            selectedId={selected}
            running={running}
            locked={switchLocked}
            lockReasonId="strategy-switch-lock-reason"
            onChoose={choose}
            onOpenDetail={openStrategyDetail}
          />
          {plan.gaps?.length > 0 && (
            <details className="strategy-gaps"><summary>还有 {plan.gaps.length} 个待确认问题</summary><ul>{plan.gaps.map((item) => <li key={item}>{item}</li>)}</ul></details>
          )}
          <StrategyDrawer
            request={drawer}
            plan={plan}
            sources={p.sources}
            preparation={p.preparation}
            onClose={() => setDrawer(null)}
          />
          <StrategyDetailDialog
            request={linkedDetail}
            plan={plan}
            preparation={p.preparation}
            onClose={() => setLinkedDetail(null)}
          />
        </>
      )}
    </WorkflowStepCard>
  );
}

interface ProcessLedgerProps {
  p: Project;
  openArtifact: (target: ArtifactTarget) => void;
}

function ProcessLedger({ p, openArtifact }: ProcessLedgerProps) {
  const selectedStrategy = p.strategyPlan?.options?.find((o) => o.id === (p.selectedStrategyId || p.strategyPlan?.selectedId));
  const shots = p.storyboardPlan?.shots || [];
  const scenes = p.scriptPlan?.scenes || [];
  const scriptTotal = scriptDuration(p.scriptPlan, p.duration);
  const edits = p.editPlan?.items || [];
  const records = [
    { key: "strategy", title: "患教策略", done: Boolean(p.raw.strategy || p.strategyPlan), meta: selectedStrategy ? `已选「${selectedStrategy.name}」` : p.strategyPlan ? "已生成待选择" : "未开始" },
    { key: "script", title: "科普剧本", done: Boolean(p.scriptPlan), meta: p.scriptPlan ? `${p.scriptPlan.style || p.style || "写实短剧"} · ${scenes.length} 场 · ${scriptTotal ? `约 ${scriptTotal} 秒` : "时长待定"}` : "等待策略" },
    { key: "storyboard", title: "分镜提示词", done: Boolean(p.storyboardPlan), meta: p.storyboardPlan ? `${shots.length} 个镜头· 每镜 ${p.storyboardPlan.shotDuration || 10} 秒` : "等待剧本" },
    { key: "images", title: "分镜参考图", done: p.clips.length > 0 && p.clips.every((clip) => clip.image), meta: `${p.clips.filter((clip) => clip.image).length}/${p.clips.length || 0} 张` },
    { key: "videos", title: "分段视频", done: p.clips.length > 0 && p.clips.every((clip) => clip.video), meta: `${p.clips.filter((clip) => clip.video).length}/${p.clips.length || 0} 段` },
    { key: "compose", title: "剪辑成片", done: Boolean(p.artifact), meta: p.artifact ? `成片 v${p.artifact.version}` : p.editPlan ? `时间点${edits.length} 段` : "等待剪辑" },
  ];
  return <section className="process-ledger" aria-label="六步完整制作记录">
    <header><div><span>完整创作记录</span><h2>六步产物都保留在本次对话</h2></div><b>{records.filter((item) => item.done).length}/6</b></header>
    <div className="ledger-list">{records.map((record, index) => <article className={`ledger-step ${record.done ? "done" : ""}`} key={record.key}>
      <div className="ledger-index">{String(index + 1).padStart(2, "0")}</div>
      <div className="ledger-body">
        <div className="ledger-title"><strong>{record.title}</strong><span>{record.meta}</span></div>

        {record.key === "strategy" && selectedStrategy && (
          <div className="ledger-block">
            <p className="ledger-claim">{selectedStrategy.coreMessage}</p>
            <dl className="ledger-dl">
              <div><dt>适合</dt><dd>{selectedStrategy.bestFor || selectedStrategy.audience || "—"}</dd></div>
              <div><dt>教育目标</dt><dd>{selectedStrategy.objective}</dd></div>
              <div><dt>医学边界</dt><dd>{(selectedStrategy.boundaries || []).join("；") || "—"}</dd></div>
            </dl>
            {(selectedStrategy.facts || []).length > 0 && (
              <ul className="ledger-facts">{selectedStrategy.facts.map((fact) => <li key={fact}>{fact}</li>)}</ul>
            )}
          </div>
        )}
        {record.key === "strategy" && !selectedStrategy && p.strategyPlan?.options?.length > 0 && (
          <div className="ledger-block">
            <ul className="ledger-facts">{p.strategyPlan.options.map((option) => <li key={option.id}><b>{option.name}</b>：{option.coreMessage}</li>)}</ul>
          </div>
        )}

        {record.key === "script" && p.scriptPlan && (
          <div className="ledger-block">
            <p className="ledger-claim">{p.scriptPlan.logline}</p>
            <p className="ledger-synopsis">{p.scriptPlan.synopsis}</p>
            <ol className="ledger-scenes">{scenes.map((scene, i) => <li key={scene.id || i}>
              <header><b>{String(i + 1).padStart(2, "0")} {scene.title}</b><em>{scene.duration}s</em></header>
              <p>{scene.setting}</p>
              <p className="muted">{scene.action}</p>
              {(scene.dialogue || []).map((line, j) => <blockquote key={j}><b>{line.speaker}</b><span>{line.line}</span></blockquote>)}
            </li>)}</ol>
          </div>
        )}

        {record.key === "storyboard" && shots.length > 0 && (
          <div className="ledger-block">
            <ol className="ledger-shots">{shots.map((shot, i) => <li key={shot.id || i}>
              <header><b>{String(i + 1).padStart(2, "0")} {shot.title}</b><em>{p.storyboardPlan.shotDuration || 10}s</em></header>
              <p><span>画面</span>{shot.imagePrompt}</p>
              <p><span>运镜</span>{shot.videoPrompt}</p>
              <p><span>对白</span>{dialogueText(shot.dialogue)}</p>
              {shot.evidence && <p className="muted"><span>依据</span>{shot.evidence}</p>}
            </li>)}</ol>
          </div>
        )}

        {record.key === "images" && p.clips.some((clip) => clip.image) && <div className="ledger-media">{p.clips.map((clip) => clip.image && <figure key={clip.id}><Image src={clip.image} alt={clip.title} /><figcaption>{clip.title}</figcaption></figure>)}</div>}

        {record.key === "videos" && p.clips.some((clip) => clip.video) && <div className="ledger-media videos">{p.clips.map((clip) => clip.video && <figure key={clip.id}><video src={clip.video} poster={clip.image} controls preload="none" /><figcaption>{clip.title} · {clip.duration}s</figcaption></figure>)}</div>}

        {record.key === "compose" && (
          <div className="ledger-compose">
            {p.artifact && <video src={p.artifact.url} controls preload="none" poster={p.clips[0]?.image} />}
            {edits.length > 0 && (
              <ol className="ledger-timeline">{edits.map((item, i) => {
                const clip = p.clips.find((c) => c.id === item.clipId);
                return <li key={item.id || i}>
                  <b>{String(i + 1).padStart(2, "0")}</b>
                  <span>{clip?.title || "未命名"}</span>
                  <em>{item.trimStart}–{item.trimEnd}s</em>
                  <em>{item.transition === "cut" ? "直接切" : `${item.transition} ${item.transitionDuration}s`}</em>
                  <em>音量 {Math.round((item.volume ?? 1) * 100)}%</em>
                </li>;
              })}</ol>
            )}
            <p className="ledger-caption-note">字幕：{p.editPlan?.captions === false ? "未烧录" : "按脚本计划时序烧录"}</p>
            <button onClick={() => openArtifact({ tab: "edit", title: "剪辑成片" })}>{p.editPlan ? "继续编辑时间线" : "进入剪辑工作台"}</button>
          </div>
        )}

        {record.key !== "images" && record.key !== "videos" && record.key !== "compose" && p.raw[record.key] && (
          <div className="ledger-raw"><span>Agent 原始输出</span><pre>{p.raw[record.key]}</pre></div>
        )}
      </div>
    </article>)}</div>
    {p.events.length > 0 && <details className="ledger-events"><summary>查看全部执行日志（{p.events.length} 条）</summary><ol>{p.events.map((event) => <li key={event.id}><time>{stamp(event.at)}</time><span>{event.message}</span></li>)}</ol></details>}
  </section>;
}

const scriptStyles: Array<{ id: string; icon: string; title: string; note: string }> = [
  { id: "写实短剧", icon: "film", title: "写实短剧", note: "真实生活或就医场景，用冲突与改变推进" },
  { id: "卡通剧情", icon: "image", title: "卡通剧情", note: "用动画角色和视觉隐喻解释复杂知识" },
  { id: "长叙事", icon: "file", title: "长叙事", note: "以完整人物经历和情绪递进串联信息" },
];

const concreteScriptStyle = (value: string | undefined): string | null =>
  value && scriptStyles.some((item) => item.id === value) ? value : null;

const defaultScriptStyle = (project: Project): string => {
  const planStyle = concreteScriptStyle(project.scriptPlan?.style);
  if (planStyle) return planStyle;
  if (project.style && project.style !== "自动选择") {
    const projectStyle = concreteScriptStyle(project.style);
    if (projectStyle) return projectStyle;
  }
  return concreteScriptStyle(project.strategyPlan?.recommendedStyle) || "写实短剧";
};

interface ScriptDraftScene {
  title: string;
  setting: string;
  action: string;
  narration: string;
  dialogue: string;
}

interface ScriptDraft {
  title: string;
  logline: string;
  synopsis: string;
  scenes: ScriptDraftScene[];
}

interface ScriptWorkspaceProps {
  p: Project;
  running: boolean;
  perform: Perform;
  onGuard: GuardedAction;
  onSaveGuarded: GuardedSave;
  onRegisterGuard?: RegisterDirtyGuard;
  step: WorkflowStepModel;
  collapsed: boolean;
  onToggleCollapse: () => void;
  notice?: string;
  precheckLoading?: boolean;
  onPrecheck?: () => void;
}

const ScriptWorkspace = forwardRef<PrecheckWorkspaceHandle, ScriptWorkspaceProps>(function ScriptWorkspace({ p, running, perform, onGuard, onSaveGuarded, onRegisterGuard, step, collapsed, onToggleCollapse, notice, precheckLoading = false, onPrecheck }: ScriptWorkspaceProps, ref) {
  const plan = p.scriptPlan;
  const hasPlan = Boolean(plan);
  const resolvedStyle = defaultScriptStyle(p);
  const [style, setStyle] = useState<string>(() => resolvedStyle);
  const [direction, setDirection] = useState<string>("");
  const [editing, setEditing] = useState<boolean>(false);
  const [draft, setDraft] = useState<ScriptDraft | null>(null);
  const [baseline, setBaseline] = useState<ScriptDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [confirmingIndex, setConfirmingIndex] = useState<number | null>(null);
  const [configOpen, setConfigOpen] = useState<boolean>(() => !p.scriptPlan);
  const [activeSceneIndex, setActiveSceneIndex] = useState(0);
  const [showAllScenes, setShowAllScenes] = useState(false);
  const directionRef = useRef<HTMLTextAreaElement | null>(null);
  const savingRef = useRef(false);
  const discardRef = useRef<() => void>(() => {});
  const saveRef = useRef<() => Promise<boolean>>(async () => false);
  const draftRef = useRef<ScriptDraft | null>(null);
  const editingRef = useRef(false);
  const dirtyRef = useRef(false);
  const confirmLock = useRef(false);
  const locateCleanup = useRef<(() => void) | null>(null);
  const { changedFields, isDirty } = usePlanEditorGuard<ScriptDraft>({
    editing,
    draft,
    baseline,
    guardId: `script:${p.id}`,
    guardLabel: "科普剧本",
    onRegisterGuard,
    discardRef,
    saveRef,
  });
  useEffect(() => {
    draftRef.current = draft;
    editingRef.current = editing;
    dirtyRef.current = isDirty;
  }, [draft, editing, isDirty]);
  useEffect(() => () => {
    locateCleanup.current?.();
  }, []);
  useEffect(() => {
    setConfigOpen(!hasPlan);
  }, [hasPlan]);
  useEffect(() => {
    setStyle(resolvedStyle);
  }, [resolvedStyle]);
  useEffect(() => {
    const count = plan?.scenes?.length || 0;
    if (!count) {
      setActiveSceneIndex(0);
      setShowAllScenes(false);
      return;
    }
    setActiveSceneIndex((prev) => Math.min(prev, count - 1));
  }, [plan?.scenes?.length]);
  useEffect(() => {
    const el = directionRef.current;
    if (!el || !configOpen) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 44), 140)}px`;
  }, [direction, configOpen, style]);
  const buildScriptDraft = (): ScriptDraft => ({
    title: plan?.title || "",
    logline: plan?.logline || "",
    synopsis: plan?.synopsis || "",
    scenes: (plan?.scenes || []).map((scene) => ({
      title: scene.title || "",
      setting: scene.setting || "",
      action: scene.action || "",
      narration: scene.narration || "",
      dialogue: (scene.dialogue || []).map((line) => `${line.speaker || ""}：${line.line || ""}`).join("\n"),
    })),
  });
  const cloneScriptDraft = (value: ScriptDraft): ScriptDraft => ({
    ...value,
    scenes: value.scenes.map((scene) => ({ ...scene })),
  });
  const closeEditor = () => {
    editingRef.current = false;
    draftRef.current = null;
    setEditing(false);
    setDraft(null);
    setBaseline(null);
    setLeaveOpen(false);
    setSaveError("");
  };
  const startEdit = () => {
    const next = buildScriptDraft();
    draftRef.current = next;
    editingRef.current = true;
    setDraft(next);
    setBaseline(cloneScriptDraft(next));
    setEditing(true);
    setSaveError("");
    setLeaveOpen(false);
  };
  const saveDraft = async (): Promise<boolean> => {
    const current = draftRef.current || draft;
    if (!current || savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    setSaveError("");
    try {
      const saved = await onSaveGuarded("修改剧本", async () => {
        await perform(async () => {
          await requestJson(`/api/projects/${p.id}/plan`, {
            method: "PATCH",
            data: {
              kind: "script",
              data: {
                title: current.title,
                logline: current.logline,
                synopsis: current.synopsis,
                scenes: current.scenes.map((scene) => ({
                  title: scene.title,
                  setting: scene.setting,
                  action: scene.action,
                  narration: scene.narration,
                  dialogue: scene.dialogue
                    .split("\n")
                    .map((line) => line.trim())
                    .filter(Boolean)
                    .map((line) => {
                      const index = line.indexOf("：");
                      return index > 0
                        ? { speaker: line.slice(0, index), line: line.slice(index + 1) }
                        : { speaker: "", line };
                    }),
                })),
              },
            },
          });
        }, true);
      });
      if (!saved) return false;
      closeEditor();
      return true;
    } catch (error) {
      setSaveError(dirtyErrorMessage(error));
      throw error;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  const scheduleLocate = (key: string): void => {
    locateCleanup.current?.();
    locateCleanup.current = locatePrecheckAnchor(key);
  };
  const confirmVerification = async (index: number): Promise<boolean> => {
    const items = plan?.verificationItems || [];
    if (confirmLock.current || index < 0 || index >= items.length) return false;
    confirmLock.current = true;
    setConfirmingIndex(index);
    try {
      const existing = Array.isArray(plan?.verificationConfirmed) ? plan.verificationConfirmed : [];
      const next = items.map((_, i) => Boolean(existing[i]) || i === index);
      const saved = await onSaveGuarded("确认医学待核实项", async () => {
        await perform(() => requestJson(`/api/projects/${p.id}/plan`, {
          method: "PATCH",
          data: { kind: "script", data: { verificationConfirmed: next } },
        }), true);
      });
      return Boolean(saved);
    } finally {
      confirmLock.current = false;
      setConfirmingIndex(null);
    }
  };
  useImperativeHandle(ref, () => ({
    getPrecheckSnapshot: () => {
      if (editingRef.current && draftRef.current && dirtyRef.current) {
        const current = draftRef.current;
        return {
          dirty: true,
          data: {
            title: current.title,
            logline: current.logline,
            synopsis: current.synopsis,
            scenes: current.scenes.map((scene) => ({
              title: scene.title,
              setting: scene.setting,
              action: scene.action,
              narration: scene.narration,
              dialogue: scene.dialogue,
            })),
            verificationItems: plan?.verificationItems || [],
            verificationConfirmed: plan?.verificationConfirmed || [],
          },
        };
      }
      return plan ? { dirty: false, data: plan } : null;
    },
    focusFinding: (finding) => {
      if (finding.stage !== "script") return;
      if (finding.field === "verification") {
        scheduleLocate(`script:verification:${finding.verificationIndex ?? 0}`);
        return;
      }
      if (!editingRef.current) startEdit();
      const key = finding.sceneIndex !== undefined
        ? `script:scene:${finding.sceneIndex}:${finding.field}`
        : `script:top:${finding.field}`;
      scheduleLocate(key);
    },
    applyFindingFix: async (finding) => {
      if (finding.stage !== "script") return false;
      if (finding.fixMode === "confirm-verification") {
        const index = finding.verificationIndex ?? -1;
        return index >= 0 ? confirmVerification(index) : false;
      }
      const initial = buildScriptDraft();
      const base = editingRef.current && draftRef.current
        ? cloneScriptDraft(draftRef.current)
        : initial;
      let next: ScriptDraft;
      if (finding.sceneIndex === undefined) {
        if (finding.field === "title" || finding.field === "logline" || finding.field === "synopsis") {
          const applied = applyFindingToText(base[finding.field], finding);
          if (!applied.changed) return false;
          next = { ...base, [finding.field]: applied.value };
        } else {
          return false;
        }
      } else {
        const index = finding.sceneIndex;
        const scene = base.scenes[index];
        if (!scene) return false;
        const applied = applyFindingToText(
          finding.field === "title" ? scene.title
            : finding.field === "setting" ? scene.setting
              : finding.field === "action" ? scene.action
                : finding.field === "narration" ? scene.narration
                  : finding.field === "dialogue" ? scene.dialogue
                    : "",
          finding,
        );
        if (!applied.changed) return false;
        const updatedScene: ScriptDraftScene =
          finding.field === "title" ? { ...scene, title: applied.value }
            : finding.field === "setting" ? { ...scene, setting: applied.value }
              : finding.field === "action" ? { ...scene, action: applied.value }
                : finding.field === "narration" ? { ...scene, narration: applied.value }
                  : { ...scene, dialogue: applied.value };
        next = { ...base, scenes: base.scenes.map((item, i) => (i === index ? updatedScene : item)) };
      }
      if (!editingRef.current) {
        setBaseline(cloneScriptDraft(initial));
        setEditing(true);
        setSaveError("");
        setLeaveOpen(false);
        editingRef.current = true;
      }
      draftRef.current = next;
      setDraft(next);
      return true;
    },
    saveIfDirty: async () => {
      if (!editingRef.current || !dirtyRef.current) return true;
      return saveDraft();
    },
    revealScene: (index: number) => {
      setShowAllScenes(false);
      setActiveSceneIndex(index);
    },
  }));
  discardRef.current = closeEditor;
  saveRef.current = saveDraft;
  const requestCloseEdit = () => {
    if (saving) return;
    if (isDirty) {
      setLeaveOpen(true);
      return;
    }
    closeEditor();
  };
  const handleSave = () => {
    void saveDraft().catch(() => {});
  };
  const patchScene = (index: number, key: keyof ScriptDraftScene, value: string) =>
    setDraft((prev) => ({ ...prev, scenes: prev.scenes.map((scene, i) => (i === index ? { ...scene, [key]: value } : scene)) }));
  if (!p.selectedStrategyId && !plan) return null;
  const generate = () =>
    onGuard("重新生成剧本", () => {
      void perform(() => request(`/api/projects/${p.id}/script`, { style, direction }), true);
    });
  return (
    <WorkflowStepCard
      step={step}
      kicker="02 · 科普剧本"
      heading={plan?.title || "把患教策略写成可拍摄的故事"}
      description={plan ? "" : "选择表现风格。Agent 会严格沿用已选策略、资料依据和医学边界。"}
      notice={plan ? undefined : notice}
      showStatus={false}
      className="script-workspace"
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
      actions={plan && !running ? (
        <div className="plan-head-actions">
          <button
            type="button"
            className="plan-edit-toggle precheck-open-btn"
            onClick={() => onPrecheck?.()}
            disabled={saving || precheckLoading}
            aria-busy={precheckLoading}
          >
            <Icon name="check" size={14} />
            {precheckLoading ? "自检中…" : "医学合规自检"}
          </button>
          <button type="button" className="plan-edit-toggle" onClick={() => (editing ? requestCloseEdit() : startEdit())} disabled={saving}>
            {editing ? "取消编辑" : "编辑"}
          </button>
        </div>
      ) : undefined}
    >
      {editing && draft && (
        <>
        <div className="plan-editor">
          <label>剧本标题<input data-precheck-anchor="script:top:title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
          <label>一句话梗概<textarea data-precheck-anchor="script:top:logline" rows={2} value={draft.logline} onChange={(e) => setDraft({ ...draft, logline: e.target.value })} /></label>
          <label>故事梗概<textarea data-precheck-anchor="script:top:synopsis" rows={4} value={draft.synopsis} onChange={(e) => setDraft({ ...draft, synopsis: e.target.value })} /></label>
          {draft.scenes.map((scene, index) => (
            <fieldset key={index} data-annotation-shot={`script:${index}`}>
              <legend>第 {String(index + 1).padStart(2, "0")} 场</legend>
              <label>场景标题<input data-precheck-anchor={`script:scene:${index}:title`} value={scene.title} onChange={(e) => patchScene(index, "title", e.target.value)} /></label>
              <label>环境<textarea data-precheck-anchor={`script:scene:${index}:setting`} rows={2} value={scene.setting} onChange={(e) => patchScene(index, "setting", e.target.value)} /></label>
              <label>情节<textarea data-precheck-anchor={`script:scene:${index}:action`} rows={2} value={scene.action} onChange={(e) => patchScene(index, "action", e.target.value)} /></label>
              <label>对白<small>每行「角色：台词」</small><textarea data-precheck-anchor={`script:scene:${index}:dialogue`} rows={4} value={scene.dialogue} onChange={(e) => patchScene(index, "dialogue", e.target.value)} /></label>
              <label>旁白<textarea data-precheck-anchor={`script:scene:${index}:narration`} rows={2} value={scene.narration} onChange={(e) => patchScene(index, "narration", e.target.value)} /></label>
            </fieldset>
          ))}
          <PlanSaveBar
            changedFields={changedFields}
            saving={saving}
            disabled={running}
            error={saveError}
            onDiscard={requestCloseEdit}
            onSave={handleSave}
          />
        </div>
        <DirtyConfirmDialog
          open={leaveOpen}
          changedFields={changedFields}
          contextLabel="科普剧本"
          onContinue={() => setLeaveOpen(false)}
          onDiscard={closeEditor}
          onSaveAndLeave={async () => {
            const saved = await saveDraft();
            if (!saved) return false;
          }}
        />
        </>
      )}
      {plan && (
        <button
          type="button"
          className={`script-config-toggle ${configOpen ? "is-open" : ""}`}
          onClick={() => setConfigOpen((open) => !open)}
          aria-expanded={configOpen}
          aria-controls="script-config-panel"
        >
          <span className="script-config-toggle-dot" aria-hidden="true" />
          <span>当前风格：{resolvedStyle}</span>
          <span className="script-config-toggle-hint">调整风格 / 重新生成</span>
          <Icon name="chevron" size={14} />
        </button>
      )}
      {configOpen && (
        <div className="script-config-panel" id="script-config-panel">
          <div className="script-style-grid" role="group" aria-label="选择表现风格">
            {scriptStyles.map((item) => (
              <button key={item.id} type="button" className={style === item.id ? "selected" : ""} onClick={() => setStyle(item.id)} disabled={running} aria-pressed={style === item.id}>
                <span><Icon name={item.icon} size={18} /></span>
                <strong>{item.title}</strong>
                <small>{item.note}</small>
              </button>
            ))}
          </div>
          <div className="script-config-row">
            <label className="script-config-input">
              <span className="sr-only">补充创作要求</span>
              <textarea
                ref={directionRef}
                value={direction}
                onChange={(event) => setDirection(event.target.value)}
                maxLength={4000}
                rows={1}
                placeholder="补充创作要求（选填）：例如主要场景放在家庭中；语气温暖；避免儿童角色……"
                disabled={running}
              />
            </label>
            <button className="script-generate" type="button" onClick={generate} disabled={running}>
              <Icon name="spark" size={16} />
              {plan ? "重新生成剧本" : `生成${style}剧本`}
            </button>
          </div>
        </div>
      )}
      {!plan && running && p.phase === "script" && <ContentSkeleton layout="document" count={2} />}
      {plan && (
        <ScriptReader
          plan={plan}
          activeSceneIndex={activeSceneIndex}
          showAllScenes={showAllScenes}
          confirmingIndex={confirmingIndex}
          saving={saving}
          onSelectScene={(index) => {
            setShowAllScenes(false);
            setActiveSceneIndex(index);
          }}
          onToggleAllScenes={() => setShowAllScenes((value) => !value)}
          onConfirmVerification={(index) => { void confirmVerification(index); }}
        />
      )}
    </WorkflowStepCard>
  );
});

const videoDurations: number[] = [30, 40, 50, 60, 70, 80];

interface StoryboardDraftShot {
  title: string;
  visual: string;
  imagePrompt: string;
  videoPrompt: string;
  dialogue: string;
  evidence: string;
}

interface StoryboardWorkspaceProps {
  p: Project;
  running: boolean;
  perform: Perform;
  onMediaRequest?: (request: { kind: "images" | "videos" | "all"; clipId?: string; regenerate?: boolean }) => void;
  onGuard: GuardedAction;
  onSaveGuarded: GuardedSave;
  onRegisterGuard?: RegisterDirtyGuard;
  step: WorkflowStepModel;
  collapsed: boolean;
  onToggleCollapse: () => void;
  notice?: string;
  precheckLoading?: boolean;
  onPrecheck?: () => void;
}

const StoryboardWorkspace = forwardRef<PrecheckWorkspaceHandle, StoryboardWorkspaceProps>(function StoryboardWorkspace({ p, running, perform, onMediaRequest, onGuard, onSaveGuarded, onRegisterGuard, step, collapsed, onToggleCollapse, notice, precheckLoading = false, onPrecheck }: StoryboardWorkspaceProps, ref) {
  const plan = p.storyboardPlan;
  const hasPlan = Boolean(plan);
  const [duration, setDuration] = useState<number>(videoDurations.includes(p.storyboardPlan?.duration || p.duration) ? (p.storyboardPlan?.duration || p.duration) : 60);
  const [direction, setDirection] = useState<string>("");
  const [configOpen, setConfigOpen] = useState<boolean>(() => !p.storyboardPlan);
  const [expandedPrompts, setExpandedPrompts] = useState<Set<number>>(() => new Set());
  const [guideOpen, setGuideOpen] = useState(false);
  const directionRef = useRef<HTMLTextAreaElement | null>(null);
  const [editing, setEditing] = useState<boolean>(false);
  const [draft, setDraft] = useState<StoryboardDraftShot[] | null>(null);
  const [baseline, setBaseline] = useState<StoryboardDraftShot[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [leaveOpen, setLeaveOpen] = useState(false);
  const savingRef = useRef(false);
  const discardRef = useRef<() => void>(() => {});
  const saveRef = useRef<() => Promise<boolean>>(async () => false);
  const draftRef = useRef<StoryboardDraftShot[] | null>(null);
  const editingRef = useRef(false);
  const dirtyRef = useRef(false);
  const locateCleanup = useRef<(() => void) | null>(null);
  const { changedFields, isDirty } = usePlanEditorGuard<StoryboardDraftShot[]>({
    editing,
    draft,
    baseline,
    guardId: `storyboard:${p.id}`,
    guardLabel: "分镜提示词",
    onRegisterGuard,
    discardRef,
    saveRef,
  });
  useEffect(() => {
    draftRef.current = draft;
    editingRef.current = editing;
    dirtyRef.current = isDirty;
  }, [draft, editing, isDirty]);
  useEffect(() => () => {
    locateCleanup.current?.();
  }, []);
  useEffect(() => {
    setConfigOpen(!hasPlan);
  }, [hasPlan]);
  useEffect(() => {
    setExpandedPrompts(new Set());
  }, [plan?.shots?.length]);
  useEffect(() => {
    const el = directionRef.current;
    if (!el || !configOpen) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 44), 120)}px`;
  }, [direction, configOpen, duration]);
  const buildStoryboardDraft = (): StoryboardDraftShot[] =>
    (plan?.shots || []).map((shot) => ({
      title: shot.title || "",
      visual: shot.visual || "",
      imagePrompt: shot.imagePrompt || "",
      videoPrompt: shot.videoPrompt || "",
      dialogue: dialogueText(shot.dialogue),
      evidence: shot.evidence || "",
    }));
  const cloneStoryboardDraft = (value: StoryboardDraftShot[]): StoryboardDraftShot[] =>
    value.map((shot) => ({ ...shot }));
  const closeEditor = () => {
    editingRef.current = false;
    draftRef.current = null;
    setEditing(false);
    setDraft(null);
    setBaseline(null);
    setLeaveOpen(false);
    setSaveError("");
  };
  const startEdit = () => {
    const next = buildStoryboardDraft();
    draftRef.current = next;
    editingRef.current = true;
    setDraft(next);
    setBaseline(cloneStoryboardDraft(next));
    setEditing(true);
    setSaveError("");
    setLeaveOpen(false);
  };
  const saveDraft = async (): Promise<boolean> => {
    const current = draftRef.current || draft;
    if (!current || savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    setSaveError("");
    try {
      const saved = await onSaveGuarded("修改分镜", async () => {
        await perform(async () => {
          await requestJson(`/api/projects/${p.id}/plan`, { method: "PATCH", data: { kind: "storyboard", data: { shots: current } } });
        }, true);
      });
      if (!saved) return false;
      closeEditor();
      return true;
    } catch (error) {
      setSaveError(dirtyErrorMessage(error));
      throw error;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  const scheduleLocate = (key: string): void => {
    locateCleanup.current?.();
    locateCleanup.current = locatePrecheckAnchor(key);
  };
  useImperativeHandle(ref, () => ({
    getPrecheckSnapshot: () => {
      if (editingRef.current && draftRef.current && dirtyRef.current) {
        return {
          dirty: true,
          data: { title: plan?.title || "", shots: draftRef.current },
        };
      }
      return plan ? { dirty: false, data: plan } : null;
    },
    focusFinding: (finding) => {
      if (finding.stage !== "storyboard" || finding.shotIndex === undefined) return;
      if (!editingRef.current) startEdit();
      scheduleLocate(`storyboard:shot:${finding.shotIndex}:${finding.field}`);
    },
    applyFindingFix: async (finding) => {
      if (finding.stage !== "storyboard" || finding.shotIndex === undefined) return false;
      const initial = buildStoryboardDraft();
      const base = editingRef.current && draftRef.current
        ? cloneStoryboardDraft(draftRef.current)
        : initial;
      const index = finding.shotIndex;
      const shot = base[index];
      if (!shot) return false;
      const applied = applyFindingToText(
        finding.field === "title" ? shot.title
          : finding.field === "visual" ? shot.visual
            : finding.field === "imagePrompt" ? shot.imagePrompt
              : finding.field === "videoPrompt" ? shot.videoPrompt
                : finding.field === "dialogue" ? shot.dialogue
                  : finding.field === "evidence" ? shot.evidence
                    : "",
        finding,
      );
      if (!applied.changed) return false;
      const updatedShot: StoryboardDraftShot =
        finding.field === "title" ? { ...shot, title: applied.value }
          : finding.field === "visual" ? { ...shot, visual: applied.value }
            : finding.field === "imagePrompt" ? { ...shot, imagePrompt: applied.value }
              : finding.field === "videoPrompt" ? { ...shot, videoPrompt: applied.value }
                : finding.field === "dialogue" ? { ...shot, dialogue: applied.value }
                  : { ...shot, evidence: applied.value };
      const next = base.map((item, i) => (i === index ? updatedShot : item));
      if (!editingRef.current) {
        setBaseline(cloneStoryboardDraft(initial));
        setEditing(true);
        setSaveError("");
        setLeaveOpen(false);
        editingRef.current = true;
      }
      draftRef.current = next;
      setDraft(next);
      return true;
    },
    saveIfDirty: async () => {
      if (!editingRef.current || !dirtyRef.current) return true;
      return saveDraft();
    },
  }));
  discardRef.current = closeEditor;
  saveRef.current = saveDraft;
  const requestCloseEdit = () => {
    if (saving) return;
    if (isDirty) {
      setLeaveOpen(true);
      return;
    }
    closeEditor();
  };
  const handleSave = () => {
    void saveDraft().catch(() => {});
  };
  const patchShot = (index: number, key: keyof StoryboardDraftShot, value: string) =>
    setDraft((prev) => prev.map((shot, i) => (i === index ? { ...shot, [key]: value } : shot)));
  if (!p.scriptPlan) return null;
  const generate = () =>
    onGuard("重新生成分镜", () => {
      void perform(() => request(`/api/projects/${p.id}/storyboard/generate`, { duration, direction }), true);
    });
  const shotCount = plan?.shots?.length || 0;
  const allPromptsExpanded = shotCount > 0 && (plan?.shots || []).every((_, index) => expandedPrompts.has(index));
  const togglePrompt = (index: number) => setExpandedPrompts((prev) => {
    const next = new Set(prev);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    return next;
  });
  const toggleAllPrompts = () => setExpandedPrompts(allPromptsExpanded
    ? new Set()
    : new Set(Array.from({ length: shotCount }, (_, index) => index)));
  const microEditPrompt = (index: number, field: StoryboardPromptField) => {
    if (saving) return;
    if (!editingRef.current) startEdit();
    scheduleLocate(`storyboard:shot:${index}:${field}`);
  };
  const configPanel = (
    <div className={`storyboard-config-panel ${plan ? "" : "is-standalone"}`} id="storyboard-config-panel">
      <div className="storyboard-duration-strip" role="group" aria-label="选择视频总时长">
        {videoDurations.map((seconds) => (
          <button
            type="button"
            key={seconds}
            className={`storyboard-duration-option ${duration === seconds ? "selected" : ""}`}
            onClick={() => setDuration(seconds)}
            disabled={running}
            aria-pressed={duration === seconds}
          >
            <strong>{seconds}s</strong>
            <small>{seconds / 10} 镜头</small>
          </button>
        ))}
      </div>
      <div className="storyboard-config-row">
        <label className="storyboard-config-input">
          <span className="sr-only">补充分镜要求</span>
          <textarea
            ref={directionRef}
            value={direction}
            onChange={(event) => setDirection(event.target.value)}
            maxLength={4000}
            rows={1}
            placeholder="补充分镜要求（选填）：例如以中近景为主；避免快速运镜；统一暖色环境……"
            disabled={running}
          />
        </label>
        <button className="storyboard-generate" type="button" onClick={generate} disabled={running}>
          <Icon name="grid" size={16} />
          {plan ? `重新生成 ${duration} 秒分镜` : `生成 ${duration} 秒分镜`}
        </button>
      </div>
    </div>
  );
  return (
    <WorkflowStepCard
      step={step}
      kicker="STEP 03 · 分镜脚本"
      heading="把科普剧本拆成生成式镜头"
      notice={notice}
      showStatus={false}
      className="storyboard-workspace"
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
      actions={plan && !running ? (
        <div className="plan-head-actions">
          <button
            type="button"
            className="plan-edit-toggle precheck-open-btn"
            onClick={() => onPrecheck?.()}
            disabled={saving || precheckLoading}
            aria-busy={precheckLoading}
          >
            <Icon name="check" size={14} />
            {precheckLoading ? "自检中…" : "医学合规自检"}
          </button>
          <button type="button" className="plan-edit-toggle" onClick={() => (editing ? requestCloseEdit() : startEdit())} disabled={saving}>
            {editing ? "取消编辑" : "编辑"}
          </button>
        </div>
      ) : undefined}
    >
      {editing && draft && (
        <>
        <div className="plan-editor">
          {draft.map((shot, index) => (
            <fieldset key={index} data-annotation-shot={`storyboard:${index}`}>
              <legend>镜头 {String(index + 1).padStart(2, "0")}</legend>
              <label>标题<input data-precheck-anchor={`storyboard:shot:${index}:title`} value={shot.title} onChange={(e) => patchShot(index, "title", e.target.value)} /></label>
              <label>画面描述<textarea data-precheck-anchor={`storyboard:shot:${index}:visual`} rows={2} value={shot.visual} onChange={(e) => patchShot(index, "visual", e.target.value)} /></label>
              <label>图片提示词<textarea data-precheck-anchor={`storyboard:shot:${index}:imagePrompt`} rows={3} value={shot.imagePrompt} onChange={(e) => patchShot(index, "imagePrompt", e.target.value)} /></label>
              <label>视频提示词<textarea data-precheck-anchor={`storyboard:shot:${index}:videoPrompt`} rows={3} value={shot.videoPrompt} onChange={(e) => patchShot(index, "videoPrompt", e.target.value)} /></label>
              <label>对白 / 旁白<textarea data-precheck-anchor={`storyboard:shot:${index}:dialogue`} rows={3} value={shot.dialogue} onChange={(e) => patchShot(index, "dialogue", e.target.value)} /></label>
              <label>医学依据<textarea data-precheck-anchor={`storyboard:shot:${index}:evidence`} rows={2} value={shot.evidence} onChange={(e) => patchShot(index, "evidence", e.target.value)} /></label>
            </fieldset>
          ))}
          <PlanSaveBar
            changedFields={changedFields}
            saving={saving}
            disabled={running}
            error={saveError}
            onDiscard={requestCloseEdit}
            onSave={handleSave}
          />
        </div>
        <DirtyConfirmDialog
          open={leaveOpen}
          changedFields={changedFields}
          contextLabel="分镜提示词"
          onContinue={() => setLeaveOpen(false)}
          onDiscard={closeEditor}
          onSaveAndLeave={async () => {
            const saved = await saveDraft();
            if (!saved) return false;
          }}
        />
        </>
      )}
      {!plan && configPanel}
      {!plan && running && p.phase === "storyboard" && <ContentSkeleton layout="document" count={3} />}
      {plan && (
        <article className="storyboard-result storyboard-director-result">
          <div className="storyboard-toolbar">
            <div className="storyboard-toolbar-copy">
              <h3>{plan.title || "导演分镜表"}</h3>
            </div>
            <div className="storyboard-toolbar-actions">
              <button
                type="button"
                className={`storyboard-toolbar-btn storyboard-expand-all ${allPromptsExpanded ? "is-active" : ""}`}
                onClick={toggleAllPrompts}
                aria-pressed={allPromptsExpanded}
              >
                {allPromptsExpanded ? "全部收起提示词" : "全部展开提示词"}
              </button>
              <button
                type="button"
                className="storyboard-toolbar-btn storyboard-reset-toggle"
                onClick={() => setConfigOpen((open) => !open)}
                aria-expanded={configOpen}
                aria-controls="storyboard-config-panel"
              >
                重设时长/重生成
                <Icon name="chevron" size={14} />
              </button>
            </div>
          </div>
          {configOpen && configPanel}
          <StoryboardDirectorBoard
            plan={plan}
            expandedPromptIndexes={expandedPrompts}
            onTogglePrompt={togglePrompt}
            onMicroEdit={microEditPrompt}
            onOpenGuide={() => setGuideOpen(true)}
            onGenerateImages={() => onMediaRequest?.({ kind: "images" })}
            generatingImages={running || p.clips.some((clip) => clip.state === "generating")}
          />
          <StoryboardGuideDrawer open={guideOpen} plan={plan} onClose={() => setGuideOpen(false)} />
        </article>
      )}
    </WorkflowStepCard>
  );
});

export interface ConversationProjectProps {
  p: Project;
  settings: WorkshopSettings;
  perform: Perform;
  notify?: Notify;
  openArtifact: (target: ArtifactTarget) => void;
  onBack?: () => void;
  onSettings: () => void;
  onHandoff?: (id: string) => void;
  onOpenProject?: (id: string) => void;
  onRegisterGuard?: RegisterDirtyGuard;
}

export function ConversationProject({
  p,
  settings,
  perform,
  notify,
  openArtifact,
  onBack,
  onSettings,
  onHandoff,
  onOpenProject,
  onRegisterGuard,
}: ConversationProjectProps) {
  const [mediaConfirm, setMediaConfirm] = useState<MediaRequest | null>(null);
  const [guard, setGuard] = useState<ApprovedGuardRequest | null>(null);
  const guardAsyncRef = useRef<{
    action: () => Promise<void>;
    resolve: (ok: boolean) => void;
    reject: (error: unknown) => void;
  } | null>(null);
  const stream = useRef<HTMLDivElement>(null);
  const follow = useRef<boolean>(true);
  const autoStarted = useRef<boolean>(false);
  const running = p.status === "running";
  const stepModels = useMemo(() => buildWorkflowStepModels(p, running), [p, running]);
  const [collapsedSteps, setCollapsedSteps] = useState<WorkflowStepCollapseMap>(() => defaultCollapsedSteps(p, running, stepModels));
  const [activeStep, setActiveStep] = useState<WorkflowStepKey>(() => defaultExpandedStep(p, running, stepModels));
  const [scrollRequest, setScrollRequest] = useState<{ key: WorkflowStepKey; nonce: number; shotKey?: string } | null>(null);
  const [annotationDrawerOpen, setAnnotationDrawerOpen] = useState(false);
  const [legacyForkPrompt, setLegacyForkPrompt] = useState(false);
  const [legacyForkBusy, setLegacyForkBusy] = useState(false);
  const [legacyForkError, setLegacyForkError] = useState("");
  const forkLegacyDraft = async (): Promise<void> => {
    if (legacyForkBusy || !p.id) return;
    setLegacyForkBusy(true);
    setLegacyForkError("");
    try {
      const result = await preparationApi.fork(p.id, "legacy-draft");
      const newId = result.project?.id;
      if (!newId) throw new Error("复制失败，未返回新的工作流编号");
      setLegacyForkPrompt(false);
      onOpenProject?.(newId);
    } catch (err) {
      setLegacyForkError(err instanceof Error ? err.message : "复制并重新创作失败，请稍后重试");
    } finally {
      setLegacyForkBusy(false);
    }
  };
  const stepperRef = useRef<HTMLDivElement>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const highlightElRef = useRef<HTMLElement | null>(null);
  const scriptWorkspaceRef = useRef<PrecheckWorkspaceHandle>(null);
  const storyboardWorkspaceRef = useRef<PrecheckWorkspaceHandle>(null);
  const visibleSteps = WORKFLOW_STEPS.filter((step) => step.key !== "preparation" || stepModels.preparation.present);
  const presentStepKeys = WORKFLOW_STEPS.filter((step) => stepModels[step.key].present).map((step) => step.key);
  const annotations: ReviewAnnotation[] = Array.isArray(p.reviewAnnotations) ? p.reviewAnnotations : [];
  const showAnnotationTodo = !p.archiveSourceId && annotations.length > 0;
  const stepPresence: Partial<Record<WorkflowStepKey, boolean>> = {};
  WORKFLOW_STEPS.forEach((step) => { stepPresence[step.key] = stepModels[step.key].present; });
  const showStepper = !p.archiveSourceId && presentStepKeys.length > 0;
  const completedStepKeys = WORKFLOW_STEPS.filter(
    (step) => stepModels[step.key].present && stepModels[step.key].state === "done",
  ).map((step) => step.key);
  const anyCollapsed = presentStepKeys.some((key) => collapsedSteps[key]);
  const presentSignature = presentStepKeys.join(",");
  const collapseSignature = WORKFLOW_STEPS.map((step) => (collapsedSteps[step.key] ? "1" : "0")).join("");
  const approvedNow = isCurrentApproved(p);
  const expandPrecheckStep = (stage: "script" | "storyboard"): void => {
    setCollapsedSteps((prev) => (prev[stage] ? { ...prev, [stage]: false } : prev));
    setActiveStep(stage);
  };
  const precheck = useWorkflowPrecheck({
    p,
    perform,
    notify,
    scriptRef: scriptWorkspaceRef,
    storyboardRef: storyboardWorkspaceRef,
    expandStep: expandPrecheckStep,
  });
  // 已获批作品的修改会创建新草稿版本，先确认再执行；取消不会发出任何请求。
  const guarded: GuardedAction = (label, action) => {
    if (!approvedNow) {
      action();
      return;
    }
    setGuard({ label, run: action });
  };
  const guardedSave: GuardedSave = (label, action) => {
    if (!approvedNow) return action().then(() => true);
    return new Promise<boolean>((resolve, reject) => {
      guardAsyncRef.current = { action, resolve, reject };
      setGuard({ label, run: () => {} });
    });
  };
  useEffect(() => () => {
    const pending = guardAsyncRef.current;
    guardAsyncRef.current = null;
    pending?.resolve(false);
  }, []);
  const ready = settings.deepseek.configured;
  const autoMode = Boolean(settings.mode?.auto);
  const latest: ProjectEvent | undefined = p.events[p.events.length - 1];
  const requestMedia = ({ kind, clipId = null, regenerate = false }: { kind: MediaRequestKind; clipId?: string | null; regenerate?: boolean }) => {
    const selected = clipId ? 1 : p.clips.length;
    setMediaConfirm({
      kind,
      clipId,
      regenerate,
      detail: kind === "images"
        ? `${regenerate ? "将替换" : "预计生成"} ${selected || 1} 张分镜参考图。`
        : `${regenerate ? "将重新提交" : "预计生成或恢复"} ${selected || 1} 段有声视频。`,
    });
  };
  const confirmMedia = () => {
    const pending = mediaConfirm;
    setMediaConfirm(null);
    if (!pending) return;
    guarded(pending.kind === "images" ? "重新生成参考图片" : "重新生成视频片段", () => {
      void perform(() => request(`/api/projects/${p.id}/run`, { kind: pending.kind, clipId: pending.clipId, regenerate: pending.regenerate }), true);
    });
  };
  useEffect(() => {
    // 新工作流必须先在 STEP 00 完成创作准备并确认；历史工作流（无 preparation）保持原逻辑
    if (p.preparation) return;
    // 自动模式由服务端流水线推进，客户端不要再抢着生成策略
    if (autoMode) return;
    if (!ready || running || p.strategyPlan || !String(p.brief || "").trim() || autoStarted.current) return;
    autoStarted.current = true;
    perform(() => request(`/api/projects/${p.id}/strategy`, { requirement: p.brief }), true).catch(() => {});
  }, [p.id, p.brief, p.strategyPlan, ready, running, autoMode]);
  useEffect(() => {
    if (!follow.current || !stream.current) return;
    const el = stream.current;
    el.scrollTop = el.scrollHeight;
    const timer = setTimeout(() => {
      if (follow.current) el.scrollTop = el.scrollHeight;
    }, 400);
    return () => clearTimeout(timer);
  }, [p.messages.length, p.events.length, p.status, p.clips.length, p.artifact?.version, p.artifact?.url]);
  useEffect(() => {
    if (!scrollRequest) return undefined;
    const scroller = stream.current;
    const stepTarget = document.getElementById(`workflow-step-${scrollRequest.key}`);
    if (!scroller || !stepTarget) {
      setScrollRequest(null);
      return undefined;
    }
    follow.current = false;
    const timer = window.setTimeout(() => {
      let shotTarget: HTMLElement | null = null;
      if (scrollRequest.shotKey) {
        shotTarget = scroller.querySelector<HTMLElement>(
          `[data-annotation-shot="${scrollRequest.shotKey}"]`,
        );
        if (shotTarget instanceof HTMLDetailsElement) shotTarget.open = true;
      }
      const target = shotTarget || stepTarget;
      const stickyHeight = stepperRef.current?.offsetHeight ?? 0;
      const top = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - stickyHeight - 12;
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      scroller.scrollTo({ top: Math.max(0, top), behavior: reduceMotion ? "auto" : "smooth" });
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
      if (highlightElRef.current) highlightElRef.current.classList.remove("annotation-locate-flash");
      highlightElRef.current = target;
      target.classList.add("annotation-locate-flash");
      highlightTimerRef.current = window.setTimeout(() => {
        target.classList.remove("annotation-locate-flash");
        if (highlightElRef.current === target) highlightElRef.current = null;
      }, 2800);
      setScrollRequest(null);
    }, 90);
    return () => window.clearTimeout(timer);
  }, [scrollRequest, collapsedSteps]);
  useEffect(() => () => {
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    if (highlightElRef.current) highlightElRef.current.classList.remove("annotation-locate-flash");
  }, []);
  useEffect(() => {
    if (!showStepper) return undefined;
    const scroller = stream.current;
    if (!scroller) return undefined;
    const keys = presentSignature ? (presentSignature.split(",") as WorkflowStepKey[]) : [];
    const targets = Array.from(scroller.querySelectorAll<HTMLElement>("[data-workflow-step]"))
      .filter((target) => keys.includes(target.getAttribute("data-workflow-step") as WorkflowStepKey));
    if (!targets.length) return undefined;
    let frame = 0;
    const updateActive = (): void => {
      const scrollerRect = scroller.getBoundingClientRect();
      const stickyHeight = stepperRef.current?.offsetHeight ?? 0;
      const topLine = scrollerRect.top + stickyHeight + 8;
      const bottomLine = scrollerRect.bottom - 1;
      const sections = targets.map((el) => {
        const key = el.getAttribute("data-workflow-step") as WorkflowStepKey;
        const rect = el.getBoundingClientRect();
        return { key, top: rect.top, bottom: rect.bottom };
      });
      const visible = sections.filter((section) => section.bottom > topLine && section.top < bottomLine);
      if (!visible.length) return;
      if (scroller.scrollTop <= 8) {
        setActiveStep(visible[0].key);
        return;
      }
      const fullyVisible = visible.filter((section) => section.top >= topLine && section.bottom <= bottomLine);
      if (fullyVisible.length) {
        setActiveStep(fullyVisible[fullyVisible.length - 1].key);
        return;
      }
      const readingLine = topLine + Math.max(72, (scroller.clientHeight - stickyHeight) * 0.35);
      const covering = sections.find((section) => section.top <= readingLine && section.bottom > readingLine);
      if (covering) {
        setActiveStep(covering.key);
        return;
      }
      const next = visible.find((section) => section.top > readingLine);
      if (next) {
        setActiveStep(next.key);
        return;
      }
      setActiveStep(visible[visible.length - 1].key);
    };
    const schedule = (): void => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        updateActive();
      });
    };
    const observer = new IntersectionObserver(schedule, {
      root: scroller,
      rootMargin: "0px",
      threshold: [0, 0.05, 0.2, 0.5, 0.75, 1],
    });
    targets.forEach((target) => observer.observe(target));
    scroller.addEventListener("scroll", schedule, { passive: true });
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(scroller);
    targets.forEach((target) => resizeObserver.observe(target));
    schedule();
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      observer.disconnect();
      resizeObserver.disconnect();
      scroller.removeEventListener("scroll", schedule);
    };
  }, [showStepper, presentSignature, collapseSignature]);
  const toggleStepCollapse = (key: WorkflowStepKey): void => {
    setCollapsedSteps((prev) => ({ ...prev, [key]: !prev[key] }));
  };
  const toggleAllCollapsed = (): void => {
    if (anyCollapsed) {
      setCollapsedSteps(createCollapsedMap(false));
      return;
    }
    const next = createCollapsedMap(false);
    completedStepKeys.forEach((key) => { next[key] = true; });
    setCollapsedSteps(next);
  };
  const goToStep = (key: WorkflowStepKey): void => {
    if (!stepModels[key].present) return;
    setCollapsedSteps((prev) => (prev[key] ? { ...prev, [key]: false } : prev));
    setActiveStep(key);
    setScrollRequest({ key, nonce: Date.now() });
  };
  const goToStepRef = useRef(goToStep);
  useEffect(() => {
    goToStepRef.current = goToStep;
  });
  useEffect(() => {
    const onJumpStep = (event: Event): void => {
      if (!(event instanceof CustomEvent)) return;
      const rawDetail: unknown = event.detail;
      if (!rawDetail || typeof rawDetail !== "object" || !("key" in rawDetail)) return;
      const key: unknown = rawDetail.key;
      if (!isWorkflowStepKey(key)) return;
      goToStepRef.current(key);
    };
    window.addEventListener("workflow-jump-step", onJumpStep);
    return () => window.removeEventListener("workflow-jump-step", onJumpStep);
  }, []);
  const locateAnnotation = (annotation: ReviewAnnotation): void => {
    setAnnotationDrawerOpen(false);
    const targetKey = annotationTargetStep(annotation, stepPresence);
    if (!targetKey) {
      notify?.("未找到可定位的制作步骤，请检查项目内容", "error");
      return;
    }
    const shotKey = annotationShotKey(annotation, p);
    if (targetKey === "script" && shotKey?.startsWith("script:")) {
      const sceneIndex = Number(shotKey.slice("script:".length));
      if (Number.isInteger(sceneIndex)) scriptWorkspaceRef.current?.revealScene?.(sceneIndex);
    }
    setCollapsedSteps((prev) => (prev[targetKey] ? { ...prev, [targetKey]: false } : prev));
    setActiveStep(targetKey);
    setScrollRequest({
      key: targetKey,
      nonce: Date.now(),
      shotKey,
    });
  };
  const messages: ChatMessage[] = p.messages.length
    ? p.messages
    : p.brief
      ? [{ role: "user", text: p.brief, at: p.createdAt, brief: true }]
      : [];
  // 把 Agent 的完成播报归到对应步骤，挂在面板下方；顶部只留用户消息与普通回复
  const stepNotices: Record<string, string | undefined> = {};
  const topMessages = messages.filter((m) => {
    if (m.role !== "assistant") return true;
    const step = classifyNotice(m.text);
    if (!step) return true;
    stepNotices[step] = m.text;
    return false;
  });
  const hasResults =
    Object.values(p.raw).some(Boolean) || p.clips.length > 0 || p.artifact;
  return (
    <section className="chat" aria-label="创作对话">
      <MediaConfirmDialog request={mediaConfirm} onCancel={() => setMediaConfirm(null)} onConfirm={confirmMedia} />
      <ApprovedGuard
        request={guard}
        onCancel={() => {
          const asyncPending = guardAsyncRef.current;
          guardAsyncRef.current = null;
          setGuard(null);
          if (asyncPending) asyncPending.resolve(false);
        }}
        onConfirm={() => {
          const asyncPending = guardAsyncRef.current;
          const pending = guard;
          guardAsyncRef.current = null;
          setGuard(null);
          if (asyncPending) {
            void asyncPending.action().then(() => asyncPending.resolve(true), asyncPending.reject);
          } else if (pending) {
            pending.run();
          }
        }}
      />
      <PrecheckDrawer
        open={precheck.open}
        report={precheck.report}
        loading={precheck.loading}
        error={precheck.error}
        fixedIds={precheck.fixedIds}
        actionId={precheck.actionId}
        submitting={precheck.submitting}
        onClose={precheck.close}
        onRerun={precheck.rerun}
        onLocate={precheck.locate}
        onFix={(finding) => { void precheck.fix(finding); }}
        onContinueSubmit={() => { void precheck.continueSubmit(); }}
      />
      {precheck.ignoreOpen ? (
        <PrecheckIgnoreDialog
          findings={precheck.ignoreFindings}
          reason={precheck.ignoreReason}
          onReasonChange={precheck.setIgnoreReason}
          error={precheck.ignoreError}
          busy={precheck.submitting}
          onCancel={precheck.cancelIgnore}
          onConfirm={() => { void precheck.confirmIgnore(); }}
        />
      ) : null}
      <div
        className={`chat-scroll ${showStepper || showAnnotationTodo ? "has-workflow-stepper" : ""}`}
        ref={stream}
        onScroll={() => {
          const el = stream.current;
          if (!el) return;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
      >
        {(showStepper || showAnnotationTodo) && (
          <div className="workflow-stepper-wrap" ref={stepperRef}>
            {showAnnotationTodo ? (
              <ReviewTodoBar
                annotations={annotations}
                status={p.status}
                onOpen={() => setAnnotationDrawerOpen(true)}
              />
            ) : null}
            {showStepper && (
            <>
            <div className="workflow-stepper-inner">
              <nav className="workflow-stepper" aria-label="工作流步骤导航">
                <ol className="workflow-stepper-list">
                  {visibleSteps.map((meta, index) => {
                    const model = stepModels[meta.key];
                    const isCurrent = activeStep === meta.key;
                    const isAttention = model.state === "attention";
                    const isDone = model.state === "done";
                    const isProgress = model.state === "in_progress";
                    const visualState = isAttention
                      ? "attention"
                      : isCurrent
                        ? "current"
                        : isDone
                          ? "done"
                          : isProgress
                            ? "active"
                            : "pending";
                    return (
                      <li key={meta.key} className="workflow-stepper-item">
                        <button
                          type="button"
                          className={`workflow-stepper-btn is-${visualState}`}
                          onClick={() => goToStep(meta.key)}
                          aria-current={isCurrent ? "step" : undefined}
                          aria-disabled={!model.present}
                          aria-label={`${meta.number} ${meta.label} · ${model.statusLabel}${model.present ? "" : "（尚未解锁）"}`}
                          data-step={meta.key}
                          data-state={visualState}
                          title={model.present ? `${meta.number} ${meta.label} · ${model.statusLabel}` : `${meta.label}尚未解锁`}
                        >
                          <span className="workflow-stepper-node">
                            {isDone ? (
                              <svg
                                className="workflow-stepper-check"
                                viewBox="0 0 16 16"
                                width="12"
                                height="12"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth={2.4}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M3.5 8.2L6.6 11.3L12.5 5" />
                              </svg>
                            ) : (
                              <span>{meta.number}</span>
                            )}
                          </span>
                          <span className="workflow-stepper-label">{meta.label}</span>
                        </button>
                        {index < visibleSteps.length - 1 ? (
                          <span
                            className={`workflow-stepper-connector${isDone ? " is-done" : ""}`}
                            aria-hidden="true"
                          />
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
                <div className="workflow-stepper-side">
                  <span
                    className="workflow-stepper-count"
                    aria-label={`已完成 ${completedStepKeys.length} / ${visibleSteps.length} 步`}
                  >
                    {completedStepKeys.length}/{visibleSteps.length}
                  </span>
                  <span className="workflow-stepper-divider" aria-hidden="true" />
                  <button
                    type="button"
                    className="workflow-collapse-all"
                    onClick={toggleAllCollapsed}
                    disabled={!anyCollapsed && completedStepKeys.length === 0}
                  >
                    {anyCollapsed ? "全部展开" : "一键收起已完成步骤"}
                  </button>
                </div>
              </nav>
            </div>
            {(() => {
              const activeIndex = visibleSteps.findIndex((step) => step.key === activeStep);
              const lastDoneIndex = visibleSteps.reduce(
                (last, step, index) => (stepModels[step.key].state === "done" ? index : last),
                -1,
              );
              const progressIndex = Math.max(0, activeIndex, lastDoneIndex);
              const progressPercent = Math.min(
                100,
                Math.round(((progressIndex + 1) / Math.max(1, visibleSteps.length)) * 100),
              );
              const allDone =
                visibleSteps.length > 0 &&
                visibleSteps.every((step) => stepModels[step.key].state === "done");
              const currentAttention = visibleSteps.some(
                (step) => step.key === activeStep && stepModels[step.key].state === "attention",
              );
              const tone = allDone ? "done" : currentAttention ? "attention" : "active";
              return (
                <div className={`workflow-stepper-progress is-${tone}`} aria-hidden="true">
                  <div
                    className="workflow-stepper-progress-fill"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
              );
            })()}
            </>
            )}
          </div>
        )}
        <div className={`chat-inner${!p.archiveSourceId ? " workflow-canvas" : ""}`}>
          <div className="chat-title" title={getConversationDisplayTitle(p)}>
            {getConversationDisplayTitle(p)}
            <span>
              {p.style} · {p.ratio} · 1080p
            </span>
          </div>
          <div className="chat-date">{stamp(p.createdAt)} · 归属 {p.ownerName || "未分配归属"}</div>
          {!p.archiveSourceId && p.chatMode === "side" && !p.preparation ? (
            <div className="legacy-workflow-banner" role="status">
              <Icon name="clock" size={18} />
              <div>
                <strong>历史工作流 · 未包含新版创作准备信息</strong>
                <p>
                  原有策略、剧本、分镜、图片、视频、成片与审核记录可正常查看；如需按新版流程创作，可复制并重新创作，系统会提取 STEP 00 草稿并重新完成来源确认与资料预审。
                </p>
              </div>
              <button
                type="button"
                className="prep-btn prep-btn-primary"
                onClick={() => setLegacyForkPrompt(true)}
              >
                复制并重新创作
              </button>
            </div>
          ) : null}
          {topMessages.map((m, i) => (
            <article key={`${m.at}-${i}`} className={`msg ${m.role}`}>
              {m.role === "user" ? (
                <div className="msg-bubble">{m.text}</div>
              ) : (
                <div className="msg-archive-answer">
                  {m.asset?.type === "image" && <Image src={m.asset.url} alt={m.text || "归档图片"} />}
                  {m.asset?.type === "video" && <video src={m.asset.url} controls preload="none" />}
                  {m.text && <p className="msg-text">{m.text}</p>}
                  {m.asset && (
                    <UniversalLink className="main-asset-download" to={m.asset.url} download={m.asset.name}>
                      <Icon name="download" size={16} />
                      {m.asset.type === "document" ? "下载文档" : m.asset.type === "image" ? "下载图片" : "下载视频"}
                    </UniversalLink>
                  )}
                </div>
              )}
            </article>
          ))}
          {!ready && (
            <div className="chat-setup">
              <strong>需求已保存在本地</strong>
              <p>连接总控和制作服务后，发送“根据这些需求开始制作”，就能继续这次创作。</p>
              <button onClick={onSettings}>连接制作服务</button>
            </div>
          )}
          {p.error && (
            <div className="chat-error" role="alert">
              <strong>{p.status === "paused" ? "制作已暂停" : "这一步需要处理"}</strong>
              <p>{p.error}</p>
            </div>
          )}
          {p.autoRun && (
            <div className={`auto-run-strip ${p.autoRun.status}`} role="status">
              <span className="auto-run-icon">
                <Icon name={p.autoRun.status === "running" ? "spark" : p.autoRun.status === "done" ? "checkMark" : "refresh"} size={16} />
              </span>
              <span className="auto-run-copy">
                <b>
                  {p.autoRun.status === "running"
                    ? `自动模式进行中 · ${p.autoRun.label || "处理中"}`
                    : p.autoRun.status === "done"
                      ? "自动模式已完成：成片已生成，等待人工医学审核"
                      : p.autoRun.status === "stopped"
                        ? "自动模式已停止"
                        : "自动模式已中断"}
                </b>
                {p.autoRun.status === "failed" && <small>{p.autoRun.error}</small>}
                {p.autoRun.status === "done" && <small>对外使用前请自行复核医学事实、药名数字与字幕口型。</small>}
              </span>
              {(p.autoRun.status === "failed" || p.autoRun.status === "stopped") && !running && (
                <button
                  type="button"
                  className="auto-run-resume"
                  onClick={() => perform(() => request(`/api/projects/${p.id}/auto`, {}), true)}
                >
                  继续自动制作
                </button>
              )}
            </div>
          )}
          {!p.autoRun && autoMode && !p.artifact && !running && !p.archiveSourceId && String(p.brief || "").trim() && (!p.preparation || p.preparation.demand?.confirmed) && (
            <div className="auto-run-strip stopped" role="status">
              <span className="auto-run-icon"><Icon name="refresh" size={16} /></span>
              <span className="auto-run-copy">
                <b>当前是自动模式</b>
                <small>这条工作流还没跑过自动流程，可以一键跑完成片（完成后仍需人工审核）。</small>
              </span>
              <button
                type="button"
                className="auto-run-resume"
                onClick={() => perform(() => request(`/api/projects/${p.id}/auto`, {}), true)}
              >
                自动跑完成片
              </button>
            </div>
          )}
          {!p.archiveSourceId && (
            <>
              {p.preparation ? (
                <PreparationWorkspace
                  p={p}
                  step={stepModels.preparation}
                  collapsed={collapsedSteps.preparation}
                  onToggleCollapse={() => toggleStepCollapse("preparation")}
                  perform={perform}
                  autoMode={autoMode}
                  onForked={(newId) => onOpenProject?.(newId)}
                />
              ) : null}
              <StrategyWorkspace p={p} running={running} perform={perform} onGuard={guarded} onSaveGuarded={guardedSave} onRegisterGuard={onRegisterGuard} step={stepModels.strategy} collapsed={collapsedSteps.strategy} onToggleCollapse={() => toggleStepCollapse("strategy")} notice={stepNotices.strategy} />
              <ScriptWorkspace ref={scriptWorkspaceRef} p={p} running={running} perform={perform} onGuard={guarded} onSaveGuarded={guardedSave} onRegisterGuard={onRegisterGuard} step={stepModels.script} collapsed={collapsedSteps.script} onToggleCollapse={() => toggleStepCollapse("script")} notice={stepNotices.script} precheckLoading={precheck.loading} onPrecheck={() => precheck.openPrecheck("script")} />
              <StoryboardWorkspace ref={storyboardWorkspaceRef} p={p} running={running} perform={perform} onMediaRequest={requestMedia} onGuard={guarded} onSaveGuarded={guardedSave} onRegisterGuard={onRegisterGuard} step={stepModels.storyboard} collapsed={collapsedSteps.storyboard} onToggleCollapse={() => toggleStepCollapse("storyboard")} notice={stepNotices.storyboard} precheckLoading={precheck.loading} onPrecheck={() => precheck.openPrecheck("storyboard")} />
              <RunPanel
                p={p}
                running={running}
                openArtifact={openArtifact}
                perform={perform}
                notify={notify}
                onMediaRequest={requestMedia}
                onCompose={() => {
                  guarded("重新出片", () => {
                    void perform(() => request(`/api/projects/${p.id}/run`, { kind: "compose" }));
                  });
                }}
                onRequestSubmit={precheck.requestSubmit}
                submitting={precheck.submitting}
                precheckLoading={precheck.loading}
                notices={stepNotices}
                stepModels={stepModels}
                collapsed={collapsedSteps}
                onToggleCollapse={toggleStepCollapse}
              />
              {/* 协作特效只在系统真的在跑时出现（Agent 分析、生图生视频 API、剪辑合成），
                  并且放在对话底部，作为"此刻正在做什么"的实时提示，空闲时不占版面。 */}
              {(running || p.clips.some((c) => c.state === "generating" || c.state === "submitting")) && <A2AWorkflowTheatre p={p} />}
            </>
          )}
        </div>
      </div>
      {legacyForkPrompt ? (
        <Modal
          title="复制并重新创作"
          variant="confirm"
          onClose={() => {
            if (legacyForkBusy) return;
            setLegacyForkPrompt(false);
            setLegacyForkError("");
          }}
        >
          <div className="prep-fork-dialog">
            <p>
              将基于当前历史工作流内容创建一个新的 STEP 00 创作准备草稿，原历史项目的策略、成片与审核记录保持不变。
            </p>
            <p className="prep-fork-note">
              新草稿只提取已有主题、受众与策略要点，不继承任何已通过预审记录；请重新确认资料来源并完成合规预审后再生成患教策略。
            </p>
            {legacyForkError ? (
              <p className="prep-error" role="alert">
                {legacyForkError}
              </p>
            ) : null}
            <div className="prep-fork-actions">
              <button
                type="button"
                className="prep-btn prep-btn-ghost"
                disabled={legacyForkBusy}
                onClick={() => {
                  setLegacyForkPrompt(false);
                  setLegacyForkError("");
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="prep-btn prep-btn-primary"
                disabled={legacyForkBusy}
                aria-busy={legacyForkBusy}
                onClick={() => {
                  void forkLegacyDraft();
                }}
              >
                {legacyForkBusy ? "正在创建…" : "复制并创建草稿"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
      {annotationDrawerOpen && showAnnotationTodo && p.id ? (
        <CreatorAnnotationDrawer
          projectId={p.id}
          annotations={annotations}
          status={p.status}
          perform={perform}
          notify={notify ?? (() => undefined)}
          onClose={() => setAnnotationDrawerOpen(false)}
          onLocate={locateAnnotation}
          onUpdated={() => undefined}
        />
      ) : null}
    </section>
  );
}
