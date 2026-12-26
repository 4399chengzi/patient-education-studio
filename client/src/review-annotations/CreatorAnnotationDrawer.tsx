import { useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/icons";
import { Modal } from "@/pages/Home/Modal";
import { api, errorText, personLabel, stamp } from "@/pages/Home/panel-ui";
import type { Notify, Perform, Project } from "@/types/workshop";
import {
  REVIEW_ANNOTATION_STEP_NUMBERS,
  REVIEW_ANNOTATION_TAG_LABELS,
  annotationStatusLabel,
  countPendingVerification,
  countResolvedAnnotations,
  countUnresolvedAnnotations,
  countVerifiedAnnotations,
  type ReviewAnnotation,
} from "@shared/review-annotations";
import { formatSeconds, sortAnnotationsForWorking } from "./timeline";

type FilterKey = "all" | "open" | "revised" | "verified";

interface CreatorAnnotationDrawerProps {
  projectId: string;
  annotations: ReviewAnnotation[];
  status?: string;
  perform: Perform;
  notify: Notify;
  onClose: () => void;
  onLocate: (annotation: ReviewAnnotation) => void;
  onUpdated: (updated: Project) => void;
}

const pad = (value: number): string => String(value).padStart(2, "0");

export function CreatorAnnotationDrawer({
  projectId,
  annotations,
  status,
  perform,
  notify,
  onClose,
  onLocate,
  onUpdated,
}: CreatorAnnotationDrawerProps): ReactNode {
  const [filter, setFilter] = useState<FilterKey>("all");
  const [revisionTarget, setRevisionTarget] = useState<ReviewAnnotation | null>(null);
  const [revisionNote, setRevisionNote] = useState("");
  const [revisionInitial, setRevisionInitial] = useState("");
  const [revisionError, setRevisionError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const total = annotations.length;
  const resolved = countResolvedAnnotations(annotations);
  const open = countUnresolvedAnnotations(annotations);
  const revised = countPendingVerification(annotations);
  const verified = countVerifiedAnnotations(annotations);
  const sorted = useMemo(() => sortAnnotationsForWorking(annotations), [annotations]);
  const visible = useMemo(
    () => sorted.filter((item) => filter === "all" || item.status === filter),
    [sorted, filter],
  );
  const filters: Array<{ key: FilterKey; label: string; count: number }> = [
    { key: "all", label: "全部", count: total },
    { key: "open", label: "待修改", count: open },
    { key: "revised", label: "已改待验收", count: revised },
    { key: "verified", label: "已验收", count: verified },
  ];

  const openRevision = (annotation: ReviewAnnotation): void => {
    setRevisionTarget(annotation);
    setRevisionNote(annotation.revisionNote || "");
    setRevisionInitial(annotation.revisionNote || "");
    setRevisionError("");
  };

  const closeRevision = (): void => {
    if (saving) return;
    setRevisionTarget(null);
    setRevisionError("");
  };

  const saveRevision = async (): Promise<void> => {
    if (!revisionTarget || savingRef.current) return;
    const note = revisionNote.trim();
    if (note.length < 2) {
      setRevisionError("请填写简短修订说明（至少 2 个字）");
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setRevisionError("");
    try {
      const updated = await perform(
        () =>
          api<Project>(
            `/api/projects/${projectId}/review-annotations/${revisionTarget.id}`,
            "PATCH",
            { revisionNote: note },
          ),
        true,
      );
      if (updated) onUpdated(updated);
      notify(`已标记已改：镜头 ${pad(revisionTarget.shotIndex)} 审片意见`, "success");
      setRevisionTarget(null);
    } catch (error) {
      setRevisionError(errorText(error));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const revisionDirty = revisionNote.trim() !== revisionInitial.trim();
  const revisionDirtyFields = revisionDirty ? 1 : 0;

  return (
    <>
      <Modal
        title="审片修改意见"
        subtitle={`已解决 ${resolved} / 总计 ${total} · 点击「定位修改」可跳转到对应步骤并高亮具体分镜`}
        className="review-annotation-drawer"
        onClose={onClose}
        busy={saving}
      >
        <div className="rva-drawer">
          <div className="rva-drawer-summary">
            <div className="rva-drawer-progress-row">
              <strong>
                {total > 0 ? `${Math.round((resolved / total) * 100)}%` : "0%"}
              </strong>
              <span>
                待修改 {open} · 已改待验收 {revised} · 已验收 {verified}
              </span>
            </div>
            <div className="rva-drawer-progress" aria-hidden="true">
              <span style={{ width: `${total ? Math.round((resolved / total) * 100) : 0}%` }} />
            </div>
            <p className="rva-drawer-hint">
              {status === "review"
                ? "已重新提交审核，修订说明会随新版本交给审核人逐条确认验收。"
                : open > 0
                  ? `还有 ${open} 条审片意见未处理。请逐条定位修改并点击「标记已改」，全部完成后关闭抽屉重新提交审核。`
                  : "全部审片意见已标记已改，可关闭抽屉后在审核状态卡重新提交审核（将生成新版本）。"}
            </p>
          </div>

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

          {!visible.length ? (
            <div className="rva-stream-empty">
              <strong>当前筛选下没有批注</strong>
              <p>切换到「全部」查看其他状态的审片意见。</p>
            </div>
          ) : (
            <div className="rva-stream-list">
              {visible.map((annotation) => (
                <article
                  key={annotation.id}
                  className="rva-card"
                  data-status={annotation.status}
                  data-tag={annotation.tag}
                >
                  <header className="rva-card-head">
                    <span className="rva-time-chip is-static">
                      {formatSeconds(annotation.time)}
                    </span>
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
                      <strong>{annotation.status === "open" ? "审核人退回重改" : "上次退回说明"}</strong>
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

                  <footer className="rva-card-actions">
                    <button
                      type="button"
                      className="btn rva-locate-btn"
                      onClick={() => onLocate(annotation)}
                    >
                      <Icon name="search" size={14} />
                      定位修改
                    </button>
                    {annotation.status === "open" ? (
                      <button
                        type="button"
                        className="btn primary"
                        onClick={() => openRevision(annotation)}
                      >
                        <Icon name="check" size={14} />
                        标记已改
                      </button>
                    ) : annotation.status === "revised" ? (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => openRevision(annotation)}
                      >
                        修改修订说明
                      </button>
                    ) : null}
                  </footer>
                </article>
              ))}
            </div>
          )}
        </div>
      </Modal>

      {revisionTarget ? (
        <Modal
          title="标记已改"
          subtitle={`${formatSeconds(revisionTarget.time)} · 镜头 ${pad(revisionTarget.shotIndex)} · ${REVIEW_ANNOTATION_TAG_LABELS[revisionTarget.tag]}`}
          className="annotation-form-dialog"
          onClose={closeRevision}
          busy={saving}
          dirty={revisionDirty}
          changedFields={revisionDirtyFields}
          dirtyLabel="修订说明"
        >
          {({ requestClose }) => (
            <form
              className="rva-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveRevision();
              }}
            >
              <p className="rva-revision-quote">{revisionTarget.comment}</p>
              <label className="rva-comment-field">
                <span>修订说明</span>
                <textarea
                  rows={4}
                  value={revisionNote}
                  maxLength={600}
                  disabled={saving}
                  onChange={(event) => {
                    setRevisionNote(event.target.value);
                    setRevisionError("");
                  }}
                  placeholder="请简短说明修改内容，例如：已把“感冒药可预防感冒”改为“感冒药不能预防感冒”，并补充就医提示。"
                />
                <small>{revisionNote.trim().length} / 600 字，至少 2 个字</small>
              </label>
              {revisionError ? (
                <p className="rva-form-error" role="alert">
                  {revisionError}
                </p>
              ) : null}
              <footer className="rva-form-actions">
                <button
                  type="button"
                  className="btn"
                  onClick={requestClose}
                  disabled={saving}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn primary"
                  disabled={saving || revisionNote.trim().length < 2}
                  aria-busy={saving}
                >
                  {saving ? "正在保存…" : "保存修订说明"}
                </button>
              </footer>
            </form>
          )}
        </Modal>
      ) : null}
    </>
  );
}

export default CreatorAnnotationDrawer;
