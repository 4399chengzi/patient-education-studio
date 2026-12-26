import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { WorkshopAccountsService, type Account } from './workshop.accounts.service';
import { WorkshopAuditService } from './workshop.audit.service';
import { WorkshopStore, recordEvent } from './workshop.store';
import { filmDuration } from './workshop.duration';
import { formatTimestamp, validateTimePoints } from '../../../shared/time-point';
import { isCurrentApproved, toVersion } from '../../../shared/approved-version';
import {
  REVIEW_ANNOTATION_TAG_LABELS,
  defaultStepForAnnotationTag,
  isReviewAnnotationStep,
  isReviewAnnotationTag,
  summarizeReturnAnnotations,
  type ReviewAnnotation,
  type ReviewAnnotationStep,
  type ReviewAnnotationTag,
} from '../../../shared/review-annotations';
import {
  PRECHECK_HIGH_RISK_SUBMIT_MESSAGE,
  type PrecheckIgnoredRisk,
} from '../../../shared/compliance-precheck';
import { deriveProjectTitle } from '../../../shared/project-title';
import { WorkshopPrecheckService } from './workshop.precheck.service';
import type {
  MyReviewItem,
  ReviewQueueItem,
  ReviewRecord,
  ReviewRecordItem,
  WorkshopProjectBody,
} from './workshop.types';

export interface ReviewRequest {
  decision?: string;
  note?: string;
  reviewer?: string;
  checks?: Record<string, unknown>;
  timePoints?: unknown;
  /** 同一次审核提交的幂等键：网络重试复用同一个键，只会产生一条审核决定。 */
  idempotencyKey?: string;
}

export interface ReviewAnnotationCreateRequest {
  time?: unknown;
  shotIndex?: unknown;
  tag?: unknown;
  comment?: unknown;
  step?: unknown;
}

type ReviewChecks = ReviewRecord['checks'];

const CHECK_KEYS: (keyof ReviewChecks)[] = [
  'medical',
  'wording',
  'audiovisual',
  'compliance',
];

/** 审核范围：只有工作流（chatMode=side）产出的成片参与医学审核，主聊天与旁聊不参与。 */
const reviewable = (body: WorkshopProjectBody): boolean => body.chatMode === 'side';
const NOT_REVIEWABLE = '只有工作流产出的成片参与医学审核，主聊天与旁聊不参与审核';

/** 任务已完成或状态已变化：重复审核一律拒绝，不覆盖已有结果。 */
const STALE_REVIEW_MESSAGE = '该审核任务已完成或状态已发生变化，请刷新后查看。';

const looksLikeRawUserId = (value: string | null | undefined): boolean =>
  Boolean(value && /^\d+$/u.test(value.trim()));

/** 展示人名：空值或原始数字用户 ID 一律映射为用户名/系统示例，不向前端暴露 ID。 */
function reviewerLabel(name: string | null | undefined, fallback = '系统示例'): string {
  const text = String(name ?? '').trim();
  if (!text || looksLikeRawUserId(text)) return fallback;
  return text;
}

const annotationPad = (index: number): string => String(index).padStart(2, '0');

/** 当前内容版本是否已有审核结论（已完成的任务不能再次审核）。 */
const isReviewed = (body: WorkshopProjectBody): boolean =>
  Boolean(body.review && body.review.version === body.contentVersion);

interface ReviewScope {
  ownerId: string | null;
  assigneeId: string | null;
  submittedVersion: number | null;
  body: WorkshopProjectBody;
}

interface ReviewBlock {
  kind: 'forbidden' | 'badrequest' | 'conflict';
  message: string;
}

/**
 * 统一的可审核判定：待审队列、待审负载与审核决定共用同一口径。
 * 权限、待审状态、任务有效性、送审版本、尚未完成缺一不可；返回 null 表示可审核。
 */
function reviewBlock(
  row: ReviewScope,
  reviewerId: string,
  allowAnyAssignee: boolean,
): ReviewBlock | null {
  if (!row.ownerId) {
    return { kind: 'badrequest', message: '该项目尚未分配归属，请先由开发者分配' };
  }
  if (row.ownerId === reviewerId) {
    return { kind: 'forbidden', message: '不能审核自己提交的作品' };
  }
  if (!allowAnyAssignee && row.assigneeId !== reviewerId) {
    return { kind: 'forbidden', message: '该成片未分配给你审核' };
  }
  const body = row.body;
  if (!reviewable(body)) return { kind: 'badrequest', message: NOT_REVIEWABLE };
  if (body.status === 'running') {
    return { kind: 'badrequest', message: '项目正在执行，请先暂停或等待完成' };
  }
  const artifact = body.artifact;
  if (!artifact) return { kind: 'badrequest', message: '请先合成当前版本成片' };
  if (artifact.version !== body.contentVersion) {
    return { kind: 'badrequest', message: '成片内容已变化，请重新合成后再审核' };
  }
  if (row.submittedVersion !== body.contentVersion) {
    return { kind: 'badrequest', message: '该成片尚未提交审核或提交版本已过期' };
  }
  if (body.status !== 'review' || isReviewed(body)) {
    return { kind: 'conflict', message: STALE_REVIEW_MESSAGE };
  }
  return null;
}

