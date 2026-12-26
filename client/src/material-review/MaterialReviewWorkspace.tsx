import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  MATERIAL_ISSUE_CATEGORY_LABELS,
  MATERIAL_ISSUE_SEVERITY_LABELS,
  MATERIAL_REVIEW_DECISIONS,
  MATERIAL_REVIEW_DECISION_LABELS,
  MATERIAL_REVIEW_SCOPES,
  MATERIAL_REVIEW_SCOPE_LABELS,
  MATERIAL_SOURCE_VERIFICATION_LABELS,
  MATERIAL_USAGE_PERMISSION_LABELS,
  type MaterialComplianceEvidence,
  type MaterialReviewDecision,
  type MaterialReviewIssueSnapshot,
  type MaterialReviewMaterialSnapshot,
  type MaterialReviewScope,
} from "@shared/material-compliance";
import { isReferenceSourceType } from "@shared/reference-governance";
import type { PreparationReference } from "@shared/preparation";
import { ContentSkeleton } from "@/motion";
import { Icon } from "@/icons";
import type { Notify } from "@/types/workshop";
import { EvidenceTraceList } from "@/preparation/EvidenceTrace";
import {
  PanelButton,
  PanelEmpty,
  api,
  errorText,
  personLabel,
  stamp,
  stampExact,
} from "@/pages/Home/panel-ui";

interface MaterialReviewQueueItem {
  taskId: string;
  taskType: "material";
  projectId: string;
  projectTitle: string;
  displayTitle: string;
  ownerId: string | null;
  ownerName: string | null;
  issueId: string;
  materialId?: string;
  materialTitle: string;
  materialVersion: string;
  issue: MaterialReviewIssueSnapshot;
  materialSnapshot?: MaterialReviewMaterialSnapshot;
  evidence: MaterialComplianceEvidence[];
  status: string;
  requestedBy: string;
  requestedByName: string;
  requestedAt: string;
  assigneeId: string | null;
  assigneeName: string | null;
  authorizationLocked: boolean;
}

interface MaterialReviewRecordItem {
  taskId: string;
  projectId: string;
  projectTitle: string;
  displayTitle: string;
  ownerName: string | null;
  materialTitle: string;
  materialVersion: string;
  issue: MaterialReviewIssueSnapshot;
  decision: MaterialReviewDecision;
  decisionLabel: string;
  scopeLabel?: string;
  note: string;
  requestedByName: string;
  requestedAt: string;
  decidedByName: string;
  decidedAt: string;
  assigneeName: string | null;
  authorizationLocked: boolean;
}

interface MaterialReviewWorkspaceProps {
  notify: Notify;
  onReviewed?: () => void;
}

type MaterialReviewView = "queue" | "records";

function highlightText(content: string, snippet: string): ReactNode {
  if (!content) return null;
  const text = snippet || "";
  const index = text ? content.indexOf(text) : -1;
  if (index < 0) return content;
  return (
    <>
      {content.slice(0, index)}
      <mark className="mc-source-mark">{content.slice(index, index + text.length)}</mark>
      {content.slice(index + text.length)}
    </>
  );
}

function toEvidenceReference(
  item: MaterialReviewQueueItem,
): PreparationReference | null {
  const snapshot = item.materialSnapshot;
  if (!snapshot?.content) return null;
  return {
    id: item.materialId || `material-${item.taskId}`,
    kind: "public",
    title: snapshot.title,
    sourceType: isReferenceSourceType(snapshot.sourceType) ? snapshot.sourceType : "OTHER",
    ...(snapshot.publisher ? { publisher: snapshot.publisher } : {}),
    ...(snapshot.url ? { url: snapshot.url } : {}),
    ...(snapshot.content ? { content: snapshot.content } : {}),
    included: true,
    addedAt: item.requestedAt,
    precheck: { status: "pending", sourceChecks: [], findings: [], summary: "" },
    sourceVerification: {
      status:
        snapshot.sourceVerification === "VERIFIED"
          ? "verified"
          : snapshot.sourceVerification === "FAILED"
            ? "failed"
            : snapshot.sourceVerification === "UNVERIFIED"
              ? "unverified"
              : "pending",
    },
  };
}

