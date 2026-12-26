import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Icon } from "@/icons";
import { Modal } from "@/pages/Home/Modal";
import type { Project } from "@/types/workshop";
import { parseTimestamp } from "@shared/time-point";
import {
  REVIEW_ANNOTATION_STEPS,
  REVIEW_ANNOTATION_STEP_LABELS,
  REVIEW_ANNOTATION_TAGS,
  REVIEW_ANNOTATION_TAG_LABELS,
  type ReviewAnnotationCreateInput,
  type ReviewAnnotationTag,
} from "@shared/review-annotations";
import {
  buildShotTimeline,
  formatSeconds,
  resolveAnnotationStep,
  shotCountOf,
} from "./timeline";

interface AnnotationComposerProps {
  project: Project;
  initialTime: number;
  initialShotIndex: number;
  onClose: () => void;
  onSubmit: (input: ReviewAnnotationCreateInput) => Promise<void>;
  saving: boolean;
  error: string;
}

const pad = (value: number): string => String(value).padStart(2, "0");

export function AnnotationComposer({
  project,
  initialTime,
  initialShotIndex,
  onClose,
  onSubmit,
  saving,
  error,
}: AnnotationComposerProps): ReactNode {
  const timeline = useMemo(() => buildShotTimeline(project), [project]);
  const shotCount = Math.max(shotCountOf(project), timeline.ranges.length);
  const duration = timeline.total || Number(project.artifact?.duration) || 0;
  const initialTimeText = formatSeconds(initialTime);
  const [timeText, setTimeText] = useState(initialTimeText);
  const [shotIndex, setShotIndex] = useState<number>(
    Math.min(Math.max(1, initialShotIndex), shotCount),
  );
  const [tag, setTag] = useState<ReviewAnnotationTag | "">("");
  const [comment, setComment] = useState("");
  const [localError, setLocalError] = useState("");

  const targetStep = tag ? resolveAnnotationStep(tag, project) : null;
  const dirtyFields: number = [
    timeText.trim() !== initialTimeText,
    shotIndex !== Math.min(Math.max(1, initialShotIndex), shotCount),
    tag !== "",
    comment.trim().length > 0,
  ].filter(Boolean).length;
  const dirty = dirtyFields > 0;
  const canSubmit = Boolean(tag) && comment.trim().length >= 2 && !saving;

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (saving) return;
    setLocalError("");
    const parsed = parseTimestamp(timeText.trim());
    if (parsed.ok === false) {
      setLocalError("时间戳格式应为 MM:SS（如 00:12）或 HH:MM:SS");
      return;
    }
    if (duration > 0 && parsed.seconds > duration + 0.5) {
      setLocalError(`时间点不能超过成片时长 ${formatSeconds(duration)}`);
      return;
    }
    if (!tag) {
      setLocalError("请选择问题标签");
      return;
    }
    if (comment.trim().length < 2) {
      setLocalError("请填写具体修改意见（至少 2 个字）");
      return;
    }
    await onSubmit({
      time: parsed.seconds,
      shotIndex,
      tag,
      comment: comment.trim(),
      step: targetStep || undefined,
    });
  };

  return (
    <Modal
      title="添加审片批注"
      subtitle={`已带入当前时间点 ${initialTimeText} 与命中的分镜编号，可手动修改`}
      className="annotation-form-dialog"
      onClose={onClose}
      busy={saving}
      dirty={dirty}
      changedFields={dirtyFields}
      dirtyLabel="审片批注"
    >
      {({ requestClose }) => (
        <form className="rva-form" onSubmit={(event) => { void submit(event); }}>
          <div className="rva-form-row">
            <label>
              <span>时间戳</span>
              <input
                value={timeText}
                onChange={(event) => {
                  setTimeText(event.target.value);
                  setLocalError("");
                }}
                placeholder="MM:SS"
                inputMode="numeric"
                disabled={saving}
                aria-invalid={Boolean(localError)}
              />
              <small>
                当前成片时长 {formatSeconds(duration)}
                {duration > 0 ? `，支持 00:00–${formatSeconds(duration)}` : ""}
              </small>
            </label>
            <label>
              <span>分镜编号</span>
              <select
                value={shotIndex}
                onChange={(event) => setShotIndex(Number(event.target.value))}
                disabled={saving}
              >
                {Array.from({ length: shotCount }, (_, index) => {
                  const range = timeline.ranges[index];
                  return (
                    <option key={index + 1} value={index + 1}>
                      镜头 {pad(index + 1)}
                      {range ? ` · ${range.title}` : ""}
                    </option>
                  );
                })}
              </select>
              <small>默认命中当前时间所在分镜，可手动调整</small>
            </label>
          </div>

          <fieldset className="rva-tag-fieldset" disabled={saving}>
            <legend>问题标签</legend>
            <div className="rva-tag-picker" role="radiogroup" aria-label="问题标签">
              {REVIEW_ANNOTATION_TAGS.map((key) => (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={tag === key}
                  data-tag={key}
                  className={`rva-tag-option ${tag === key ? "is-active" : ""}`}
                  onClick={() => {
                    setTag(key);
                    setLocalError("");
                  }}
                >
                  <i aria-hidden="true" />
                  {REVIEW_ANNOTATION_TAG_LABELS[key]}
                </button>
              ))}
            </div>
          </fieldset>

          <label className="rva-comment-field">
            <span>具体修改意见</span>
            <textarea
              rows={4}
              value={comment}
              maxLength={1000}
              disabled={saving}
              onChange={(event) => {
                setComment(event.target.value);
                setLocalError("");
              }}
              placeholder="请写明具体问题与修改要求，例如：此处“感冒药可以预防感冒”表述不准确，请改为……"
            />
            <small>{comment.trim().length} / 1000 字</small>
          </label>

          <div className="rva-target-preview" aria-live="polite">
            {tag && targetStep ? (
              <>
                <Icon name="film" size={15} />
                <span>
                  制作端「定位修改」将打开{" "}
                  <strong>{REVIEW_ANNOTATION_STEP_LABELS[targetStep]}</strong>
                  ，并定位到镜头 {pad(shotIndex)}
                </span>
              </>
            ) : (
              <span>选择问题标签后，系统会自动匹配制作端定位步骤（{
                REVIEW_ANNOTATION_STEPS.map((step) => REVIEW_ANNOTATION_STEP_LABELS[step].replace("STEP ", "")).join(" / ")
              }）</span>
            )}
          </div>

          {localError || error ? (
            <p className="rva-form-error" role="alert">
              {localError || error}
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
              disabled={!canSubmit}
              aria-busy={saving}
            >
              {saving ? "正在保存…" : "保存批注"}
            </button>
          </footer>
        </form>
      )}
    </Modal>
  );
}

export default AnnotationComposer;