/** 审核记录稳定 ID：新记录用写入时的 id，历史记录按项目 + 版本 + 精确时间 + 位置派生。 */
const recordIdOf = (projectId: string, review: ReviewRecord, index: number): string =>
  review.id && review.id.length
    ? review.id
    : `legacy:${projectId}:${review.version}:${review.at}:${index}`;

function blockError(block: ReviewBlock): Error {
  if (block.kind === 'forbidden') return new ForbiddenException(block.message);
  if (block.kind === 'conflict') return new ConflictException(block.message);
  return new BadRequestException(block.message);
}

/**
 * 审核只接受人工提交，任何自动流程都不允许写入 approved：
 * 这里不读取也不写出 auto 字段，导出闸门还会拒掉带 auto 的历史记录。
 */
@Injectable()
export class WorkshopReviewService {
  private readonly logger = new Logger(WorkshopReviewService.name);

  constructor(
    private readonly store: WorkshopStore,
    private readonly accounts: WorkshopAccountsService,
    private readonly audit: WorkshopAuditService,
    private readonly precheck: WorkshopPrecheckService,
  ) {}

  /** 作品归属人提交审核：只有成片与当前内容版本一致才可提交；提交前自动触发医学合规自检。 */
  async submit(
    account: Account,
    projectId: string,
    input: { ignoreReason?: unknown } = {},
  ): Promise<WorkshopProjectBody> {
    const access = await this.store.access(projectId);
    if (!access) throw new BadRequestException('找不到这个项目');
    if (access.ownerId !== account.userId) {
      throw new ForbiddenException('只能提交自己的作品');
    }
    if (!reviewable(access.body)) throw new BadRequestException(NOT_REVIEWABLE);
    if (access.body.status === 'running') {
      throw new BadRequestException('项目正在执行，请先暂停或等待完成');
    }
    const openAnnotations = (access.body.reviewAnnotations ?? []).filter(
      (item) => item.status === 'open',
    );
    if (openAnnotations.length > 0) {
      throw new ConflictException(
        `还有 ${openAnnotations.length} 条审片修改意见未标记已改，请处理完成后再重新提交审核`,
      );
    }
    const artifact = access.body.artifact;
    if (!artifact) throw new BadRequestException('请先合成当前版本成片');
    if (artifact.version !== access.body.contentVersion) {
      throw new BadRequestException('成片内容已变化，请重新合成后再提交审核');
    }
    const ignoreReason = String(input?.ignoreReason ?? '').trim().slice(0, 1000);
    const report = await this.precheck.evaluateSaved(account.userId, projectId);
    const openHigh = report.findings.filter((finding) => finding.level === 'high');
    if (openHigh.length > 0 && ignoreReason.length < 2) {
      throw new ConflictException(PRECHECK_HIGH_RISK_SUBMIT_MESSAGE);
    }
    const assigneeId = await this.pickAssignee(account.userId, access.assigneeId);
    const assigneeName = assigneeId
      ? (await this.accounts.displayNames([assigneeId])).get(assigneeId) ?? assigneeId
      : null;
    const { body } = await this.store.update(account.userId, projectId, (current) => {
      if (this.precheck.signatureOfBody(current) !== report.contentSignature) {
        throw new ConflictException('内容已发生变化，请重新自检后再提交审核');
      }
      const annotations = Array.isArray(current.reviewAnnotations) ? current.reviewAnnotations : [];
      const lastRejected =
        current.review?.decision === 'changes'
          ? current.review
          : [...(current.reviews ?? [])]
              .reverse()
              .find((item) => item.decision === 'changes');
      const returnedIds = lastRejected?.returnedAnnotationIds ?? [];
      const needsVersionBump =
        annotations.length > 0 &&
        Boolean(lastRejected) &&
        returnedIds.length > 0 &&
        Boolean(current.artifact) &&
        Number(current.artifact?.version) === Number(current.contentVersion) &&
        Number(current.contentVersion) <= Number(lastRejected?.version);
      if (needsVersionBump && current.artifact) {
        const previousVersion = current.contentVersion;
        const nextVersion = previousVersion + 1;
        current.versions = [
          ...(current.versions ?? []),
          { ...current.artifact, review: current.review ?? lastRejected },
        ].slice(-20) as never;
        current.artifact = { ...current.artifact, version: nextVersion };
        current.contentVersion = nextVersion;
        recordEvent(
          current,
          `审片修改意见已处理完成，提交新版本 v${nextVersion} 进入医学审核`,
          'info',
        );
      }
      if (current.review && current.review.version === current.contentVersion) {
        if (current.review.decision === 'approved') {
          throw new BadRequestException('当前版本已通过审核，无需重复提交');
        }
        current.review = null;
      } else if (current.review) {
        current.review = null;
      }
      const now = new Date().toISOString();
      const ignored: PrecheckIgnoredRisk[] = openHigh.map((finding) => ({
        findingId: finding.id,
        reportId: report.id,
        stage: finding.stage,
        sceneIndex: finding.sceneIndex,
        shotIndex: finding.shotIndex,
        category: finding.category,
        level: finding.level,
        original: finding.original.slice(0, 600),
        reason: ignoreReason,
        at: now,
        by: account.userId,
      }));
      const previous = current.precheck || {};
      current.precheck = {
        ...previous,
        report,
        ignoredHighRisks:
          ignored.length > 0
            ? [...(previous.ignoredHighRisks || []), ...ignored].slice(-50)
            : previous.ignoredHighRisks || [],
        submission: {
          reportId: report.id,
          at: now,
          by: account.userId,
          contentVersion: current.contentVersion,
          high: report.summary.high,
          medium: report.summary.medium,
          passed: report.summary.passed,
          ignored,
          ignoreReason: ignored.length > 0 ? ignoreReason : '',
        },
      };
      current.status = 'review';
      current.phase = 'review';
      const precheckNote =
        report.summary.high > 0 || report.summary.medium > 0
          ? `；提交前自检：高风险 ${report.summary.high} 项、中风险 ${report.summary.medium} 项${
              ignored.length > 0 ? `，已记录 ${ignored.length} 项高风险忽略原因` : ''
            }`
          : '；提交前自检通过';
      recordEvent(
        current,
        `${
          assigneeName
            ? `已提交医学审核（v${current.contentVersion}），已自动分配给 ${assigneeName}`
            : `已提交医学审核（v${current.contentVersion}），暂无可分配的审核人，请联系开发者分配`
        }${precheckNote}`,
        assigneeName ? 'info' : 'warning',
      );
      return null;
    });
    await this.store.setAssignment(projectId, {
      submittedBy: account.userId,
      submittedVersion: body.contentVersion,
      assigneeId,
    });
    await this.audit.record(account.userId, account.role, 'review_submitted', 'project', projectId, {
      version: body.contentVersion,
      assignee: assigneeId,
      precheck: {
        reportId: report.id,
        high: report.summary.high,
        medium: report.summary.medium,
        passed: report.summary.passed,
        ignoredHigh: openHigh.length,
        ...(openHigh.length > 0 ? { ignoreReason } : {}),
      },
    });
    return body;
  }

