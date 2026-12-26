import { useRef, useState, type ReactNode } from "react";
import type { Account, Notify, Perform, Project } from "@/types/workshop";
import { getConversationDisplayTitle } from "@shared/project-title";
import {
  REVIEW_ANNOTATION_STEP_LABELS,
  type ReviewAnnotation,
  type ReviewAnnotationCreateInput,
} from "@shared/review-annotations";
import { AnnotationComposer } from "@/review-annotations/AnnotationComposer";
import { ReviewerAnnotationPanel } from "@/review-annotations/ReviewerAnnotationPanel";
import {
  ReviewTimelineStage,
  type ReviewTimelineAddRequest,
  type ReviewTimelineStageHandle,
} from "@/review-annotations/ReviewTimelineStage";
import { ReviewDecisionCard } from "./ReviewDecisionCard";
import { PrecheckSummary } from "./PrecheckSummary";
import { ReviewStory } from "./ReviewStory";
import {
  DECISION_LABELS,
  StatusBadge,
  api,
  errorText,
  personLabel,
  stamp,
} from "./panel-ui";

interface ReviewDetailProps {
  detail: Project;
  account: Account;
  perform: Perform;
  notify: Notify;
  onReviewed: (updated: Project) => void;
  onUpdated?: (updated: Project) => void;
  onReload?: () => void;
  canDecide?: boolean;
}

interface ComposerState {
  time: number;
  shotIndex: number;
  shotCount: number;
}

/** 审核详情：左侧 62% 视频与时间轴（下方审核决定），右侧 38% 批注流，下方制作过程与审核历史。 */
export function ReviewDetail({
  detail,
  account,
  perform,
  notify,
  onReviewed,
  onUpdated,
  onReload,
  canDecide = false,
}: ReviewDetailProps): ReactNode {
  const clips = detail.clips ?? [];
  const poster: string | undefined = clips.find((clip) => Boolean(clip.image))?.image;
  const review = detail.review ?? null;
  const annotations: ReviewAnnotation[] = Array.isArray(detail.reviewAnnotations)
    ? detail.reviewAnnotations
    : [];
  const currentVersion = Number(detail.contentVersion) > 0 ? Number(detail.contentVersion) : 1;
  const stageRef = useRef<ReviewTimelineStageHandle>(null);
  const [composer, setComposer] = useState<ComposerState | null>(null);
  const [savingAnnotation, setSavingAnnotation] = useState(false);
  const [annotationError, setAnnotationError] = useState("");
  const annotationLock = useRef(false);

  const requestAdd = (request: ReviewTimelineAddRequest): void => {
    setAnnotationError("");
    setComposer(request);
  };

  const submitAnnotation = async (input: ReviewAnnotationCreateInput): Promise<void> => {
    if (!detail.id || annotationLock.current) return;
    annotationLock.current = true;
    setSavingAnnotation(true);
    setAnnotationError("");
    try {
      const updated = await perform(
        () =>
          api<Project>(
            `/api/projects/${detail.id}/review/annotations`,
            "POST",
            input,
          ),
        true,
      );
      if (updated) {
        onUpdated?.(updated);
        stageRef.current?.seekTo(input.time, false);
      }
      setComposer(null);
      notify(
        `已添加批注：${REVIEW_ANNOTATION_STEP_LABELS[input.step || "storyboard"].replace("STEP ", "STEP ")} · 镜头 ${String(input.shotIndex).padStart(2, "0")}`,
        "success",
      );
    } catch (error) {
      setAnnotationError(errorText(error));
    } finally {
      annotationLock.current = false;
      setSavingAnnotation(false);
    }
  };

  return (
    <article className="rvd">
      <header className="rvd-head">
        <div className="rvd-title">
          <div className="eyebrow">FILM UNDER REVIEW</div>
          <h2>{getConversationDisplayTitle(detail)}</h2>
          <p>
            归属 {detail.ownerName ? personLabel(detail.ownerName) : "未分配归属"}
            {" · "}
            {detail.artifact ? `审核对象 成片 v${detail.artifact.version}` : "尚无成片"}
            {" · "}
            提交 {stamp(detail.updatedAt)}
          </p>
        </div>
        <StatusBadge status={detail.status || "review"} />
      </header>

      <div className="rvd-chips">
        <span>内容版本 v{currentVersion}</span>
        <span>{clips.length} 个分镜</span>
        {detail.style ? <span>{detail.style}</span> : null}
        {detail.ratio ? <span>{detail.ratio}</span> : null}
        {detail.duration ? <span>目标时长 {detail.duration} 秒</span> : null}
        {annotations.length > 0 ? <span>{annotations.length} 条审片批注</span> : null}
      </div>

      <PrecheckSummary precheck={detail.precheck} />

      <div className="rvd-studio">
        <div className="rvd-studio-main">
          <section className="rvd-player-panel" aria-label="成片预览与时间轴">
            <ReviewTimelineStage
              ref={stageRef}
              project={detail}
              annotations={annotations}
              canAnnotate={canDecide && Boolean(detail.id)}
              onRequestAdd={requestAdd}
            />
          </section>

          {canDecide ? (
            <section className="rvd-decision-panel" aria-label="审核决定">
              <ReviewDecisionCard
                key={detail.id ?? detail.title}
                detail={detail}
                account={account}
                perform={perform}
                notify={notify}
                onReviewed={onReviewed}
                onReload={onReload}
                annotations={annotations}
              />
            </section>
          ) : null}
        </div>

        <aside className="rvd-studio-side" aria-label="批注流">
          <ReviewerAnnotationPanel
            projectId={detail.id || ""}
            annotations={annotations}
            currentVersion={currentVersion}
            canDecide={canDecide && Boolean(detail.id)}
            perform={perform}
            notify={notify}
            onSeek={(time) => stageRef.current?.seekTo(time, true)}
            onUpdated={(updated) => onUpdated?.(updated)}
          />
        </aside>
      </div>

      <div className="rvd-story">
        <ReviewStory project={detail} />
      </div>

      {review ? (
        <section className="rvd-history" aria-label="最近一次审核">
          <header>
            <h3>最近一次审核</h3>
            <StatusBadge
              status={review.decision}
              text={DECISION_LABELS[review.decision] || review.decision}
            />
          </header>
          <p className="rvd-history-meta">
            {personLabel(review.reviewer)}
            {" · v"}
            {review.version ?? "—"}
            {" · "}
            {stamp(review.at)}
          </p>
          <p className="rvd-history-note">{review.note || "无补充意见"}</p>
          {review.timePoints?.length ? (
            <p className="rvd-history-points">
              时间点
              {review.timePoints.map((point: string) => (
                <code key={point}>{point}</code>
              ))}
            </p>
          ) : null}
          {review.returnedAnnotationIds?.length ? (
            <p className="rvd-history-points">
              退回清单
              <code>{review.returnedAnnotationIds.length} 条批注</code>
            </p>
          ) : null}
          {typeof review.verifiedAnnotationCount === "number" &&
          review.verifiedAnnotationCount > 0 ? (
            <p className="rvd-history-points">
              已验收批注
              <code>{review.verifiedAnnotationCount} 条</code>
            </p>
          ) : null}
        </section>
      ) : null}

      {composer ? (
        <AnnotationComposer
          project={detail}
          initialTime={composer.time}
          initialShotIndex={composer.shotIndex}
          onClose={() => {
            if (!savingAnnotation) {
              setComposer(null);
              setAnnotationError("");
            }
          }}
          onSubmit={submitAnnotation}
          saving={savingAnnotation}
          error={annotationError}
        />
      ) : null}
    </article>
  );
}
