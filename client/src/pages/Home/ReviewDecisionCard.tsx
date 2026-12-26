import { useMemo, useRef, useState } from "react";
import { Icon } from "@/icons";
import { formatTimestamp, validateTimePoints } from "@shared/time-point";
import {
  REVIEW_ANNOTATION_TAG_LABELS,
  type ReviewAnnotation,
} from "@shared/review-annotations";
import type { Account, Notify, Perform, Project, ReviewForm } from "@/types/workshop";
import {
  PanelButton,
  REVIEW_CHECKS,
  api,
  checksComplete,
  emptyReview,
  errorText,
  statusOf,
} from "./panel-ui";
/** 同一次审核提交的幂等键：失败重试用同一个键，后端只会落一条决定。 */
const newIdempotencyKey = (): string =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `review-${Date.now()}-${Math.random().toString(16).slice(2)}`;

interface ReviewDecisionCardProps {
  detail: Project;
  account: Account;
  perform: Perform;
  notify: Notify;
  onReviewed: (updated: Project) => void;
  onReload?: () => void;
  annotations?: ReviewAnnotation[];
}

/** 审核决定：四项核对 + 通过/退回 + 时间点与意见。 */
export function ReviewDecisionCard({
  detail,
  account,
  perform,
  notify,
  onReviewed,
  onReload,
  annotations = [],
}: ReviewDecisionCardProps) {
  const [form, setForm] = useState<ReviewForm>(emptyReview);
  const [timeText, setTimeText] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(newIdempotencyKey);
  const checked: number = REVIEW_CHECKS.filter(([key]) => Boolean(form.checks[key])).length;
  const total: number = REVIEW_CHECKS.length;
  const unresolvedAnnotations: ReviewAnnotation[] = annotations.filter(
    (item) => item.status !== "verified",
  );
  const pendingAcceptance: number = annotations.filter(
    (item) => item.status === "revised",
  ).length;
  const approveBlocked: boolean = unresolvedAnnotations.length > 0;
  const decisionDisabled: boolean = form.decision === "approved"
    ? !checksComplete(form.checks) || approveBlocked
    : !form.note.trim() && unresolvedAnnotations.length === 0;
  const duration: number | null =
    detail.artifact && typeof detail.artifact.duration === "number" && detail.artifact.duration > 0
      ? detail.artifact.duration
      : null;
  const timeCheck = useMemo(
    () => validateTimePoints(timeText, duration),
    [timeText, duration],
  );
  const timeError: string = timeCheck.ok === false ? timeCheck.message : "";

  const submit = async (): Promise<void> => {
    const projectId: string | null = detail.id;
    if (!projectId) return;
    // 同步锁：state 更新前的连续点击/回车不会重复提交同一接口。
    if (savingRef.current) return;
    if (form.decision === "approved" && !checksComplete(form.checks)) {
      notify("通过前请完成四项核对", "error");
      return;
    }
    if (form.decision === "approved" && approveBlocked) {
      notify("还有审片批注未解决或待验收，请先逐条确认验收后再通过", "error");
      return;
    }
    if (form.decision === "changes" && !form.note.trim() && unresolvedAnnotations.length === 0) {
      notify("退回修改必须填写原因", "error");
      return;
    }
    if (timeCheck.ok === false) {
      notify(timeCheck.message, "error");
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const updated = await perform(
        () =>
          api<Project>(`/api/projects/${projectId}/review`, "POST", {
            decision: form.decision,
            note: form.note,
            checks: form.checks,
            timePoints: timeCheck.ok ? timeCheck.values : [],
            idempotencyKey,
          }),
        true,
      );
      if (updated) {
        setIdempotencyKey(newIdempotencyKey());
        onReviewed(updated);
      }
      notify(
        form.decision === "approved"
          ? "审核已通过，审核人已由系统自动记录"
          : unresolvedAnnotations.length > 0
            ? `已退回修改，已自动汇总 ${unresolvedAnnotations.length} 条批注生成退回清单`
            : "已退回修改，审核意见已保存",
        "success",
      );
    } catch (error) {
      if (statusOf(error) === 409) {
        // 后端判定已完成（其它窗口/重复提交）：刷新为最新审核结果，不再重复提交。
        setIdempotencyKey(newIdempotencyKey());
        try {
          onReviewed(await api<Project>(`/api/projects/${projectId}`));
        } catch {
          notify(errorText(error), "error");
        }
        notify("该审核任务已完成，已刷新为最新审核结果", "error");
        return;
      }
      notify(errorText(error), "error");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <section className="rdf" aria-label="审核决定">
      <header className="rdf-head">
        <div>
          <div className="eyebrow">REVIEW DECISION</div>
          <h3>审核成片 v{detail.artifact?.version ?? "—"}</h3>
          <p>四项核对全部确认后才能通过；退回必须写明原因。</p>
        </div>
        <div className="rdf-progress" aria-live="polite">
          <strong>{checked}/{total}</strong>
          <em>已核对</em>
        </div>
      </header>

      <div className="rdf-reviewer">
        <span>审核人</span>
        <strong>{account.displayName}</strong>
        <em>系统自动记录</em>
      </div>

      <fieldset className="rdf-checks">
        <legend>通过前逐项确认</legend>
        {REVIEW_CHECKS.map(([key, label]) => (
          <label key={key} className={`rdf-check ${form.checks[key] ? "is-on" : ""}`}>
            <input
              type="checkbox"
              checked={Boolean(form.checks[key])}
              onChange={(event) => setForm({
                ...form,
                checks: { ...form.checks, [key]: event.target.checked },
              })}
            />
            <span className="rdf-check-box" aria-hidden="true">
              {form.checks[key] ? <Icon name="check" size={14} /> : null}
            </span>
            <span className="rdf-check-text">{label}</span>
          </label>
        ))}
      </fieldset>

      <div className="rdf-decisions" role="radiogroup" aria-label="审核决定">
        <button
          type="button"
          role="radio"
          aria-checked={form.decision === "approved"}
          className={`rdf-decision is-pass ${form.decision === "approved" ? "is-on" : ""}`}
          onClick={() => setForm({ ...form, decision: "approved" })}
        >
          <Icon name="check" size={18} />
          <span>
            <strong>通过当前成片</strong>
            <em>
              {approveBlocked
                ? `还有 ${unresolvedAnnotations.length} 条批注待处理/验收`
                : "成片可进入导出与发布"}
            </em>
          </span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={form.decision === "changes"}
          className={`rdf-decision is-back ${form.decision === "changes" ? "is-on" : ""}`}
          onClick={() => setForm({ ...form, decision: "changes" })}
        >
          <Icon name="edit" size={18} />
          <span>
            <strong>退回修改</strong>
            <em>
              {unresolvedAnnotations.length > 0
                ? `自动汇总 ${unresolvedAnnotations.length} 条未解决批注`
                : "需写明问题与修改要求"}
            </em>
          </span>
        </button>
      </div>

      <div className="rdf-fields">
        {form.decision === "approved" && approveBlocked ? (
          <p className="rdf-annotation-warning" role="status">
            还有 {unresolvedAnnotations.length} 条审片批注未解决或待验收
            {pendingAcceptance > 0 ? `（其中 ${pendingAcceptance} 条已改待验收）` : ""}
            ，请先在右侧批注流逐条确认验收后再通过。
          </p>
        ) : null}
        {form.decision === "changes" ? (
          <div className="rdf-return-list" aria-label="退回清单">
            <header>
              <strong>
                {unresolvedAnnotations.length > 0
                  ? `退回清单 · 自动汇总 ${unresolvedAnnotations.length} 条未解决批注`
                  : "退回清单 · 当前没有未解决批注"}
              </strong>
              <span>
                {unresolvedAnnotations.length > 0
                  ? "退回后将自动生成退回清单，审核意见可选填"
                  : "请填写退回原因"}
              </span>
            </header>
            {unresolvedAnnotations.length > 0 ? (
              <ul>
                {unresolvedAnnotations.map((item) => (
                  <li key={item.id}>
                    <code>{formatTimestamp(item.time)}</code>
                    <span>镜头 {String(item.shotIndex).padStart(2, "0")}</span>
                    <em data-tag={item.tag}>
                      {REVIEW_ANNOTATION_TAG_LABELS[item.tag] || item.tag}
                    </em>
                    <p>{item.comment}</p>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <label className={timeError ? "is-invalid" : ""}>
          视频时间点（选填）
          <input
            value={timeText}
            onChange={(event) => setTimeText(event.target.value)}
            placeholder="00:12 或 01:05-01:20，多条用逗号分隔"
            aria-invalid={Boolean(timeError)}
            aria-describedby={timeError ? "rdf-time-error" : undefined}
          />
          {timeError ? (
            <span className="rdf-field-error" id="rdf-time-error" role="alert">
              {timeError}
            </span>
          ) : null}
          {duration ? (
            <span className="rdf-field-hint">当前成片时长 {formatTimestamp(duration)}</span>
          ) : timeError ? (
            <button
              type="button"
              className="rdf-field-reload"
              onClick={() => onReload?.()}
            >
              重新加载成片信息
            </button>
          ) : null}
        </label>
        <label className="rdf-note">
          审核意见
          {form.decision === "changes"
            ? unresolvedAnnotations.length > 0
              ? "（可选，不填将自动生成退回清单摘要）"
              : "（退回必填）"
            : ""}
          <textarea
            rows={3}
            value={form.note}
            onChange={(event) => setForm({ ...form, note: event.target.value })}
            placeholder="通过时可选填；退回时请写明问题、时间点和修改要求。"
          />
        </label>
      </div>

      <footer className="rdf-foot">
        <span className="rdf-hint">
          {decisionDisabled
            ? form.decision === "approved"
              ? approveBlocked
                ? "请先验收或处理完全部批注"
                : "通过前请完成四项核对"
              : "退回修改必须填写原因"
            : "审核结果会绑定当前成片版本"}
        </span>
        <PanelButton
          kind="primary"
          icon="check"
          disabled={saving || decisionDisabled || Boolean(timeError)}
          aria-busy={saving}
          onClick={() => { void submit(); }}
        >
          {saving ? "正在保存…" : "保存审核决定"}
        </PanelButton>
      </footer>
    </section>
  );
}
