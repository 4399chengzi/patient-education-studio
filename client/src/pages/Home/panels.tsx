import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Icon } from "@/icons";
import { ContentSkeleton } from "@/motion";
import { getWorkflowDisplayState } from "@shared/workflow-display-state";
import { getConversationDisplayTitle } from "@shared/project-title";
import type { PrecheckFinding, PrecheckReport } from "@shared/compliance-precheck";
import { AccessReportPanel } from "./AccessReportPanel";
import { GeoIntegrationPanel } from "./GeoIntegrationPanel";
import {
  ComplianceRulesPanel,
  MaterialReviewersPanel,
  MaterialUsagePolicyPanel,
  SourceGovernancePanel,
} from "./GovernanceConfigPanel";
import { AddMembersDialog } from "./AddMembersDialog";
import { KnowledgeBaseAdminPanel } from "./KnowledgeBaseAdminPanel";
import { PrecheckIgnoreDialog } from "@/precheck/PrecheckIgnoreDialog";
import { Modal } from "./Modal";
import { ReviewDetail } from "./ReviewDetail";
import { MaterialReviewWorkspace } from "@/material-review/MaterialReviewWorkspace";
import {
  DECISION_LABELS,
  PanelButton,
  PanelEmpty,
  StatusBadge,
  api,
  errorText,
  personLabel,
  stamp,
  stampExact,
} from "./panel-ui";

export { REVIEW_CHECKS, checksComplete, emptyReview } from "./panel-ui";
import type {
  Account,
  AccountRole,
  AccessReport,
  AddMembersResult,
  AdminAccount,
  AdminOverview,
  AdminProjectRow,
  MyReviewItem,
  Notify,
  Perform,
  Project,
  ReviewQueueItem,
  ReviewRecordItem,
} from "@/types/workshop";

const ROLE_LABELS: Record<AccountRole, string> = {
  visitor: "访问者",
  user: "用户",
  reviewer: "审核",
  developer: "开发者",
};

interface ConfirmState {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  run: () => Promise<void>;
}