  /** 审核人在审片时间点添加批注（仅当前待审任务可写，支持历史项目空值）。 */
  async addAnnotation(
    account: Account,
    projectId: string,
    dto: ReviewAnnotationCreateRequest,
  ): Promise<WorkshopProjectBody> {
    this.accounts.assertRole(account, 'reviewer');
    const tagRaw = dto?.tag;
    if (!isReviewAnnotationTag(tagRaw)) {
      throw new BadRequestException('请选择批注问题标签');
    }
    const tag: ReviewAnnotationTag = tagRaw;
    const comment = String(dto?.comment ?? '').trim().slice(0, 1000);
    if (comment.length < 2) {
      throw new BadRequestException('请填写具体修改意见（至少 2 个字）');
    }
    const time = Number(dto?.time);
    if (!Number.isFinite(time) || time < 0) {
      throw new BadRequestException('批注时间点无效');
    }
    let requestedStep: ReviewAnnotationStep | null = null;
    if (dto?.step !== undefined && dto?.step !== null && dto?.step !== '') {
      if (!isReviewAnnotationStep(dto.step)) {
        throw new BadRequestException('批注定位步骤无效');
      }
      requestedStep = dto.step;
    }
    const detail: Record<string, unknown> = {};
    const body = await this.store.decideReview(
      projectId,
      (row) => {
        if (row.ownerId === account.userId) {
          throw new ForbiddenException('不能审核自己提交的作品');
        }
        if (account.role !== 'developer' && row.assigneeId !== account.userId) {
          throw new ForbiddenException('该成片未分配给你审核');
        }
        const block = reviewBlock(row, account.userId, account.role === 'developer');
        if (block) throw blockError(block);
        const current = row.body;
        const duration = filmDuration(current.artifact);
        if (duration && time > duration + 0.5) {
          throw new BadRequestException(
            `批注时间点不能超过成片时长 ${formatTimestamp(duration)}`,
          );
        }
        const clips = Array.isArray(current.clips) ? current.clips : [];
        const shotCount = Math.max(
          1,
          current.storyboardPlan?.shots?.length ?? 0,
          clips.length,
        );
        const shotIndexRaw =
          dto?.shotIndex === undefined || dto?.shotIndex === null || dto?.shotIndex === ''
            ? 1
            : Number(dto.shotIndex);
        if (!Number.isInteger(shotIndexRaw) || shotIndexRaw < 1 || shotIndexRaw > shotCount) {
          throw new BadRequestException(`分镜编号需在 1-${shotCount} 之间`);
        }
        const step =
          requestedStep ??
          defaultStepForAnnotationTag(tag, {
            hasImages: clips.some((clip) => Boolean(clip.image)),
            hasVideos: clips.some((clip) => Boolean(clip.video)),
          });
        const annotation: ReviewAnnotation = {
          id: randomUUID(),
          time: Math.round(time * 10) / 10,
          shotIndex: shotIndexRaw,
          tag,
          step,
          comment,
          status: 'open',
          version: current.contentVersion || 1,
          createdBy: reviewerLabel(account.displayName, '系统示例'),
          createdById: account.userId,
          createdAt: new Date().toISOString(),
        };
        current.reviewAnnotations = [...(current.reviewAnnotations ?? []), annotation].slice(-200);
        detail.annotationId = annotation.id;
        detail.time = annotation.time;
        detail.shotIndex = annotation.shotIndex;
        detail.tag = annotation.tag;
        detail.step = annotation.step;
        detail.version = annotation.version;
        recordEvent(
          current,
          `审核人添加审片批注：镜头 ${annotationPad(annotation.shotIndex)} · ${formatTimestamp(annotation.time)} · ${
            REVIEW_ANNOTATION_TAG_LABELS[annotation.tag]
          }`,
          'info',
        );
        return { replay: false };
      },
      {
        actor: account.userId,
        actorRole: account.role,
        action: 'review_annotation_added',
        detail,
      },
    );
    this.logger.log(
      `项目 ${projectId} 新增审片批注（v${body.contentVersion}，${detail.annotationId}）`,
    );
    return body;
  }

