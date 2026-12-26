import { formatTimestamp } from './time-point';

export const REVIEW_ANNOTATION_TAGS = [
  'medical',
  'wording',
  'visual',
  'audio',
  'compliance',
] as const;
export type ReviewAnnotationTag = (typeof REVIEW_ANNOTATION_TAGS)[number];

export const REVIEW_ANNOTATION_TAG_LABELS: Record<ReviewAnnotationTag, string> = {
  medical: '医学事实',
  wording: '文案口播',
  visual: '画面瑕疵',
  audio: '字幕音效',
  compliance: '合规声明',
};

export const REVIEW_ANNOTATION_STEPS = ['script', 'storyboard', 'images', 'videos'] as const;
export type ReviewAnnotationStep = (typeof REVIEW_ANNOTATION_STEPS)[number];

export const REVIEW_ANNOTATION_STEP_LABELS: Record<ReviewAnnotationStep, string> = {
  script: 'STEP 02 科普剧本',
  storyboard: 'STEP 03 分镜脚本',
  images: 'STEP 04 分镜参考图',
  videos: 'STEP 05 有声片段',
};

export const REVIEW_ANNOTATION_STEP_NUMBERS: Record<ReviewAnnotationStep, string> = {
  script: 'STEP 02',
  storyboard: 'STEP 03',
  images: 'STEP 04',
  videos: 'STEP 05',
};

export const REVIEW_ANNOTATION_STATUSES = ['open', 'revised', 'verified'] as const;
export type ReviewAnnotationStatus = (typeof REVIEW_ANNOTATION_STATUSES)[number];

export const REVIEW_ANNOTATION_STATUS_LABELS: Record<ReviewAnnotationStatus, string> = {
  open: '待修改',
  revised: '已改待验收',
  verified: '已验收',
};

export interface ReviewAnnotation {
  id: string;
  /** 成片时间点（秒，保留 1 位小数） */
  time: number;
  /** 命中的分镜编号（从 1 开始） */
  shotIndex: number;
  tag: ReviewAnnotationTag;
  step: ReviewAnnotationStep;
  comment: string;
  status: ReviewAnnotationStatus;
  /** 提出批注时的内容版本 */
  version: number;
  createdBy: string;
  createdById?: string | null;
  createdAt: string;
  /** 制作人标记已改的修订说明 */
  revisionNote?: string;
  revisedBy?: string | null;
  revisedById?: string | null;
  revisedAt?: string;
  revisedVersion?: number;
  /** 审核人确认验收信息 */
  verifiedBy?: string | null;
  verifiedAt?: string;
  verifiedVersion?: number;
  /** 审核人验收不通过 / 退回重改信息 */
  reopenNote?: string;
  reopenedBy?: string | null;
  reopenedAt?: string;
  reopenCount?: number;
}

export interface ReviewAnnotationCreateInput {
  time: number;
  shotIndex: number;
  tag: ReviewAnnotationTag;
  comment: string;
  step?: ReviewAnnotationStep;
}

export interface ReviewAnnotationVerifyInput {
  accepted: boolean;
  note?: string;
}

export const isReviewAnnotationTag = (value: unknown): value is ReviewAnnotationTag =>
  typeof value === 'string' && (REVIEW_ANNOTATION_TAGS as readonly string[]).includes(value);

export const isReviewAnnotationStep = (value: unknown): value is ReviewAnnotationStep =>
  typeof value === 'string' && (REVIEW_ANNOTATION_STEPS as readonly string[]).includes(value);

export const annotationStatusLabel = (annotation: ReviewAnnotation): string => {
  if (annotation.status === 'open' && annotation.reopenedAt) return '退回重改';
  return REVIEW_ANNOTATION_STATUS_LABELS[annotation.status];
};

export const defaultStepForAnnotationTag = (
  tag: ReviewAnnotationTag,
  context: { hasImages?: boolean; hasVideos?: boolean } = {},
): ReviewAnnotationStep => {
  if (tag === 'medical' || tag === 'compliance') return 'script';
  if (tag === 'visual') return context.hasImages ? 'images' : 'storyboard';
  if (tag === 'audio') return context.hasVideos ? 'videos' : 'storyboard';
  return 'storyboard';
};

export const countResolvedAnnotations = (annotations?: ReviewAnnotation[] | null): number =>
  (annotations || []).filter((item) => item.status !== 'open').length;

export const countUnresolvedAnnotations = (annotations?: ReviewAnnotation[] | null): number =>
  (annotations || []).filter((item) => item.status === 'open').length;

export const countPendingVerification = (annotations?: ReviewAnnotation[] | null): number =>
  (annotations || []).filter((item) => item.status === 'revised').length;

export const countVerifiedAnnotations = (annotations?: ReviewAnnotation[] | null): number =>
  (annotations || []).filter((item) => item.status === 'verified').length;

/** 审核退回时自动汇总未解决批注生成退回说明（无手填意见时使用）。 */
export const summarizeReturnAnnotations = (
  annotations: ReviewAnnotation[],
  maxItems = 3,
): string => {
  const unresolved = annotations.filter((item) => item.status !== 'verified');
  if (!unresolved.length) return '';
  const head = unresolved.slice(0, maxItems).map((item) => {
    const tag = REVIEW_ANNOTATION_TAG_LABELS[item.tag] || item.tag;
    const comment = Array.from(item.comment || '').slice(0, 28).join('');
    return `${formatTimestamp(item.time)} 镜头${String(item.shotIndex).padStart(2, '0')} ${tag}：${comment}`;
  });
  const more = unresolved.length > maxItems ? ` 等共 ${unresolved.length} 条` : '';
  return `退回修改清单（${unresolved.length} 条）：${head.join('；')}${more}`;
};