export function MaterialReviewWorkspace({
  notify,
  onReviewed,
}: MaterialReviewWorkspaceProps) {
  const [view, setView] = useState<MaterialReviewView>("queue");
  const [queue, setQueue] = useState<MaterialReviewQueueItem[]>([]);
  const [records, setRecords] = useState<MaterialReviewRecordItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [decision, setDecision] = useState<MaterialReviewDecision>("approve");
  const [scope, setScope] = useState<MaterialReviewScope>("patient_education");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const requestSeq = useRef(0);
  const refreshLock = useRef(false);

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
        api<{ items: MaterialReviewQueueItem[] }>("/api/material-reviews/queue"),
        api<{ items: MaterialReviewRecordItem[] }>("/api/material-reviews/records"),
      ]);
      if (seq !== requestSeq.current) return;
      const nextQueue = queueData.items;
      setQueue(nextQueue);
      setRecords(recordsData.items);
      setLoadError("");
      setSelectedId((current) =>
        current && nextQueue.some((item) => item.taskId === current)
          ? current
          : nextQueue[0]?.taskId || "",
      );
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

  const detail = queue.find((item) => item.taskId === selectedId) || null;
  const evidenceReference = detail ? toEvidenceReference(detail) : null;

  useEffect(() => {
    setFormError("");
    setNote("");
    if (!detail) return;
    setDecision(detail.authorizationLocked || detail.issue.authorizationLocked ? "return" : "approve");
    setScope("patient_education");
  }, [selectedId, detail?.authorizationLocked, detail?.issue.authorizationLocked]);

  const decide = async (): Promise<void> => {
    if (!detail || submitting) return;
    const trimmed = note.trim();
    if (trimmed.length < 2) {
      setFormError("请填写复核意见（至少 2 个字）。");
      return;
    }
    if (decision === "approve" && detail.authorizationLocked) {
      setFormError("授权限制不能通过普通医学复核绕过，请退回补充或标记禁止使用。");
      return;
    }
    setSubmitting(true);
    setFormError("");
    try {
      await api<{ ok: boolean }>(
        `/api/material-reviews/${detail.projectId}/tasks/${detail.taskId}/decide`,
        "POST",
        {
          decision,
          ...(decision === "approve" ? { scope } : {}),
          note: trimmed,
        },
      );
      notify(`资料复核已完成：${MATERIAL_REVIEW_DECISION_LABELS[decision]}`, "success");
      setSelectedId("");
      await loadAll("silent");
      onReviewed?.();
    } catch (error) {
      setFormError(errorText(error));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <ContentSkeleton layout="document" count={3} />;
  if (loadError) {
    return (
      <PanelEmpty
        icon="refresh"
        title="资料复核数据读取失败"
        tone="error"
        action={
          <PanelButton onClick={() => { void loadAll("manual"); }} disabled={refreshing} aria-busy={refreshing}>
            {refreshing ? "重试中…" : "重试"}
          </PanelButton>
        }
      >
        {loadError}
      </PanelEmpty>
    );
  }

  return (
    <div className="mcr-wrap">
      <div className="mcr-tabs" role="tablist" aria-label="资料复核视图">
        <button
          type="button"
          role="tab"
          aria-selected={view === "queue"}
          className={view === "queue" ? "active" : ""}
          onClick={() => setView("queue")}
        >
          待复核资料<span>{queue.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "records"}
          className={view === "records" ? "active" : ""}
          onClick={() => setView("records")}
        >
          复核记录<span>{records.length}</span>
        </button>
        <PanelButton
          icon="refresh"
          onClick={() => { void loadAll("manual"); }}
          disabled={refreshing}
          aria-busy={refreshing}
        >
          {refreshing ? "刷新中…" : "刷新"}
        </PanelButton>
      </div>

      {view === "records" ? (
        records.length ? (
          <ul className="mcr-record-list">
            {records.map((record) => (
              <li key={`${record.projectId}:${record.taskId}`}>
                <div className="mcr-record-head">
                  <strong className="truncate-text" title={record.displayTitle}>{record.displayTitle}</strong>
                  <span className={`mcr-decision is-${record.decision}`}>
                    {record.decisionLabel}
                  </span>
                </div>
                <p className="mcr-record-meta">
                  任务类型：资料复核 · 关联任务 {record.taskId} · {record.materialTitle} v{record.materialVersion}
                </p>
                <p className="mcr-record-meta">
                  复核人：{personLabel(record.decidedByName)} · 复核时间：{stampExact(record.decidedAt)}
                  {record.scopeLabel ? ` · 适用范围：${record.scopeLabel}` : ""}
                </p>
                <p className="mcr-record-note">复核意见：{record.note}</p>
                <p className="mcr-record-meta">
                  申请人：{personLabel(record.requestedByName)} · 申请时间：{stamp(record.requestedAt)}
                  {record.authorizationLocked ? " · 授权限制类风险" : ""}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <PanelEmpty icon="clock" title="还没有资料复核记录">
            审核人员提交资料复核决定后，记录会显示在这里。
          </PanelEmpty>
        )
      ) : !queue.length ? (
        <PanelEmpty icon="check" title="暂无待复核资料">
          当前没有分配给你的资料复核任务。
        </PanelEmpty>
      ) : (
        <div className="rw-split mcr-split">
          <aside className="rw-queue" aria-label="待复核资料队列">
            <h2>待复核 {queue.length}</h2>
            <div className="rw-queue-list">
              {queue.map((item) => (
                <button
                  type="button"
                  key={item.taskId}
                  className={`rw-queue-item mcr-queue-item${selectedId === item.taskId ? " active" : ""}`}
                  aria-current={selectedId === item.taskId ? "true" : undefined}
                  onClick={() => setSelectedId(item.taskId)}
                >
                  <span className="mcr-type-tag">资料复核</span>
                  <span className="rw-queue-title truncate-text" title={item.displayTitle}>
                    {item.displayTitle}
                  </span>
                  <span className="rw-queue-meta">
                    {item.materialTitle} · v{item.materialVersion} · {MATERIAL_ISSUE_SEVERITY_LABELS[item.issue.severity]}
                  </span>
                  <span className="rw-queue-foot">
                    <em>{stamp(item.requestedAt)}</em>
                    {item.authorizationLocked ? <span className="mcr-lock-tag">授权限制</span> : null}
                  </span>
                </button>
              ))}
            </div>
          </aside>

          <div className="rw-detail mcr-detail">
            {!detail ? (
              <PanelEmpty icon="file" title="选择一条资料复核任务">
                左侧队列列出需要人工确认的资料及具体风险。
              </PanelEmpty>
            ) : (
              <div className="mcr-detail-inner">
                <header className="mcr-detail-head">
                  <div>
                    <span className="mcr-type-tag">资料复核</span>
                    <h2>{detail.materialTitle}</h2>
                    <p>
                      项目：{detail.displayTitle} · 资料版本 v{detail.materialVersion} · 关联任务 {detail.taskId}
                    </p>
                    <p>
                      申请人：{personLabel(detail.requestedByName)} · {stampExact(detail.requestedAt)}
                      {detail.assigneeName ? ` · 复核人：${personLabel(detail.assigneeName)}` : " · 待分配复核人"}
                    </p>
                  </div>
                </header>

                <section className="mcr-section">
                  <h3>具体风险（AI 预审意见）</h3>
                  <div className="mcr-issue-head">
                    <span className={`mc-severity tone-${detail.issue.severity === "BLOCKING" ? "danger" : "warn"}`}>
                      <Icon name="alert" size={12} />
                      {MATERIAL_ISSUE_SEVERITY_LABELS[detail.issue.severity]}
                    </span>
                    <span className="mc-tag">{MATERIAL_ISSUE_CATEGORY_LABELS[detail.issue.category]}</span>
                    {detail.authorizationLocked ? <span className="mcr-lock-tag">授权限制不可绕过</span> : null}
                  </div>
                  {detail.issue.originalText ? (
                    <blockquote className="mcr-quote">{detail.issue.originalText}</blockquote>
                  ) : null}
                  <p>{detail.issue.reason}</p>
                  {detail.issue.suggestion ? <p className="mcr-hint">建议：{detail.issue.suggestion}</p> : null}
                  {detail.issue.suggestedText !== undefined ? (
                    <p className="mcr-hint">AI 建议替换文字：{detail.issue.suggestedText || "（删除该片段）"}</p>
                  ) : null}
                </section>

                <section className="mcr-section">
                  <h3>原始资料</h3>
                  {detail.materialSnapshot ? (
                    <>
                      <dl className="mc-evidence-fields">
                        <div><dt>原文标题</dt><dd>{detail.materialSnapshot.title}</dd></div>
                        <div><dt>资料来源类型</dt><dd>{detail.materialSnapshot.sourceType || "未标注"}</dd></div>
                        <div><dt>发布机构</dt><dd>{detail.materialSnapshot.publisher || "未提供"}</dd></div>
                        <div><dt>文章 URL</dt><dd>{detail.materialSnapshot.url || "未提供"}</dd></div>
                        <div><dt>所属资料版本</dt><dd>v{detail.materialSnapshot.version || detail.materialVersion}</dd></div>
                        <div><dt>来源核验状态</dt><dd>{MATERIAL_SOURCE_VERIFICATION_LABELS[detail.materialSnapshot.sourceVerification]}</dd></div>
                        <div><dt>使用权限状态</dt><dd>{MATERIAL_USAGE_PERMISSION_LABELS[detail.materialSnapshot.usagePermission]}</dd></div>
                      </dl>
                      {detail.materialSnapshot.content ? (
                        <pre className="mc-source-content mcr-source-content">
                          {highlightText(detail.materialSnapshot.content, detail.issue.originalText || "")}
                        </pre>
                      ) : (
                        <p className="mcr-hint">原始资料未保存正文快照，请查看证据定位中的原文摘录。</p>
                      )}
                    </>
                  ) : (
                    <p className="mcr-hint">该风险对应核心信息点或项目整体，无关联资料原文。</p>
                  )}
                </section>

                <section className="mcr-section">
                  <h3>证据定位</h3>
                  {detail.evidence.length ? (
                    <EvidenceTraceList
                      evidence={detail.evidence}
                      references={evidenceReference ? [evidenceReference] : []}
                      coreMessagePoints={[]}
                    />
                  ) : (
                    <p className="mcr-hint">该任务未关联证据摘录。</p>
                  )}
                </section>

                <section className="mcr-section mcr-decision-box">
                  <h3>复核决定</h3>
                  <div className="mcr-decision-tiles" role="group" aria-label="复核决定类型">
                    {MATERIAL_REVIEW_DECISIONS.map((item: MaterialReviewDecision) => {
                      const disabled = item === "approve" && detail.authorizationLocked;
                      return (
                        <button
                          key={item}
                          type="button"
                          className={`mcr-decision-tile is-${item}${decision === item ? " is-active" : ""}`}
                          aria-pressed={decision === item}
                          disabled={disabled || submitting}
                          title={disabled ? "授权限制不能通过普通医学复核绕过" : undefined}
                          onClick={() => setDecision(item)}
                        >
                          {MATERIAL_REVIEW_DECISION_LABELS[item]}
                        </button>
                      );
                    })}
                  </div>
                  {decision === "approve" ? (
                    <div className="mcr-scope-row">
                      <span>确认可用范围</span>
                      <div className="mcr-scope-options" role="group" aria-label="适用范围">
                        {MATERIAL_REVIEW_SCOPES.map((item: MaterialReviewScope) => (
                          <button
                            key={item}
                            type="button"
                            className={`mcr-scope-pill${scope === item ? " is-active" : ""}`}
                            aria-pressed={scope === item}
                            disabled={submitting}
                            onClick={() => setScope(item)}
                          >
                            {MATERIAL_REVIEW_SCOPE_LABELS[item]}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  {detail.authorizationLocked ? (
                    <p className="mcr-warning" role="note">
                      重要授权限制不能通过普通医学复核权限绕过，只能退回补充或标记禁止使用。
                    </p>
                  ) : null}
                  <label className="mc-manual-field">
                    <span>复核意见（必填）</span>
                    <textarea
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      rows={3}
                      maxLength={1000}
                      placeholder="填写复核意见、确认依据或退回补充要求"
                      disabled={submitting}
                    />
                  </label>
                  {formError ? <p className="mc-error" role="alert">{formError}</p> : null}
                  <div className="mcr-decision-actions">
                    <button
                      type="button"
                      className="mc-btn"
                      disabled={submitting}
                      aria-busy={submitting}
                      onClick={() => void decide()}
                    >
                      {submitting ? "提交中…" : `提交复核决定：${MATERIAL_REVIEW_DECISION_LABELS[decision]}`}
                    </button>
                  </div>
                </section>

                <p className="mcr-footnote">
                  资料复核仅处理需要人工确认的资料及具体风险；资料预审通过不代表成片医学审核通过，最终成片仍需按原流程完成成片审核。
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