  /** 制作人标记已改并填写修订说明；已验收批注不可再改。 */
  async reviseAnnotation(
    account: Account,
    projectId: string,
    annotationId: string,
    input: { revisionNote?: unknown },
  ): Promise<WorkshopProjectBody> {
    const revisionNote = String(input?.revisionNote ?? '').trim().slice(0, 600);
    if (revisionNote.length < 2) {
      throw new BadRequestException('请填写简短修订说明（至少 2 个字）');
    }
    const detail: Record<string, unknown> = { annotationId, revisionNote };
    const body = await this.store.decideReview(
      projectId,
      (row) => {
        if (!row.ownerId || row.ownerId !== account.userId) {
          throw new ForbiddenException('只能处理自己作品的审片意见');
        }
        const current = row.body;
        const annotations = Array.isArray(current.reviewAnnotations)
          ? current.reviewAnnotations
          : [];
        const target = annotations.find((item) => item.id === annotationId);
        if (!target) throw new NotFoundException('找不到这条批注');
        if (target.status === 'verified') {
          throw new ConflictException('该批注已验收通过，无需重复标记');
        }
        const actorName = reviewerLabel(account.displayName, '系统示例');
        target.status = 'revised';
        target.revisionNote = revisionNote;
        target.revisedBy = actorName;
        target.revisedById = account.userId;
        target.revisedAt = new Date().toISOString();
        target.revisedVersion = current.contentVersion || 1;
        detail.version = current.contentVersion || 1;
        detail.shotIndex = target.shotIndex;
        detail.time = target.time;
        recordEvent(
          current,
          `制作人标记已改：镜头 ${annotationPad(target.shotIndex)} · ${formatTimestamp(target.time)}（${actorName}）`,
          'info',
        );
        return { replay: false };
      },
      {
        actor: account.userId,
        actorRole: account.role,
        action: 'review_annotation_revised',
        detail,
      },
    );
    this.logger.log(`项目 ${projectId} 批注 ${annotationId} 已标记修改`);
    return body;
  }

