import { useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/icons";
import { api, errorText, personLabel, stamp } from "@/pages/Home/panel-ui";
import type { Notify, Perform, Project } from "@/types/workshop";
import {
  REVIEW_ANNOTATION_STEP_NUMBERS,
  REVIEW_ANNOTATION_TAG_LABELS,
  annotationStatusLabel,
  countPendingVerification,
  countVerifiedAnnotations,
  countUnresolvedAnnotations,
  type ReviewAnnotation,
} from "@shared/review-annotations";
import { formatSeconds, sortAnnotationsForWorking } from "./timeline";

type FilterKey = "all" | "open" | "revised" | "verified";

interface ReviewerAnnotationPanelProps {
  projectId: string;
  annotations: ReviewAnnotation[];
  currentVersion: number;
  canDecide: boolean;
  perform: Perform;
  notify: Notify;
  onSeek: (time: number, annotation: ReviewAnnotation) => void;
  onUpdated: (updated: Project) => void;
}

const pad = (value: number): string => String(value).padStart(2, "0");

export function ReviewerAnnotationPanel({
  projectId,
  annotations,
  currentVersion,
  canDecide,
  perform,
  notify,
  onSeek,
  onUpdated,
}: ReviewerAnnotationPanelProps): ReactNode {
  const [filter, setFilter] = useState<FilterKey>("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);

  const unresolved = countUnresolvedAnnotations(annotations);
  const pending = countPendingVerification(annotations);
  const verified = countVerifiedAnnotations(annotations);
  const historyCount = annotations.filter((item) => item.version < currentVersion).length;
  const sorted = useMemo(() => sortAnnotationsForWorking(annotations), [annotations]);
  const visible = useMemo(
    () => sorted.filter((item) => filter === "all" || item.status === filter),
    [sorted, filter],
  );

  const filters: Array<{ key: FilterKey; label: string; count: number }> = [
    { key: "all", label: "全部", count: annotations.length },
    { key: "open", label: "待修改", count: unresolved },
    { key: "revised", label: "待验收", count: pending },
    { key: "verified", label: "已验收", count: verified },
  ];

  const decideAcceptance = async (
    annotation: ReviewAnnotation,
    accepted: boolean,
  ): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = annotation.id;
    setBusyId(annotation.id);
    try {
      const updated = await perform(
        () =>
          api<Project>(
            `/api/projects/${projectId}/review-annotations/${annotation.id}/verify`,
            "POST",
            { accepted, note: accepted ? "" : "验收未通过，请按原批注继续修改" },
          ),
        true,
      );
      if (updated) onUpdated(updated);
      notify(
        accepted
          ? `已确认验收镜头 ${pad(annotation.shotIndex)} 的批注`
          : `已退回重改镜头 ${pad(annotation.shotIndex)} 的批注`,
        "success",
      );
    } catch (error) {
      notify(errorText(error), "error");
    } finally {
      busyRef.current = null;
      setBusyId(null);
    }
  };

  return (
    <section className="rva-stream" aria-label="审片批注流">
      <header className="rva-stream-head">
        <div>
          <div className="eyebrow">REVIEW ANNOTATIONS</div>
          <h3>审片批注</h3>
          <p>
            待修改 {unresolved} · 待验收 {pending} · 已验收 {verified}
            {historyCount > 0 ? ` · 含历史批注 ${historyCount} 条` : ""}
          </p>
        </div>
        <span className="rva-version-chip">当前审核 v{currentVersion}</span>
      </header>

      {annotations.length > 0 ? (
        <div className="rva-filter-row" role="tablist" aria-label="批注筛选">
          {filters.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={filter === item.key}
              className={`rva-filter-btn ${filter === item.key ? "is-active" : ""}`}
              onClick={() => setFilter(item.key)}
            >
              {item.label}
              <b>{item.count}</b>
            </button>
          ))}
        </div>
      ) : null}

      {!annotations.length ? (
        <div className="rva-stream-empty">
          <span className="rva-stream-empty-icon">
            <Icon name="edit" size={22} />
          </span>
          <strong>还没有批注</strong>
          <p>
            在左侧播放到需要修改的位置，点击「在当前时间点添加批注」，会自动暂停视频并带入时间戳与分镜编号。
          </p>
        </div>
      ) : !visible.length ? (
        <div className="rva-stream-empty">
          <strong>当前筛选下没有批注</strong>
          <p>切换到「全部」查看其他状态的审片意见。</p>
        </div>
      ) : (
        <div className="rva-stream-list">
          {visible.map((annotation) => {
            const busy = busyId === annotation.id;
            return (
              <article
                key={annotation.id}
                className={`rva-card ${busy ? "is-busy" : ""}`}
                data-status={annotation.status}
                data-tag={annotation.tag}
              >
                <header className="rva-card-head">
                  <button
                    type="button"
                    className="rva-time-chip"
                    onClick={() => onSeek(annotation.time, annotation)}
                    aria-label={`跳转到 ${formatSeconds(annotation.time)} 播放`}
                    title="点击跳转到该时间点播放"
                  >
                    <Icon name="play" size={11} />
                    {formatSeconds(annotation.time)}
                  </button>
                  <span className="rva-shot-chip">
                    镜头 {pad(annotation.shotIndex)}
                  </span>
                  <span className="rva-tag-badge" data-tag={annotation.tag}>
                    {REVIEW_ANNOTATION_TAG_LABELS[annotation.tag]}
                  </span>
                  <span className="rva-status-badge" data-status={annotation.status}>
                    {annotationStatusLabel(annotation)}
                  </span>
                </header>

                <p className="rva-card-comment">{annotation.comment}</p>

                <div className="rva-card-meta">
                  <span>v{annotation.version} 提出</span>
                  <span>{personLabel(annotation.createdBy)}</span>
                  <span>{stamp(annotation.createdAt)}</span>
                  <span>{REVIEW_ANNOTATION_STEP_NUMBERS[annotation.step]}</span>
                </div>

                {annotation.revisionNote ? (
                  <div className="rva-revision-box">
                    <strong>
                      <Icon name="edit" size={13} />
                      制作人修订说明
                    </strong>
                    <p>{annotation.revisionNote}</p>
                    <small>
                      {personLabel(annotation.revisedBy)}
                      {annotation.revisedVersion ? ` · v${annotation.revisedVersion}` : ""}
                      {annotation.revisedAt ? ` · ${stamp(annotation.revisedAt)}` : ""}
                    </small>
                  </div>
                ) : null}

                {annotation.reopenNote &&
                (annotation.status === "open" || annotation.reopenCount) ? (
                  <div className="rva-reopen-box">
                    <strong>退回重改说明</strong>
                    <p>{annotation.reopenNote}</p>
                    <small>
                      {personLabel(annotation.reopenedBy)}
                      {annotation.reopenedAt ? ` · ${stamp(annotation.reopenedAt)}` : ""}
                    </small>
                  </div>
                ) : null}

                {annotation.status === "verified" ? (
                  <div className="rva-verified-box">
                    <Icon name="checkMark" size={14} />
                    <span>
                      审核人 {personLabel(annotation.verifiedBy)} 已验收
                      {annotation.verifiedVersion ? ` · v${annotation.verifiedVersion}` : ""}
                      {annotation.verifiedAt ? ` · ${stamp(annotation.verifiedAt)}` : ""}
                    </span>
                  </div>
                ) : null}

                {canDecide ? (
                  <footer className="rva-card-actions">
                    {annotation.status === "open" ? (
                      <span className="rva-wait-hint">等待制作人修改并标记已改</span>
                    ) : null}
                    {annotation.status === "revised" ? (
                      <button
                        type="button"
                        className="btn primary rva-verify-btn"
                        disabled={busyId !== null}
                        aria-busy={busy}
                        onClick={() => { void decideAcceptance(annotation, true); }}
                      >
                        {busy ? "处理中…" : "确认验收"}
                      </button>
                    ) : null}
                    {annotation.status === "revised" || annotation.status === "verified" ? (
                      <button
                        type="button"
                        className="btn rva-reopen-btn"
                        disabled={busyId !== null}
                        onClick={() => { void decideAcceptance(annotation, false); }}
                      >
                         退回重改
                      </button>
                    ) : null}
                  </footer>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default ReviewerAnnotationPanel;