interface ConfirmDialogProps {
  state: ConfirmState;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

function ConfirmDialog({ state, busy, onCancel, onConfirm }: ConfirmDialogProps) {
  return (
    <Modal
      variant="confirm"
      title={state.title}
      onClose={onCancel}
      busy={busy}
      className="panel-confirm-dialog"
    >
      <p className="confirm-body">{state.body}</p>
      <div className="confirm-actions">
        <button type="button" className="confirm-btn" onClick={onCancel} disabled={busy} autoFocus>
          取消
        </button>
        <button
          type="button"
          className={`confirm-btn ${state.danger ? "danger" : "primary"}`}
          onClick={onConfirm}
          disabled={busy}
          aria-busy={busy}
        >
          {busy ? "处理中…" : state.confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

interface AssignTarget {
  row: AdminProjectRow;
}

interface AssignDialogProps {
  target: AssignTarget;
  accounts: AdminAccount[];
  value: string;
  initialValue: string;
  onChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

function AssignDialog({ target, accounts, value, initialValue, onChange, onCancel, onConfirm }: AssignDialogProps) {
  const candidates = accounts.filter(
    (item) => (item.role === "reviewer" || item.role === "developer") && item.status === "active",
  );
  const changed = value !== initialValue;
  return (
    <Modal
      title="分配审核人"
      onClose={onCancel}
      className="assign-dialog"
      dirty={changed}
      changedFields={changed ? 1 : 0}
      dirtyLabel="分配审核人"
      onDiscard={() => onChange(initialValue)}
      onSaveAndLeave={async () => {
        if (!value) return false;
        onConfirm();
        return true;
      }}
    >
      {(modal) => (
        <>
          <p className="confirm-body">
            {`「${target.row.title}」当前审核人：${target.row.assigneeName ? personLabel(target.row.assigneeName) : "未分配"}。只有审核角色账号可以被分配。`}
          </p>
          <div className="rw-assign-field">
            <label>
              审核人账号
              <select value={value} onChange={(event) => onChange(event.target.value)}>
                <option value="">请选择账号</option>
                {candidates.map((item) => (
                  <option key={item.userId} value={item.userId}>
                    {personLabel(item.displayName)}（{ROLE_LABELS[item.role]}）
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="confirm-actions">
            <button type="button" className="confirm-btn" onClick={() => modal.requestClose()}>取消</button>
            <button type="button" className="confirm-btn primary" onClick={onConfirm} disabled={!value}>
              下一步
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

interface ApprovedVersionRow {
  version: number;
  url: string;
  reviewer: string | null;
  at: string | null;
  current: boolean;
}

interface ApprovedVersionsDialogProps {
  target: MyReviewItem;
  onClose: () => void;
  notify: Notify;
}

/** 历史获批成片：只列服务端确认通过医学审核的版本，与当前草稿明确区分。 */
function ApprovedVersionsDialog({ target, onClose, notify }: ApprovedVersionsDialogProps) {
  const [rows, setRows] = useState<ApprovedVersionRow[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await api<{ items: ApprovedVersionRow[] }>(
          `/api/projects/${target.id}/approved-versions`,
        );
        if (!cancelled) setRows(data.items);
      } catch (err) {
        if (!cancelled) setError(errorText(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [target.id]);

  const download = async (row: ApprovedVersionRow): Promise<void> => {
    setBusy(row.version);
    try {
      const link = await api<{ url: string; filename?: string; version: number }>(
        `/api/projects/${target.id}/export/link?version=${row.version}`,
      );
      const anchor = document.createElement("a");
      anchor.href = link.url;
      anchor.download = link.filename || `film-v${row.version}.mp4`;
      anchor.target = "_blank";
      anchor.rel = "noopener";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      notify(`「${target.title}」获批成片 v${row.version} 已开始下载`, "success");
    } catch (err) {
      notify(errorText(err), "error");
    } finally {
      setBusy(0);
    }
  };

  return (
    <Modal title="历史获批成片" onClose={onClose} busy={busy > 0} className="approved-versions-dialog">
      <p className="confirm-body">
        只有通过医学审核的成片会出现在这里；当前草稿未通过审核时不会列为获批版本。
      </p>
      {error ? (
        <p className="confirm-body" role="alert">{error}</p>
      ) : rows === null ? (
        <p className="confirm-body">正在读取获批版本…</p>
      ) : rows.length ? (
        <ul className="approved-version-list">
          {rows.map((row) => (
            <li key={`${row.version}-${row.at ?? ""}`}>
              <div>
                <strong>成片 v{row.version}</strong>
                {row.current ? <span className="approved-version-tag">当前获批</span> : null}
                <p>
                  {personLabel(row.reviewer)} · {row.at ? stamp(row.at) : "时间未记录"}
                </p>
              </div>
              <PanelButton
                icon={busy === row.version ? "refresh" : "download"}
                aria-busy={busy === row.version}
                disabled={busy === row.version}
                onClick={() => { void download(row); }}
              >
                {busy === row.version ? "正在准备…" : `下载 v${row.version}`}
              </PanelButton>
            </li>
          ))}
        </ul>
      ) : (
        <p className="confirm-body">暂无通过医学审核的成片版本。</p>
      )}
      <div className="confirm-actions">
        <button type="button" className="confirm-btn" onClick={onClose} disabled={busy > 0}>
          关闭
        </button>
      </div>
    </Modal>
  );
}

export interface MyReviewPanelProps {
  perform: Perform;
  notify: Notify;
  onOpenProject: (id: string) => void;
  refreshToken?: number;
}

export function MyReviewPanel({ perform, notify, onOpenProject, refreshToken = 0 }: MyReviewPanelProps) {
  const [items, setItems] = useState<MyReviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [busyStage, setBusyStage] = useState<"precheck" | "submit" | "">("");
  const [ignoreGate, setIgnoreGate] = useState<{ item: MyReviewItem; findings: PrecheckFinding[] } | null>(null);
  const [ignoreReason, setIgnoreReason] = useState("");
  const [ignoreError, setIgnoreError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [downloadingId, setDownloadingId] = useState("");
  const [downloadDoneId, setDownloadDoneId] = useState("");
  const [versionsFor, setVersionsFor] = useState<MyReviewItem | null>(null);
  const doneTimer = useRef<number | null>(null);
  const refreshLock = useRef(false);
  const submitLock = useRef(false);
  const downloadLock = useRef(false);
  const requestSeq = useRef(0);

  useEffect(() => () => {
    if (doneTimer.current !== null) window.clearTimeout(doneTimer.current);
  }, []);

  const load = useCallback(async (manual = false): Promise<void> => {
    if (manual) {
      if (refreshLock.current) return;
      refreshLock.current = true;
      setRefreshing(true);
    }
    const seq = ++requestSeq.current;
    try {
      const data = await api<{ items: MyReviewItem[] }>("/api/my/reviews");
      if (seq !== requestSeq.current) return;
      setItems(data.items);
      setLoadError("");
    } catch (error) {
      if (seq === requestSeq.current) setLoadError(errorText(error));
    } finally {
      if (manual) {
        refreshLock.current = false;
        setRefreshing(false);
      }
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  const submit = async (item: MyReviewItem, ignoreReasonText = ""): Promise<void> => {
    if (submitLock.current || busyId) return;
    submitLock.current = true;
    setBusyId(item.id);
    setIgnoreError("");
    try {
      if (!ignoreReasonText.trim()) {
        setBusyStage("precheck");
        const report = await api<PrecheckReport>(
          `/api/projects/${item.id}/compliance-precheck`,
          "POST",
          {},
        );
        const high = report.findings.filter((finding) => finding.level === "high");
        if (high.length > 0) {
          setIgnoreGate({ item, findings: high });
          setIgnoreReason("");
          return;
        }
      }
      setBusyStage("submit");
      const payload = ignoreReasonText.trim() ? { ignoreReason: ignoreReasonText.trim() } : {};
      await perform(
        () => api<Project>(`/api/projects/${item.id}/review/submit`, "POST", payload),
        true,
      );
      notify(`「${getConversationDisplayTitle(item)}」已提交审核`, "success");
      setIgnoreGate(null);
      await load();
    } catch (error) {
      if (ignoreGate || ignoreReasonText.trim()) setIgnoreError(errorText(error));
      else notify(errorText(error), "error");
    } finally {
      submitLock.current = false;
      setBusyId("");
      setBusyStage("");
    }
  };

  const download = async (item: MyReviewItem): Promise<void> => {
    if (downloadLock.current || downloadingId) return;
    downloadLock.current = true;
    setDownloadingId(item.id);
    try {
      const link = await api<{ url: string; filename?: string }>(
        `/api/projects/${item.id}/export/link`,
      );
      const anchor = document.createElement("a");
      anchor.href = link.url;
      anchor.download = link.filename || "film.mp4";
      anchor.target = "_blank";
      anchor.rel = "noopener";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      notify(`「${getConversationDisplayTitle(item)}」获批成片已开始下载`, "success");
      if (doneTimer.current !== null) window.clearTimeout(doneTimer.current);
      setDownloadDoneId(item.id);
      doneTimer.current = window.setTimeout(() => setDownloadDoneId(""), 1800);
    } catch (error) {
      notify(errorText(error), "error");
    } finally {
      downloadLock.current = false;
      setDownloadingId("");
    }
  };

  return (
    <section className="rw-page" aria-label="我的审核结果">
      <div className="page-heading">
        <div>
          <div className="eyebrow">MY REVIEWS</div>
          <h1>我的审核结果</h1>
          <p>汇总自己作品的审核状态；成片与当前内容版本一致时才能提交审核。</p>
        </div>
        <PanelButton
          icon="refresh"
          onClick={() => { void load(true); }}
          disabled={loading || refreshing || Boolean(busyId)}
          aria-busy={refreshing}
        >
          {refreshing ? "刷新中…" : "刷新"}
        </PanelButton>
      </div>
      {loading ? (
        <ContentSkeleton layout="document" count={3} />
      ) : loadError ? (
        <PanelEmpty
          icon="refresh"
          title="审核结果读取失败"
          tone="error"
          action={
            <PanelButton onClick={() => { void load(true); }} disabled={refreshing} aria-busy={refreshing}>
              {refreshing ? "重试中…" : "重试"}
            </PanelButton>
          }
        >
          {loadError}
        </PanelEmpty>
      ) : !items.length ? (
        <PanelEmpty icon="check" title="还没有可提交的作品">
          完成成片合成后，可以在这里提交审核并查看审核意见。
        </PanelEmpty>
      ) : (
        <div className="rw-card-list">
          {items.map((item) => {
            const display = getWorkflowDisplayState({
              contentVersion: item.contentVersion,
              artifact: item.artifact,
              review: item.review,
              status: item.status,
              historyAccessible: true,
            });
            const currentReview = display.currentReview;
            const approved = display.currentApproved;
            const canSubmit = display.canSubmit;
            return (
              <article className="rw-card" key={item.id}>
                <header className="rw-card-head">
                  <div>
                    <h2 className="truncate-text" title={getConversationDisplayTitle(item)}>{getConversationDisplayTitle(item)}</h2>
                    <div className="rw-meta">
                      <span>归属 {item.ownerName ? personLabel(item.ownerName) : "未分配归属"}</span>
                      <span>内容版本 v{item.contentVersion}</span>
                      <span>{item.artifact ? `成片 v${item.artifact.version}` : "尚无成片"}</span>
                      <span>{item.assigneeId ? "已分配审核人" : "审核人待分配"}</span>
                      <span>更新于 {stamp(item.updatedAt)}</span>
                    </div>
                  </div>
                  <StatusBadge status={item.status} />
                </header>
                {currentReview ? (
                  <div className="rw-review-record">
                    <div className="rw-review-head">
                      <strong>审核意见</strong>
                      <StatusBadge
                        status={currentReview.decision}
                        text={DECISION_LABELS[currentReview.decision] || currentReview.decision}
                      />
                    </div>
                    <p>审核人：{personLabel(currentReview.reviewer)} · {stamp(currentReview.at)}</p>
                    <p>{currentReview.note || "无补充意见"}</p>
                    {currentReview.timePoints?.length ? (
                      <p className="rw-timepoints">
                        时间点：
                        {currentReview.timePoints.map((point) => (
                          <code key={point}>{point}</code>
                        ))}
                      </p>
                    ) : null}
                    {currentReview.auto ? (
                      <p className="muted">由自动模式标记，未经人工核对；对外使用前请自行复核。</p>
                    ) : null}
                  </div>
                ) : (
                  <p className="muted rw-hint">
                    {display.description}
                    {display.historyNote ? ` ${display.historyNote}` : ""}
                  </p>
                )}
                <div className="rw-actions">
                  <PanelButton icon="edit" onClick={() => onOpenProject(item.id)}>打开工作流</PanelButton>
                  <PanelButton
                    kind="primary"
                    icon="check"
                    disabled={!canSubmit || Boolean(busyId)}
                    aria-busy={busyId === item.id}
                    title={display.disabledReason.submit}
                    onClick={() => { void submit(item); }}
                  >
                    {busyId === item.id
                      ? busyStage === "precheck"
                        ? "自检中…"
                        : "提交中…"
                      : display.canResubmit
                        ? "重新提交审核"
                        : "提交审核"}
                  </PanelButton>
                  {approved ? (
                    <PanelButton
                      icon={
                        downloadingId === item.id
                          ? "refresh"
                          : downloadDoneId === item.id
                            ? "checkMark"
                            : "download"
                      }
                      aria-busy={downloadingId === item.id}
                      disabled={Boolean(downloadingId) || Boolean(busyId)}
                      onClick={() => { void download(item); }}
                    >
                      {downloadingId === item.id
                        ? "正在准备下载…"
                        : downloadDoneId === item.id
                          ? "已开始下载"
                          : `下载获批成片 v${display.artifactVersion ?? item.contentVersion}`}
                    </PanelButton>
                  ) : null}
                  {currentReview || !approved ? (
                    <PanelButton icon="film" onClick={() => setVersionsFor(item)}>
                      历史获批成片
                    </PanelButton>
                  ) : null}
                </div>
                {!display.canSubmit && display.disabledReason.submit && (
                  <p className="muted rw-hint">{display.disabledReason.submit}</p>
                )}
              </article>
            );
          })}
        </div>
      )}
      {versionsFor ? (
        <ApprovedVersionsDialog
          target={versionsFor}
          notify={notify}
          onClose={() => setVersionsFor(null)}
        />
      ) : null}
      {ignoreGate ? (
        <PrecheckIgnoreDialog
          findings={ignoreGate.findings}
          reason={ignoreReason}
          onReasonChange={setIgnoreReason}
          error={ignoreError}
          busy={busyId === ignoreGate.item.id}
          onCancel={() => {
            if (busyId) return;
            setIgnoreGate(null);
            setIgnoreError("");
          }}
          onConfirm={() => { void submit(ignoreGate.item, ignoreReason.trim()); }}
        />
      ) : null}
    </section>
  );
}

type ReviewView = "queue" | "records";

export interface ReviewWorkspaceProps {
  account: Account;
  perform: Perform;
  notify: Notify;
  onReviewed?: () => void;
}

export function ReviewWorkspace({ account, perform, notify, onReviewed }: ReviewWorkspaceProps) {
  const [taskType, setTaskType] = useState<"film" | "material">("film");
  const [view, setView] = useState<ReviewView>("queue");
  const [queue, setQueue] = useState<ReviewQueueItem[]>([]);
  const [records, setRecords] = useState<ReviewRecordItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<Project | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [detailTick, setDetailTick] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const requestSeq = useRef(0);
  const refreshLock = useRef(false);

  /** 待审列表与审核记录一次拉取；序号保证旧请求返回后不会覆盖最新结果。 */
  const loadAll = useCallback(async (mode: "initial" | "manual" | "silent" = "initial"): Promise<void> => {
    if (mode === "manual") {
      if (refreshLock.current) return;
      refreshLock.current = true;
      setRefreshing(true);
    }
    const seq = ++requestSeq.current;
    if (mode === "initial") setLoading(true);
    try {
      const [queueData, recordsData] = await Promise.all([
        api<{ items: ReviewQueueItem[] }>("/api/reviews/queue"),
        api<{ items: ReviewRecordItem[] }>("/api/reviews/records"),
      ]);
      if (seq !== requestSeq.current) return;
      const nextQueue = queueData.items;
      setQueue(nextQueue);
      setRecords(recordsData.items);
      setLoadError("");
      setSelectedId((current) => (
        current && nextQueue.some((item) => item.id === current)
          ? current
          : nextQueue[0]?.id || ""
      ));
    } catch (error) {
      if (seq === requestSeq.current) setLoadError(errorText(error));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
      if (mode === "manual") {
        refreshLock.current = false;
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadAll("initial");
  }, [loadAll]);

  useEffect(() => {
    setDetail(null);
    setDetailError("");
    if (!selectedId) return undefined;
    let cancelled = false;
    setDetailLoading(true);
    api<Project>(`/api/projects/${selectedId}`)
      .then((value) => {
        if (!cancelled) setDetail(value);
      })
      .catch((error) => {
        if (!cancelled) {
          setDetail(null);
          setDetailError(errorText(error));
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, detailTick]);

  const openProject = (id: string): void => {
    setView("queue");
    setSelectedId(id);
  };

  /** 审核完成：立即清掉已完成的审核任务，再刷新列表并自动选中下一条有效任务。 */
  const handleReviewed = (): void => {
    setSelectedId("");
    setDetail(null);
    setDetailError("");
    void loadAll("silent").catch((error) => {
      notify(errorText(error), "error");
    });
    onReviewed?.();
  };

  return (
    <section className="rw-page" aria-label={taskType === "film" ? "成片审核" : "资料复核"}>
      <div className="page-heading">
        <div>
          <div className="eyebrow">MEDICAL REVIEW</div>
          <h1>{taskType === "film" ? "成片审核" : "资料复核"}</h1>
          <p>
            {taskType === "film"
              ? "通过需四项检查全部确认；退回必须写明原因。审核人由系统自动记录。"
              : "资料复核仅处理需要人工确认的资料及具体风险；资料预审通过不代表成片医学审核通过，最终成片仍需按原流程完成成片审核。"}
          </p>
        </div>
        {taskType === "film" ? (
          <PanelButton
            icon="refresh"
            onClick={() => { void loadAll("manual"); setDetailTick((value) => value + 1); }}
            disabled={loading || refreshing}
            aria-busy={refreshing}
          >
            {refreshing ? "刷新中…" : "刷新"}
          </PanelButton>
        ) : null}
      </div>
      <div className="mcr-type-switch" role="tablist" aria-label="审核任务类型">
        <button
          type="button"
          role="tab"
          aria-selected={taskType === "film"}
          className={taskType === "film" ? "active" : ""}
          onClick={() => setTaskType("film")}
        >
          成片审核
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={taskType === "material"}
          className={taskType === "material" ? "active" : ""}
          onClick={() => setTaskType("material")}
        >
          资料复核
        </button>
      </div>
      {taskType === "material" ? (
        <MaterialReviewWorkspace notify={notify} onReviewed={onReviewed} />
      ) : (
        <>
      <div className="subtabs rw-tabs" role="tablist" aria-label="审核视图">
        <button
          type="button"
          role="tab"
          aria-selected={view === "queue"}
          className={view === "queue" ? "active" : ""}
          onClick={() => setView("queue")}
        >
          待审核<span>{queue.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "records"}
          className={view === "records" ? "active" : ""}
          onClick={() => setView("records")}
        >
          审核记录<span>{records.length}</span>
        </button>
      </div>
      {loading ? (
        <ContentSkeleton layout="document" count={3} />
      ) : loadError ? (
        <PanelEmpty
          icon="refresh"
          title="审核数据读取失败"
          tone="error"
          action={
            <PanelButton
              onClick={() => { void loadAll("manual"); }}
              disabled={refreshing}
              aria-busy={refreshing}
            >
              {refreshing ? "重试中…" : "重试"}
            </PanelButton>
          }
        >
          {loadError}
        </PanelEmpty>
      ) : view === "records" ? (
        !records.length ? (
          <PanelEmpty icon="clock" title="还没有审核记录">
            提交审核决定后，记录会显示在这里。
          </PanelEmpty>
        ) : (
          <ul className="rw-record-list">
            {records.map((record) => (
              <li key={record.id}>
                <div className="rw-record-main">
                  <div className="rw-record-head">
                    <strong className="truncate-text" title={record.projectTitle}>{record.projectTitle}</strong>
                    <StatusBadge
                      status={record.decision}
                      text={DECISION_LABELS[record.decision] || record.decision}
                    />
                  </div>
                  <p className="muted">
                    作品归属：{record.ownerName ? personLabel(record.ownerName) : "未分配归属"} · 审核人：{personLabel(record.reviewer)} · v{record.version} · 第 {record.round} 轮 · {stampExact(record.at)}
                  </p>
                  <p>{record.note || "无补充意见"}</p>
                  {record.timePoints.length ? (
                    <p className="rw-timepoints">
                      时间点：
                      {record.timePoints.map((point) => <code key={point}>{point}</code>)}
                    </p>
                  ) : null}
                  {record.returnedAnnotationIds?.length || record.verifiedAnnotationCount ? (
                    <p className="rw-record-annotations">
                      {record.returnedAnnotationIds?.length ? (
                        <span className="is-return">退回清单：{record.returnedAnnotationIds.length} 条批注</span>
                      ) : null}
                      {record.verifiedAnnotationCount ? (
                        <span className="is-verified">已验收：{record.verifiedAnnotationCount} 条批注</span>
                      ) : null}
                    </p>
                  ) : null}
                </div>
                <PanelButton icon="chevron" onClick={() => openProject(record.projectId)}>
                  查看项目
                </PanelButton>
              </li>
            ))}
          </ul>
        )
      ) : !queue.length && !selectedId ? (
        <PanelEmpty
          icon="check"
          title="暂无待审核作品"
          action={
            <PanelButton
              icon="refresh"
              onClick={() => { void loadAll("manual"); }}
              disabled={refreshing}
              aria-busy={refreshing}
            >
              {refreshing ? "刷新中…" : "刷新"}
            </PanelButton>
          }
        >
          当前分配给你的审核任务已全部处理完成。
        </PanelEmpty>
      ) : (
        <div className="rw-split">
          <aside className="rw-queue" aria-label="待审核队列">
            <h2>待审核 {queue.length}</h2>
            {queue.length ? (
            <div className="rw-queue-list">
                {queue.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    className={`rw-queue-item ${selectedId === item.id ? "active" : ""}`}
                    aria-current={selectedId === item.id ? "true" : undefined}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <span className="rw-queue-title truncate-text" title={getConversationDisplayTitle(item)}>{getConversationDisplayTitle(item)}</span>
                    <span className="rw-queue-meta">
                      成片 v{item.artifact?.version ?? "—"} · 内容 v{item.contentVersion} · 归属 {item.ownerName ? personLabel(item.ownerName) : "未分配归属"}
                      {item.pendingAnnotationCount
                        ? ` · ${item.pendingAnnotationCount} 条批注待处理/验收`
                        : ""}
                    </span>
                    <span className="rw-queue-foot">
                      <StatusBadge status={item.status} />
                      <em>{stamp(item.updatedAt)}</em>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="muted rw-queue-empty">当前没有分配给你的待审成片。</p>
            )}
          </aside>
          <div className="rw-detail">
            {!selectedId ? (
              <PanelEmpty icon="film" title="选择一条成片开始审核">
                左侧队列列出分配给你的待审成片。
              </PanelEmpty>
            ) : detailError ? (
              <PanelEmpty
                icon="refresh"
                title="成片详情读取失败"
                tone="error"
                action={<PanelButton onClick={() => setDetailTick((value) => value + 1)}>重试</PanelButton>}
              >
                {detailError}
              </PanelEmpty>
            ) : detailLoading && !detail ? (
              <ContentSkeleton layout="document" count={2} />
            ) : detail ? (
              <ReviewDetail
                detail={detail}
                account={account}
                perform={perform}
                notify={notify}
                onReviewed={handleReviewed}
                onUpdated={(updated) => setDetail(updated)}
                onReload={() => setDetailTick((value) => value + 1)}
                canDecide={queue.some((item) => item.id === selectedId)}
              />
            ) : null}
          </div>
        </div>
      )}
        </>
      )}
    </section>
  );
}

type AdminSection =
  | "report"
  | "accounts"
  | "assign"
  | "integrations"
  | "source"
  | "usage"
  | "rules"
  | "reviewers"
  | "knowledge-bases";

const ADMIN_SECTIONS: Array<[AdminSection, string, string, string]> = [
  ["report", "chart", "报告概览", "系统访问数据与每日趋势"],
  ["accounts", "check", "账号与角色管理", "角色变更与停用账号"],
  ["assign", "film", "审核任务分配", "把成片分配给审核人"],
  ["integrations", "link", "外部系统集成", "GEO 监测系统连接与产品映射"],
  ["source", "file", "资料来源管理", "可信来源机构、来源类型与核验规则"],
  ["usage", "sliders", "资料使用范围管理", "分类、授权部门、允许渠道与模型权限"],
  ["rules", "check", "合规审核规则", "风险规则、等级、生效状态与规则版本"],
  ["reviewers", "users", "资料审核人员分配", "复用审核角色配置资料复核人员"],
  ["knowledge-bases", "file", "产品知识库", "导入预提取 JSON 知识库并管理系统预置知识库"],
];

export interface AdminPanelProps {
  notify: Notify;
}

export function AdminPanel({ notify }: AdminPanelProps) {
  const [section, setSection] = useState<AdminSection>("report");
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [accessReport, setAccessReport] = useState<AccessReport | null>(null);
  const [accounts, setAccounts] = useState<AdminAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const refreshLock = useRef(false);
  const confirmLock = useRef(false);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [assign, setAssign] = useState<AssignTarget | null>(null);
  const [assignValue, setAssignValue] = useState("");
  const [addMembersOpen, setAddMembersOpen] = useState(false);

  const loadOverview = useCallback(async (): Promise<void> => {
    const data = await api<AdminOverview>("/api/admin/overview");
    setOverview(data);
  }, []);

  const loadAccounts = useCallback(async (): Promise<void> => {
    const data = await api<{ items: AdminAccount[] }>("/api/admin/accounts");
    setAccounts(data.items);
  }, []);

  const loadAccessReport = useCallback(async (): Promise<void> => {
    const data = await api<AccessReport>("/api/admin/access-report?days=30");
    setAccessReport(data);
  }, []);

  const loadAll = useCallback(async (manual = false): Promise<void> => {
    if (manual) {
      if (refreshLock.current) return;
      refreshLock.current = true;
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    try {
      await Promise.all([loadOverview(), loadAccounts(), loadAccessReport()]);
      setLoadError("");
    } catch (error) {
      setLoadError(errorText(error));
    } finally {
      if (manual) {
        refreshLock.current = false;
        setRefreshing(false);
      } else {
        setLoading(false);
      }
    }
  }, [loadOverview, loadAccounts, loadAccessReport]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const accountName = (userId: string | null): string => {
    if (!userId) return "未分配";
    const matched = accounts.find((item) => item.userId === userId);
    return matched ? personLabel(matched.displayName) : "系统示例";
  };

  const runConfirm = async (): Promise<void> => {
    if (!confirm || busy || confirmLock.current) return;
    confirmLock.current = true;
    setBusy(true);
    try {
      await confirm.run();
      setConfirm(null);
    } catch (error) {
      notify(errorText(error), "error");
      setConfirm(null);
    } finally {
      confirmLock.current = false;
      setBusy(false);
    }
  };

  const openAssign = (row: AdminProjectRow): void => {
    setAssign({ row });
    setAssignValue(row.assigneeId || "");
  };

  const submitAssign = (): void => {
    if (!assign || !assignValue) return;
    const { row } = assign;
    const target = assignValue;
    setAssign(null);
    setConfirm({
      title: "确认分配审核人？",
      body: `把「${row.title}」分配给 ${accountName(target)} 审核。该账号会看到这条成片。`,
      confirmLabel: "确认执行",
      run: async () => {
        await api("/api/admin/review-assign", "POST", {
          projectId: row.id,
          assigneeUserId: target,
        });
        await Promise.all([loadOverview(), loadAccounts()]);
        notify("审核人已分配", "success");
      },
    });
  };

  const askRole = (row: AdminAccount, role: AccountRole): void => {
    if (role === row.role) return;
    setConfirm({
      title: "确认修改账号角色？",
      body: `把 ${row.displayName} 的角色从「${ROLE_LABELS[row.role]}」改为「${ROLE_LABELS[role]}」，变更立即生效。`,
      confirmLabel: "确认修改",
      run: async () => {
        await api(`/api/admin/accounts/${row.userId}`, "PATCH", { role });
        await Promise.all([loadAccounts(), loadOverview()]);
        notify("账号角色已更新", "success");
      },
    });
  };

  const askStatus = (row: AdminAccount): void => {
    const next = row.status === "disabled" ? "active" : "disabled";
    setConfirm({
      title: next === "disabled" ? "确认停用该账号？" : "确认启用该账号？",
      body: next === "disabled"
        ? `停用后 ${row.displayName} 将立即失去患教工坊的访问权限，已登录会话下次请求即被拒绝。`
        : `启用后 ${row.displayName} 可以重新访问患教工坊，角色保持不变。`,
      confirmLabel: next === "disabled" ? "确认停用" : "确认启用",
      danger: next === "disabled",
      run: async () => {
        await api(`/api/admin/accounts/${row.userId}`, "PATCH", { status: next });
        await loadAccounts();
        notify(next === "disabled" ? "账号已停用" : "账号已启用", "success");
      },
    });
  };

  const askRemove = (row: AdminAccount): void => {
    setConfirm({
      title: "确认移除该账号的角色？",
      body:
        row.role === "developer"
          ? "开发者角色不能在这里移除。"
          : `移除后 ${row.displayName} 回到访问者状态（只能聊天），下次访问会自动重新登记；已创建的项目与资源继续保留，可在「全局项目与任务」重新分配归属。`,
      confirmLabel: "确认移除",
      danger: true,
      run: async () => {
        await api(`/api/admin/accounts/${row.userId}`, "DELETE");
        await Promise.all([loadAccounts(), loadOverview()]);
        notify("账号角色已移除", "success");
      },
    });
  };

  const submitMembers = async (
    userIds: string[],
    role: AccountRole,
  ): Promise<AddMembersResult> => {
    const result = await api<AddMembersResult>("/api/admin/accounts", "POST", {
      userIds,
      role,
    });
    await Promise.all([loadAccounts(), loadOverview()]);
    setAddMembersOpen(false);
    notify(
      result.skipped > 0
        ? `已加入 ${result.added} 名成员，${result.skipped} 名已在系统中`
        : `已加入 ${result.added} 名成员`,
      "success",
    );
    return result;
  };

  const reviewProjects = (overview?.projects ?? []).filter((row) => row.chatMode === "side");

  return (
    <section className="rw-page adm-page" aria-label="开发管理">
      <div className="page-heading">
        <div>
          <div className="eyebrow">DEVELOPER</div>
          <h1>开发管理</h1>
          <p>系统访问概览、账号角色、审核分配与外部系统集成都在这里。</p>
        </div>
        <PanelButton
          icon="refresh"
          onClick={() => { void loadAll(true); }}
          disabled={loading || refreshing || busy}
          aria-busy={refreshing}
        >
          {refreshing ? "刷新中…" : "刷新"}
        </PanelButton>
      </div>
      {loading ? (
        <ContentSkeleton layout="document" count={3} />
      ) : loadError ? (
        <PanelEmpty
          icon="refresh"
          title="开发数据读取失败"
          tone="error"
          action={
            <PanelButton
              onClick={() => { void loadAll(true); }}
              disabled={refreshing}
              aria-busy={refreshing}
            >
              {refreshing ? "重试中…" : "重试"}
            </PanelButton>
          }
        >
          {loadError}
        </PanelEmpty>
      ) : (
        <div className="adm-layout">
          <nav className="adm-nav" aria-label="开发管理分区">
            {ADMIN_SECTIONS.map(([key, icon, title, desc]) => (
              <button
                type="button"
                key={key}
                className={section === key ? "active" : ""}
                aria-current={section === key ? "page" : undefined}
                onClick={() => setSection(key)}
              >
                <Icon name={icon} size={18} />
                <span>
                  {title}
                  <em>{desc}</em>
                </span>
              </button>
            ))}
          </nav>
          <div className="adm-content">
            {section === "report" ? (
              accessReport ? (
                <AccessReportPanel report={accessReport} />
              ) : (
                <section className="panel">
                  <p className="muted">暂无访问报告数据。</p>
                </section>
              )
            ) : section === "accounts" ? (
              <section className="panel">
                <div className="panel-head">
                  <h2>账号与角色（{accounts.length}）</h2>
                  <PanelButton kind="small" icon="plus" onClick={() => setAddMembersOpen(true)}>
                    从组织架构添加
                  </PanelButton>
                </div>
                <p className="muted">
                  访问过应用的账号都会自动登记在这里；访问者只能聊天，不能生成图片或视频。移除角色后该账号回到访问者，再次访问会重新登记。
                </p>
                {!accounts.length ? (
                  <p className="muted">还没有账号记录。</p>
                ) : (
                  <div className="table-wrap">
                    <table className="project-table">
                      <thead>
                        <tr>
                          <th>账号</th>
                          <th>角色</th>
                          <th>最近访问</th>
                          <th>状态</th>
                          <th>标识</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {accounts.map((row) => (
                          <tr key={row.userId}>
                            <td>
                              <strong title={personLabel(row.displayName)}>{personLabel(row.displayName)}</strong>
                            </td>
                            <td>
                              <label className="adm-select">
                                <span className="sr-only">修改 {row.displayName} 的角色</span>
                                <select
                                  value={row.role}
                                  disabled={row.role === "developer"}
                                  onChange={(event) => {
                                    const next = event.target.value;
                                    askRole(
                                      row,
                                      next === "reviewer"
                                        ? "reviewer"
                                        : next === "visitor"
                                          ? "visitor"
                                          : "user",
                                    );
                                  }}
                                >
                                  <option value="visitor">访问者（仅聊天）</option>
                                  <option value="user">用户</option>
                                  <option value="reviewer">审核</option>
                                  {row.role === "developer" && (
                                    <option value="developer">开发者</option>
                                  )}
                                </select>
                              </label>
                            </td>
                            <td className="muted">{stamp(row.lastSeenAt ?? undefined)}</td>
                            <td>
                              <span className={`adm-chip ${row.status}`}>
                                {row.status === "disabled" ? "已停用" : "正常"}
                              </span>
                            </td>
                            <td className="muted" title={row.userId}>{row.userId}</td>
                            <td>
                              <div className="adm-row-actions">
                                <PanelButton kind="small" onClick={() => askStatus(row)}>
                                  {row.status === "disabled" ? "启用" : "停用"}
                                </PanelButton>
                                <PanelButton
                                  kind="small"
                                  onClick={() => askRemove(row)}
                                  disabled={row.role === "developer"}
                                >
                                  移除角色
                                </PanelButton>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {addMembersOpen && (
                  <AddMembersDialog
                    onClose={() => setAddMembersOpen(false)}
                    onSubmit={submitMembers}
                  />
                )}
              </section>
            ) : section === "assign" ? (
              <section className="panel">
                <div className="panel-head">
                  <h2>审核任务分配（{reviewProjects.length}）</h2>
                  <span>只有工作流产出的成片需要审核，审核角色只能看到分配给自己的</span>
                </div>
                {!reviewProjects.length ? (
                  <p className="muted">还没有可分配的工作流项目。</p>
                ) : (
                  <ul className="adm-assign-list">
                    {reviewProjects.map((row) => (
                      <li key={row.id}>
                        <div>
                          <strong>{row.title}</strong>
                          <p className="muted">
                            归属 {row.ownerName ? personLabel(row.ownerName) : "未分配"} · 审核 {row.assigneeName ? personLabel(row.assigneeName) : "未分配"}
                            {" · "}内容 v{row.contentVersion}
                            {row.hasArtifact ? ` · 成片 v${row.contentVersion}` : " · 尚无成片"}
                          </p>
                        </div>
                        <div className="adm-row-actions">
                          <StatusBadge status={row.status} />
                          <PanelButton kind="small" icon="check" onClick={() => openAssign(row)}>
                            分配审核人
                          </PanelButton>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ) : section === "integrations" ? (
              <GeoIntegrationPanel notify={notify} />
            ) : section === "source" ? (
              <SourceGovernancePanel notify={notify} />
            ) : section === "usage" ? (
              <MaterialUsagePolicyPanel notify={notify} />
            ) : section === "rules" ? (
              <ComplianceRulesPanel notify={notify} />
            ) : section === "reviewers" ? (
              <MaterialReviewersPanel notify={notify} />
            ) : (
              <KnowledgeBaseAdminPanel notify={notify} />
            )}
          </div>
        </div>
      )}
      {assign ? (
        <AssignDialog
          target={assign}
          accounts={accounts}
          value={assignValue}
          initialValue={assign.row.assigneeId || ""}
          onChange={setAssignValue}
          onCancel={() => setAssign(null)}
          onConfirm={submitAssign}
        />
      ) : null}
      {confirm ? (
        <ConfirmDialog
          state={confirm}
          busy={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => { void runConfirm(); }}
        />
      ) : null}
    </section>
  );
}