  /** 审核人在新版本审片中逐条确认验收，或退回重改。 */
  async verifyAnnotation(
    account: Account,
    projectId: string,
    annotationId: string,
    input: { accepted?: unknown; note?: unknown },
  ): Promise<WorkshopProjectBody> {
    this.accounts.assertRole(account, 'reviewer');
    const accepted = input?.accepted === true;
    const note = String(input?.note ?? '').trim().slice(0, 300);
    const detail: Record<string, unknown> = { annotationId, accepted };
    const body = await this.store.decideReview(
      projectId,
      (row) => {
        if (row.ownerId === account.userId) {
          throw new ForbiddenException('不能审核自己提交的作品');
        }
        if (account.role !== 'developer' && row.assigneeId !== account.userId) {
          throw new ForbiddenException('该成片未分配给你审核');
        }
        const block = reviewBlock(row, account.userId, account.role === 'developer');
        if (block) throw blockError(block);
        const current = row.body;
        const annotations = Array.isArray(current.reviewAnnotations)
          ? current.reviewAnnotations
          : [];
        const target = annotations.find((item) => item.id === annotationId);
        if (!target) throw new NotFoundException('找不到这条批注');
        const actorName = reviewerLabel(account.displayName, '系统示例');
        const now = new Date().toISOString();
        detail.shotIndex = target.shotIndex;
        detail.time = target.time;
        detail.version = current.contentVersion || 1;
        if (accepted) {
          if (target.status === 'verified') return { replay: true };
          if (target.status !== 'revised') {
            throw new BadRequestException('制作人尚未标记已改，无法确认验收');
          }
          target.status = 'verified';
          target.verifiedBy = actorName;
          target.verifiedAt = now;
          target.verifiedVersion = current.contentVersion || 1;
          recordEvent(
            current,
            `审核人确认验收批注：镜头 ${annotationPad(target.shotIndex)} · ${formatTimestamp(target.time)}`,
            'success',
          );
        } else {
          if (target.status === 'open') {
            throw new BadRequestException('该批注当前无需退回重改');
          }
          const reopenNote = note || '验收未通过，请继续修改';
          target.status = 'open';
          target.reopenNote = reopenNote;
          target.reopenedBy = actorName;
          target.reopenedAt = now;
          target.reopenCount = (target.reopenCount ?? 0) + 1;
          target.verifiedBy = null;
          target.verifiedAt = undefined;
          target.verifiedVersion = undefined;
          detail.reopenNote = reopenNote;
          recordEvent(
            current,
            `审核人退回重改批注：镜头 ${annotationPad(target.shotIndex)} · ${formatTimestamp(target.time)}（${reopenNote}）`,
            'warning',
          );
        }
        detail.note = note;
        return { replay: false };
      },
      {
        actor: account.userId,
        actorRole: account.role,
        action: accepted ? 'review_annotation_verified' : 'review_annotation_reopened',
        detail,
      },
    );
    this.logger.log(
      `项目 ${projectId} 批注 ${annotationId} ${accepted ? '验收通过' : '退回重改'}`,
    );
    return body;
  }

  /** 各审核人当前待审成片数：与待审队列同一口径，只算真正可审核的任务。 */
  private async pendingLoads(): Promise<Map<string, number>> {
    const all = await this.store.listAllCompact(200);
    const loads = new Map<string, number>();
    for (const row of all) {
      if (!row.assigneeId) continue;
      if (reviewBlock(row, row.assigneeId, false) !== null) continue;
      loads.set(row.assigneeId, (loads.get(row.assigneeId) ?? 0) + 1);
    }
    return loads;
  }

  /**
   * 自动分配审核人：已有有效审核人则保留；否则选待审成片最少的审核人，
   * 并列时取最近活跃的；没有可用审核人时留空，由开发者手动分配。
   */
  private async pickAssignee(authorId: string, current: string | null): Promise<string | null> {
    const candidates = (await this.accounts.list()).filter(
      (item) =>
        item.status === 'active' &&
        item.userId !== authorId &&
        this.accounts.hasRole(item, 'reviewer'),
    );
    if (current && candidates.some((item) => item.userId === current)) return current;
    if (!candidates.length) return null;
    const loads = await this.pendingLoads();
    const sorted = [...candidates].sort((a, b) => {
      const diff = (loads.get(a.userId) ?? 0) - (loads.get(b.userId) ?? 0);
      if (diff !== 0) return diff;
      const seenA = a.lastSeenAt ? Date.parse(a.lastSeenAt) : 0;
      const seenB = b.lastSeenAt ? Date.parse(b.lastSeenAt) : 0;
      if (seenA !== seenB) return seenB - seenA;
      return a.userId < b.userId ? -1 : 1;
    });
    return sorted[0].userId;
  }

