import type { ReactNode } from "react";
import { Icon } from "@/icons";
import {
  countPendingVerification,
  countResolvedAnnotations,
  countUnresolvedAnnotations,
  countVerifiedAnnotations,
  type ReviewAnnotation,
} from "@shared/review-annotations";

interface ReviewTodoBarProps {
  annotations: ReviewAnnotation[];
  status?: string;
  onOpen: () => void;
}

export function ReviewTodoBar({
  annotations,
  status,
  onOpen,
}: ReviewTodoBarProps): ReactNode {
  const total = annotations.length;
  if (!total) return null;
  const resolved = countResolvedAnnotations(annotations);
  const open = countUnresolvedAnnotations(annotations);
  const revised = countPendingVerification(annotations);
  const verified = countVerifiedAnnotations(annotations);
  const percent = Math.round((resolved / total) * 100);
  const inReview = status === "review";
  const summary = inReview
    ? revised > 0
      ? `已重新提交审核，${revised} 条修订说明等待审核人逐条验收`
      : "已重新提交审核，等待审核人验收"
    : open > 0
      ? `还有 ${open} 条待修改，处理并标记已改后可重新提交审核`
      : verified === total
        ? "审核人已验收全部审片意见"
        : "全部审片意见已标记已改，可重新提交审核等待验收";

  return (
    <div className="review-todo-bar" role="status" aria-live="polite">
      <div className="review-todo-inner">
        <span className="review-todo-icon" aria-hidden="true">
          <Icon name="edit" size={16} />
        </span>
        <div className="review-todo-copy">
          <strong>
            审片修改意见（已解决 {resolved} / 总计 {total}）
          </strong>
          <span>
            {summary}
            {revised > 0 && !inReview ? ` · ${revised} 条已改待验收` : ""}
          </span>
        </div>
        <div
          className="review-todo-progress"
          role="progressbar"
          aria-label="审片意见处理进度"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={resolved}
        >
          <span style={{ width: `${percent}%` }} />
        </div>
        <button
          type="button"
          className="review-todo-open"
          onClick={onOpen}
          aria-haspopup="dialog"
        >
          展开批注
          <Icon name="chevron" size={15} />
        </button>
      </div>
    </div>
  );
}

export default ReviewTodoBar;
