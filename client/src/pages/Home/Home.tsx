import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ButtonHTMLAttributes,
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  SVGProps,
} from "react";
import {
  ConversationHome,
  ConversationProject,
  MainChat,
  ProfilePanel,
  profileProgress,
  type ComposerDraft,
} from "@/conversation";
import { BrandAvatar } from "@/icons";
import { useLuluState } from "./useLuluState";
import type { LuluChatActivity } from "@/lib/lulu-state";
import { FocusModeIcon } from "@/components/icons/FocusModeIcon";
import { MediaConfirmDialog, type MediaRequest } from "@/media-confirm";
import type { MediaRequestKind } from "@/media-confirm";
import { ContentSkeleton } from "@/motion";
import { AnimatedNavIcon, NavIconGlyph, type NavIconName } from "@/components/icons/animated";
import { countChangedFields, dirtyErrorMessage, type DirtyGuardEntry } from "@/dirty-form";
import { DirtyConfirmDialog, Modal } from "./Modal";
import { ClipVersionButton } from "@/clip-versions/ClipVersionButton";
import { ClipVersionDialog } from "@/clip-versions/ClipVersionDialog";
import type { ClipVersionKind } from "@shared/clip-versions";
import { createEmptyPreparation } from "@shared/preparation";
import { NewWorkflowWorkbench } from "@/preparation/NewWorkflowWorkbench";
import {
  workbenchDoneCount,
  type PrepModuleKey,
  type WorkbenchFocusRequest,
  type WorkbenchProfilePanelData,
  type WorkbenchProfileSnapshot,
} from "@/preparation/workbench-model";

const NARROW_QUERY = "(max-width: 1023px)";
import { downloadFile, isTransientError, requestJson, uploadFiles } from "@/lib/http";
import { watchPlatformFloat } from "@/mobile-float";
import { useAccessVisit } from "@/lib/access-visit";
import { authClient } from "@lark-apaas/client-toolkit/auth";
import { isCurrentApproved } from "@shared/approved-version";
import { getWorkflowDisplayState } from "@shared/workflow-display-state";
import { validateTimePoints } from "@shared/time-point";
import { getConversationDisplayTitle, matchesConversationSearch } from "@shared/project-title";
import type { PrecheckFinding, PrecheckReport } from "@shared/compliance-precheck";
import { PrecheckIgnoreDialog } from "@/precheck/PrecheckIgnoreDialog";
import { applyAppearance, readAppearance, writeAppearance, type AppearanceState } from "./appearance";
import { AppearanceSwitch } from "./AppearanceSwitch";
import { ApprovedGuard, type ApprovedGuardRequest } from "./ApprovedGuard";
import {
  AdminPanel,
  MyReviewPanel,
  ReviewWorkspace,
  REVIEW_CHECKS,
  checksComplete,
  emptyReview,
} from "./panels";
import type {
  Account,
  ArtifactTarget,
  AssetTab,
  ChatMode,
  Clip,
  Perform,
  Project,
  ProjectProgress,
  ProjectSummary,
  RawTab,
  ReviewForm,
  ToastAction,
  WorkshopBootstrap,
  WorkshopSettings,
} from "@/types/workshop";
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';
import { Image } from '@client/src/components/ui/image';
import { LibrarySide, ResourceLibrary } from "./library";
import { isPollingActive, nextPollDelay, nextProgressDelay, progressIndicatesRefresh } from "./polling";
import { ReviewSheetExportDialog } from "@/review-sheet/ReviewSheetExportDialog";
import {
  CommandPalette,
  CommandSearchTrigger,
  type CommandPaletteItem,
} from "./CommandPalette";

const paths: Record<string, string> = {
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  film: "M3 4h18v16H3z M7 4v16 M17 4v16 M3 9h4 M3 15h4 M17 9h4 M17 15h4",
  folder: "M3 7V5h6l2 2h10v13H3z",
  check: "M9 12l2 2 4-4 M12 3l8 4v6c0 4-8 8-8 8s-8-4-8-8V7z",
  checkMark: "M5 12.5l4.5 4.5L19 7",
  menu: "M4 7h16 M4 12h16 M4 17h16",
  /* 设置：三条滑杆 + 圆形滑块，与桌面端设置图标一致 */
  settings:
    "M3 6h10 M17 6h4 M15 4a2 2 0 1 0 0 4a2 2 0 1 0 0-4 M3 12h3 M10 12h11 M8 10a2 2 0 1 0 0 4a2 2 0 1 0 0-4 M3 18h11 M19 18h2 M16 16a2 2 0 1 0 0 4a2 2 0 1 0 0-4",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v2 M12 20v2 M4.93 4.93l1.42 1.42 M17.65 17.65l1.42 1.42 M2 12h2 M20 12h2 M4.93 19.07l1.42-1.42 M17.65 6.35l1.42-1.42",
  plus: "M12 5v14 M5 12h14",
  search: "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14 M15 15l6 6",
  close: "M5 5l14 14 M5 19L19 5",
  play: "M8 4l13 8-13 8z",
  spark: "M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l3 2",
  file: "M5 3h9l5 5v13H5z M14 3v6h5 M8 13h8 M8 17h6",
  image: "M3 3h18v18H3z M3 17l6-6 5 5 3-3 4 4 M16 7h.01",
  pause: "M8 5v14 M16 5v14",
  download: "M12 3v12 M7 10l5 5 5-5 M4 17v4h16v-4",
  back: "M15 5l-7 7 7 7",
  logout: "M10 4H5v16h5 M15 8l4 4-4 4 M19 12H9",
  link: "M9 15l6-6 M8 16l-1 1a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0 M16 8l1-1a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0",
  chat: "M3 4h18v14H9l-6 4z M7 9h10 M7 13h7",
  refresh: "M20 7a9 9 0 1 0 1 9 M20 2v6h-6",
  edit: "M14 4l6 6 M3 21l5-1L21 7l-6-6L2 14z",
  monitor: "M3 3h18v13H3z M12 16v5 M7 21h10",
  chevron: "M9 5l7 7-7 7",
  voice:
    "M9 4a3 3 0 0 1 6 0v8a3 3 0 0 1-6 0z M5 10v2a7 7 0 0 0 14 0v-2 M12 19v3",
  trash: "M4 7h16 M9 7V4h6v3 M7 7l1 14h8l1-14 M10 11v6 M14 11v6",
  more: "M5.5 12h.01 M12 12h.01 M18.5 12h.01",
  pin: "M9 3h6l-1 6 3 3H7l3-3z M12 12v9",
  pinFill: "M9 3h6l-1 6 3 3H7l3-3z M11.3 12h1.4v8.6h-1.4z",
  archive: "M4 7h16v13H4z M3 3h18v4H3z M9 11h6",
};
interface IconProps extends SVGProps<SVGSVGElement> {
  name: string;
  size?: number;
}
function Icon({ name, size = 20, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "more" ? 3.2 : 1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d={paths[name] || paths.film} />
    </svg>
  );
}