  /**
   * 审核决定：审核人取当前登录账号，禁止自审；审核角色只能处理分配给自己的成片，
   * 开发者可处理任意非本人作品。权限、任务有效性、送审版本与「尚未完成」全部在
   * 行锁事务内重新校验，结论与审计同一事务写入；已完成的任务直接拒绝，不覆盖已有结果。
   */
  async decide(
    account: Account,
    projectId: string,
    dto: ReviewRequest,
  ): Promise<WorkshopProjectBody> {
    this.accounts.assertRole(account, 'reviewer');
    const decision = String(dto.decision ?? '');
    if (decision !== 'approved' && decision !== 'changes') {
      throw new BadRequestException('审核决定无效');
    }
    const note = String(dto.note ?? '').trim().slice(0, 2000);
    const rawChecks: Record<string, unknown> = dto.checks ?? {};
    const checks: ReviewChecks = {
      medical: rawChecks.medical === true,
      wording: rawChecks.wording === true,
      audiovisual: rawChecks.audiovisual === true,
      compliance: rawChecks.compliance === true,
    };
    if (decision === 'approved' && !CHECK_KEYS.every((key) => checks[key])) {
      throw new BadRequestException('四项检查需全部确认后才能通过');
    }
    const rawTimePoints = Array.isArray(dto.timePoints)
      ? dto.timePoints.map((item) => String(item ?? '')).join(',')
      : '';
    const detail: Record<string, unknown> = { note: note.slice(0, 200), timePoints: [] };
    const idempotencyKey = typeof dto.idempotencyKey === 'string'
      ? dto.idempotencyKey.trim().slice(0, 80)
      : '';
    if (idempotencyKey) detail.idempotencyKey = idempotencyKey;
    const body = await this.store.decideReview(
      projectId,
      (row) => {
        // 先做审核范围校验：重放也不能绕过「非本人 + 已分配/开发者」。
        if (row.ownerId === account.userId) {
          throw new ForbiddenException('不能审核自己提交的作品');
        }
        if (account.role !== 'developer' && row.assigneeId !== account.userId) {
          throw new ForbiddenException('该成片未分配给你审核');
        }
        // 幂等重放：同一个幂等键已经产生过决定，直接返回已有结果，不新增记录、不覆盖结论。
        if (idempotencyKey) {
          const replayed = (row.body.reviews ?? []).some(
            (item) => item.idempotencyKey === idempotencyKey,
          );
          if (replayed) return { replay: true };
        }
        // 同一版本成片的「通过」操作幂等：重复请求/网络重试直接返回已有结论，
        // 不再写入 reviews、工作档案事件或 audit_log。
        if (decision === 'approved' && isCurrentApproved(row.body)) {
          return { replay: true };
        }
        const block = reviewBlock(row, account.userId, account.role === 'developer');
        if (block) throw blockError(block);
        const current = row.body;
        const actorName = reviewerLabel(account.displayName, '系统示例');
        const now = new Date().toISOString();
        const annotations: ReviewAnnotation[] = Array.isArray(current.reviewAnnotations)
          ? current.reviewAnnotations.map((item) => ({ ...item }))
          : [];
        let finalNote = note;
        let returnedAnnotationIds: string[] = [];
        let verifiedAnnotationCount = 0;
        if (decision === 'changes') {
          const unresolved = annotations.filter((item) => item.status !== 'verified');
          if (unresolved.length > 0) {
            if (!finalNote) finalNote = summarizeReturnAnnotations(unresolved);
            annotations.forEach((item) => {
              if (item.status === 'revised') {
                item.status = 'open';
                item.reopenedAt = now;
                item.reopenedBy = actorName;
                item.reopenNote = '随本轮成片退回继续修改';
                item.reopenCount = (item.reopenCount ?? 0) + 1;
              }
            });
            current.reviewAnnotations = annotations.slice(-200);
            returnedAnnotationIds = annotations
              .filter((item) => item.status === 'open')
              .map((item) => item.id);
          } else if (!finalNote) {
            throw new BadRequestException('退回修改需要填写原因');
          }
        } else {
          const unfinished = annotations.filter((item) => item.status !== 'verified');
          if (unfinished.length > 0) {
            throw new BadRequestException(
              `还有 ${unfinished.length} 条审片批注未解决或待验收，请先逐条确认验收后再通过`,
            );
          }
          verifiedAnnotationCount = annotations.length;
        }
        // 格式、顺序与时长校验全部在事务内按服务端可信的当前送审成片执行，不信任客户端时长。
        const checked = validateTimePoints(rawTimePoints, filmDuration(current.artifact));
        if (checked.ok === false) throw new BadRequestException(checked.message);
        const timePoints: string[] = checked.values;
        const returnList = annotations
          .filter((item) => returnedAnnotationIds.includes(item.id))
          .map((item) => ({
            id: item.id,
            time: item.time,
            shotIndex: item.shotIndex,
            tag: item.tag,
            step: item.step,
            comment: item.comment.slice(0, 300),
          }));
        detail.note = finalNote.slice(0, 200);
        detail.timePoints = timePoints;
        detail.returnedCount = returnedAnnotationIds.length;
        if (returnList.length > 0) detail.returnList = returnList;
        const review: ReviewRecord = {
          id: randomUUID(),
          ...(idempotencyKey ? { idempotencyKey } : {}),
          decision: decision as 'approved' | 'changes',
          note: finalNote,
          reviewer: actorName,
          reviewerId: account.userId,
          timePoints,
          checks,
          version: current.contentVersion,
          at: now,
          ...(returnedAnnotationIds.length > 0
            ? { returnedAnnotationIds }
            : {}),
          ...(decision === 'approved' && verifiedAnnotationCount > 0
            ? { verifiedAnnotationCount }
            : {}),
        };
        current.review = review;
        current.reviews = [...(current.reviews ?? []), review].slice(-20);
        current.status = decision === 'approved' ? 'approved' : 'changes';
        detail.version = current.contentVersion;
        recordEvent(
          current,
          decision === 'approved'
            ? `医学成片审核通过（审核人：${actorName}）${
                verifiedAnnotationCount > 0
                  ? `，已验收 ${verifiedAnnotationCount} 条批注`
                  : ''
              }`
            : `医学审核退回修改（审核人：${actorName}）${
                returnedAnnotationIds.length > 0
                  ? `，退回清单 ${returnedAnnotationIds.length} 条批注`
                  : ''
              }`,
          decision === 'approved' ? 'success' : 'warning',
        );
        return { replay: false };
      },
      {
        actor: account.userId,
        actorRole: account.role,
        action: decision === 'approved' ? 'review_approved' : 'review_rejected',
        detail,
      },
    );
    this.logger.log(`项目 ${projectId} 审核结论 ${decision}（v${body.contentVersion}，${account.userId}）`);
    return body;
  }

