/**
 * 工作流成片 / 审核展示状态（前后端共用，唯一判定源）。
 *
 * 页面上的状态名称、说明文案、按钮可用性与禁用原因都从这里取，
 * 禁止在组件里另写一套互相冲突的状态判断。
 * 获批版本判定复用 `shared/approved-version.ts`。
 */

import {
  approvedVersions,
  isCurrentApproved,
  toVersion,
  type ApprovedBodyLike,
  type ApprovedReviewLike,
  type ApprovedVersionInfo,
} from './approved-version';
import type { ReviewAnnotation } from './review-annotations';

export type WorkflowDisplayStatus =
  | 'no_film'
  | 'composing'
  | 'compose_failed'
  | 'ready_to_submit'
  | 'in_review'
  | 'approved'
  | 'changes'
  | 'stale'
  | 'draft_with_history';

export interface WorkflowReviewLike extends ApprovedReviewLike {
  note?: string;
  timePoints?: string[];
}

export interface WorkflowDisplayInput extends ApprovedBodyLike {
  /** 项目状态（body.status），如 draft / running / review / approved / changes / failed。 */
  status?: string | null;
  /** 成片合成任务进行中。 */
  composing?: boolean;
  /** 成片合成失败。 */
  composeFailed?: boolean;
  /** 全部分镜视频已生成。 */
  videosReady?: boolean;
  /** 已有分镜。 */
  hasClips?: boolean;
  submittedVersion?: number | string | null;
  /** 当前页面是否提供历史获批成片的查看/下载入口；没有入口时不展示历史提示。 */
  historyAccessible?: boolean;
  /** 审片批注（可选，旧数据缺省视为无批注）。 */
  annotations?: ReviewAnnotation[] | null;
  /** 项目对象直接传入的批注字段（与 annotations 等价）。 */
  reviewAnnotations?: ReviewAnnotation[] | null;
}

export interface WorkflowDisplayState {
  status: WorkflowDisplayStatus;
  /** 状态名称（短标签）。 */
  name: string;
  /** 状态说明（推荐文案）。 */
  description: string;
  canCompose: boolean;
  canSubmit: boolean;
  /** 是否按「重新提交审核」呈现（当前版本已有结论或存在历史获批版本）。 */
  canResubmit: boolean;
  /** 是否存在可下载的获批版本（含历史归档）。 */
  canDownloadApproved: boolean;
  /** 当前内容版本对应的成片是否已获批（可直接导出当前成片）。 */
  currentApproved: boolean;
  /** 各按钮不可用时的真实原因；可用时为空。 */
  disabledReason: {
    compose?: string;
    submit?: string;
    download?: string;
  };
  contentVersion: number | null;
  artifactVersion: number | null;
  /** 全部获批版本（当前 + 归档），按版本倒序。 */
  approvedVersions: ApprovedVersionInfo[];
  /** 版本与当前内容版本一致的审核记录。 */
  currentReview: WorkflowReviewLike | null;
  hasArtifact: boolean;
  hasHistoryApproved: boolean;
  /** 仅在历史获批成片确实可访问时给出。 */
  historyNote?: string;
}

const STATUS_TEXT: Record<WorkflowDisplayStatus, { name: string; description: string }> = {
  no_film: { name: '尚未生成成片', description: '完成全部分镜视频后，即可生成成片。' },
  composing: { name: '成片生成中', description: '正在合成视频，请稍候。' },
  compose_failed: { name: '成片生成失败', description: '成片生成失败，请检查素材状态后重试。' },
  ready_to_submit: { name: '待提交审核', description: '成片已生成，请确认内容后提交医学审核。' },
  in_review: { name: '审核中', description: '当前版本已提交医学审核，请等待审核结果。' },
  approved: { name: '已通过', description: '当前版本已通过医学审核，可下载获批成片。' },
  changes: { name: '已退回', description: '当前版本已被退回，请根据审核意见修改后重新提交。' },
  stale: { name: '成片已过期', description: '内容已更新，请重新生成成片后提交审核。' },
  draft_with_history: { name: '草稿待审核', description: '当前内容尚未审核。' },
};

