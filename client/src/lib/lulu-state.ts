export const LULU_ACTIONS = [
  "greet",
  "think",
  "read",
  "write",
  "draw",
  "film",
  "celebrate",
  "check",
  "rest",
] as const;

export type LuluActionKey = (typeof LULU_ACTIONS)[number];

export interface LuluActionMeta {
  label: string;
  icon: string;
  alt: string;
}

export const LULU_ACTION_META: Record<LuluActionKey, LuluActionMeta> = {
  greet: { label: "挥手问候", icon: "heart", alt: "噜噜挥手问候" },
  think: { label: "托腮思考", icon: "spark", alt: "噜噜托腮思考" },
  read: { label: "查阅资料", icon: "search", alt: "噜噜戴眼镜读书" },
  write: { label: "执笔写作", icon: "edit", alt: "噜噜拿笔写作" },
  draw: { label: "绘制分镜", icon: "image", alt: "噜噜画笔作画" },
  film: { label: "拍摄合成", icon: "film", alt: "噜噜戴耳机场记板拍片" },
  celebrate: { label: "举手庆祝", icon: "spark", alt: "噜噜举手庆祝" },
  check: { label: "仔细检查", icon: "check", alt: "噜噜拿放大镜检查" },
  rest: { label: "休息", icon: "clock", alt: "噜噜抱枕睡觉" },
};

export const LULU_REST_IDLE_MS = 30000;
export const LULU_CELEBRATE_MS = 1800;

export function isLuluActionKey(value: string): value is LuluActionKey {
  return (LULU_ACTIONS as readonly string[]).includes(value);
}

export interface LuluProjectLike {
  id?: string | null;
  chatMode?: string | null;
  status?: string | null;
  phase?: string | null;
  error?: string | null;
  taskProgress?: number | null;
  artifact?: { version?: number | string; url?: string } | null;
  review?: { decision?: string; version?: number | string; auto?: boolean; checks?: Record<string, boolean> } | null;
  contentVersion?: number | string;
  messages?: Array<{ role?: string; text?: string; pending?: boolean; asset?: unknown }>;
}

export type LuluInteraction = "read" | "write" | null;
export type LuluChatActivity = "input" | "thinking" | null;

export interface LuluStateInput {
  configured?: boolean;
  project?: LuluProjectLike | null;
  nav?: string;
  showWorkbench?: boolean;
  workbenchActiveModule?: string | null;
  workbenchBusy?: boolean;
  workbenchAnalyzing?: boolean;
  paletteOpen?: boolean;
  libraryQueryActive?: boolean;
  chatActivity?: LuluChatActivity;
  interaction?: LuluInteraction;
  celebrating?: boolean;
  idle?: boolean;
  blankChat?: boolean;
}

const PHASE_ACTION: Record<string, LuluActionKey> = {
  brief: "think",
  strategy: "write",
  story: "write",
  script: "write",
  storyboard: "draw",
  images: "draw",
  videos: "film",
  compose: "film",
  review: "check",
};

function isWorking(project: LuluProjectLike | null | undefined): boolean {
  if (!project) return false;
  if (project.status === "running") return true;
  return project.taskProgress !== null && project.taskProgress !== undefined && project.taskProgress > 0 && project.taskProgress < 100;
}

export function resolveLuluAction(input: LuluStateInput): LuluActionKey {
  const project = input.project || null;
  if (project && (project.status === "failed" || project.status === "changes" || project.error)) {
    return "check";
  }
  if (project && project.status === "running") {
    return PHASE_ACTION[project.phase || ""] || "think";
  }
  if (isWorking(project)) {
    return PHASE_ACTION[project.phase || ""] || "think";
  }
  if (input.workbenchAnalyzing) return "think";
  if (input.workbenchBusy) return "check";
  if (input.chatActivity === "thinking") return "think";
  if (input.chatActivity === "input") return "think";
  if (input.interaction === "write") return "write";
  if (input.celebrating) return "celebrate";
  if (input.interaction === "read") return "read";
  if (input.nav === "library" || input.nav === "history") return "read";
  if (input.paletteOpen || input.libraryQueryActive) return "read";
  if (input.showWorkbench) {
    if (input.workbenchActiveModule === "precheck") return "check";
    return "read";
  }
  if (input.nav === "review" || input.nav === "my-reviews" || input.nav === "admin") {
    return "check";
  }
  if (project?.status === "review" || project?.phase === "review") return "check";
  if (input.idle) return "rest";
  if (input.blankChat) return "greet";
  return "greet";
}

export interface LuluSuccessSnapshot {
  id: string | null;
  chatMode: string;
  status: string;
  running: boolean;
  failed: boolean;
  assistantReplies: number;
  artifactVersion: string;
  hasArtifact: boolean;
  approved: boolean;
}

function manualCurrentApproved(project: LuluProjectLike): boolean {
  const review = project.review;
  const artifact = project.artifact;
  if (!review || !artifact || !artifact.url) return false;
  if (review.decision !== "approved" || review.auto === true) return false;
  const checks = review.checks || {};
  if (!["medical", "wording", "audiovisual", "compliance"].every((key) => checks[key] === true)) return false;
  if (String(review.version ?? "") !== String(artifact.version ?? "")) return false;
  if (project.contentVersion !== undefined && project.contentVersion !== null) {
    return String(project.contentVersion) === String(artifact.version ?? "");
  }
  return true;
}

export function luluSuccessSnapshot(project: LuluProjectLike | null | undefined): LuluSuccessSnapshot | null {
  if (!project) return null;
  const messages = project.messages || [];
  const assistantReplies = messages.filter(
    (message) => message.role === "assistant" && !message.pending && Boolean(message.text || message.asset),
  ).length;
  const status = String(project.status || "");
  const failed = status === "failed" || status === "changes" || Boolean(project.error);
  return {
    id: project.id ?? null,
    chatMode: String(project.chatMode || "main"),
    status,
    running: status === "running" || Boolean(isWorking(project)),
    failed,
    assistantReplies,
    artifactVersion: project.artifact?.version !== undefined ? String(project.artifact.version) : "",
    hasArtifact: Boolean(project.artifact?.url),
    approved: manualCurrentApproved(project),
  };
}

export function isLuluSuccessTransition(
  previous: LuluSuccessSnapshot | null,
  next: LuluSuccessSnapshot | null,
): boolean {
  if (!previous || !next) return false;
  if (previous.id !== next.id) return false;
  if (next.failed) return false;
  if (next.approved && !previous.approved) return true;
  if (previous.running && !next.running) {
    if (next.status === "ready" || next.status === "review" || next.status === "approved" || next.hasArtifact) {
      return true;
    }
  }
  if (!next.running && next.hasArtifact && next.artifactVersion && next.artifactVersion !== previous.artifactVersion) {
    return true;
  }
  if (!next.running && next.chatMode !== "side" && next.assistantReplies > previous.assistantReplies) {
    return true;
  }
  return false;
}