  /**
   * 开发者分配审核人。审核队列只收「提交版本 = 当前内容版本」的成片，
   * 未提交或提交版本过期的成片分配后审核人那边看不到，所以分配时补齐提交信息。
   */
  async assign(actor: Account, projectId: string, assigneeUserId: string): Promise<void> {
    this.accounts.assertRole(actor, 'developer');
    const access = await this.store.access(projectId);
    if (!access) throw new BadRequestException('找不到这个项目');
    if (!reviewable(access.body)) throw new BadRequestException(NOT_REVIEWABLE);
    if (!assigneeUserId) throw new BadRequestException('请选择审核人');
    if (!access.ownerId) {
      throw new BadRequestException('该项目尚未分配归属，请先分配归属人');
    }
    if (access.ownerId === assigneeUserId) {
      throw new BadRequestException('不能把作品分配给作者本人审核');
    }
    const target = await this.accounts.find(assigneeUserId);
    if (!target || target.status === 'disabled') throw new BadRequestException('审核人账号无效');
    if (!this.accounts.hasRole(target, 'reviewer')) {
      throw new BadRequestException('该账号没有审核角色');
    }
    const artifact = access.body.artifact;
    if (!artifact) throw new BadRequestException('该作品还没有合成成片，无法分配审核');
    if (artifact.version !== access.body.contentVersion) {
      throw new BadRequestException('成片内容已变化，请重新合成后再分配审核');
    }
    if (access.body.status === 'running') {
      throw new BadRequestException('项目正在执行，请先暂停或等待完成');
    }
    if (isReviewed(access.body)) {
      throw new BadRequestException('当前版本已审核完成，无需重新分配；如需重审请由作者重新提交');
    }
    const needsSubmit = access.submittedVersion !== access.body.contentVersion;
    await this.store.update(access.ownerId, projectId, (current) => {
      current.status = 'review';
      current.phase = 'review';
      recordEvent(
        current,
        `开发者 ${actor.displayName} 已把成片（v${current.contentVersion}）分配给 ${target.displayName} 审核`,
        'info',
      );
      return null;
    });
    await this.store.setAssignment(projectId, {
      assigneeId: assigneeUserId,
      ...(needsSubmit
        ? { submittedBy: actor.userId, submittedVersion: access.body.contentVersion }
        : {}),
    });
    await this.audit.record(actor.userId, actor.role, 'review_assigned', 'project', projectId, {
      after: assigneeUserId,
      submitted: needsSubmit,
    });
  }

  private toQueueItem(
    id: string,
    body: WorkshopProjectBody,
    ownerId: string | null,
    assigneeId: string | null,
    submittedVersion: number | null,
    updatedAt: string,
  ): ReviewQueueItem {
    const title = deriveProjectTitle(body);
    return {
      id,
      title,
      displayTitle: title,
      ownerId,
      ownerName: null,
      assigneeId,
      status: body.status,
      phase: body.phase,
      contentVersion: body.contentVersion,
      submittedVersion,
      artifact: body.artifact
        ? { url: body.artifact.url, subtitle: body.artifact.subtitle, version: body.artifact.version }
        : null,
      review: body.review ?? null,
      brief: (body.brief || '').slice(0, 200),
      hasScript: Boolean(body.scriptPlan),
      hasStoryboard: Boolean(body.storyboardPlan) || (body.clips?.length ?? 0) > 0,
      sourceCount: body.sources?.length ?? 0,
      annotationCount: (body.reviewAnnotations ?? []).length,
      pendingAnnotationCount: (body.reviewAnnotations ?? []).filter(
        (item) => item.status !== 'verified',
      ).length,
      updatedAt,
    };
  }