const HISTORY_NOTE = '历史获批成片仍可查看及下载。';

export function getWorkflowDisplayState(
  input: WorkflowDisplayInput | null | undefined,
): WorkflowDisplayState {
  const body = input ?? {};
  const contentVersion = toVersion(body.contentVersion);
  const artifact = body.artifact ?? null;
  const artifactVersion = toVersion(artifact?.version);
  const hasArtifact = Boolean(artifact?.url) && artifactVersion !== null;
  const artifactCurrent = hasArtifact && contentVersion !== null && artifactVersion === contentVersion;
  const review = (body.review ?? null) as WorkflowReviewLike | null;
  const currentReview =
    review && contentVersion !== null && toVersion(review.version) === contentVersion ? review : null;
  const approved = approvedVersions(body);
  const currentApproved = isCurrentApproved(body);
  const submitted =
    body.status === 'review' ||
    (contentVersion !== null && toVersion(body.submittedVersion) === contentVersion);
  const composing = Boolean(body.composing);
  const failed = Boolean(body.composeFailed);
  const hasClips = Boolean(body.hasClips);
  const videosReady = Boolean(body.videosReady);
  const annotationList = body.annotations ?? body.reviewAnnotations ?? [];
  const openAnnotationCount = Array.isArray(annotationList)
    ? annotationList.filter((item) => item.status === 'open').length
    : 0;

  let status: WorkflowDisplayStatus;
  if (composing) status = 'composing';
  else if (failed && !artifactCurrent) status = 'compose_failed';
  else if (currentApproved) status = 'approved';
  else if (submitted && artifactCurrent) status = 'in_review';
  else if (currentReview?.decision === 'changes') status = 'changes';
  else if (hasArtifact && !artifactCurrent) status = 'stale';
  else if (!hasArtifact && approved.length > 0) status = 'draft_with_history';
  else if (artifactCurrent) status = 'ready_to_submit';
  else status = 'no_film';

  const disabledReason: WorkflowDisplayState['disabledReason'] = {};
  if (composing) disabledReason.compose = '成片正在合成中，请稍候。';
  else if (!hasClips) disabledReason.compose = '请先完成分镜设计。';
  else if (!videosReady) disabledReason.compose = '请先完成全部分镜视频。';

  if (composing) disabledReason.submit = '成片正在合成中，请稍候。';
  else if (openAnnotationCount > 0) {
    disabledReason.submit = `还有 ${openAnnotationCount} 条审片修改意见未标记已改，请处理后再重新提交审核。`;
  } else if (!hasArtifact) disabledReason.submit = '成片尚未生成，请先生成成片。';
  else if (!artifactCurrent) disabledReason.submit = '当前成片与内容版本不一致，请重新生成成片后提交审核。';
  else if (submitted) disabledReason.submit = '当前作品正在审核中。';
  else if (currentApproved) disabledReason.submit = '当前版本已通过审核。';

  if (!approved.length) disabledReason.download = '暂无已获批的成片版本。';

  const canCompose = !composing && hasClips && videosReady;
  const canSubmit =
    artifactCurrent && !composing && !submitted && !currentApproved && openAnnotationCount === 0;
  const hasHistoryApproved = approved.some((item: ApprovedVersionInfo) => !item.current);

  return {
    status,
    name: STATUS_TEXT[status].name,
    description: STATUS_TEXT[status].description,
    canCompose,
    canSubmit,
    canResubmit: canSubmit && (Boolean(currentReview) || approved.length > 0),
    canDownloadApproved: approved.length > 0,
    currentApproved,
    disabledReason,
    contentVersion,
    artifactVersion,
    approvedVersions: approved,
    currentReview,
    hasArtifact,
    hasHistoryApproved,
    ...(body.historyAccessible && !currentApproved && approved.length > 0
      ? { historyNote: HISTORY_NOTE }
      : {}),
  };
}