function threadTime(value?: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const targetStart = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const days = Math.round((dayStart.getTime() - targetStart.getTime()) / 86400000);
  if (days === 0) return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (days === 1) return "昨天";
  if (days < 7) return `周${"日一二三四五六"[date.getDay()]}`;
  if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日`;
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

type HomeSummary = ProjectSummary & {
  style?: string;
  ratio?: string;
  error?: string | null;
  archiveSourceId?: string | null;
};
type HomeBootstrap = Omit<WorkshopBootstrap, "projects"> & {
  projects: HomeSummary[];
};

const byConversationOrder = (a: HomeSummary, b: HomeSummary): number =>
  Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
  String(b.updatedAt).localeCompare(String(a.updatedAt));

function paletteSummary(item: HomeSummary): string {
  const brief = String(item.brief || "").replace(/\s+/g, " ").trim();
  if (brief) return brief;
  const modeLabel =
    item.chatMode === "side" ? "患教工作流" : item.chatMode === "aside" ? "旁聊" : "主聊天";
  const parts: string[] = [];
  const messages = item.counts?.messages ?? 0;
  if (messages > 0) parts.push(`${messages} 条消息`);
  const images = item.counts?.images ?? 0;
  if (images > 0) parts.push(`${images} 张画面`);
  const videos = item.counts?.videos ?? 0;
  if (videos > 0) parts.push(`${videos} 段视频`);
  if (item.artifact) parts.push("已成片");
  return parts.length ? `${modeLabel} · ${parts.join(" · ")}` : modeLabel;
}
interface ThreadRowProps {
  item: HomeSummary;
  active: boolean;
  menuOpen: boolean;
  menuPos: CSSProperties;
  renaming: boolean;
  renameValue: string;
  asMain?: boolean;
  onOpen: () => void;
  onMenu: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onPin: () => void;
  onRename: () => void;
  onArchive: () => void;
  onClear: () => void;
  onDelete: () => void;
  busy: boolean;
  onRenameChange: (value: string) => void;
  onRenameCommit: () => void;
  onRenameCancel: () => void;
}
function ThreadRow({ item, active, menuOpen, menuPos, renaming, renameValue, asMain,
  onOpen, onMenu, onPin, onRename, onArchive, onClear, onDelete, busy,
  onRenameChange, onRenameCommit, onRenameCancel }: ThreadRowProps) {
  const isMain = Boolean(asMain);
  if (renaming) {
    return (
      <div className="thread-row renaming">
        <div className="thread thread-renaming">
          <input
            className="thread-rename"
            value={renameValue}
            autoFocus
            aria-label="聊天名称"
            onChange={(event) => onRenameChange(event.target.value)}
            onFocus={(event) => event.target.select()}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onRenameCommit();
              } else if (event.key === "Escape") {
                event.preventDefault();
                onRenameCancel();
              }
            }}
          />
          <button type="button" className="rename-btn" onClick={onRenameCancel} aria-label="取消重命名" title="取消">
            <Icon name="close" size={16} />
          </button>
          <button type="button" className="rename-btn" onClick={onRenameCommit} aria-label="保存名称" title="保存">
            <Icon name="checkMark" size={18} />
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className={`thread-row ${isMain ? "main-thread" : ""} ${item.pinned ? "pinned" : ""}`}>
      <button
        className={`thread ${active ? "active" : ""}`}
        onClick={onOpen}
        title={getConversationDisplayTitle(item)}
        aria-current={active ? "page" : undefined}
      >
        {!isMain && item.pinned ? (
          <Icon name="pinFill" size={18} fill="currentColor" stroke="none" className="thread-pin" />
        ) : null}
        <span className="thread-title">{isMain ? "主聊天" : getConversationDisplayTitle(item)}</span>
      </button>
      <div className="thread-actions">
        <span className="thread-time">{threadTime(item.updatedAt)}</span>
        {(!isMain || Number(item.counts?.messages || 0) > 0) && (
          <button className="thread-more" onClick={onMenu} aria-label={`更多操作 ${isMain ? "主聊天" : getConversationDisplayTitle(item)}`} aria-expanded={menuOpen} title="更多">
            <Icon name="more" size={18} />
          </button>
        )}
      </div>
      {menuOpen && (
        <div className="thread-menu" role="menu" style={menuPos}>
          {isMain ? (
            <>
              <button role="menuitem" onClick={onArchive}><span className="tm-ico"><Icon name="archive" size={18} /></span><span>归档</span></button>
              <button className="danger" role="menuitem" onClick={onClear} disabled={busy}><span className="tm-ico"><Icon name="trash" size={18} /></span><span>清空当前对话</span></button>
            </>
          ) : (
            <>
              <button role="menuitem" onClick={onPin}><span className="tm-ico"><Icon name="pin" size={18} /></span><span>{item.pinned ? "取消置顶" : "置顶"}</span></button>
              <button role="menuitem" onClick={onRename}><span className="tm-ico"><Icon name="edit" size={18} /></span><span>重命名</span></button>
              <button role="menuitem" onClick={onArchive}><span className="tm-ico"><Icon name="archive" size={18} /></span><span>{item.archived ? "取消归档" : "归档"}</span></button>
              <button className="danger" role="menuitem" onClick={onDelete} disabled={busy}><span className="tm-ico"><Icon name="trash" size={18} /></span><span>删除</span></button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
interface ThreadsSidebarProps {
  mainChat: HomeSummary | null;
  workflowChats: HomeSummary[];
  asideChats: HomeSummary[];
  otherProjects: HomeSummary[];
  selected: string | null;
  role: string;
  isReviewer: boolean;
  pinned: boolean;
  showArchived: boolean;
  onTogglePinned: () => void;
  onToggleArchived: () => void;
  onStartNew: (mode?: ChatMode) => void;
  onOpenConversation: (id: string) => void;
  renderThread: (item: HomeSummary, asMain?: boolean) => ReactNode;
}

const ThreadsSidebar = memo(function ThreadsSidebar({
  mainChat,
  workflowChats,
  asideChats,
  otherProjects,
  selected,
  role,
  isReviewer,
  pinned,
  showArchived,
  onTogglePinned,
  onToggleArchived,
  onStartNew,
  onOpenConversation,
  renderThread,
}: ThreadsSidebarProps) {
  const [threadQuery, setThreadQuery] = useState("");
  const [panelMenu, setPanelMenu] = useState(false);

  useEffect(() => {
    const close = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest?.(".threads-top")) setPanelMenu(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPanelMenu(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  const filteredMain = useMemo(
    () => Boolean(mainChat && matchesConversationSearch(mainChat, threadQuery)),
    [mainChat, threadQuery],
  );
  const filteredWorkflow = useMemo(
    () => workflowChats.filter((item) => matchesConversationSearch(item, threadQuery)),
    [workflowChats, threadQuery],
  );
  const filteredAside = useMemo(
    () => asideChats.filter((item) => matchesConversationSearch(item, threadQuery)),
    [asideChats, threadQuery],
  );
  const filteredOther = useMemo(
    () => otherProjects.filter((item) => matchesConversationSearch(item, threadQuery)),
    [otherProjects, threadQuery],
  );

  return (
    <>
      <div className="threads-top">
        <label className="threads-search">
          <Icon name="search" size={15} />
          <span className="sr-only">搜索对话</span>
          <input
            value={threadQuery}
            onChange={(e) => setThreadQuery(e.target.value)}
            placeholder="搜索"
          />
        </label>
        <button
          type="button"
          className={`threads-more ${panelMenu ? "open" : ""}`}
          aria-label="对话列表选项"
          aria-haspopup="menu"
          aria-expanded={panelMenu}
          onClick={() => setPanelMenu((value) => !value)}
        >
          <Icon name="more" size={18} />
        </button>
        {panelMenu && (
          <div className="threads-menu" role="menu" aria-label="对话列表选项">
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={pinned}
              onClick={onTogglePinned}
            >
              <span className="tm-ico">
                {pinned ? <Icon name="checkMark" size={18} /> : null}
              </span>
              <span>保持显示聊天面板</span>
            </button>
            <span className="threads-menu-sep" role="separator" />
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={showArchived}
              onClick={onToggleArchived}
            >
              <span className="tm-ico">
                <Icon name={showArchived ? "checkMark" : "archive"} size={showArchived ? 18 : 17} />
              </span>
              <span>显示已归档的旁聊</span>
            </button>
          </div>
        )}
      </div>
      <div className="threads-list">
        {mainChat && filteredMain ? (
          renderThread(mainChat, true)
        ) : !threadQuery && !mainChat ? (
          <button className="thread-start" onClick={() => onStartNew("main")}><Icon name="plus" size={16} /> 开始主聊天</button>
        ) : null}

        <div className="thread-section-head side-head">
          <span>工作流</span>
          <button
            onClick={() => onStartNew("side")}
            aria-label="新建工作流"
            title={role === "visitor" ? "访问者只能使用聊天" : "新建工作流"}
          >
            <Icon name="plus" size={16} />
          </button>
        </div>
        {filteredWorkflow.map((item) => renderThread(item))}
        {!filteredWorkflow.length && (
          <p className="threads-empty">{threadQuery ? "没有匹配的工作流" : "给个主题，自动生成一条患教成片"}</p>
        )}
        <div className="thread-section-head archived-head">
          <span>旁聊</span>
          <button onClick={() => onStartNew("aside")} aria-label="新建旁聊" title="新建旁聊"><Icon name="plus" size={16} /></button>
        </div>
        {filteredAside.map((item) => renderThread(item))}
        {!filteredAside.length && <p className="threads-empty">{threadQuery ? "没有匹配的旁聊" : "新建一个独立对话"}</p>}
        {isReviewer && otherProjects.length > 0 && (
          <>
            <div className="thread-section-head">
              <span>全部对话</span>
            </div>
            {filteredOther.map((item) => (
              <div className="thread-row" key={item.id}>
                <button
                  className={`thread ${selected === item.id ? "active" : ""}`}
                  onClick={() => onOpenConversation(item.id)}
                  title={`${getConversationDisplayTitle(item)}（${item.ownerName || "未分配归属"}）`}
                  aria-current={selected === item.id ? "page" : undefined}
                >
                  <span className="thread-title">{getConversationDisplayTitle(item)}</span>
                </button>
                <div className="thread-actions">
                  <span className="thread-time">{item.ownerName || "未分配归属"}</span>
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </>
  );
});

const labels: Record<string, string> = {
  draft: "待策划",
  running: "制作中",
  paused: "已暂停",
  ready: "待制作",
  failed: "需要处理",
  review: "待医学审核",
  approved: "已通过",
  changes: "待修改",
};
const clipLabels: Record<string, string> = {
  planned: "待生图",
  image_generating: "参考图生成中",
  image_ready: "分镜图就绪",
  submitting: "提交中",
  uncertain: "需核实任务",
  generating: "视频生成中",
  downloading: "保存视频中",
  done: "视频就绪",
  failed: "生成失败",
};
const stages: Array<[string, string, string]> = [
  ["strategy", "患教策略", "明确人群与教育目标"],
  ["story", "患者剧情", "把知识放进生活"],
  ["script", "脚本分镜", "对白与镜头安排"],
  ["images", "分镜生图", "统一人物与场景"],
  ["videos", "有声视频", "分段生成与衔接"],
];
// 医学审核核对项、空表单与「四项全勾」判定统一从 panels.tsx 引用，
// 审核页与项目详情表单共用同一份定义（服务端 setReview 也要求四项全勾才能通过）。
async function api<T = unknown>(url: string, method = "GET", data?: unknown): Promise<T> {
  return requestJson<T>(url, {
    method: method as "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    data,
  });
}

async function downloadArtifact(projectId: string): Promise<void> {
  const { blob, filename } = await downloadFile(`/api/projects/${projectId}/export`);
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename || "film.mp4";
  anchor.click();
  URL.revokeObjectURL(href);
}
const date = (iso?: string): string => {
  const parsed = new Date(iso ?? "");
  if (Number.isNaN(parsed.getTime())) return "时间未记录";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
};
interface BadgeProps {
  status?: string;
}
function Badge({ status }: BadgeProps) {
  return (
    <span className={`badge ${status}`}>
      <span />
      {labels[status] || status}
    </span>
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: string;
  kind?: string;
}
function Button({ children, icon, kind = "", ...props }: ButtonProps) {
  return (
    <button className={`btn ${kind}`} {...props}>
      {icon && <Icon name={icon} size={17} />}
      <span>{children}</span>
    </button>
  );
}
interface EmptyProps {
  icon?: string;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}
function Empty({ icon = "film", title, children, action }: EmptyProps) {
  return (
    <div className="empty">
      <div className="empty-art">
        <div />
        <Icon name={icon} size={38} />
        <span />
      </div>
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  );
}
interface ClipEditorProps {
  clip: Clip;
  onClose: () => void;
  onSave: (form: Clip) => Promise<void | boolean>;
}
function ClipEditor({ clip, onClose, onSave }: ClipEditorProps) {
  const normalize = (value: Clip): Clip => ({
    ...value,
    imagePrompt: value.imagePrompt ?? value.prompt ?? "",
    videoPrompt: value.videoPrompt ?? value.prompt ?? "",
  });
  const [initial] = useState<Clip>(() => normalize(clip));
  const [form, set] = useState<Clip>(() => normalize(clip));
  const [error, err] = useState("");
  const [busy, b] = useState(false);
  const lockRef = useRef(false);
  const changedFields = useMemo(() => countChangedFields(initial, form), [initial, form]);
  const setField = (key: keyof Clip, value: string | number) => {
    set((prev) => Object.assign({}, prev, { [key]: value }));
  };
  const saveForm = async (): Promise<boolean> => {
    if (lockRef.current) return false;
    lockRef.current = true;
    b(true);
    err("");
    try {
      const payload: Clip = {
        ...form,
        prompt: form.imagePrompt ?? "",
        imagePrompt: form.imagePrompt ?? "",
        videoPrompt: form.videoPrompt ?? "",
      };
      const result = await onSave(payload);
      return result !== false;
    } catch (saveError) {
      err(dirtyErrorMessage(saveError));
      throw saveError;
    } finally {
      lockRef.current = false;
      b(false);
    }
  };
  type ClipTextField = "visual" | "dialogue" | "evidence";
  const textFields: Array<[ClipTextField, string]> = [
    ["visual", "画面描述"],
    ["dialogue", "准确对白"],
    ["evidence", "资料依据"],
  ];
  return (
    <Modal
      wide
      title="编辑分段"
      subtitle="保存后，本段需重新生成；其他分段素材保留，成片重新进入审核。"
      onClose={onClose}
      dirty={changedFields > 0}
      changedFields={changedFields}
      dirtyLabel="编辑分段"
      onDiscard={() => set({ ...initial })}
      onSaveAndLeave={async () => {
        const saved = await saveForm();
        if (!saved) return false;
      }}
    >
      {(modal) => (
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const saved = await saveForm();
            if (saved) onClose();
          } catch {
            /* 错误已显示在表单内 */
          }
        }}
      >
        <div className="form-grid">
          <label>
            分段名称
            <input
              value={form.title}
              onChange={(e) => set({ ...form, title: e.target.value })}
            />
          </label>
          <label>
            时长（秒）
            <input
              type="number"
              min="4"
              max="15"
              required
              value={form.duration}
              onChange={(e) =>
                set({ ...form, duration: Number(e.target.value) })
              }
            />
          </label>
          {textFields.map(([k, l]) => (
            <label className="span2" key={k}>
              {l}
              <textarea
                rows={3}
                value={form[k]}
                onChange={(e) => setField(k, e.target.value)}
              />
            </label>
          ))}
          <label className="span2">
            参考图片提示词（静态首帧）
            <textarea
              rows={3}
              value={form.imagePrompt ?? ""}
              onChange={(e) => setField("imagePrompt", e.target.value)}
            />
          </label>
          <label className="span2">
            视频分镜提示词（动态镜头与转场）
            <textarea
              rows={3}
              value={form.videoPrompt ?? ""}
              onChange={(e) => setField("videoPrompt", e.target.value)}
            />
          </label>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <Button type="button" onClick={() => modal.requestClose()} disabled={busy}>
            取消
          </Button>
          <Button kind="primary" disabled={busy} aria-busy={busy}>
            {busy ? "保存中…" : "保存并标记重做"}
          </Button>
        </div>
      </form>
      )}
    </Modal>
  );
}
interface ImportStoryboardProps {
  onClose: () => void;
  onSave: (data: { clipsJson: string; characterPrompt: string }) => Promise<void | boolean>;
}
function ImportStoryboard({ onClose, onSave }: ImportStoryboardProps) {
  const [value, set] = useState(""),
    [characterPrompt, c] = useState(""),
    [error, err] = useState(""),
    [busy, setBusy] = useState(false);
  const lockRef = useRef(false);
  const changedFields = (value ? 1 : 0) + (characterPrompt ? 1 : 0);
  const saveForm = async (): Promise<boolean> => {
    if (lockRef.current) return false;
    lockRef.current = true;
    setBusy(true);
    err("");
    try {
      const result = await onSave({ clipsJson: value, characterPrompt });
      return result !== false;
    } catch (saveError) {
      err(dirtyErrorMessage(saveError));
      throw saveError;
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };
  return (
    <Modal
      wide
      title="导入已有分镜"
      subtitle="可导入脚本智能体已输出的分镜，继续进行图片和视频制作。"
      onClose={onClose}
      dirty={changedFields > 0}
      changedFields={changedFields}
      dirtyLabel="导入已有分镜"
      onDiscard={() => { set(""); c(""); }}
      onSaveAndLeave={async () => {
        const saved = await saveForm();
        if (!saved) return false;
      }}
    >
      {(modal) => (
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const saved = await saveForm();
            if (saved) onClose();
          } catch {
            /* 错误已显示在表单内 */
          }
        }}
      >
        <label>
          本条视频的人物与声音设定
          <textarea
            rows={3}
            value={characterPrompt}
            disabled={busy}
            onChange={(e) => c(e.target.value)}
          />
        </label>
        <label>
          分镜 JSON 数组
          <textarea
            className="code"
            rows={12}
            value={value}
            disabled={busy}
            onChange={(e) => set(e.target.value)}
            required
            placeholder={
              '[{"title":"第一段","visual":"画面描述","dialogue":"人物：准确对白","prompt":"动作与镜头","duration":15,"evidence":"资料出处"}]'
            }
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <Button type="button" onClick={() => modal.requestClose()} disabled={busy}>
            取消
          </Button>
          <Button kind="primary" disabled={busy} aria-busy={busy}>
            {busy ? "保存中…" : "保存分镜"}
          </Button>
        </div>
      </form>
      )}
    </Modal>
  );
}

type SettingsSection = "deepseek" | "ark" | "mode";
type SettingsTab = "appearance" | "mode";
interface SettingsProps {
  settings: WorkshopSettings;
  userId: string;
  onSave: (form: WorkshopSettings) => Promise<WorkshopSettings | undefined>;
  onClose: () => void;
  onSignOut: () => void;
  registerDirtyGuard?: (id: string, guard: DirtyGuardEntry | null) => void;
}
function Settings({ settings, userId, onSave, onClose, onSignOut, registerDirtyGuard }: SettingsProps) {
  const [baseline, setBaseline] = useState<WorkshopSettings>(settings);
  const [form, set] = useState<WorkshopSettings>(settings),
    [message, msg] = useState(""),
    [busy, b] = useState(false),
    [tab, setTab] = useState<SettingsTab>("appearance"),
    [appearance, setAppearance] = useState<AppearanceState>(() => readAppearance(userId));
  const saveLock = useRef(false);
  const discardRef = useRef<() => void>(() => {});
  const saveRef = useRef<() => Promise<boolean>>(async () => false);
  const changedFields = useMemo(
    () => countChangedFields(baseline.mode ?? {}, form.mode ?? {}),
    [baseline.mode, form.mode],
  );
  const modeDirty = changedFields > 0;
  useEffect(() => {
    applyAppearance(appearance.mode);
    writeAppearance(userId, appearance);
  }, [appearance, userId]);
  const change = (section: SettingsSection, key: string, value: string | boolean) => {
    msg("");
    set((s) =>
      Object.assign({}, s, { [section]: Object.assign({}, s[section], { [key]: value }) }),
    );
  };
  const saveSettings = async (): Promise<boolean> => {
    if (saveLock.current) return false;
    saveLock.current = true;
    b(true);
    msg("");
    try {
      const saved = await onSave(form);
      if (!saved) throw new Error("保存失败，请重试");
      setBaseline(saved);
      set(saved);
      msg(modeDirty || tab === "mode" ? "工作流模式已保存，新建工作流立即生效。" : "配置已保存。");
      return true;
    } catch (saveError) {
      msg(dirtyErrorMessage(saveError));
      throw saveError;
    } finally {
      saveLock.current = false;
      b(false);
    }
  };
  const discardMode = (): void => {
    set((prev) => ({ ...prev, mode: baseline.mode }));
    msg("");
  };
  discardRef.current = discardMode;
  saveRef.current = saveSettings;
  useEffect(() => {
    if (!registerDirtyGuard) return undefined;
    const id = "settings:mode";
    registerDirtyGuard(id, modeDirty ? {
      id,
      label: "模式设置",
      dirty: true,
      changedFields,
      discard: () => discardRef.current(),
      save: async () => {
        const saved = await saveRef.current();
        if (!saved) throw new Error("保存未完成，请重试");
      },
    } : null);
    return () => registerDirtyGuard(id, null);
  }, [modeDirty, changedFields, registerDirtyGuard]);
  return (
    <Modal
      className="settings-dialog"
      hideHeader
      title="设置"
      ariaLabel="设置"
      onClose={onClose}
      busy={busy}
      dirty={modeDirty}
      changedFields={changedFields}
      dirtyLabel="模式设置"
      onDiscard={discardMode}
      onSaveAndLeave={async () => {
        const saved = await saveSettings();
        if (!saved) return false;
      }}
    >
      {(modal) => (
      <>
        <div className="muse-settings-card">
          <aside className="muse-settings-nav">
            <h1>设置</h1>
            <button type="button" className={tab === "appearance" ? "active" : ""} onClick={() => setTab("appearance")}><Icon name="sun" size={18} />外观</button>
            <button type="button" className={tab === "mode" ? "active" : ""} onClick={() => setTab("mode")}><Icon name="sliders" size={18} />模式</button>
            <small>仅对当前账号生效</small>
            <button type="button" className="settings-logout" onClick={onSignOut}><Icon name="logout" size={18} />退出</button>
          </aside>
        <form
          className="muse-settings-content"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await saveSettings();
            } catch {
              /* 错误已显示在保存条 */
            }
          }}
        >
          <header><h2>{tab === "appearance" ? "外观" : "模式"}</h2><button type="button" onClick={() => modal.requestClose()} aria-label="关闭设置" disabled={busy}><Icon name="close" size={17} /></button></header>
          {tab === "appearance" ? (
            <section className="appearance-panel">
              <h3>外观</h3>
              <div className="appearance-box">
                <div><strong>模式</strong>
                  <AppearanceSwitch mode={appearance.mode} onChange={(mode) => setAppearance({ mode })} />
                </div>
              </div>
            </section>
          ) : (
            <>
              <section className="mode-settings">
              <h3>工作流模式</h3>
              <p className="mode-hint">决定发送需求之后，由谁推动流程往下走。</p>
              <div className="auto-mode-list">
                <button
                  type="button"
                  className={`auto-mode-card ${form.mode?.auto ? "selected" : ""}`}
                  onClick={() => change("mode", "auto", true)}
                  aria-pressed={Boolean(form.mode?.auto)}
                >
                  <span className="auto-mode-top"><strong>自动模式</strong>{form.mode?.auto && <em>当前</em>}</span>
                  <span className="auto-mode-desc">发送需求后自动跑完 策略 → 剧本 → 分镜 → 参考图 → 有声视频 → 合成成片，中途不需要你逐个确认；关掉页面也会继续。</span>
                  <span className="auto-mode-warn">成片会自动标记为通过，但<strong>未经人工医学审核</strong>；对外使用前请自行复核医学事实、药名数字与字幕口型。</span>
                </button>
                <button
                  type="button"
                  className={`auto-mode-card ${form.mode?.auto ? "" : "selected"}`}
                  onClick={() => change("mode", "auto", false)}
                  aria-pressed={!form.mode?.auto}
                >
                  <span className="auto-mode-top"><strong>手动模式</strong>{!form.mode?.auto && <em>当前</em>}</span>
                  <span className="auto-mode-desc">每一步都由你确认：选择患教策略、生成剧本、拆解分镜、生参考图、生视频、剪辑合成、医学审核。</span>
                </button>
              </div>
            </section>
            </>
          )}
          {(tab === "mode" || modeDirty) && <div className="save-bar" data-dirty={modeDirty ? "true" : "false"} data-changed-fields={changedFields}>
            <p role="status">
              {message || (modeDirty ? (
                <span className="settings-dirty">
                  <span className="dirty-dot" aria-hidden="true" />
                  有未保存修改 · {changedFields} 项
                </span>
              ) : "模式设置保存在本机，对所有新工作流生效。")}
            </p>
            <Button kind="primary" disabled={busy} aria-busy={busy}>
              {busy ? "保存中…" : "保存模式"}
            </Button>
          </div>}
        </form>
        </div>
      </>
    )}
    </Modal>
  );
}

type DetailTab = AssetTab | "overview" | "review";
const rawTabs: Array<[RawTab, string]> = [
  ["strategy", "患教策略"],
  ["script", "科普剧本"],
  ["storyboard", "分镜提示词"],
];
const isMediaKind = (kind: string): kind is MediaRequestKind =>
  kind === "images" || kind === "videos" || kind === "all";
const reviewDecisionOf = (value: string): ReviewForm["decision"] =>
  value === "changes" ? "changes" : "approved";
interface RunRequest {
  kind: string;
  clipId?: string | null;
  instruction?: string;
  regenerate?: boolean;
}
interface ProjectDetailProps {
  p: Project;
  account: Account;
  settings: WorkshopSettings;
  perform: Perform;
  refresh: () => Promise<void>;
  onBack: () => void;
  initialTab?: DetailTab;
  initialRawTab?: RawTab;
  embedded?: boolean;
  reviewOnly?: boolean;
}
const RUN_GUARD_LABELS: Record<string, string> = {
  content: "重新生成剧本与分镜",
  strategy: "重新生成患教策略",
  script: "重新生成剧本",
  storyboard: "重新生成分镜",
  images: "重新生成参考图片",
  videos: "重新生成本段视频",
  compose: "重新出片",
  all: "自动生成全流程",
};

function ProjectDetail({ p, account, settings, perform, refresh, onBack, initialTab = "overview", initialRawTab = "strategy", embedded = false, reviewOnly = false }: ProjectDetailProps) {
  const [tab, setTab] = useState<DetailTab>(reviewOnly ? "review" : initialTab),
    [rawTab, raw] = useState<RawTab>(initialRawTab),
    [editing, edit] = useState<Clip | null>(null),
    [versionTarget, setVersionTarget] = useState<{ clipId: string; kind: ClipVersionKind } | null>(null),
    [importing, imp] = useState(false),
    [chat, setChat] = useState(""),
    [review, setReview] = useState<ReviewForm>(emptyReview),
    [reviewTimeText, setReviewTimeText] = useState(""),
    [recover, setRecover] = useState<Clip | null>(null),
    [busyReview, setBusyReview] = useState(false),
    [reviewStage, setReviewStage] = useState<"precheck" | "submit" | "">(""),
    [precheckGate, setPrecheckGate] = useState<PrecheckFinding[] | null>(null),
    [ignoreReason, setIgnoreReason] = useState(""),
    [ignoreError, setIgnoreError] = useState(""),
    [reviewSubmitted, setReviewSubmitted] = useState(false),
    [reviewFeedback, setReviewFeedback] = useState(""),
    [mediaConfirm, setMediaConfirm] = useState<MediaRequest | null>(null),
    [guard, setGuard] = useState<ApprovedGuardRequest | null>(null);
  const saveGuardRef = useRef<{
    action: () => Promise<void>;
    resolve: (ok: boolean) => void;
    reject: (error: unknown) => void;
  } | null>(null);
  const reviewBusyRef = useRef(false);
  const running = p.status === "running";
  const reviewApproved = isCurrentApproved(p);
  const versionClip = versionTarget
    ? p.clips.find((item) => item.id === versionTarget.clipId) || null
    : null;
  const display = getWorkflowDisplayState({
    ...p,
    composing: running && (p.phase === "compose" || p.taskKind === "compose"),
    composeFailed: p.status === "failed" && p.phase === "compose",
  });
  // 时间点校验与服务端同源：时长取服务端出口注入的成片时长，缺失时拒绝非空输入。
  const timeCheck = validateTimePoints(reviewTimeText, p.artifact?.duration ?? null);
  const submitForReview = async (ignoreReasonText = ""): Promise<void> => {
    if (reviewBusyRef.current) return;
    reviewBusyRef.current = true;
    setBusyReview(true);
    setReviewFeedback("");
    setIgnoreError("");
    try {
      if (!ignoreReasonText.trim()) {
        setReviewStage("precheck");
        const report = await api<PrecheckReport>(
          `/api/projects/${p.id}/compliance-precheck`,
          "POST",
          {},
        );
        const high = report.findings.filter((finding) => finding.level === "high");
        if (high.length > 0) {
          setPrecheckGate(high);
          setIgnoreReason("");
          return;
        }
      }
      setReviewStage("submit");
      const payload = ignoreReasonText.trim() ? { ignoreReason: ignoreReasonText.trim() } : {};
      await perform(() => api(`/api/projects/${p.id}/review/submit`, "POST", payload), true);
      setReviewSubmitted(true);
      setPrecheckGate(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (precheckGate || ignoreReasonText.trim()) setIgnoreError(message);
      else setReviewFeedback(message);
    } finally {
      reviewBusyRef.current = false;
      setBusyReview(false);
      setReviewStage("");
    }
  };
  const submitRun = ({ kind, clipId = null, instruction = "", regenerate = false }: RunRequest) =>
    perform(() => api(`/api/projects/${p.id}/run`, "POST", { kind, clipId, instruction, regenerate }));
  const approvedNow = reviewApproved;
  // 已获批作品的修改会创建新草稿版本，先确认再执行；取消不会发出任何请求。
  const guarded = (label: string, action: () => void): Promise<unknown> => {
    if (!approvedNow) {
      action();
      return Promise.resolve();
    }
    setGuard({ label, run: action });
    return Promise.resolve();
  };
  const guardedSave = (label: string, action: () => Promise<void>): Promise<boolean> => {
    if (!approvedNow) return action().then(() => true);
    return new Promise<boolean>((resolve, reject) => {
      saveGuardRef.current = { action, resolve, reject };
      setGuard({ label, run: () => {} });
    });
  };
  const runNow = (kind: string, clipId: string | null = null, instruction = "", regenerate = false) => {
    if (isMediaKind(kind)) {
      const selected = clipId ? 1 : p.clips.length;
      const detail = kind === "images"
        ? `${regenerate ? "将替换" : "预计生成"} ${selected || 1} 张分镜参考图。`
        : kind === "videos"
          ? `${regenerate ? "将重新提交" : "预计生成或恢复"} ${selected || 1} 段有声视频。`
          : `预计处理 ${p.clips.length || "全部"} 个镜头。`;
      setMediaConfirm({ kind, clipId, instruction, regenerate, detail });
      return;
    }
    submitRun({ kind, clipId, instruction });
  };
  const run = (kind: string, clipId: string | null = null, instruction = "", regenerate = false): void => {
    guarded(RUN_GUARD_LABELS[kind] ?? "重新生成内容", () =>
      runNow(kind, clipId, instruction, regenerate));
  };
  const configured = settings.deepseek.configured;
  const allReady =
    p.clips.length > 0 && p.clips.every((c) => c.state === "done");
  const materialsText = typeof p.materials === "string" ? p.materials : "";
  return (
    <div className={embedded ? "embedded-project" : ""}>
      <MediaConfirmDialog
        request={mediaConfirm}
        onCancel={() => setMediaConfirm(null)}
        onConfirm={() => {
          const request = mediaConfirm;
          setMediaConfirm(null);
          if (request) submitRun(request);
        }}
      />
      <ApprovedGuard
        request={guard}
        onCancel={() => {
          const asyncPending = saveGuardRef.current;
          saveGuardRef.current = null;
          setGuard(null);
          if (asyncPending) asyncPending.resolve(false);
        }}
        onConfirm={() => {
          const asyncPending = saveGuardRef.current;
          const pending = guard;
          saveGuardRef.current = null;
          setGuard(null);
          if (asyncPending) {
            void asyncPending.action().then(() => asyncPending.resolve(true), asyncPending.reject);
          } else if (pending) {
            pending.run();
          }
        }}
      />
      {precheckGate ? (
        <PrecheckIgnoreDialog
          findings={precheckGate}
          reason={ignoreReason}
          onReasonChange={setIgnoreReason}
          error={ignoreError}
          busy={busyReview}
          onCancel={() => {
            if (busyReview) return;
            setPrecheckGate(null);
            setIgnoreError("");
          }}
          onConfirm={() => { void submitForReview(ignoreReason.trim()); }}
        />
      ) : null}
      <button className="back-link" onClick={onBack}>
        <Icon name="back" size={16} />
        {reviewOnly ? "返回审核列表" : "全部项目"}
      </button>
      <div className="page-heading project-heading">
        <div>
          <div className="eyebrow">
            {p.style} / {p.ratio} / 1080p
          </div>
          <h1>{getConversationDisplayTitle(p)}</h1>
          <p>
            {p.audience || "尚未填写目标患者"}
            <span className="separator">·</span>更新于 {date(p.updatedAt)}
          </p>
        </div>
        {!reviewOnly && <div className="heading-actions">
          <Badge status={p.status} />
          {running ? (
            <Button
              icon="pause"
              onClick={() =>
                perform(() => api(`/api/projects/${p.id}/pause`, "POST", {}))
              }
            >
              暂停任务
            </Button>
          ) : (
            <Button
              kind="primary"
              icon="spark"
              disabled={!configured || !settings.ark.imageConfigured || !settings.ark.videoConfigured}
              title={!configured ? "请先配置噜噜模型" : ""}
              onClick={() => run("all")}
            >
              全流程制作
            </Button>
          )}
        </div>}
      </div>
      {p.error && (
        <div className="notice warning" role="alert">
          <Icon name="refresh" />
          <div>
            <strong>需要处理</strong>
            <p>{p.error}</p>
          </div>
        </div>
      )}
      <div className={`detail-layout ${reviewOnly ? "review-only" : ""}`}>
        <div className="detail-main">
          {!reviewOnly && <nav className="tabs" aria-label="项目内容">
            {[
              ["overview", "项目总览"],
              ["content", "策略与脚本"],
              ["clips", "分镜制作"],
            ].map(([key, label]) => (
              <button
                key={key}
                className={tab === key ? "active" : ""}
                aria-current={tab === key ? "page" : undefined}
                onClick={() => setTab(key as DetailTab)}
              >
                {label}
                {key === "clips" && <span>{p.clips.length}</span>}
              </button>
            ))}
          </nav>}
          {tab === "overview" && (
            <>
              {p.artifact && (
                <section className="panel">
                  <div className="panel-head">
                    <h2>成片 v{p.artifact.version}</h2>
                    <Badge status={p.status} />
                  </div>
                  <p className="muted">{display.description}</p>
                  <div className="panel-actions">
                    {reviewApproved ? (
                      <Button
                        kind="primary"
                        icon="download"
                        onClick={() => { void perform(() => downloadArtifact(p.id), true); }}
                      >
                        导出获批成片 v{p.artifact?.version ?? p.contentVersion}
                      </Button>
                    ) : (
                      <Button
                        kind="primary"
                        icon="film"
                        disabled={running || !display.canSubmit || busyReview || reviewSubmitted}
                        aria-busy={busyReview}
                        title={display.disabledReason.submit}
                        onClick={() => { void submitForReview(); }}
                      >
                        {reviewSubmitted
                          ? "已提交医学审核"
                          : busyReview
                            ? reviewStage === "precheck"
                              ? "自检中…"
                              : "提交中…"
                            : display.canResubmit
                              ? "重新提交审核"
                              : "提交医学审核"}
                      </Button>
                    )}
                  </div>
                  {reviewFeedback && <p className="muted">提交失败：{reviewFeedback}</p>}
                </section>
              )}
              <section className="panel">
                <div className="panel-head">
                  <h2>制作流程</h2>
                  <span className="muted">所有阶段产物自动保存</span>
                </div>
                <div className="stage-list">
                  {stages.map(([key, title, desc], i) => {
                    const done =
                      Boolean(p.raw[key]) ||
                      (key === "images" &&
                        p.clips.length &&
                        p.clips.every((c) => c.image)) ||
                      (key === "videos" && allReady) ||
                      (key === "review" && p.review?.decision === "approved");
                    return (
                      <div
                        className={`stage-row ${done ? "done" : ""}`}
                        key={key}
                      >
                        <span className="stage-index">
                          {done ? (
                            <Icon name="check" size={18} />
                          ) : (
                            String(i + 1).padStart(2, "0")
                          )}
                        </span>
                        <div>
                          <strong>{title}</strong>
                          <p>{desc}</p>
                        </div>
                        <span className="stage-state">
                          {done
                            ? "已完成"
                            : p.phase === key && running
                              ? "处理中"
                              : "待执行"}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="panel-actions">
                  <Button
                    icon="spark"
                    disabled={running || !configured}
                    onClick={() => run("content")}
                  >
                    {p.clips.length ? "重新策划内容" : "生成内容方案"}
                  </Button>
                  <Button
                    icon="file"
                    disabled={running}
                    onClick={() => imp(true)}
                  >
                    导入已有分镜
                  </Button>
                </div>
              </section>
              <section className="panel">
                <div className="panel-head">
                  <h2>创作简报</h2>
                  <span>{p.style}</span>
                </div>
                <div className="brief-block">
                  <h3>教育目标</h3>
                  <p>{p.brief || "未填写；总控将根据任务资料组织内容。"}</p>
                  <h3>资料与依据</h3>
                  <pre className="materials-text">
                    {materialsText ||
                      "未粘贴资料；可由已接入的患教智能体使用自身知识库。"}
                  </pre>
                </div>
              </section>
            </>
          )}
          {tab === "content" && (
            <section className="panel">
              <div className="panel-head">
                <h2>阶段原文</h2>
                <Button
                  kind="small"
                  disabled={running || !configured}
                  icon="refresh"
                  onClick={() => run("content")}
                >
                  重新策划
                </Button>
              </div>
              <div className="subtabs">
                {rawTabs.map(([k, t]) => (
                  <button
                    className={rawTab === k ? "active" : ""}
                    onClick={() => raw(k)}
                    key={k}
                  >
                    {t}
                    {p.raw[k] && <span> ✓</span>}
                  </button>
                ))}
              </div>
              {p.raw[rawTab] ? (
                <pre className="raw-output">{p.raw[rawTab]}</pre>
              ) : (
                <Empty icon="file" title="这一阶段还没有内容">
                  配置噜噜模型后生成内容方案；也可以导入已有分镜。
                </Empty>
              )}
            </section>
          )}
          {tab === "clips" && (
            <>
              <div className="clips-toolbar">
                <div>
                  <h2>{p.clips.length} 个分段</h2>
                  <p>
                    计划 {p.clips.reduce((n, c) => n + c.duration, 0)} 秒 ·
                    单段不超过 15 秒
                  </p>
                </div>
                <div>
                  <Button
                    disabled={
                      running || !p.clips.length || !settings.ark.imageConfigured
                    }
                    onClick={() => run("images")}
                    icon="image"
                  >
                    生成分镜图
                  </Button>
                  <Button
                    disabled={
                      running || !p.clips.length || !settings.ark.videoConfigured
                    }
                    onClick={() => run("videos")}
                    icon="play"
                  >
                    生成 / 恢复视频
                  </Button>
                </div>
              </div>
              {!p.clips.length ? (
                <section className="panel">
                  <Empty
                    icon="film"
                    title="先把故事拆成镜头"
                    action={<Button onClick={() => imp(true)}>导入分镜</Button>}
                  >
                    生成内容方案后，分镜、对白和素材会出现在这里。
                  </Empty>
                </section>
              ) : (
                p.clips.map((c, i) => (
                  <article className="clip-card" key={c.id}>
                    <div
                      className={`clip-preview ratio-${p.ratio === "9:16" ? "portrait" : "landscape"}`}
                    >
                      {c.video ? (
                        <video
                          controls
                          preload="none"
                          src={c.video}
                          poster={c.image || undefined}
                        />
                      ) : c.image ? (
                        <Image src={c.image} alt={`${c.title}分镜图`} />
                      ) : (
                        <div>
                          <Icon name="image" size={30} />
                          <span>等待分镜图</span>
                        </div>
                      )}
                      <span className="clip-number">
                        {String(i + 1).padStart(2, "0")} / {c.duration}s
                      </span>
                      <ClipVersionButton
                        clip={c}
                        kind={c.video || (c.videoVersions?.length ?? 0) > 0 ? "video" : "image"}
                        fallbackCreatedAt={p.updatedAt}
                        onClick={() =>
                          setVersionTarget({
                            clipId: c.id,
                            kind:
                              c.video || (c.videoVersions?.length ?? 0) > 0
                                ? "video"
                                : "image",
                          })
                        }
                      />
                    </div>
                    <div className="clip-content">
                      <div className="clip-title">
                        <h3>{c.title}</h3>
                        <span className={`clip-state ${c.state}`}>
                          {clipLabels[c.state]}
                        </span>
                      </div>
                      <p className="clip-visual">{c.visual}</p>
                      <div className="dialogue">
                        <Icon name="voice" size={16} />
                        <p>{c.dialogue}</p>
                      </div>
                      <details>
                        <summary>提示词与医学依据</summary>
                        <p><strong>参考图片提示词：</strong>{c.imagePrompt || c.prompt}</p>
                        <p><strong>视频分镜提示词：</strong>{c.videoPrompt || c.prompt}</p>
                        <p className="hint">资料依据：{c.evidence}</p>
                        {c.taskId && <p className="hint">原任务：{c.taskId}</p>}
                      </details>
                      <div className="clip-actions">
                        <Button
                          kind="small"
                          icon="edit"
                          disabled={running}
                          onClick={() => edit(c)}
                        >
                          编辑分段
                        </Button>
                        <Button
                          kind="small"
                          icon="image"
                          disabled={running || !settings.ark.imageConfigured}
                          onClick={() => run("images", c.id, "", Boolean(c.image))}
                        >
                          {c.image ? "重新生图" : "生图"}
                        </Button>
                        <Button
                          kind="small"
                          icon="play"
                          disabled={
                            running ||
                            !settings.ark.videoConfigured ||
                            (!c.image && !c.taskId) ||
                            c.state === "uncertain"
                          }
                          onClick={() => run("videos", c.id, "", Boolean(c.video))}
                        >
                          {c.video ? "重新生成" : c.taskId ? "恢复查询" : "生成视频"}
                        </Button>
                        {c.state === "uncertain" && (
                          <Button kind="small" onClick={() => setRecover(c)}>
                            登记原任务
                          </Button>
                        )}
                      </div>
                    </div>
                  </article>
                ))
              )}
              {p.clips.length > 0 && (
                <div className="compose-bar">
                  <div>
                    <strong>一键出成片</strong>
                    <p>按分镜顺序自动拼接全部镜头，不加字幕，直接产出成片。</p>
                  </div>
                  <Button
                    kind="primary"
                    disabled={running || !allReady}
                    icon="film"
                    onClick={() => run("compose")}
                  >
                    一键出片
                  </Button>
                </div>
              )}
            </>
          )}

          {reviewOnly && tab === "review" && (
            <section className="panel">
              {p.artifact ? (
                <>
                  <div className="panel-head">
                    <h2>成片 v{p.artifact.version}</h2>
                    <Badge status={p.status} />
                  </div>
                  <div className="film-preview">
                    <video
                      controls
                      src={p.artifact.url}
                      poster={p.clips.find((c) => c.image)?.image || undefined}
                      preload="none"
                    />
                  </div>
                  <div className="notice">
                    <Icon name="voice" />
                    <div>
                      <strong>对白与字幕待人工核对</strong>
                      <p>
                        当前字幕按脚本计划时序生成，尚未接入自动语音比对。请核对药名、数字、对白、口型和字幕时序。
                      </p>
                      <UniversalLink
                        to={p.artifact.subtitle}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(event) => {
                          event.preventDefault();
                          if (p.artifact?.subtitle) window.open(p.artifact.subtitle, "_blank", "noreferrer");
                        }}
                      >
                        查看计划字幕文件
                      </UniversalLink>
                    </div>
                  </div>
                  {p.review && (
                    <div className="review-record">
                      <strong>
                        {p.review.decision === "approved"
                          ? "审核已通过"
                          : "已退回修改"}
                      </strong>
                      <p>
                        {p.review.reviewer} · {date(p.review.at)}
                      </p>
                      {p.review.checks && (
                        <p>核对项：{Object.values(p.review.checks).filter(Boolean).length} / 4</p>
                      )}
                      {p.review.auto && (
                        <p className="review-auto-note">由自动模式标记为通过，未执行人工核对；对外使用前请自行复核。</p>
                      )}
                      <p>{p.review.note || "无补充意见"}</p>
                    </div>
                  )}
                  <form
                    className="review-form"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (timeCheck.ok === false) return;
                      await perform(() =>
                        api(`/api/projects/${p.id}/review`, "POST", {
                          ...review,
                          timePoints: timeCheck.values,
                        }),
                      );
                    }}
                  >
                    <h3>医学成片审核</h3>
                    <fieldset className="review-checklist">
                      <legend>通过前核对全部项目</legend>
                      {REVIEW_CHECKS.map(([key, label]) => (
                        <label key={key}>
                          <input
                            type="checkbox"
                            checked={review.checks[key]}
                            onChange={(e) => setReview({
                              ...review,
                              checks: { ...review.checks, [key]: e.target.checked },
                            })}
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </fieldset>
                    <div className="form-grid">
                      <div className="rw-reviewer">
                        <span>审核人</span>
                        <strong>{account.displayName}</strong>
                        <em>（系统自动记录）</em>
                      </div>
                      <label>
                        审核决定
                        <select
                          value={review.decision}
                          onChange={(e) =>
                            setReview({ ...review, decision: reviewDecisionOf(e.target.value) })
                          }
                        >
                          <option value="approved">通过当前成片</option>
                          <option value="changes">退回修改</option>
                        </select>
                      </label>
                      <label className="span2">
                        审核意见
                        <textarea
                          rows={3}
                          required={review.decision === "changes"}
                          value={review.note}
                          onChange={(e) =>
                            setReview({ ...review, note: e.target.value })
                          }
                          placeholder="退回时请注明时间点、问题和修改要求。"
                        />
                      </label>
                      <label className={`span2${timeCheck.ok === false ? " is-invalid" : ""}`}>
                        视频时间点（选填）
                        <input
                          value={reviewTimeText}
                          onChange={(e) => setReviewTimeText(e.target.value)}
                          placeholder="00:12 或 01:05-01:20，多条用逗号分隔"
                          aria-invalid={timeCheck.ok === false}
                        />
                        {timeCheck.ok === false ? (
                          <span className="rdf-field-error" role="alert">{timeCheck.message}</span>
                        ) : null}
                      </label>
                    </div>
                    <div className="review-actions">
                      <Button
                        disabled={running || timeCheck.ok === false || (review.decision === "approved" && !checksComplete(review.checks))}
                        kind="primary"
                      >
                        保存审核决定
                      </Button>
                      {p.review?.decision === "approved" && p.review?.version === p.contentVersion && (
                        <UniversalLink
                          className="btn"
                          to={`/api/projects/${p.id}/export`}
                          onClick={(event) => {
                            event.preventDefault();
                            void perform(() => downloadArtifact(p.id), true);
                          }}
                        >
                          <Icon name="download" size={17} />
                          导出获批成片 v{p.artifact?.version ?? p.contentVersion}
                        </UniversalLink>
                      )}
                    </div>
                  </form>
                </>
              ) : (
                <Empty
                  icon="check"
                  title="这个项目还没有可审核成片"
                >
                  请先回到工作流完成视频生产和成片合成。
                </Empty>
              )}
            </section>
          )}
        </div>
        {!reviewOnly && <aside className="project-aside">
          <section className="assistant-panel">
            <div className="assistant-head">
              <span className="service-icon">D</span>
              <div>
                <h2>噜噜</h2>
                <span>
                  {settings.deepseek.configured
                    ? "等待你的制作指令"
                    : "配置后可开始协作"}
                </span>
              </div>
            </div>
            <div className="chat-messages">
              {!p.messages.length ? (
                <div className="chat-welcome">
                  <Icon name="spark" size={24} />
                  <p>我会协调策略、剧情和脚本，把资料整理成可制作的分镜。</p>
                  <small>例如：“把第二段的对白改得更容易理解。”</small>
                </div>
              ) : (
                p.messages.slice(-10).map((m, i) => (
                  <div className={`chat-message ${m.role}`} key={i}>
                    <small>{m.role === "user" ? "你" : "噜噜"}</small>
                    <p>{m.text}</p>
                  </div>
                ))
              )}
            </div>
            <form
              className="chat-input"
              onSubmit={(e) => {
                e.preventDefault();
                if (chat.trim()) {
                  run("chat", null, chat);
                  setChat("");
                }
              }}
            >
              <label className="sr-only" htmlFor="chat-instruction">
                给总控的指令
              </label>
              <textarea
                id="chat-instruction"
                rows={3}
                value={chat}
                onChange={(e) => setChat(e.target.value)}
                placeholder="描述你希望调整的内容…"
              />
              <Button
                kind="primary small"
                disabled={
                  running || !settings.deepseek.configured || !chat.trim()
                }
                icon="chat"
              >
                交给总控
              </Button>
            </form>
          </section>
          <section className="activity-panel">
            <h2>制作记录</h2>
            {!p.events.length ? (
              <p className="muted">项目创建后，执行记录会自动保留。</p>
            ) : (
              <ol>
                {p.events
                  .slice(-8)
                  .reverse()
                  .map((e) => (
                    <li key={e.id} className={e.kind}>
                      <span />
                      <div>
                        <p>{e.message}</p>
                        <time>{date(e.at)}</time>
                      </div>
                    </li>
                  ))}
              </ol>
            )}
          </section>
        </aside>}
      </div>
      {editing && (
        <ClipEditor
          clip={editing}
          onClose={() => edit(null)}
          onSave={(form) =>
            guardedSave("修改分段内容", async () => {
              await perform(
                () => api(`/api/projects/${p.id}/clips/${editing.id}`, "PATCH", form),
                true,
              );
            })
          }
        />
      )}
      {importing && (
        <ImportStoryboard
          onClose={() => imp(false)}
          onSave={(data) =>
            guardedSave("导入已有分镜", async () => {
              await perform(
                () => api(`/api/projects/${p.id}/storyboard`, "PUT", data),
                true,
              );
            })
          }
        />
      )}
      {recover && (
        <RecoverDialog
          clip={recover}
          onClose={() => setRecover(null)}
          onSave={(taskId) =>
            guardedSave("恢复原任务", async () => {
              await perform(
                () =>
                  api(`/api/projects/${p.id}/recover/${recover.id}`, "POST", {
                    taskId,
                  }),
                true,
              );
            })
          }
        />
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
          onClose={() => setVersionTarget(null)}
          onUpdated={() => undefined}
        />
      ) : null}
    </div>
  );
}
interface RecoverDialogProps {
  clip: Clip;
  onClose: () => void;
  onSave: (taskId: string) => Promise<void | boolean>;
}
function RecoverDialog({ clip, onClose, onSave }: RecoverDialogProps) {
  const [value, v] = useState(""),
    [error, e] = useState(""),
    [busy, setBusy] = useState(false);
  const lockRef = useRef(false);
  const changedFields = value.trim() ? 1 : 0;
  const saveForm = async (): Promise<boolean> => {
    if (lockRef.current || !value.trim()) return false;
    lockRef.current = true;
    setBusy(true);
    e("");
    try {
      const result = await onSave(value);
      return result !== false;
    } catch (saveError) {
      e(dirtyErrorMessage(saveError));
      throw saveError;
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };
  return (
    <Modal
      title="登记原任务 ID"
      subtitle="请先在供应商后台核实原任务，登记后只恢复查询。"
      onClose={onClose}
      dirty={changedFields > 0}
      changedFields={changedFields}
      dirtyLabel="登记原任务 ID"
      onDiscard={() => v("")}
      onSaveAndLeave={async () => {
        const saved = await saveForm();
        if (!saved) return false;
      }}
    >
      {(modal) => (
      <form
        onSubmit={async (ev) => {
          ev.preventDefault();
          try {
            const saved = await saveForm();
            if (saved) onClose();
          } catch {
            /* 错误已显示在表单内 */
          }
        }}
      >
        <label>
          {clip.title}
          <input
            required
            value={value}
            disabled={busy}
            onChange={(e) => v(e.target.value)}
            placeholder="原任务 ID"
          />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button type="button" onClick={() => modal.requestClose()} disabled={busy}>
            取消
          </Button>
          <Button kind="primary" disabled={busy || !value.trim()} aria-busy={busy}>
            {busy ? "保存中…" : "保存任务 ID"}
          </Button>
        </div>
      </form>
      )}
    </Modal>
  );
}

interface ProjectsPageProps {
  all: HomeSummary[];
  projects: HomeSummary[];
  query: string;
  setQuery: (value: string) => void;
  filter: string;
  setFilter: (value: string) => void;
  mode: string;
  onOpen: (id: string) => void;
  onNew: () => void;
  perform: Perform;
}
function ProjectsPage({
  all,
  projects,
  query,
  setQuery,
  filter,
  setFilter,
  mode,
  onOpen,
  onNew,
  perform,
}: ProjectsPageProps) {
  const reviewOnly = mode === "review";
  const [activeReview, setActiveReview] = useState("");
  const [savingReview, setSavingReview] = useState(false);
  const [reviewNotice, setReviewNotice] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [inlineReview, setInlineReview] = useState<ReviewForm>(emptyReview);
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">{reviewOnly ? "REVIEW" : "LIBRARY"}</div>
          <h1>{reviewOnly ? "成片审核" : "全部对话"}</h1>
          <p>
            {reviewOnly
              ? "查看待审核成片，记录医学意见与获批版本。"
              : "回到之前的创作，继续打磨每一条视频。"}
          </p>
        </div>
        {!reviewOnly && <Button kind="primary" icon="plus" onClick={onNew}>新建对话</Button>}
      </div>
      <div className="summary-strip">
        <div>
          <span className="summary-icon">
            <Icon name="folder" />
          </span>
          <span>
            全部项目
            <strong>{all.length}</strong>
          </span>
        </div>
        <div>
          <span className="summary-icon blue">
            <Icon name="film" />
          </span>
          <span>
            {reviewOnly ? "已有成片" : "制作中"}
            <strong>{all.filter((x) => reviewOnly ? Boolean(x.artifact) : x.status === "running").length}</strong>
          </span>
        </div>
        <div>
          <span className="summary-icon amber">
            <Icon name="check" />
          </span>
          <span>
            待医学审核
            <strong>{all.filter((x) => x.status === "review").length}</strong>
          </span>
        </div>
        <div className="spec-summary">
          <Icon name={reviewOnly ? "check" : "monitor"} />
          <p>
            <strong>{reviewOnly ? `${all.filter((x) => x.review?.decision === "approved" && x.review?.version === x.contentVersion).length} 个已通过` : "60 秒 · 1080p"}</strong>
            <span>{reviewOnly ? "仅当前获批版本可以下载" : "默认制作规格，可按分镜调整"}</span>
          </p>
        </div>
      </div>
      <section className="panel">
        <div className="project-list-head">
          <div>
            <h2>{reviewOnly ? "审核项目" : "我的视频项目"}</h2>
            <span>{projects.length} 个项目</span>
          </div>
          <div className="list-controls">
            <label className="search-box">
              <Icon name="search" size={17} />
              <span className="sr-only">搜索项目</span>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索项目名称"
              />
            </label>
            <label>
              <span className="sr-only">按状态筛选</span>
              <select value={filter} onChange={(e) => setFilter(e.target.value)}>
                {reviewOnly ? (
                  <>
                    <option value="all">全部</option>
                    <option value="pending">待审核</option>
                    <option value="approved">已通过</option>
                    <option value="changes">需修改</option>
                  </>
                ) : (
                  <>
                    <option value="all">全部状态</option>
                    {Object.entries(labels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </>
                )}
              </select>
            </label>
          </div>
        </div>
        {!projects.length ? (
          <Empty
            title={
              query || filter !== "all"
                ? "没有符合条件的项目"
                : reviewOnly
                  ? "还没有待审核的成片"
                  : "从一个患者关心的问题开始"
            }
            icon={reviewOnly ? "check" : "film"}
            action={
              reviewOnly ? null : (
                <Button kind="primary" icon="plus" onClick={onNew}>
                  创建第一个视频项目
                </Button>
              )
            }
          >
            {query || filter !== "all"
              ? "试试其他名称或状态。"
              : reviewOnly
                ? "完成视频制作并合成后，成片会进入这里。"
                : "选择资料和形式，让总控协调策划、分镜与生成。"}
          </Empty>
        ) : reviewOnly ? (
          <div className="review-project-grid">
            {projects.map((p) => {
              const approved = isCurrentApproved(p);
              return (
                <article className="review-project-card" key={p.id}>
                  <div className="review-project-row">
                    <div className="review-project-media">
                      {p.artifact ? (
                        <video src={p.artifact.url} controls preload="none" />
                      ) : (
                        <div className="review-project-placeholder">
                          <Icon name="film" size={28} />
                          <span>等待工作流生成成片</span>
                        </div>
                      )}
                      <Badge status={p.status} />
                    </div>
                    <div className="review-project-body">
                      <div>
                        <h3>
                          {getConversationDisplayTitle(p)}
                          {p.review?.auto && <span className="review-auto-tag">自动通过</span>}
                        </h3>
                        <p>{p.style} · {p.ratio} · 成片 {p.artifact ? `v${p.artifact.version}` : "未生成"}</p>
                        <small>更新于 {date(p.updatedAt)}</small>
                      </div>
                      <div className="review-project-actions">
                        <Button
                          onClick={() => {
                            const next = activeReview === p.id ? "" : p.id;
                            setActiveReview(next);
                            // 换项目必须重置勾选/审核人/意见，否则会把上一个项目的核对状态带过来
                            if (next) setInlineReview(emptyReview());
                          }}
                          disabled={!p.artifact}
                          kind={approved ? "" : "primary"}
                        >
                          {activeReview === p.id ? "收起审核" : approved ? "查看 / 重审" : p.artifact ? "开始审核" : "等待成片"}
                        </Button>
                        {approved && (
                          <UniversalLink
                            className="btn"
                            to={`/api/projects/${p.id}/export`}
                            onClick={(event) => {
                              event.preventDefault();
                              void perform(() => downloadArtifact(p.id), true);
                            }}
                          >
                            <Icon name="download" size={16} />下载获批成片
                          </UniversalLink>
                        )}
                      </div>
                    </div>
                  </div>
                  {activeReview === p.id && p.artifact && (
                    <form
                      className="inline-review-panel"
                      onSubmit={async (event) => {
                        event.preventDefault();
                        setSavingReview(true);
                        try {
                          await perform(() => api(`/api/projects/${p.id}/review`, "POST", inlineReview), true);
                          const message = inlineReview.decision === "approved" ? "审核已通过，可以下载当前成片" : "已退回修改，审核意见已保存";
                          setReviewNotice({ type: "success", message });
                          window.setTimeout(() => setReviewNotice(null), 3200);
                        } catch (error) {
                          setReviewNotice({ type: "error", message: error.message || "审核决定保存失败" });
                          window.setTimeout(() => setReviewNotice(null), 4200);
                        } finally {
                          setSavingReview(false);
                        }
                      }}
                    >
                      <div className="inline-review-head">
                        <div><strong>审核当前成片 v{p.artifact.version}</strong><span>逐项确认后保存审核决定</span></div>
                        {p.review && <Badge status={p.review.decision} />}
                        {p.review?.auto && <span className="review-auto-tag">自动通过，未经人工核对</span>}
                      </div>
                      <div className="inline-review-checks">
                        {REVIEW_CHECKS.map(([key, label]) => (
                          <label key={key}>
                            <input type="checkbox" checked={inlineReview.checks[key]} onChange={(e) => setInlineReview({ ...inlineReview, checks: { ...inlineReview.checks, [key]: e.target.checked } })} />
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>
                      <div className="inline-review-fields">
                        <label>审核决定<select value={inlineReview.decision} onChange={(e) => setInlineReview({ ...inlineReview, decision: reviewDecisionOf(e.target.value) })}><option value="approved">审核通过</option><option value="changes">退回修改</option></select></label>
                        <label className="review-note">审核意见<textarea rows={2} required={inlineReview.decision === "changes"} value={inlineReview.note} onChange={(e) => setInlineReview({ ...inlineReview, note: e.target.value })} placeholder="通过时可选填；退回时请写明问题和时间点" /></label>
                      </div>
                      <div className="inline-review-submit">
                        <span>{inlineReview.decision === "approved" && !checksComplete(inlineReview.checks) ? "通过前请完成四项核对" : "审核结果将绑定当前成片版本"}</span>
                        <Button kind="primary" disabled={savingReview || (inlineReview.decision === "approved" && !checksComplete(inlineReview.checks))}>
                          {savingReview ? "正在保存…" : "保存审核决定"}
                        </Button>
                      </div>
                    </form>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="project-table">
              <thead>
                <tr>
                  <th>视频项目</th>
                  <th>制作状态</th>
                  <th>分段进度</th>
                  <th>最近更新</th>
                  <th>
                    <span className="sr-only">打开项目</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {projects.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <button className="project-name" onClick={() => onOpen(p.id)}>
                        <span
                          className={`project-thumb ${
                            p.style === "卡通剧情" ? "cartoon" : ""
                          }`}
                        >
                          <Icon
                            name={p.style === "卡通剧情" ? "image" : "film"}
                            size={18}
                          />
                        </span>
                        <span>
                          <strong className="truncate-text" title={getConversationDisplayTitle(p)}>{getConversationDisplayTitle(p)}</strong>
                          <small>
                            {p.style} · {p.ratio} · 1080p
                          </small>
                        </span>
                      </button>
                    </td>
                    <td>
                      <Badge status={p.status} />
                    </td>
                    <td>
                      <span className="clip-progress">
                        {p.counts?.clipsDone ?? 0}
                        <span> / {p.counts?.clips ?? 0} 段</span>
                      </span>
                    </td>
                    <td className="muted">{date(p.updatedAt)}</td>
                    <td>
                      <button
                        className="icon-btn"
                        aria-label={`打开${getConversationDisplayTitle(p)}`}
                        onClick={() => onOpen(p.id)}
                      >
                        <Icon name="chevron" size={18} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {reviewNotice && (
        <div className={`review-toast ${reviewNotice.type}`} role="status" aria-live="polite">
          <Icon name={reviewNotice.type === "success" ? "checkMark" : "close"} size={18} />
          <span>{reviewNotice.message}</span>
        </div>
      )}
    </>
  );
}

const CHAT_MODES: readonly ChatMode[] = ["main", "side", "aside"];
const isChatMode = (value: unknown): value is ChatMode =>
  typeof value === "string" && (CHAT_MODES as readonly string[]).includes(value);
interface FinishedTask {
  before: { status?: string; taskKind?: string; artifactVersion: number; title: string };
  after: HomeSummary;
}
interface ToastState {
  message: string;
  kind: "success" | "error";
  action: ToastAction | null;
}
interface LeavePromptState {
  action: () => void;
  entries: DirtyGuardEntry[];
  changedFields: number;
  label: string;
}
function Home() {
  const [data, setData] = useState<HomeBootstrap | null>(null);
  const accountUserId = data?.account?.userId ?? null;
  useAccessVisit(accountUserId);
  /** 输入框草稿按「账号 + 会话」隔离：切会话不会把 A 的未发送内容带到 B，切视图也不丢。 */
  const composerDrafts = useRef(new Map<string, ComposerDraft>());
  const draftKeyOf = (projectId: string | null | undefined, chatMode: string): string =>
    `${accountUserId ?? "anon"}:${projectId ?? `new-${chatMode}`}`;
  const [detail, setDetail] = useState<Project | null>(null);
  const [nav, setNav] = useState("projects");
  const settingsReturnNav = useRef("projects");
  const [selected, select] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const value = new URLSearchParams(window.location.search).get("project");
    return value && /^[A-Za-z0-9-]{1,80}$/u.test(value) ? value : null;
  });
  useEffect(() => {
    return watchPlatformFloat();
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const current = url.searchParams.get("project");
    if (selected) {
      if (current === selected) return;
      url.searchParams.set("project", selected);
    } else {
      if (!current) return;
      url.searchParams.delete("project");
    }
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  }, [selected]);
  const dirtyGuardsRef = useRef<Map<string, DirtyGuardEntry>>(new Map());
  const [leavePrompt, setLeavePrompt] = useState<LeavePromptState | null>(null);
  const registerDirtyGuard = useCallback((id: string, guard: DirtyGuardEntry | null): void => {
    if (guard) dirtyGuardsRef.current.set(id, guard);
    else dirtyGuardsRef.current.delete(id);
  }, []);
  const runGuarded = (action: () => void): void => {
    const entries = Array.from(dirtyGuardsRef.current.values()).filter(
      (entry) => entry.dirty && entry.changedFields > 0,
    );
    if (!entries.length) {
      action();
      return;
    }
    setLeavePrompt({
      action,
      entries,
      changedFields: entries.reduce((sum, entry) => sum + entry.changedFields, 0),
      label: entries.length === 1 ? entries[0].label : "当前页面",
    });
  };
  const runGuardedRef = useRef<(action: () => void) => void>(() => {});
  runGuardedRef.current = runGuarded;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [artifact, openArtifact] = useState<ArtifactTarget | null>(null);
  const [reviewSheetOpen, setReviewSheetOpen] = useState(false);
  const [error, setError] = useState("");
  const [reviewTick, setReviewTick] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [newChatMode, setNewChatMode] = useState<ChatMode>("main");
  const [deletingId, setDeletingId] = useState("");
  const [threadMenu, setThreadMenu] = useState("");
  const [threadMenuPos, setThreadMenuPos] = useState<CSSProperties>({ top: 0, left: 0 });
  const [confirmDelete, setConfirmDelete] = useState<HomeSummary | null>(null);
  const [confirmMainAction, setConfirmMainAction] = useState<"archive" | "clear" | null>(null);
  const [renaming, setRenaming] = useState("");
  const [renameValue, setRenameValue] = useState("");
  const [recentSideDetail, setRecentSideDetail] = useState<Project | null>(null);
  const [mainChatDetail, setMainChatDetail] = useState<Project | null>(null);
  const [mainChatRefreshTick, setMainChatRefreshTick] = useState(0);
  const detailRef = useRef<Project | null>(null);
  const mainChatDetailRef = useRef<Project | null>(null);
  const mainChatGeneratingRef = useRef(false);
  const pollingActiveRef = useRef(false);
  useEffect(() => { detailRef.current = detail; }, [detail]);
  useEffect(() => { mainChatDetailRef.current = mainChatDetail; }, [mainChatDetail]);
  const [workbenchProfile, setWorkbenchProfile] = useState<WorkbenchProfileSnapshot | null>(null);
  const [chatLuluActivity, setChatLuluActivity] = useState<LuluChatActivity>(null);
  const [chatSuccessTick, setChatSuccessTick] = useState(0);
  const handleChatLuluActivity = useCallback((activity: LuluChatActivity): void => {
    setChatLuluActivity(activity);
  }, []);
  const handleChatLuluSuccess = useCallback((): void => {
    setChatSuccessTick((value) => value + 1);
  }, []);
  const [workbenchFocus, setWorkbenchFocus] = useState<WorkbenchFocusRequest | null>(null);
  const [rightPanelOpen, setRightPanelOpen] = useState<boolean>(false);
  const [libraryView, setLibraryView] = useState("all");
  const [composerResetTick, setComposerResetTick] = useState(0);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [librarySearch, setLibrarySearch] = useState("");
  const libraryTimer = useRef<number | null>(null);
  const applyLibraryQuery = (value: string): void => {
    const next = value.trim();
    setLibrarySearch((current) => (current === next ? current : next));
  };
  const changeLibraryQuery = (value: string, composing: boolean): void => {
    setLibraryQuery(value);
    if (libraryTimer.current !== null) window.clearTimeout(libraryTimer.current);
    libraryTimer.current = null;
    if (composing) return;
    libraryTimer.current = window.setTimeout(() => applyLibraryQuery(value), 300);
  };
  const submitLibraryQuery = (value: string): void => {
    if (libraryTimer.current !== null) window.clearTimeout(libraryTimer.current);
    libraryTimer.current = null;
    applyLibraryQuery(value);
  };
  const clearLibraryQuery = (): void => {
    if (libraryTimer.current !== null) window.clearTimeout(libraryTimer.current);
    libraryTimer.current = null;
    setLibraryQuery("");
    setLibrarySearch("");
  };
  useEffect(() => () => {
    if (libraryTimer.current !== null) window.clearTimeout(libraryTimer.current);
  }, []);
  useEffect(() => {
    applyAppearance(readAppearance(accountUserId).mode);
  }, [accountUserId]);
  const pref = (key: string, fallback: boolean) => {
    try {
      const value = window.localStorage.getItem(key);
      return value === null ? fallback : value === "1";
    } catch {
      return fallback;
    }
  };
  const savePref = (key: string, value: boolean) => {
    try {
      window.localStorage.setItem(key, value ? "1" : "0");
    } catch {
      /* 本地存储不可用时只在本次会话生效 */
    }
  };
  const [pinned, setPinned] = useState(() => pref("workshop.panelPinned", false));
  const [threadsOpen, setThreadsOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isNarrow, setIsNarrow] = useState<boolean>(
    () => typeof window !== "undefined" && window.matchMedia(NARROW_QUERY).matches,
  );
  const threadsVisible = isNarrow ? drawerOpen : pinned || threadsOpen;
  const [focusMode, setFocusMode] = useState(false);
  const preFocusRef = useRef<{
    pinned: boolean;
    threadsOpen: boolean;
    drawerOpen: boolean;
    rightPanelOpen: boolean;
  } | null>(null);
  const toggleFocusMode = useCallback((): void => {
    if (!focusMode) {
      preFocusRef.current = { pinned, threadsOpen, drawerOpen, rightPanelOpen };
      setPinned(false);
      setThreadsOpen(false);
      setDrawerOpen(false);
      setRightPanelOpen(false);
      setFocusMode(true);
      return;
    }
    const prev = preFocusRef.current;
    preFocusRef.current = null;
    if (prev) {
      setPinned(prev.pinned);
      setThreadsOpen(prev.threadsOpen);
      setDrawerOpen(prev.drawerOpen);
      setRightPanelOpen(prev.rightPanelOpen);
    }
    setFocusMode(false);
  }, [focusMode, pinned, threadsOpen, drawerOpen, rightPanelOpen]);
  const [showArchived, setShowArchived] = useState(() => pref("workshop.showArchived", false));
  const togglePinned = () => {
    const next = !pinned;
    setPinned(next);
    savePref("workshop.panelPinned", next);
    setThreadsOpen(false);
  };
  const toggleThreads = () => {
    if (isNarrow) {
      setDrawerOpen((value) => !value);
      return;
    }
    setThreadsOpen(true);
  };
  useEffect(() => {
    if (isNarrow || pinned || !threadsOpen) return undefined;
    const close = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.(".threads")) return;
      if (target?.closest?.(".wh-threads-toggle")) return;
      setThreadsOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [isNarrow, pinned, threadsOpen]);
  useEffect(() => {
    const media = window.matchMedia(NARROW_QUERY);
    const update = () => {
      setIsNarrow(media.matches);
      if (media.matches) setDrawerOpen(false);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const toggleArchived = () => {
    const next = !showArchived;
    setShowArchived(next);
    savePref("workshop.showArchived", next);
  };

  const selectedRef = useRef<string | null>(selected);
  selectedRef.current = selected;

  // 任务完成反馈：轮询里抓「running → 结束」的瞬间，给一个明确的提示条
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<number | null>(null);
  const prevProjectsRef = useRef<Map<string, { status?: string; taskKind?: string; artifactVersion: number; title: string }> | null>(null);
  const notify = (message: string, kind: "success" | "error" = "success", action: ToastAction | null = null) => {
    setToast({ message, kind, action });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), kind === "error" ? 9000 : 6000);
  };
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  const signOut = async () => {
    const result = await authClient.session.signOut();
    if (result.error) {
      notify(`退出失败：${result.error.message}`, "error");
      return;
    }
    authClient.session.redirectToLogin();
  };
  const detectFinished = (projects: HomeSummary[]): FinishedTask[] => {
    const previous = prevProjectsRef.current;
    prevProjectsRef.current = new Map(
      projects.map((item) => [
        item.id,
        {
          status: item.status,
          taskKind: item.taskKind,
          artifactVersion: Number(item.artifact?.version || 0),
          title: item.title,
        },
      ]),
    );
    if (!previous) return [];
    const finished: FinishedTask[] = [];
    for (const item of projects) {
      const before = previous.get(item.id);
      if (!before || item.status === "running") continue;
      const stopped = before.status === "running";
      const composed = Number(item.artifact?.version || 0) > before.artifactVersion;
      // 任务可能在一个轮询间隔内就失败（轮询没捕捉到 running），状态从非 failed 变 failed 同样要提示
      const newlyFailed = item.status === "failed" && before.status !== "failed";
      // 极短的合成可能在一个轮询间隔内就结束，所以成片版本变化也算完成
      if (!stopped && !composed && !newlyFailed) continue;
      finished.push({ before, after: item });
    }
    return finished;
  };
  const announce = (finished: FinishedTask[]) => {
    for (const { before, after } of finished) {
      const isCompose = before.taskKind === "compose";
      const label = after.title.length > 22 ? `${after.title.slice(0, 22)}…` : after.title;
      if (after.status === "failed") {
        notify(`「${label}」制作失败：${after.error || "请查看执行日志"}`, "error");
        continue;
      }
      // 重渲染同一版本时成片版本号不会变（仍写 film-vN.mp4），所以以「有没有成片」为准
      const filmReady = Boolean(after.artifact) && (isCompose || Number(after.artifact?.version || 0) > before.artifactVersion);
      if (filmReady) {
        notify(`成片已合成 · ${label} v${after.artifact.version}`, "success", {
          label: "去审核",
          run: () => {
            setNav("review");
            select(after.id);
          },
        });
        continue;
      }
      if (isCompose) {
        notify("合成已结束，但没有生成成片，请查看日志", "error");
        continue;
      }
      if (before.taskKind === "images") notify("分镜参考图已生成", "success");
      else if (before.taskKind === "videos") notify("有声视频已生成", "success");
    }
  };

  const selectedSummary = data?.projects?.find((item) => item.id === selected) || null;
  const mainChatSummary =
    data?.projects?.find(
      (item) =>
        !item.archived &&
        item.chatMode === "main" &&
        item.ownerId === data?.account?.userId,
    ) || null;
  const showingMainChat =
    nav === "projects" &&
    (selectedSummary
      ? selectedSummary.chatMode === "main" && !selectedSummary.archiveSourceId
      : newChatMode === "main");
  const selectedIsWorkflow = Boolean(
    selectedSummary && selectedSummary.chatMode === "side" && !selectedSummary.archiveSourceId,
  );
  const showRecentWorkflow = nav === "projects" && !selectedIsWorkflow;
  const recentSideId = useMemo(
    () =>
      data?.projects
        ?.filter((item) => !item.archived && item.chatMode === "side")
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0]?.id || null,
    [data?.projects],
  );
  const ownProjects = useMemo(
    () => data?.projects.filter((x) => x.ownerId === data.account.userId) ?? [],
    [data],
  );
  const otherProjects = useMemo(
    () => data?.projects.filter((x) => x.ownerId !== data.account.userId) ?? [],
    [data],
  );
  const reviewProjects = useMemo(
    () => ownProjects.filter((x) => !x.archived && x.chatMode === "side"),
    [ownProjects],
  );
  const visible = useMemo(
    () =>
      (nav === "review" ? reviewProjects : ownProjects).filter(
        (x) =>
          matchesConversationSearch(x, query) &&
          (filter === "all" || (nav === "review" && filter === "pending" ? x.status === "review" : x.status === filter)),
      ),
    [nav, reviewProjects, ownProjects, query, filter],
  );
  const activeProjects = useMemo(
    () => ownProjects.filter((x) => !x.archived),
    [ownProjects],
  );
  const archivedChats = useMemo(
    () => ownProjects.filter((x) => x.archived).sort(byConversationOrder),
    [ownProjects],
  );
  const workflowChats = useMemo(
    () => activeProjects.filter((x) => x.chatMode === "side").sort(byConversationOrder),
    [activeProjects],
  );
  const activeAsideChats = useMemo(
    () => activeProjects.filter((x) => x.chatMode === "aside").sort(byConversationOrder),
    [activeProjects],
  );
  const asideChats = useMemo(
    () => [...activeAsideChats, ...(showArchived ? archivedChats : [])].sort(byConversationOrder),
    [activeAsideChats, archivedChats, showArchived],
  );
  const paletteItems = useMemo<CommandPaletteItem[]>(() => {
    if (!data) return [];
    return [...data.projects]
      .filter((item) => !item.archived)
      .sort((a, b) =>
        String(b.updatedAt || b.createdAt || "").localeCompare(
          String(a.updatedAt || a.createdAt || ""),
        ),
      )
      .map((item) => ({
        id: item.id,
        title: getConversationDisplayTitle(item),
        summary: paletteSummary(item),
        updatedAt: item.updatedAt || item.createdAt,
      }));
  }, [data]);
  const summary = selectedSummary;
  const p = summary && detail?.id === summary.id ? detail : null;
  const draftWorkbenchActive = Boolean(
    nav === "projects" &&
      summary &&
      summary.chatMode === "side" &&
      !summary.archived &&
      !summary.archiveSourceId &&
      summary.prepConfirmed === false,
  );
  const newWorkbenchActive = Boolean(
    nav === "projects" && !summary && newChatMode === "side",
  );
  const showWorkbench = draftWorkbenchActive || newWorkbenchActive;
  const mobileView: "chat" | "workbench" | "workflow" | "list" = (() => {
    if (nav !== "projects") return "list";
    if (!summary && (newChatMode === "aside" || (newChatMode === "main" && !mainChatSummary))) {
      return "chat";
    }
    if (draftWorkbenchActive && summary) return "workbench";
    if (summary && (summary.chatMode === "aside" || summary.archiveSourceId)) return "chat";
    if (summary && summary.chatMode !== "main") return "workflow";
    if (summary && summary.chatMode === "main") return "chat";
    if (mainChatSummary && !summary && !["side", "aside"].includes(newChatMode)) return "chat";
    if (newChatMode === "side") return "workbench";
    return "list";
  })();
  // 主聊 / 旁聊不属于任何工作流：右栏不借用其它项目的进度作为主视图，
  // 只有当前工作流会话或 STEP 00 工作台才把当前项目交给 ProfilePanel。
  const profileProject = showWorkbench
    ? p
    : selectedIsWorkflow
      ? p?.id === selectedSummary?.id
        ? p
        : null
      : null;
  const luluProgress = useMemo(() => {
    if (showWorkbench) {
      const base: WorkbenchProfileSnapshot = workbenchProfile || {
        prep: createEmptyPreparation(),
        saved: false,
        dirty: false,
        precheckBusy: false,
        analyzing: false,
        activeModule: "core",
        hasDraft: false,
      };
      return {
        done: workbenchDoneCount(base.prep, base.prep.coreInfo),
        total: 4,
        active: base.precheckBusy,
      };
    }
    return profileProject ? profileProgress(profileProject) : null;
  }, [showWorkbench, workbenchProfile, profileProject]);
  const chatLuluProject = (() => {
    if (nav !== "projects" || selectedIsWorkflow || showWorkbench) return null;
    if (p) return p;
    if (summary) return summary.chatMode === "main" && !summary.archiveSourceId ? mainChatDetail : null;
    return newChatMode === "main" ? mainChatDetail : null;
  })();
  const luluProject = profileProject ?? chatLuluProject;
  const { actionKey: luluActionKey } = useLuluState({
    configured: Boolean(data?.settings?.deepseek?.configured),
    project: luluProject,
    nav,
    showWorkbench,
    workbenchActiveModule: showWorkbench ? workbenchProfile?.activeModule ?? "core" : null,
    workbenchBusy: showWorkbench ? Boolean(workbenchProfile?.precheckBusy) : false,
    workbenchAnalyzing: showWorkbench ? Boolean(workbenchProfile?.analyzing) : false,
    paletteOpen,
    libraryQueryActive: Boolean(libraryQuery.trim() || librarySearch.trim()),
    chatActivity: chatLuluActivity,
    chatSuccessTick,
  });

  // 网关 502/网络中断常发生在服务重启的几秒内，连续失败到阈值才提示
  const bootstrapFailures = useRef(0);
  const systemErrorRef = useRef("");
  const dataSignatureRef = useRef("");
  const detailSignatureRef = useRef("");
  const detailInFlightRef = useRef<{ id: string; signature: string } | null>(null);
  const detailPendingRef = useRef<{ id: string; signature: string } | null>(null);
  const detailRequestSeq = useRef(0);
  const forceDetailRefreshRef = useRef(false);
  const refreshInFlightRef = useRef<Promise<void> | null>(null);
  const refreshQueuedRef = useRef<Promise<void> | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const pollingMountedRef = useRef(true);

  const loadDetail = async (
    id: string | null,
    signature?: string,
  ): Promise<Project | null> => {
    if (!id) {
      detailSignatureRef.current = "";
      detailInFlightRef.current = null;
      detailPendingRef.current = null;
      detailRequestSeq.current += 1;
      setDetail(null);
      return null;
    }
    const requestSignature = signature ?? "";
    if (detailInFlightRef.current?.id === id) {
      if (signature !== undefined && detailInFlightRef.current.signature !== requestSignature) {
        detailPendingRef.current = { id, signature: requestSignature };
      }
      return null;
    }
    const seq = ++detailRequestSeq.current;
    detailInFlightRef.current = { id, signature: requestSignature };
    try {
      const value = await requestJson<Project>(`/api/projects/${id}`, {
        method: "GET",
        quietGatewayErrors: true,
      });
      if (selectedRef.current !== id || seq !== detailRequestSeq.current) return value;
      if (signature !== undefined) detailSignatureRef.current = signature;
      setDetail(value);
      return value;
    } catch (e) {
      if (selectedRef.current !== id || seq !== detailRequestSeq.current) return null;
      if (isTransientError(e)) return null;
      // 项目已删除或当前账号不可见（删除后与轮询竞态时会出现）：静默清空，不弹全局错误
      if (e.status === 404 || e.status === 400) {
        if (signature !== undefined) detailSignatureRef.current = signature;
        setDetail(null);
        return null;
      }
      setError(e.message);
      return null;
    } finally {
      if (detailInFlightRef.current?.id === id) detailInFlightRef.current = null;
      const pending = detailPendingRef.current;
      if (pending && pending.id === id) {
        detailPendingRef.current = null;
        if (selectedRef.current === id) void loadDetail(pending.id, pending.signature);
      }
    }
  };

  const runRefresh = async (): Promise<boolean> => {
    try {
      const d = await requestJson<HomeBootstrap>("/api/bootstrap", {
        method: "GET",
        quietGatewayErrors: true,
      });
      bootstrapFailures.current = 0;
      announce(detectFinished(d.projects));
      pollingActiveRef.current = isPollingActive({
        projectStatuses: d.projects.map((item) => item.status),
        mainChatGenerating: mainChatGeneratingRef.current,
        detailStatus: detailRef.current?.status,
      });
      const signature = JSON.stringify(d);
      if (signature !== dataSignatureRef.current) {
        dataSignatureRef.current = signature;
        setData(d);
      }
      // 只清除轮询自己抛的提示，不能把用户操作产生的错误一起抹掉
      if (systemErrorRef.current) {
        const stale = systemErrorRef.current;
        systemErrorRef.current = "";
        setError((prev) => (prev === stale ? "" : prev));
      }
      setLoading(false);
      const currentId = selectedRef.current;
      const currentSummary = currentId ? d.projects.find((item) => item.id === currentId) : null;
      const currentIsMainChat = Boolean(
        currentSummary &&
        currentSummary.chatMode === "main" &&
        !currentSummary.archiveSourceId,
      );
      const forceDetail = forceDetailRefreshRef.current;
      if (currentId && currentSummary && !currentIsMainChat) {
        const nextSignature = JSON.stringify(currentSummary);
        const shouldRefresh =
          forceDetail || nextSignature !== detailSignatureRef.current;
        if (shouldRefresh) {
          forceDetailRefreshRef.current = false;
          await loadDetail(currentId, nextSignature);
        }
      } else {
        forceDetailRefreshRef.current = false;
      }
      return true;
    } catch (e) {
      // 服务重启的几秒内网关注解返回 502，轮询下一轮会自己恢复，不急着把错误甩到页面上
      if (isTransientError(e)) {
        bootstrapFailures.current += 1;
        if (bootstrapFailures.current < 3) return false;
        systemErrorRef.current = "服务正在重启或暂时不可用，正在自动重试…";
        setError(systemErrorRef.current);
      } else {
        const message =
          e.message === "Failed to fetch"
            ? "本地服务连接已断开，请检查启动窗口。"
            : e.message;
        systemErrorRef.current = message;
        setError(message);
      }
      setLoading(false);
      return false;
    }
  };

  const scheduleBootstrapPoll = (): void => {
    if (!pollingMountedRef.current) return;
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    const delay = nextPollDelay({
      active: pollingActiveRef.current,
      failures: bootstrapFailures.current,
      hidden: document.hidden,
    });
    if (delay === null) return;
    pollTimerRef.current = window.setTimeout(() => {
      pollTimerRef.current = null;
      if (document.hidden) return;
      void refresh();
    }, delay);
  };

  const startRefresh = (): Promise<void> => {
    const task = runRefresh()
      .then(() => undefined)
      .finally(() => {
        if (refreshInFlightRef.current === task) refreshInFlightRef.current = null;
        scheduleBootstrapPoll();
      });
    refreshInFlightRef.current = task;
    return task;
  };

  const refresh = (): Promise<void> => {
    if (refreshInFlightRef.current) {
      if (!refreshQueuedRef.current) {
        refreshQueuedRef.current = refreshInFlightRef.current
          .catch(() => undefined)
          .then(() => {
            refreshQueuedRef.current = null;
            return startRefresh();
          });
      }
      return refreshQueuedRef.current;
    }
    return startRefresh();
  };

  useEffect(() => {
    pollingMountedRef.current = true;
    void refresh();
    const handleVisibility = () => {
      if (document.hidden) {
        if (pollTimerRef.current !== null) {
          window.clearTimeout(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        return;
      }
      void refresh();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      pollingMountedRef.current = false;
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  useEffect(() => {
    if (!selected) {
      detailPendingRef.current = null;
      detailRequestSeq.current += 1;
      setDetail(null);
      detailSignatureRef.current = "";
      return;
    }
    const summary = data?.projects?.find((item) => item.id === selected);
    void loadDetail(selected, summary ? JSON.stringify(summary) : undefined);
  }, [selected]);

  const mainChatDetailSeq = useRef(0);
  useEffect(() => {
    const seq = ++mainChatDetailSeq.current;
    let cancelled = false;
    if (!showingMainChat || !mainChatSummary?.id) {
      setMainChatDetail(null);
      return () => { cancelled = true; };
    }
    requestJson<Project>(`/api/projects/${mainChatSummary.id}`, {
      method: "GET",
      quietGatewayErrors: true,
    })
      .then((value) => {
        if (!cancelled && seq === mainChatDetailSeq.current) setMainChatDetail(value);
      })
      .catch((e) => {
        if (cancelled || isTransientError(e)) return;
        // 项目已删除或当前账号不可见（删除后与轮询竞态）：不弹全局错误
        if (e.status === 400 || e.status === 404) return;
        setError(e.message);
      });
    return () => { cancelled = true; };
  }, [showingMainChat, mainChatSummary?.id, mainChatSummary?.updatedAt, mainChatRefreshTick]);

  const mainChatGenerating = Boolean(
    (mainChatDetail?.messages || []).some(
      (message) => message.generationConfirmation?.status === "generating",
    ),
  );
  useEffect(() => { mainChatGeneratingRef.current = mainChatGenerating; }, [mainChatGenerating]);
  const previousPollingActiveRef = useRef(false);
  useEffect(() => {
    const nextActive = isPollingActive({
      projectStatuses: (data?.projects || []).map((item) => item.status),
      mainChatGenerating,
      detailStatus: detail?.status,
    });
    pollingActiveRef.current = nextActive;
    if (nextActive !== previousPollingActiveRef.current) {
      previousPollingActiveRef.current = nextActive;
      if (!refreshInFlightRef.current) scheduleBootstrapPoll();
    }
  }, [data, mainChatGenerating, detail?.status]);

  useEffect(() => {
    if (!showingMainChat || !mainChatSummary?.id || !mainChatGenerating) return undefined;
    const projectId = mainChatSummary.id;
    let cancelled = false;
    let timer = 0;
    let inFlight = false;
    let failures = 0;
    const schedule = () => {
      if (cancelled || document.hidden) return;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = 0;
        void poll();
      }, nextProgressDelay(failures));
    };
    const poll = async () => {
      if (cancelled || document.hidden || inFlight) return;
      inFlight = true;
      try {
        const progress = await requestJson<ProjectProgress>(
          `/api/projects/${projectId}/progress`,
          { method: "GET", quietGatewayErrors: true },
        );
        if (cancelled) return;
        failures = 0;
        const current = mainChatDetailRef.current;
        if (progressIndicatesRefresh({
          currentUpdatedAt: current?.updatedAt,
          currentStatus: current?.status,
          currentPhase: current?.phase,
          progress,
        })) {
          if (progress.taskStatus === "done" || progress.taskStatus === "failed") {
            setMainChatRefreshTick((value) => value + 1);
          }
          void refresh();
        } else {
          setMainChatDetail((prev) => prev && prev.id === projectId
            ? {
                ...prev,
                taskProgress: progress.taskProgress,
                exportProgress: progress.exportProgress,
              }
            : prev);
        }
      } catch (e) {
        const status = (e as { status?: number }).status;
        if (status === 400 || status === 404) return;
        failures = Math.min(4, failures + 1);
      } finally {
        inFlight = false;
        if (!cancelled) schedule();
      }
    };
    const handleVisibility = () => {
      if (document.hidden) {
        if (timer) {
          window.clearTimeout(timer);
          timer = 0;
        }
        return;
      }
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
      void poll();
    };
    schedule();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [showingMainChat, mainChatSummary?.id, mainChatGenerating]);

  const workflowProgressActive = Boolean(
    selected &&
    selectedIsWorkflow &&
    (detail?.status === "running" || selectedSummary?.status === "running"),
  );
  useEffect(() => {
    if (!selected || !workflowProgressActive) return undefined;
    const projectId = selected;
    let cancelled = false;
    let timer = 0;
    let inFlight = false;
    let failures = 0;
    const schedule = () => {
      if (cancelled || document.hidden) return;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = 0;
        void poll();
      }, nextProgressDelay(failures));
    };
    const poll = async () => {
      if (cancelled || document.hidden || inFlight) return;
      inFlight = true;
      try {
        const progress = await requestJson<ProjectProgress>(
          `/api/projects/${projectId}/progress`,
          { method: "GET", quietGatewayErrors: true },
        );
        if (cancelled) return;
        failures = 0;
        const current = detailRef.current;
        if (progressIndicatesRefresh({
          currentUpdatedAt: current?.updatedAt,
          currentStatus: current?.status,
          currentPhase: current?.phase,
          progress,
        })) {
          void refresh();
        } else {
          setDetail((prev) => prev && prev.id === projectId
            ? {
                ...prev,
                taskProgress: progress.taskProgress,
                exportProgress: progress.exportProgress,
              }
            : prev);
        }
      } catch (e) {
        const status = (e as { status?: number }).status;
        if (status === 400 || status === 404) return;
        failures = Math.min(4, failures + 1);
      } finally {
        inFlight = false;
        if (!cancelled) schedule();
      }
    };
    const handleVisibility = () => {
      if (document.hidden) {
        if (timer) {
          window.clearTimeout(timer);
          timer = 0;
        }
        return;
      }
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
      void poll();
    };
    schedule();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [selected, workflowProgressActive]);

  const recentSideUpdatedAt = data?.projects?.find((item) => item.id === recentSideId)?.updatedAt;
  useEffect(() => {
    let cancelled = false;
    if (!showRecentWorkflow || !recentSideId) {
      setRecentSideDetail(null);
      return () => { cancelled = true; };
    }
    setRecentSideDetail((current) => current?.id === recentSideId ? current : null);
    requestJson<Project>(`/api/projects/${recentSideId}`, {
      method: "GET",
      quietGatewayErrors: true,
    })
      .then((value) => {
        if (!cancelled) setRecentSideDetail(value);
      })
      .catch((e) => {
        if (cancelled || isTransientError(e)) return;
        setRecentSideDetail(null);
        if (e.status === 400 || e.status === 404) return;
        setError(e.message);
      });
    return () => { cancelled = true; };
  }, [showRecentWorkflow, recentSideId, recentSideUpdatedAt]);

  // 主聊天/旁聊不是工作流：切进来时默认收起右侧面板；工作流会话默认展开（小屏不自动弹出）。
  const contextKey = nav === "projects" ? selectedSummary?.id ?? `new:${newChatMode}` : nav;
  const contextIsWorkflow =
    nav === "projects" && (selectedIsWorkflow || (!selectedSummary && newChatMode === "side"));
  const panelContextRef = useRef<string>("");
  useEffect(() => {
    if (panelContextRef.current === contextKey) return;
    panelContextRef.current = contextKey;
    const smallViewport = window.matchMedia(NARROW_QUERY).matches;
    setRightPanelOpen(contextIsWorkflow && !smallViewport);
  }, [contextKey, contextIsWorkflow]);

  useEffect(() => {
    const close = (event) => {
      if (!event.target.closest?.(".thread-actions") && !event.target.closest?.(".thread-menu")) setThreadMenu("");
    };
    const escape = (event) => {
      if (event.key !== "Escape") return;
      setThreadMenu("");
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  useEffect(() => {
    if (!confirmDelete) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setConfirmDelete(null);
      }
    };
    document.addEventListener("keydown", escape, true);
    return () => document.removeEventListener("keydown", escape, true);
  }, [confirmDelete]);

  useEffect(() => {
    if (!isNarrow || !drawerOpen) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector('[data-picker-open="true"], dialog[open], .modal-scrim')) return;
      setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isNarrow, drawerOpen]);

  // Esc 关闭右侧面板；层级：下拉/选择框 → 大图预览(Modal) → 专注 → 右栏。
  useEffect(() => {
    if (!rightPanelOpen) return undefined;
    if (isNarrow && drawerOpen) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (focusMode) return;
      if (document.querySelector('[data-picker-open="true"], dialog[open], .modal-scrim')) return;
      setRightPanelOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [rightPanelOpen, isNarrow, drawerOpen, focusMode]);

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

  // 导航快捷键（与导航栏提示一致）：Ctrl/Cmd + J 对话创作、Ctrl/Cmd + , 设置
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "j") {
        event.preventDefault();
        runGuardedRef.current(() => {
          setNav("projects");
          select(null);
        });
      } else if (event.key === ",") {
        event.preventDefault();
        if (document.querySelector("dialog.settings-dialog[open]")) return;
        runGuardedRef.current(() => {
          setNav("settings");
        });
      } else if (key === "k") {
        event.preventDefault();
        setPaletteOpen((current) => {
          if (current) return false;
          if (document.querySelector("dialog[open]")) return false;
          return true;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 专注模式：Ctrl/Cmd+Shift+F 切换，Esc 退出（弹窗优先）
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "f"
      ) {
        event.preventDefault();
        toggleFocusMode();
        return;
      }
      if (event.key === "Escape" && focusMode) {
        if (document.querySelector('[data-picker-open="true"], dialog[open], .modal-scrim')) return;
        event.stopPropagation();
        toggleFocusMode();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusMode, toggleFocusMode]);

  // 角色由服务端下发：角色被下调后不能停留在无权访问的页面
  useEffect(() => {
    const current = data?.account?.role;
    if (!current) return;
    if (nav === "admin" && current !== "developer") setNav("projects");
    else if (nav === "review" && current === "user") setNav("projects");
  }, [data?.account?.role, nav]);

  useEffect(() => {
    if (nav !== "settings") settingsReturnNav.current = nav;
  }, [nav]);

  async function perform<T>(fn: () => Promise<T>, rethrow = false): Promise<T | undefined> {
    setError("");
    try {
      const r = await fn();
      forceDetailRefreshRef.current = true;
      await refresh();
      return r;
    } catch (e) {
      if (e.name !== "AbortError") {
        setError(
          isTransientError(e)
            ? "服务正在重启或暂时不可用，请稍后重试"
            : e.message,
        );
      }
      if (rethrow) throw e;
      return undefined;
    }
  }

  if (loading)
    return (
      <div className="loading-screen">
        <BrandAvatar size={48} actionKey={luluActionKey} />
        <h1>正在打开患教工坊</h1>
        <p>读取本地项目与服务状态…</p>
        <ContentSkeleton layout="document" count={2} />
      </div>
    );

  if (!data)
    return (
      <div className="loading-screen">
        <h1>暂时无法连接本地服务</h1>
        <p role="alert">{error}</p>
        <Button onClick={refresh}>重新连接</Button>
      </div>
    );

  // bootstrap 只回精简视图；打开的项目再单独取完整内容
  const recentProfileProject =
    !showWorkbench && !selectedIsWorkflow && showRecentWorkflow && recentSideDetail?.id === recentSideId
      ? recentSideDetail
      : null;
  const recentConfirmedWorkflow = showWorkbench
    ? [...data.projects]
        .filter(
          (item) =>
            !item.archived &&
            item.chatMode === "side" &&
            !item.archiveSourceId &&
            item.prepConfirmed !== false &&
            item.id !== summary?.id,
        )
        .sort((a, b) =>
          String(b.updatedAt || b.createdAt || "").localeCompare(
            String(a.updatedAt || a.createdAt || ""),
          ),
        )[0] || null
    : null;
  const workbenchPanelBase: WorkbenchProfileSnapshot = workbenchProfile || {
    prep: createEmptyPreparation(),
    saved: false,
    dirty: false,
    precheckBusy: false,
    analyzing: false,
    activeModule: "core",
    hasDraft: false,
  };
  const prepWorkbench: WorkbenchProfilePanelData | null = showWorkbench
    ? {
        ...workbenchPanelBase,
        recentWorkflow: recentConfirmedWorkflow
          ? {
              id: recentConfirmedWorkflow.id,
              title: getConversationDisplayTitle(recentConfirmedWorkflow),
            }
          : null,
        onJump: (section: PrepModuleKey) => {
          setWorkbenchFocus({ section, tick: Date.now() });
          if (isNarrow) setRightPanelOpen(false);
        },
      }
    : null;
  const chat = nav === "projects";
  const mainChat = activeProjects.find((x) => (x.chatMode ?? "main") === "main") ?? null;

  const navigate = (key: string) => {
    runGuarded(() => {
      setNav(key);
      if (key !== "settings") select(null);
      if (isNarrow) setDrawerOpen(false);
      if (!pinned) setThreadsOpen(false);
      setQuery("");
      setFilter("all");
      openArtifact(null);
    });
  };
  const closeSettings = () => {
    setNav(settingsReturnNav.current);
    setQuery("");
    setFilter("all");
    openArtifact(null);
  };

  const startNew = (mode?: unknown) => {
    const targetMode: ChatMode = isChatMode(mode) ? mode : mainChat ? "side" : "main";
    setComposerResetTick((value) => value + 1);
    if (targetMode === "side" && data?.account?.role === "visitor") {
      setError("当前是访问者角色，只能使用聊天；制作患教成片需要用户及以上权限");
      return;
    }
    runGuarded(() => {
      setNav("projects");
      select(null);
      setWorkbenchProfile(null);
      setWorkbenchFocus(null);
      setDrawerOpen(false);
      if (!pinned) setThreadsOpen(false);
      setNewChatMode(targetMode);
      if (!window.matchMedia(NARROW_QUERY).matches) setRightPanelOpen(targetMode === "side");
      setError("");
      openArtifact(null);
    });
  };

  const openWorkflowEntry = (workflowId?: string) => {
    if (!workflowId) {
      startNew("side");
      return;
    }
    openConversation(workflowId);
    void refresh();
  };

  const openGeneratedWorkflow = async (id: string): Promise<void> => {
    setWorkbenchFocus(null);
    await refresh();
    setNav("projects");
    select(id);
    setError("");
    if (!isNarrow) setRightPanelOpen(true);
  };

  const openConversation = (id: string) => {
    runGuarded(() => {
      const target = data?.projects.find((item) => item.id === id);
      setNav("projects");
      select(id);
      setWorkbenchFocus(null);
      if (
        target &&
        target.chatMode === "side" &&
        target.prepConfirmed === false &&
        selectedRef.current !== id
      ) {
        setWorkbenchProfile(null);
      }
      setError("");
      if (isNarrow) setDrawerOpen(false);
      if (!pinned) setThreadsOpen(false);
      if (!window.matchMedia(NARROW_QUERY).matches) {
        setRightPanelOpen(Boolean(target && target.chatMode === "side" && !target.archiveSourceId));
      }
      openArtifact(null);
    });
  };

  const openPaletteConversation = (item: CommandPaletteItem): void => {
    openConversation(item.id);
  };

  const deleteConversation = (item: HomeSummary) => {
    setThreadMenu("");
    setConfirmDelete(item);
  };

  const confirmDeleteConversation = async () => {
    const item = confirmDelete;
    setConfirmDelete(null);
    if (!item) return;
    setDeletingId(item.id);
    setError("");
    try {
      const result = await api<{ nextMainId?: string | null }>(`/api/projects/${item.id}`, "DELETE");
      if (selected === item.id) select(result.nextMainId || null);
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setDeletingId("");
    }
  };

  const confirmMainConversationAction = async () => {
    const action = confirmMainAction;
    setConfirmMainAction(null);
    if (!action || !mainChat?.id) return;
    setDeletingId(mainChat.id);
    setError("");
    try {
      await api(`/api/projects/${mainChat.id}/chat/${action}`, "POST", {});
      select(null);
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setDeletingId("");
    }
  };

  const updateConversation = async (item: HomeSummary, change: { title?: string; pinned?: boolean; archived?: boolean }) => {
    setThreadMenu("");
    setError("");
    try {
      await api(`/api/projects/${item.id}/conversation`, "PATCH", change);
      if (change.archived && selected === item.id) select(null);
      await refresh();
    } catch (e) {
      setError(e.message);
    }
  };

  const startRename = (item: HomeSummary) => {
    setThreadMenu("");
    setRenaming(item.id);
    setRenameValue(getConversationDisplayTitle(item));
  };

  const cancelRename = () => {
    setRenaming("");
    setRenameValue("");
  };

  const commitRename = (item: HomeSummary) => {
    const title = renameValue.trim();
    cancelRename();
    if (!title || title === getConversationDisplayTitle(item)) return;
    if (title.length > 100) {
      setError("对话名称不能超过 100 字");
      return;
    }
    updateConversation(item, { title });
  };

  const renderThread = (item: HomeSummary, asMain = false) => (
    <ThreadRow
      key={item.id}
      item={item}
      asMain={asMain}
      active={selected === item.id}
      menuOpen={threadMenu === item.id}
      menuPos={threadMenuPos}
      renaming={renaming === item.id}
      renameValue={renameValue}
      onRenameChange={setRenameValue}
      onRenameCommit={() => commitRename(item)}
      onRenameCancel={cancelRename}
      onOpen={() => openConversation(item.id)}
      onMenu={(event) => {
        const row = (event.currentTarget.closest(".thread-row") as HTMLElement).getBoundingClientRect();
        const maxTop = window.innerHeight - 156 - 8;
        // 菜单固定宽度 224px：窄屏下夹紧，避免超出视口右侧
        const maxLeft = window.innerWidth - 224 - 12;
        setThreadMenuPos({
          top: Math.round(Math.min(row.top + 6, Math.max(8, maxTop))),
          left: Math.round(Math.min(row.right + 2, Math.max(8, maxLeft))),
        });
        setThreadMenu((value) => (value === item.id ? "" : item.id));
      }}
      onPin={() => updateConversation(item, { pinned: !item.pinned })}
      onRename={() => startRename(item)}
      onArchive={() => {
        if (asMain) {
          setThreadMenu("");
          setConfirmMainAction("archive");
        } else {
          updateConversation(item, { archived: !item.archived });
        }
      }}
      onClear={() => {
        setThreadMenu("");
        setConfirmMainAction("clear");
      }}
      onDelete={() => deleteConversation(item)}
      busy={deletingId === item.id}
    />
  );

  // 保留源文件的导航判断：在「聊天」页里打开项目时仍需区分审核页路由
  const inReviewNav = nav === "review";
  const showProfilePanel = ["projects"].includes(nav) && nav !== "library";
  // 空白主聊天/旁聊首页已有欢迎形象，不再叠加顶部悬浮噜噜
  const role = data?.account?.role;
  const canGenerate = role !== "visitor";
  const isDeveloper = role === "developer";
  const isReviewer = role === "reviewer" || role === "developer";
  const railNav: Array<[string, NavIconName, string, string]> = [
    ["projects", "chat", "聊天", "Ctrl J"],
    ["my-reviews", "my-reviews", "我的审核结果", ""],
  ];
  if (isReviewer) railNav.push(["review", "review", "成片审核", ""]);
  railNav.push(["library", "library", "资源库", ""]);
  if (isDeveloper) railNav.push(["admin", "admin", "开发管理", ""]);
  const tabNav: Array<[string, NavIconName, string]> = [
    ["projects", "chat", "对话"],
    ["my-reviews", "my-reviews", "我的审核结果"],
  ];
  if (isReviewer) tabNav.push(["review", "review", "成片审核"]);
  tabNav.push(["library", "library", "资源库"]);
  if (isDeveloper) tabNav.push(["admin", "admin", "开发管理"]);
  const fullWidthNav = ["review", "my-reviews", "admin"].includes(nav);
  const headerTitle = summary && nav === "projects"
    ? getConversationDisplayTitle(summary)
    : ({
        projects: "患教工坊",
        history: "全部对话",
        library: "资源库",
        "my-reviews": "我的审核结果",
        review: "成片审核",
        admin: "开发管理",
        settings: "设置",
      } as Record<string, string>)[nav] || "患教工坊";
  const showThreadsToggle = !fullWidthNav && (isNarrow || (nav !== "library" && !threadsVisible));
  const showMobileNavToggle = fullWidthNav;
  const shellClass = isNarrow
    ? (drawerOpen ? "panel-open" : "panel-hidden")
    : (threadsVisible ? (pinned ? "" : "panel-floating") : "panel-hidden");

  return (
    <div className={`app-shell ${shellClass}${showProfilePanel && rightPanelOpen ? " profile-open" : ""}${focusMode ? " focus-mode" : ""}`} data-lulu-action={luluActionKey}>
      <UniversalLink className="skip-link" to="#main-content">
        跳至主要内容
      </UniversalLink>

      <aside className="rail" aria-label="主导航">
        <div className="rail-top" aria-hidden="true" />
        <nav className="rail-nav">
          <div className="rail-nav-group">
            {railNav.map(([key, icon, title, keys]: [string, NavIconName, string, string]) => (
              <Fragment key={key}>
                <div className="rail-item">
                  <AnimatedNavIcon
                    icon={icon}
                    label={title}
                    shortcut={keys || undefined}
                    active={nav === key || (key === "projects" && nav === "history")}
                    onClick={() => navigate(key)}
                  />
                </div>
                {key === "projects" ? (
                  <div className="rail-item command-search-item">
                    <CommandSearchTrigger
                      open={paletteOpen}
                      onClick={() => setPaletteOpen(true)}
                    />
                  </div>
                ) : null}
              </Fragment>
            ))}
          </div>
        </nav>
        <div className="rail-foot">
          <div className="rail-item">
            <AnimatedNavIcon
              icon="settings"
              label="设置"
              shortcut="Ctrl ,"
              active={nav === "settings"}
              onClick={() => navigate("settings")}
            />
          </div>
        </div>
      </aside>

      <aside id="threads-panel" aria-hidden={!threadsVisible} className={`threads ${nav === "library" ? "threads-library" : ""}${fullWidthNav ? " threads-nav-only" : ""}`} aria-label={fullWidthNav ? "页面导航" : nav === "library" ? "资源库分类" : "对话列表"}>
        <div className="threads-mobile-nav-head">
          <strong className="threads-drawer-title">患教工坊</strong>
        </div>
        <div className="threads-scroll-area">
        <div className="threads-mobile-nav" aria-label="页面导航">
          <div className="threads-mobile-nav-group">
            <span className="threads-mobile-nav-label">选项卡</span>
            <div className="threads-mobile-nav-list">
              {tabNav.map(([key, icon, title]: [string, NavIconName, string]) => (
                <button
                  key={key}
                  type="button"
                  className={nav === key || (key === "projects" && nav === "history") ? "active" : ""}
                  aria-current={nav === key ? "page" : undefined}
                  onClick={() => { navigate(key); setDrawerOpen(false); }}
                >
                  <NavIconGlyph
                    icon={icon}
                    active={nav === key || (key === "projects" && nav === "history")}
                    size={28}
                  />
                  <span>{title}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="threads-mobile-nav-group">
            <span className="threads-mobile-nav-label">更多</span>
            <div className="threads-mobile-nav-list">
              <button type="button" onClick={() => { setDrawerOpen(false); startNew(); }}>
                <Icon name="plus" size={20} />
                <span>新建对话</span>
              </button>
              <button type="button" onClick={() => { setDrawerOpen(false); startNew("side"); }}>
                <Icon name="spark" size={20} />
                <span>新建工作流</span>
              </button>
              <button type="button" onClick={() => { setDrawerOpen(false); startNew("aside"); }}>
                <Icon name="chat" size={20} />
                <span>新建旁聊</span>
              </button>
              <button type="button" onClick={() => { setDrawerOpen(false); navigate("history"); }}>
                <Icon name="grid" size={20} />
                <span>全部对话</span>
              </button>
              <button type="button" aria-pressed={showArchived} onClick={toggleArchived}>
                <Icon name="archive" size={20} />
                <span>显示已归档的旁聊</span>
              </button>
            </div>
          </div>
        </div>
        {nav === "library" ? (
          <LibrarySide
            view={libraryView}
            setView={setLibraryView}
            query={libraryQuery}
            onQueryChange={changeLibraryQuery}
            onQuerySubmit={submitLibraryQuery}
            onQueryClear={clearLibraryQuery}
          />
        ) : fullWidthNav ? null : (
          <>
        <div className="threads-drawer-head">
          <button
            type="button"
            className="threads-drawer-new"
            aria-label="新建对话"
            onClick={() => { setDrawerOpen(false); startNew(); }}
          >
            <Icon name="plus" size={16} />
            <span>新建对话</span>
          </button>
          <button
            type="button"
            className="threads-drawer-all"
            aria-label="全部对话"
            onClick={() => { setDrawerOpen(false); navigate("history"); }}
          >
            <Icon name="grid" size={16} />
            <span>全部对话</span>
          </button>
          <button
            type="button"
            className="threads-drawer-close"
            aria-label="关闭对话列表"
            onClick={() => setDrawerOpen(false)}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <ThreadsSidebar
          mainChat={mainChat}
          workflowChats={workflowChats}
          asideChats={asideChats}
          otherProjects={otherProjects}
          selected={selected}
          role={role || ""}
          isReviewer={isReviewer}
          pinned={pinned}
          showArchived={showArchived}
          onTogglePinned={togglePinned}
          onToggleArchived={toggleArchived}
          onStartNew={startNew}
          onOpenConversation={openConversation}
          renderThread={renderThread}
        />
          </>
        )}
        </div>
        <div className="threads-drawer-foot">
          <button
            type="button"
            className="threads-foot-btn"
            aria-label="设置"
            onClick={() => { setDrawerOpen(false); navigate("settings"); }}
          >
            <NavIconGlyph icon="settings" active={nav === "settings"} size={28} />
          </button>
          <button
            type="button"
            className="threads-foot-search"
            aria-label="搜索对话"
            onClick={() => { setDrawerOpen(false); setPaletteOpen(true); }}
          >
            <Icon name="search" size={18} />
            <span>搜索</span>
          </button>
          <button
            type="button"
            className="threads-foot-btn"
            aria-label="新建对话"
            onClick={() => { setDrawerOpen(false); startNew(); }}
          >
            <Icon name="edit" size={20} />
          </button>
        </div>
      </aside>

      {isNarrow && drawerOpen && (
        <button
          type="button"
          className="threads-scrim"
          aria-label="关闭页面导航"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      <div className="workspace" data-mview={mobileView}>
        <header className="workspace-head">
          <div className="wh-left">
            {(showThreadsToggle || showMobileNavToggle) && (
              <button
                type="button"
                className={`wh-icon-btn wh-threads-toggle${showMobileNavToggle ? " wh-mobile-only" : ""}`}
                aria-label={showMobileNavToggle ? (threadsVisible ? "收起页面导航" : "展开页面导航") : threadsVisible ? "收起对话列表" : "展开对话列表"}
                aria-expanded={threadsVisible}
                aria-controls="threads-panel"
                title={showMobileNavToggle ? (threadsVisible ? "收起页面导航" : "展开页面导航") : threadsVisible ? "收起对话列表" : "展开对话列表"}
                onClick={toggleThreads}
              >
                <Icon name="menu" size={18} />
              </button>
            )}
            <div className="wh-title">
              <span className="wh-avatar"><BrandAvatar size={24} actionKey={luluActionKey} /></span>
              <span className="wh-name">{headerTitle}</span>
            </div>
          </div>
          <div className="wh-right">
            <button
              type="button"
              className="wh-icon-btn wh-focus"
              onClick={toggleFocusMode}
              aria-label={focusMode ? "退出专注模式" : "进入专注模式"}
              aria-pressed={focusMode}
              title="专注模式 (Ctrl/Cmd+Shift+F)"
            >
              <FocusModeIcon size={20} />
            </button>
            <button
              type="button"
              className="wh-icon-btn wh-search"
              onClick={() => setPaletteOpen(true)}
              aria-label="搜索对话"
              aria-haspopup="dialog"
              aria-expanded={paletteOpen}
              title="搜索对话"
            >
              <Icon name="search" size={18} />
            </button>
            {nav === "projects" && Boolean(summary && summary.chatMode === "side" && !summary.archiveSourceId && summary.prepConfirmed !== false && p && p.id === summary.id) && (
              <button
                type="button"
                className="wh-export-btn"
                onClick={() => setReviewSheetOpen(true)}
                aria-label="导出审稿单"
                title="导出结构化医学审稿单"
              >
                <Icon name="file" size={16} />
                <span>导出审稿单</span>
              </button>
            )}
            <button
              type="button"
              className="wh-icon-btn wh-settings"
              onClick={() => navigate("settings")}
              aria-label="设置"
              title="设置"
            >
              <Icon name="settings" size={18} />
            </button>
            {showProfilePanel && !rightPanelOpen && (
              <button
                type="button"
                className="wh-lulu"
                onClick={() => setRightPanelOpen(true)}
                aria-label="打开噜噜面板"
                aria-expanded={false}
                aria-controls="profile-panel"
                title="打开噜噜面板"
              >
                <BrandAvatar size={22} actionKey={luluActionKey} />
                <span>噜噜</span>
                {luluProgress ? (
                  <span
                    className={`wh-lulu-badge ${luluProgress.active ? "live" : ""}`}
                    aria-label={`工作流进度 ${luluProgress.done}/${luluProgress.total}`}
                  >
                    {luluProgress.done}/{luluProgress.total}
                  </span>
                ) : null}
              </button>
            )}
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className={chat ? "main-chat" : "main-page"}
        >
          {error && (
            <div className="global-error" role="alert">
              <span>{error}</span>
              <button
                className="icon-btn"
                aria-label="关闭提示"
                onClick={() => setError("")}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          )}
          {nav === "my-reviews" ? (
            <MyReviewPanel
              perform={perform}
              notify={notify}
              onOpenProject={openConversation}
              refreshToken={reviewTick}
            />
          ) : nav === "review" ? (
            <ReviewWorkspace
              account={data.account}
              perform={perform}
              notify={notify}
              onReviewed={() => setReviewTick((value) => value + 1)}
            />
          ) : nav === "admin" ? (
            <AdminPanel notify={notify} />
          ) : nav === "settings" ? (
            null
          ) : nav === "library" ? (
            <ResourceLibrary
              view={libraryView}
              onViewChange={setLibraryView}
              currentUserId={data.account.userId}
              query={libraryQuery}
              searchQuery={librarySearch}
              onQueryChange={changeLibraryQuery}
              onQuerySubmit={submitLibraryQuery}
              onClearQuery={clearLibraryQuery}
              canGenerate={canGenerate}
              onOpenWorkflow={openConversation}
            />
          ) : nav === "projects" && !summary && (newChatMode === "aside" || (newChatMode === "main" && !mainChatSummary)) ? (
            <MainChat
              p={{ id: null, chatMode: newChatMode, messages: [] }}
              drafts={composerDrafts}
              draftKey={draftKeyOf(null, newChatMode)}
              settings={data.settings}
              onStartWorkflow={openWorkflowEntry}
              perform={perform}
              onSettings={() => navigate("settings")}
              canGenerate={canGenerate}
              luluActionKey={luluActionKey}
              onLuluActivity={handleChatLuluActivity}
              onLuluSuccess={handleChatLuluSuccess}
              createOnSend={async () => {
                const created = await api<{ id: string }>("/api/projects", "POST", {
                  title: newChatMode === "aside" ? "新旁聊" : "新主聊天",
                  brief: "",
                  chatMode: newChatMode,
                });
                openConversation(created.id);
                return created.id;
              }}
            />
          ) : draftWorkbenchActive && summary ? (
            <NewWorkflowWorkbench
              key={summary.id}
              settings={data.settings}
              initialDraftId={summary.id}
              resetKey={summary.id}
              focusRequest={workbenchFocus}
              onProfileChange={setWorkbenchProfile}
              onDraftSaved={() => {
                void refresh();
              }}
              onGenerated={openGeneratedWorkflow}
            />
          ) : summary && (summary.chatMode === "aside" || summary.archiveSourceId) ? (
            p ? (
              <MainChat p={p} settings={data.settings} perform={perform} onSettings={() => navigate("settings")} canGenerate={canGenerate} onProject={setDetail} onStartWorkflow={openWorkflowEntry} drafts={composerDrafts} draftKey={draftKeyOf(p.id, p.chatMode)} luluActionKey={luluActionKey} onLuluActivity={handleChatLuluActivity} onLuluSuccess={handleChatLuluSuccess} />
            ) : (
              <div className="loading-screen"><h1>正在打开旁聊</h1><ContentSkeleton layout="document" count={2} /></div>
            )
          ) : summary && summary.chatMode !== "main" ? (
            p ? (
              <ConversationProject
                key={p.id}
                p={p}
                settings={data.settings}
                perform={perform}
                notify={notify}
                openArtifact={openArtifact}
                onBack={startNew}
                onSettings={() => navigate("settings")}
                onRegisterGuard={registerDirtyGuard}
                onHandoff={(id) => {
                  runGuarded(() => {
                    setNav("projects");
                    select(id);
                  });
                }}
                onOpenProject={(id) => {
                  void openGeneratedWorkflow(id);
                }}
              />
            ) : (
              <div className="loading-screen">
                <BrandAvatar size={40} actionKey={luluActionKey} />
                <h1>正在打开对话</h1>
                <p>读取这次创作的完整内容…</p>
                <ContentSkeleton layout="document" count={2} />
              </div>
            )
          ) : summary && summary.chatMode === "main" && summary.id !== mainChatSummary?.id ? (
            p ? (
              <MainChat p={p} settings={data.settings} perform={perform} onSettings={() => navigate("settings")} canGenerate={canGenerate} onProject={setDetail} onStartWorkflow={openWorkflowEntry} drafts={composerDrafts} draftKey={draftKeyOf(p.id, p.chatMode)} luluActionKey={luluActionKey} onLuluActivity={handleChatLuluActivity} onLuluSuccess={handleChatLuluSuccess} />
            ) : (
              <div className="loading-screen"><h1>正在打开主聊天</h1><ContentSkeleton layout="document" count={2} /></div>
            )
          ) : nav === "projects" && mainChatSummary && (summary?.id === mainChatSummary.id || (!summary && !["side", "aside"].includes(newChatMode))) ? (
            mainChatDetail?.id === mainChatSummary.id ? (
              <MainChat
                p={mainChatDetail}
                settings={data.settings}
                drafts={composerDrafts}
                draftKey={draftKeyOf(mainChatDetail.id, mainChatDetail.chatMode)}
                onStartWorkflow={openWorkflowEntry}
                perform={perform}
                onSettings={() => navigate("settings")}
                canGenerate={canGenerate}
                onProject={setMainChatDetail}
                luluActionKey={luluActionKey}
                onLuluActivity={handleChatLuluActivity}
                onLuluSuccess={handleChatLuluSuccess}
              />
            ) : (
              <div className="loading-screen"><h1>正在打开主聊天</h1><ContentSkeleton layout="document" count={2} /></div>
            )
          ) : nav === "projects" && newChatMode === "side" ? (
            <NewWorkflowWorkbench
              key={`new-workbench-${composerResetTick}`}
              settings={data.settings}
              resetKey={composerResetTick}
              focusRequest={workbenchFocus}
              onProfileChange={setWorkbenchProfile}
              onDraftSaved={() => {
                void refresh();
              }}
              onGenerated={openGeneratedWorkflow}
            />
          ) : nav === "projects" ? (
            <ConversationHome
              settings={data.settings}
              projects={ownProjects}
              chatMode={newChatMode}
              resetKey={composerResetTick}
              onOpen={(id) => {
                if (inReviewNav) {
                  select(id);
                  setError("");
                } else openConversation(id);
              }}
              onSettings={() => navigate("settings")}
              onCreate={async (form) => {
                const { files = [], ...projectForm } = form;
                if (projectForm.chatMode === "side" && data?.account?.role === "visitor") {
                  notify("当前是访问者角色，只能使用聊天；制作患教成片需要用户及以上权限", "error");
                  return;
                }
                const result = await api<{ id: string }>("/api/projects", "POST", {
                  ...projectForm,
                  chatMode: projectForm.chatMode,
                });
                let startError = "";
                try {
                  if (files.length) {
                    const payload = new FormData();
                    files.forEach((file) => payload.append("files", file, file.name));
                    await uploadFiles(`/api/projects/${result.id}/materials`, payload);
                  }
                  if (projectForm.chatMode === "aside") {
                    await api(`/api/projects/${result.id}/chat`, "POST", { text: projectForm.brief, mode: "chat", ratio: projectForm.ratio });
                  } else if (projectForm.chatMode === "side") {
                    // 工作流先进入 STEP 00 创作准备：核心信息、GEO 患者问题、资料合规预审与需求确认后再生成策略
                  } else if (!data.settings.deepseek.configured) {
                    await api(`/api/projects/${result.id}/messages`, "POST", {
                      text: projectForm.brief,
                    });
                  }
                } catch (err) {
                  startError = err.message;
                }
                openConversation(result.id);
                await refresh();
                if (startError) setError(startError);
              }}
            />
          ) : (
            <ProjectsPage
              all={nav === "review" ? reviewProjects : ownProjects}
              projects={visible}
              query={query}
              setQuery={setQuery}
              filter={filter}
              setFilter={setFilter}
              mode={nav}
              onOpen={openConversation}
              onNew={startNew}
              perform={perform}
            />
          )}
        </main>

        <nav className="tabbar" aria-label="页面导航">
          {tabNav.map(([key, icon, title]: [string, NavIconName, string]) => (
            <button
              key={key}
              type="button"
              className={nav === key || (key === "projects" && nav === "history") ? "active" : ""}
              aria-current={nav === key ? "page" : undefined}
              aria-label={title}
              onClick={() => navigate(key)}
            >
              <NavIconGlyph
                icon={icon}
                active={nav === key || (key === "projects" && nav === "history")}
                size={28}
              />
            </button>
          ))}
        </nav>
      </div>

      {showProfilePanel && rightPanelOpen && (
        <button
          type="button"
          className="profile-mobile-scrim"
          aria-label="关闭噜噜面板"
          onClick={() => setRightPanelOpen(false)}
        />
      )}

      {focusMode && (
        <button
          type="button"
          className="focus-exit"
          onClick={toggleFocusMode}
          aria-label="退出专注模式"
          title="退出专注模式 (Esc)"
        >
          <FocusModeIcon size={14} />
          退出专注
        </button>
      )}

      {showProfilePanel && (
        <ProfilePanel
          p={profileProject}
          recent={Boolean(recentProfileProject)}
          recentProject={recentProfileProject}
          userId={data.account.userId}
          settings={data.settings}
          open={rightPanelOpen}
          onClose={() => setRightPanelOpen(false)}
          openArtifact={openArtifact}
          onOpenRecent={(id) => openConversation(id)}
          onSettings={() => navigate("settings")}
          prepWorkbench={prepWorkbench}
          luluActionKey={luluActionKey}
        />
      )}

      {nav === "settings" && (
        <Settings
          settings={data.settings}
          userId={data.account.userId}
          onSignOut={signOut}
          onClose={closeSettings}
          registerDirtyGuard={registerDirtyGuard}
          onSave={(form) =>
            perform(() => api<WorkshopSettings>("/api/settings", "PUT", form), true)
          }
        />
      )}

      {artifact && p && (
        <Modal
          wide
          className="artifact-dialog"
          title={artifact.title}
          subtitle="修改会保存到当前对话；修改素材后需重新生成并审核成片。"
          onClose={() => openArtifact(null)}
        >
          <ProjectDetail
            key={`${p.id}-${artifact.tab}-${artifact.rawTab || ""}`}
            p={p}
            account={data.account}
            settings={data.settings}
            perform={perform}
            refresh={refresh}
            onBack={() => openArtifact(null)}
            initialTab={artifact.tab}
            initialRawTab={artifact.rawTab || "strategy"}
            embedded
          />
        </Modal>
      )}

      {confirmDelete && (
        <Modal
          variant="confirm"
          title={confirmDelete.id === mainChat?.id ? "删除主聊天？" : confirmDelete.archived ? "删除旁聊？" : "删除工作流？"}
          onClose={() => setConfirmDelete(null)}
          busy={Boolean(deletingId)}
          className="home-confirm-dialog"
        >
          <p className="confirm-body">
            <strong>{getConversationDisplayTitle(confirmDelete)}</strong>
            <br />
            {confirmDelete.id === mainChat?.id
              ? "删除这个主聊天会将其永久移除，此操作无法撤销。"
              : confirmDelete.archived
                ? "删除这个旁聊会将其永久移除，此操作无法撤销。"
                : "删除这个工作流会将其永久移除，此操作无法撤销。"}
          </p>
          <div className="confirm-actions">
            <button type="button" className="confirm-btn" onClick={() => setConfirmDelete(null)} disabled={Boolean(deletingId)} autoFocus>
              取消
            </button>
            <button
              type="button"
              className="confirm-btn danger"
              onClick={confirmDeleteConversation}
              disabled={Boolean(deletingId)}
              aria-busy={Boolean(deletingId)}
            >
              {deletingId ? "删除中…" : "删除"}
            </button>
          </div>
        </Modal>
      )}
      {confirmMainAction && (
        <Modal
          variant="confirm"
          title={confirmMainAction === "archive" ? "归档当前对话？" : "清空当前对话？"}
          onClose={() => setConfirmMainAction(null)}
          busy={Boolean(deletingId)}
          className="home-confirm-dialog"
        >
          <p className="confirm-body">
            {confirmMainAction === "archive"
              ? "系统会自动提取标题，将当前完整记录归档到“旁聊”，然后开启一个干净的主聊天。"
              : "当前主聊天的消息、上传资料和上下文记忆都会被清空，此操作无法撤销。"}
          </p>
          <div className="confirm-actions">
            <button type="button" className="confirm-btn" onClick={() => setConfirmMainAction(null)} disabled={Boolean(deletingId)} autoFocus>取消</button>
            <button
              type="button"
              className={`confirm-btn ${confirmMainAction === "clear" ? "danger" : "primary"}`}
              onClick={confirmMainConversationAction}
              disabled={Boolean(deletingId)}
              aria-busy={Boolean(deletingId)}
            >
              {deletingId ? "处理中…" : confirmMainAction === "archive" ? "确认归档" : "确认清空"}
            </button>
          </div>
        </Modal>
      )}
      <CommandPalette
        open={paletteOpen}
        items={paletteItems}
        onClose={() => setPaletteOpen(false)}
        onSelect={openPaletteConversation}
      />
      {reviewSheetOpen && p && p.id && p.chatMode === "side" && !p.archiveSourceId && summary?.chatMode === "side" ? (
        <ReviewSheetExportDialog
          key={p.id}
          project={p}
          creatorName={data?.account?.displayName || p.ownerName || "未记录"}
          onClose={() => setReviewSheetOpen(false)}
          notify={notify}
        />
      ) : null}
      <DirtyConfirmDialog
        open={leavePrompt !== null}
        changedFields={leavePrompt?.changedFields ?? 0}
        contextLabel={leavePrompt?.label}
        onContinue={() => setLeavePrompt(null)}
        onDiscard={() => {
          const prompt = leavePrompt;
          if (!prompt) return;
          setLeavePrompt(null);
          prompt.entries.forEach((entry) => entry.discard());
          prompt.action();
        }}
        onSaveAndLeave={async () => {
          const prompt = leavePrompt;
          if (!prompt) return;
          for (const entry of prompt.entries) await entry.save();
          setLeavePrompt(null);
          prompt.action();
        }}
      />
      {toast && (
        <div className={`app-toast ${toast.kind}`} role="status" aria-live="polite">
          <span className="app-toast-icon">
            <Icon name={toast.kind === "error" ? "close" : "checkMark"} size={18} />
          </span>
          <span className="app-toast-text">{toast.message}</span>
          {toast.action && (
            <button
              type="button"
              className="app-toast-action"
              onClick={() => {
                toast.action.run();
                setToast(null);
              }}
            >
              {toast.action.label}
            </button>
          )}
          <button type="button" className="app-toast-close" aria-label="关闭提示" onClick={() => setToast(null)}>
            <Icon name="close" size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

export default Home;