  /** 审核队列：只收真正可审核的任务（待审状态、当前版本成片、尚未完成）；已通过/已退回不再出现。 */
  async queue(account: Account): Promise<ReviewQueueItem[]> {
    this.accounts.assertRole(account, 'reviewer');
    const all = await this.store.listAllCompact(200);
    const allowAny = account.role === 'developer';
    const items = all
      .filter((row) => reviewBlock(row, account.userId, allowAny) === null)
      .map((row) =>
        this.toQueueItem(
          row.id,
          row.body,
          row.ownerId,
          row.assigneeId,
          row.submittedVersion ?? null,
          row.updatedAt,
        ),
      );
    const names = await this.accounts.displayNames(items.map((item) => item.ownerId));
    return items.map((item) => ({
      ...item,
      ownerName: item.ownerId ? reviewerLabel(names.get(item.ownerId) ?? item.ownerName, '系统示例') : null,
    }));
  }

  /** 审核记录：审核角色看自己做出的决定，开发者看全部。 */
  async records(account: Account): Promise<ReviewRecordItem[]> {
    this.accounts.assertRole(account, 'reviewer');
    const all = await this.store.listAllCompact(200);
    const items: ReviewRecordItem[] = [];
    for (const row of all) {
      if (!reviewable(row.body)) continue;
      const title = deriveProjectTitle(row.body);
      const reviews = row.body.reviews ?? [];
      reviews.forEach((review, index) => {
        if (account.role !== 'developer' && review.reviewerId !== account.userId) return;
        items.push({
          id: recordIdOf(row.id, review, index),
          round: index + 1,
          projectId: row.id,
          projectTitle: title,
          displayTitle: title,
          ownerId: row.ownerId,
          ownerName: null,
          decision: review.decision,
          reviewer: review.reviewer,
          reviewerId: review.reviewerId ?? null,
          note: review.note,
          timePoints: review.timePoints ?? [],
          version: review.version,
          at: review.at,
          ...(review.returnedAnnotationIds?.length
            ? { returnedAnnotationIds: review.returnedAnnotationIds }
            : {}),
          ...(typeof review.verifiedAnnotationCount === 'number'
            ? { verifiedAnnotationCount: review.verifiedAnnotationCount }
            : {}),
        });
      });
    }
    const names = await this.accounts.displayNames(items.map((item) => item.ownerId));
    const reviewerNames = await this.accounts.displayNames(items.map((item) => item.reviewerId));
    return items
      .map((item) => {
        const ownerName = item.ownerId
          ? reviewerLabel(names.get(item.ownerId) ?? item.ownerName, '系统示例')
          : null;
        const storedReviewer = reviewerLabel(item.reviewer, '');
        const reviewer = storedReviewer || (
          item.reviewerId
            ? reviewerLabel(reviewerNames.get(item.reviewerId), '系统示例')
            : '系统示例'
        );
        return { ...item, ownerName, reviewer };
      })
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, 100);
  }

  /** 我的审核结果：自己作品收到的审核意见。 */
  async myResults(account: Account): Promise<MyReviewItem[]> {
    const all = await this.store.listAllCompact(200);
    const items: MyReviewItem[] = all
      .filter((row) => row.ownerId === account.userId && reviewable(row.body))
      .map((row) => {
        const title = deriveProjectTitle(row.body);
        return {
          id: row.id,
          title,
          displayTitle: title,
          ownerId: row.ownerId,
          ownerName: null,
          status: row.body.status,
          contentVersion: row.body.contentVersion,
          artifact: row.body.artifact
            ? {
                url: row.body.artifact.url,
                subtitle: row.body.artifact.subtitle,
                version: row.body.artifact.version,
              }
            : null,
          review: row.body.review ?? null,
          assigneeId: row.assigneeId,
          updatedAt: row.updatedAt,
        };
      });
    const names = await this.accounts.displayNames(items.map((item) => item.ownerId));
    return items.map((item) => ({
      ...item,
      ownerName: item.ownerId ? reviewerLabel(names.get(item.ownerId) ?? item.ownerName, '系统示例') : null,
    }));
  }
}

/** 成片导出闸门：只有当前版本经人工四项检查通过才允许下载。 */
export function assertExportable(body: WorkshopProjectBody): void {
  const review = body.review;
  const artifact = body.artifact;
  if (
    body.chatMode !== 'side' ||
    !artifact ||
    !review ||
    review.decision !== 'approved' ||
    review.auto === true ||
    review.version !== body.contentVersion ||
    toVersion(artifact.version) !== toVersion(body.contentVersion) ||
    !review.checks ||
    !review.checks.medical ||
    !review.checks.wording ||
    !review.checks.audiovisual ||
    !review.checks.compliance
  ) {
    throw new BadRequestException('当前版本需通过医学成片审核后才能正式导出');
  }
}
