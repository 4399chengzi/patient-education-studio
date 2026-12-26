import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  MATERIAL_REVIEW_DECISION_LABELS,
  MATERIAL_REVIEW_DECISIONS,
  MATERIAL_REVIEW_SCOPES,
  MATERIAL_REVIEW_SCOPE_LABELS,
  isMaterialIssueAuthorizationLocked,
  materialComplianceSummary,
  normalizeMaterialReviewTasks,
  recomputeMaterialComplianceAssessment,
  type MaterialComplianceEvidence,
  type MaterialComplianceIssue,
  type MaterialManualReviewStatus,
  type MaterialReviewDecision,
  type MaterialReviewIssueSnapshot,
  type MaterialReviewMaterialSnapshot,
  type MaterialReviewScope,
  type MaterialReviewTask,
  type MaterialSourceVerificationState,
  type MaterialUsagePermission,
  type MaterialComplianceMaterial,
} from '../../../shared/material-compliance';
import {
  createEmptyPreparation,
  isAnnotatedUserTextReference,
  normalizePreparation,
  type PreparationState,
  type PreparationReference,
} from '../../../shared/preparation';
import { deriveProjectTitle } from '../../../shared/project-title';
import { WorkshopAccountsService, type Account } from './workshop.accounts.service';
import { WorkshopAuditService } from './workshop.audit.service';
import { WorkshopAdminConfigService } from './workshop.admin-config.service';
import { WorkshopStore } from './workshop.store';

export interface MaterialReviewQueueItem {
  taskId: string;
  taskType: 'material';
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
  status: MaterialManualReviewStatus;
  requestedBy: string;
  requestedByName: string;
  requestedAt: string;
  assigneeId: string | null;
  assigneeName: string | null;
  authorizationLocked: boolean;
}

export interface MaterialReviewRecordItem {
  taskId: string;
  taskType: 'material';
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
  status: MaterialManualReviewStatus;
  decision: MaterialReviewDecision;
  decisionLabel: string;
  scope?: MaterialReviewScope;
  scopeLabel?: string;
  note: string;
  requestedBy: string;
  requestedByName: string;
  requestedAt: string;
  decidedBy: string;
  decidedByName: string;
  decidedAt: string;
  assigneeId: string | null;
  assigneeName: string | null;
  authorizationLocked: boolean;
}

interface MaterialReviewDecideInput {
  decision?: unknown;
  scope?: unknown;
  note?: unknown;
}

const nowIso = (): string => new Date().toISOString();

function pushEvent(body: { events?: unknown[] }, message: string, kind = 'info'): void {
  const events = Array.isArray(body.events) ? body.events : [];
  body.events = [
    ...events,
    { id: randomUUID(), at: nowIso(), kind, message },
  ].slice(-300);
}

function sourceVerificationOf(
  reference: PreparationReference | undefined,
): MaterialSourceVerificationState {
  if (!reference) return 'UNVERIFIED';
  if (
    ((reference.sourceType === 'USER_INPUT' || reference.kind === 'text') &&
      !isAnnotatedUserTextReference(reference)) ||
    reference.sourceVerification.status === 'unverified'
  ) {
    return 'UNVERIFIED';
  }
  if (reference.sourceVerification.status === 'verified') return 'VERIFIED';
  if (reference.sourceVerification.status === 'failed') return 'FAILED';
  return 'PENDING';
}

function usagePermissionOf(
  material: MaterialComplianceMaterial | undefined,
  reference: PreparationReference | undefined,
): MaterialUsagePermission {
  if (material) return material.usagePermission;
  if (!reference || reference.kind !== 'internal') return 'NOT_APPLICABLE';
  return 'REVIEW_REQUIRED';
}

function issueSnapshotOf(issue: MaterialComplianceIssue): MaterialReviewIssueSnapshot {
  return {
    issueId: issue.issueId,
    severity: issue.severity,
    category: issue.category,
    dimension: issue.dimension,
    targetId: issue.targetId,
    ...(issue.materialId ? { materialId: issue.materialId } : {}),
    ...(issue.originalText ? { originalText: issue.originalText } : {}),
    reason: issue.reason,
    ...(issue.suggestion ? { suggestion: issue.suggestion } : {}),
    ...(issue.suggestedText !== undefined ? { suggestedText: issue.suggestedText } : {}),
    ...(issue.suggestedScope ? { suggestedScope: issue.suggestedScope } : {}),
    authorizationLocked: isMaterialIssueAuthorizationLocked(issue),
  };
}

@Injectable()
export class WorkshopMaterialReviewService {
  constructor(
    private readonly store: WorkshopStore,
    private readonly accounts: WorkshopAccountsService,
    private readonly audit: WorkshopAuditService,
    private readonly adminConfig: WorkshopAdminConfigService,
  ) {}

  private currentPrep(body: { preparation?: unknown }): PreparationState {
    return normalizePreparation(body.preparation || createEmptyPreparation());
  }

  private assertEditable(body: {
    strategyPlan?: unknown;
    scriptPlan?: unknown;
    storyboardPlan?: unknown;
    clips?: unknown[];
    editPlan?: unknown;
    artifact?: unknown;
    review?: unknown;
    status?: string;
  }): void {
    const hasDownstream = Boolean(
      body.scriptPlan ||
        body.storyboardPlan ||
        (body.clips?.length ?? 0) > 0 ||
        body.editPlan ||
        body.artifact ||
        body.review,
    );
    if (hasDownstream) {
      throw new BadRequestException(
        '当前工作流已生成剧本、分镜、图片、视频或成片，无法再修改创作准备；请创建新版本继续修改',
      );
    }
    if (body.status === 'running') {
      throw new BadRequestException('工作流正在运行，请先暂停或等待完成');
    }
  }

  async pickAssignee(requesterId: string, current?: string | null): Promise<string | null> {
    const config = await this.adminConfig.materialReviewerConfig();
    const roster = new Set(config.reviewerIds);
    let candidates = (await this.accounts.list()).filter(
      (item: Account) =>
        item.status === 'active' &&
        item.userId !== requesterId &&
        this.accounts.hasRole(item, 'reviewer'),
    );
    if (config.mode === 'roster' && roster.size) {
      candidates = candidates.filter((item: Account) => roster.has(item.userId));
    }
    if (current && candidates.some((item: Account) => item.userId === current)) return current;
    if (!candidates.length) return null;
    const rows = await this.store.listMaterialReviewRows(200);
    const loads = new Map<string, number>();
    for (const row of rows) {
      const prep = this.currentPrep(row.body);
      for (const task of prep.materialReviewTasks || []) {
        if (task.status !== 'pending' || !task.assigneeId) continue;
        loads.set(task.assigneeId, (loads.get(task.assigneeId) || 0) + 1);
      }
    }
    const sorted = [...candidates].sort((a: Account, b: Account) => {
      const diff = (loads.get(a.userId) || 0) - (loads.get(b.userId) || 0);
      if (diff !== 0) return diff;
      const seenA = a.lastSeenAt ? Date.parse(a.lastSeenAt) : 0;
      const seenB = b.lastSeenAt ? Date.parse(b.lastSeenAt) : 0;
      if (seenA !== seenB) return seenB - seenA;
      return a.userId < b.userId ? -1 : 1;
    });
    return sorted[0].userId;
  }

  private syncAssessmentAfterDecision(next: PreparationState): void {
    const assessment = next.materialCompliance;
    if (!assessment) return;
    const recomputed = recomputeMaterialComplianceAssessment(assessment, next.references);
    next.materialCompliance = recomputed;
    for (const reference of next.references) {
      const material = recomputed.materials.find(
        (item: MaterialComplianceMaterial) => item.materialId === reference.id,
      );
      if (!material) continue;
      const status =
        material.status === 'PASS'
          ? 'passed'
          : material.status === 'BLOCKED' || material.status === 'ERROR'
            ? 'blocked'
            : 'warning';
      reference.precheck = {
        ...reference.precheck,
        status,
        complianceStatus: material.status,
        assessmentId: recomputed.assessmentId,
        requiresHumanReview: recomputed.requiresHumanReview,
        summary: materialComplianceSummary(
          material.status,
          recomputed.issues.filter(
            (issue: MaterialComplianceIssue) => issue.materialId === reference.id,
          ),
          material.sourceVerification !== 'VERIFIED' ? 1 : 0,
        ),
      };
    }
    const counted = next.references.map((reference) => reference.precheck);
    next.precheck = {
      ...next.precheck,
      complianceStatus: recomputed.status,
      assessmentId: recomputed.assessmentId,
      policyVersion: recomputed.policyVersion,
      requiresHumanReview: recomputed.requiresHumanReview,
      passed: counted.filter((item) => item.status === 'passed').length,
      warning: counted.filter((item) => item.status === 'warning').length,
      blocked: counted.filter((item) => item.status === 'blocked').length,
    };
    next.demand = {
      ...next.demand,
      confirmed: false,
      confirmedAt: undefined,
      confirmedBy: undefined,
    };
  }

  /** 提交人工复核：只接受非阻断且非授权限制类风险；任务分配给审核角色，不直接清除风险。 */
  async request(
    actor: Account,
    projectId: string,
    issueId: string,
    note?: string,
  ): Promise<PreparationState> {
    const body = await this.store.get(actor.userId, projectId);
    this.assertEditable(body);
    const prep = this.currentPrep(body);
    const assessment = prep.materialCompliance;
    if (!assessment) throw new BadRequestException('请先运行资料合规预审，再申请人工复核');
    const issue = assessment.issues.find(
      (item: MaterialComplianceIssue) => item.issueId === issueId,
    );
    if (!issue) throw new NotFoundException('找不到这条资料合规预审风险');
    if (issue.resolved) return prep;
    if (issue.manualReviewStatus === 'pending' && issue.manualReviewTaskId) return prep;
    if (issue.severity === 'BLOCKING') {
      throw new BadRequestException(
        '阻断风险不能通过普通确认或人工复核绕过，请删除、更换、移出相关资料或修改核心信息点后重新预审',
      );
    }
    if (issue.severity !== 'WARNING') {
      throw new BadRequestException('该风险为提示信息，无需申请人工复核');
    }
    if (isMaterialIssueAuthorizationLocked(issue)) {
      throw new BadRequestException(
        '授权限制不能通过普通医学复核绕过，请调整资料授权、使用范围或更换资料',
      );
    }
    const actorName = actor.displayName || actor.userId;
    const assigneeId = await this.pickAssignee(actor.userId);
    const assigneeName = assigneeId
      ? (await this.accounts.displayNames([assigneeId])).get(assigneeId) || assigneeId
      : undefined;
    const now = nowIso();
    const reference = prep.references.find(
      (item: PreparationReference) =>
        item.id === issue.materialId || item.id === issue.targetId,
    );
    const material = assessment.materials.find(
      (item: MaterialComplianceMaterial) =>
        item.materialId === issue.materialId || item.materialId === issue.targetId,
    );
    const corePoint = prep.coreInfo.coreMessagePoints.find(
      (point) => point.id === issue.targetId,
    );
    const materialTitle =
      reference?.title ||
      (corePoint ? `核心信息点：${corePoint.content.slice(0, 40)}` : '项目整体');
    const materialVersion = String(reference?.materialVersion || 1);
    const taskId = `MR-${randomUUID().slice(0, 8).toUpperCase()}`;
    const relatedCodeIndex = prep.coreInfo.coreMessagePoints.findIndex(
      (point) => point.id === issue.targetId,
    );
    const relatedCode =
      relatedCodeIndex >= 0 ? `M${String(relatedCodeIndex + 1).padStart(2, '0')}` : '';
    const evidence = assessment.evidence
      .filter((item: MaterialComplianceEvidence) => {
        if (issue.materialId) return item.materialId === issue.materialId;
        return (
          item.relatedMessageIds.includes(issue.targetId) ||
          (relatedCode ? item.relatedMessageIds.includes(relatedCode) : false)
        );
      })
      .slice(0, 12)
      .map((item: MaterialComplianceEvidence) => ({ ...item }));
    const task: MaterialReviewTask = {
      taskId,
      taskType: 'material',
      issueId: issue.issueId,
      ...(reference?.id ? { materialId: reference.id } : {}),
      materialTitle,
      materialVersion,
      issue: issueSnapshotOf(issue),
      ...(reference
        ? {
            materialSnapshot: {
              title: reference.title,
              sourceType: reference.sourceType,
              ...(reference.publisher ? { publisher: reference.publisher } : {}),
              ...(reference.url ? { url: reference.url } : {}),
              version: materialVersion,
              sourceVerification: sourceVerificationOf(reference),
              usagePermission: usagePermissionOf(material, reference),
              ...(reference.content
                ? { content: String(reference.content).slice(0, 8000) }
                : {}),
            },
          }
        : {}),
      evidence,
      status: 'pending',
      requestedBy: actor.userId,
      requestedByName: actorName,
      requestedAt: now,
      ...(assigneeId ? { assigneeId } : {}),
      ...(assigneeName ? { assigneeName } : {}),
      authorizationLocked: isMaterialIssueAuthorizationLocked(issue),
    };
    const { result } = await this.store.update(actor.userId, projectId, (current) => {
      this.assertEditable(current);
      const next = this.currentPrep(current);
      const currentAssessment = next.materialCompliance;
      if (!currentAssessment) throw new BadRequestException('请先运行资料合规预审');
      const targetIssue = currentAssessment.issues.find(
        (item: MaterialComplianceIssue) => item.issueId === issueId,
      );
      if (!targetIssue) throw new NotFoundException('找不到这条资料合规预审风险');
      if (targetIssue.resolved) return next;
      if (targetIssue.manualReviewStatus === 'pending') return next;
      targetIssue.manualReviewTaskId = task.taskId;
      targetIssue.manualReviewStatus = 'pending';
      targetIssue.manualReviewRequestedAt = now;
      targetIssue.manualReviewRequestedBy = actorName;
      targetIssue.manualReviewMaterialVersion = materialVersion;
      if (note && note.trim()) targetIssue.manualReviewNote = note.trim().slice(0, 500);
      delete targetIssue.resolution;
      delete targetIssue.resolvedAt;
      delete targetIssue.resolvedBy;
      const tasks = [
        ...(next.materialReviewTasks || []).filter(
          (item: MaterialReviewTask) => item.taskId !== task.taskId,
        ),
        task,
      ].slice(-100);
      next.materialReviewTasks = tasks;
      next.updatedAt = now;
      this.syncAssessmentAfterDecision(next);
      current.preparation = next;
      pushEvent(
        current,
        `STEP 00 已提交资料复核申请（${taskId}）：${issue.reason.slice(0, 60)}${assigneeName ? ` · 复核人 ${assigneeName}` : ' · 等待分配复核人'}`,
        'info',
      );
      return next;
    });
    await this.audit.record(actor.userId, actor.role, 'material_review_requested', 'project', projectId, {
      projectId,
      taskId,
      issueId,
      materialId: task.materialId || null,
      materialVersion,
      severity: issue.severity,
      category: issue.category,
      assigneeId: assigneeId || null,
      authorizationLocked: task.authorizationLocked,
    });
    return result;
  }

  private decisionOf(value: unknown): MaterialReviewDecision {
    if (typeof value === 'string' && (MATERIAL_REVIEW_DECISIONS as readonly string[]).includes(value)) {
      return value as MaterialReviewDecision;
    }
    throw new BadRequestException('请选择有效的复核决定');
  }

  private scopeOf(value: unknown): MaterialReviewScope {
    if (typeof value === 'string' && (MATERIAL_REVIEW_SCOPES as readonly string[]).includes(value)) {
      return value as MaterialReviewScope;
    }
    throw new BadRequestException('确认可用范围时必须选择适用范围');
  }

  async decide(
    actor: Account,
    projectId: string,
    taskId: string,
    input: MaterialReviewDecideInput,
  ): Promise<MaterialReviewTask> {
    this.accounts.assertRole(actor, 'reviewer');
    const access = await this.store.access(projectId);
    if (!access) throw new NotFoundException('找不到这个项目');
    const prep = this.currentPrep(access.body);
    const existing = (prep.materialReviewTasks || []).find(
      (task: MaterialReviewTask) => task.taskId === taskId,
    );
    if (!existing) throw new NotFoundException('找不到这条资料复核任务');
    if (existing.status !== 'pending') {
      throw new ConflictException('该资料复核任务已完成或状态已变化，请刷新后查看。');
    }
    if (existing.requestedBy === actor.userId) {
      throw new ForbiddenException('不能复核自己提交的资料复核申请');
    }
    if (actor.role !== 'developer' && existing.assigneeId !== actor.userId) {
      throw new ForbiddenException('该资料复核任务未分配给你');
    }
    const decision = this.decisionOf(input.decision);
    const note = String(input.note ?? '').trim().slice(0, 1000);
    if (note.length < 2) throw new BadRequestException('请填写复核意见（至少 2 个字）');
    const scope = decision === 'approve' ? this.scopeOf(input.scope) : undefined;
    const locked = existing.authorizationLocked || isMaterialIssueAuthorizationLocked(existing.issue);
    if (decision === 'approve' && locked) {
      throw new BadRequestException(
        '授权限制不能通过普通医学复核绕过，请退回补充或标记禁止使用',
      );
    }
    const actorName = actor.displayName || actor.userId;
    let updatedTask: MaterialReviewTask | null = null;
    await this.store.decideReview(
      projectId,
      (row) => {
        this.assertEditable(row.body);
        const next = this.currentPrep(row.body);
        const task = (next.materialReviewTasks || []).find(
          (item: MaterialReviewTask) => item.taskId === taskId,
        );
        if (!task) throw new NotFoundException('找不到这条资料复核任务');
        if (task.status !== 'pending') {
          throw new ConflictException('该资料复核任务已完成或状态已变化，请刷新后查看。');
        }
        if (task.requestedBy === actor.userId) {
          throw new ForbiddenException('不能复核自己提交的资料复核申请');
        }
        if (actor.role !== 'developer' && task.assigneeId !== actor.userId) {
          throw new ForbiddenException('该资料复核任务未分配给你');
        }
        if (decision === 'approve' && (task.authorizationLocked || locked)) {
          throw new BadRequestException(
            '授权限制不能通过普通医学复核绕过，请退回补充或标记禁止使用',
          );
        }
        const now = nowIso();
        const status: MaterialManualReviewStatus =
          decision === 'approve'
            ? 'approved'
            : decision === 'return'
              ? 'returned'
              : 'prohibited';
        task.status = status;
        task.decision = decision;
        task.decidedBy = actor.userId;
        task.decidedByName = actorName;
        task.decidedAt = now;
        task.note = note;
        if (scope) task.scope = scope;
        if (!task.assigneeId) {
          task.assigneeId = actor.userId;
          task.assigneeName = actorName;
        }
        const assessment = next.materialCompliance;
        const issue = assessment?.issues.find(
          (item: MaterialComplianceIssue) => item.issueId === task.issueId,
        );
        if (issue) {
          issue.manualReviewTaskId = task.taskId;
          issue.manualReviewStatus = status;
          issue.manualReviewNote = note;
          issue.manualReviewMaterialVersion = task.materialVersion;
          issue.manualReviewedBy = actorName;
          issue.manualReviewedAt = now;
          if (scope) issue.manualReviewScope = scope;
          if (decision === 'approve') {
            issue.resolved = true;
            issue.resolution = 'manual_review';
            issue.resolvedAt = now;
            issue.resolvedBy = actorName;
            issue.resolutionNote = note;
          } else if (decision === 'return') {
            issue.resolved = false;
            delete issue.resolution;
            delete issue.resolvedAt;
            delete issue.resolvedBy;
            delete issue.resolutionNote;
          } else {
            issue.resolved = false;
            delete issue.resolution;
            delete issue.resolvedAt;
            delete issue.resolvedBy;
            delete issue.resolutionNote;
            issue.severity = 'BLOCKING';
            issue.reason = `${issue.reason}（人工复核结论：禁止使用）`;
            issue.suggestion = '已被人工复核标记为禁止使用，请移出该资料或修改相关内容后重新预审';
          }
          for (const reference of next.references) {
            for (const finding of reference.precheck.findings) {
              if (finding.issueId === issue.issueId || finding.id === issue.issueId) {
                if (decision === 'approve') {
                  finding.resolved = true;
                  finding.resolution = 'manual_review';
                  finding.resolvedAt = now;
                  finding.resolvedBy = actorName;
                  finding.resolutionNote = note;
                } else if (decision === 'prohibit') {
                  finding.level = 'high';
                  finding.severity = 'BLOCKING';
                }
              }
            }
          }
        }
        this.syncAssessmentAfterDecision(next);
        next.updatedAt = now;
        row.body.preparation = next;
        pushEvent(
          row.body,
          `STEP 00 资料复核完成（${MATERIAL_REVIEW_DECISION_LABELS[decision]}）：${task.materialTitle} v${task.materialVersion}${scope ? ` · ${MATERIAL_REVIEW_SCOPE_LABELS[scope]}` : ''}`,
          decision === 'approve' ? 'success' : decision === 'prohibit' ? 'warning' : 'info',
        );
        updatedTask = { ...task };
        return {};
      },
      {
        actor: actor.userId,
        actorRole: actor.role,
        action: `material_review_${decision}`,
        detail: {
          projectId,
          taskId,
          issueId: existing.issueId,
          materialId: existing.materialId || null,
          materialVersion: existing.materialVersion,
          decision,
          decisionLabel: MATERIAL_REVIEW_DECISION_LABELS[decision],
          scope: scope || null,
          scopeLabel: scope ? MATERIAL_REVIEW_SCOPE_LABELS[scope] : null,
          note,
          requestedBy: existing.requestedBy,
          assigneeId: existing.assigneeId || actor.userId,
          authorizationLocked: locked,
        },
      },
    );
    if (!updatedTask) throw new ConflictException('该资料复核任务已完成或状态已变化，请刷新后查看。');
    return updatedTask;
  }

  async queue(account: Account): Promise<MaterialReviewQueueItem[]> {
    this.accounts.assertRole(account, 'reviewer');
    const rows = await this.store.listMaterialReviewRows(200);
    const items: MaterialReviewQueueItem[] = [];
    for (const row of rows) {
      const tasks = normalizeMaterialReviewTasks(row.body.preparation?.materialReviewTasks);
      const title = deriveProjectTitle(row.body);
      for (const task of tasks) {
        if (task.status !== 'pending') continue;
        if (task.requestedBy === account.userId) continue;
        if (account.role !== 'developer' && task.assigneeId !== account.userId) continue;
        items.push({
          taskId: task.taskId,
          taskType: 'material',
          projectId: row.id,
          projectTitle: title,
          displayTitle: title,
          ownerId: row.ownerId,
          ownerName: null,
          issueId: task.issueId,
          ...(task.materialId ? { materialId: task.materialId } : {}),
          materialTitle: task.materialTitle,
          materialVersion: task.materialVersion,
          issue: task.issue,
          ...(task.materialSnapshot ? { materialSnapshot: task.materialSnapshot } : {}),
          evidence: task.evidence,
          status: task.status,
          requestedBy: task.requestedBy,
          requestedByName: task.requestedByName || task.requestedBy,
          requestedAt: task.requestedAt,
          assigneeId: task.assigneeId || null,
          assigneeName: task.assigneeName || null,
          authorizationLocked: task.authorizationLocked,
        });
      }
    }
    const names = await this.accounts.displayNames([
      ...items.map((item) => item.ownerId),
      ...items.map((item) => item.requestedBy),
      ...items.map((item) => item.assigneeId),
    ]);
    return items
      .map((item) => ({
        ...item,
        ownerName: item.ownerId ? names.get(item.ownerId) || '系统示例' : null,
        requestedByName: names.get(item.requestedBy) || item.requestedByName,
        assigneeName: item.assigneeId
          ? names.get(item.assigneeId) || item.assigneeName || item.assigneeId
          : null,
      }))
      .sort((a, b) => (a.requestedAt < b.requestedAt ? 1 : -1))
      .slice(0, 100);
  }

  async records(account: Account): Promise<MaterialReviewRecordItem[]> {
    this.accounts.assertRole(account, 'reviewer');
    const rows = await this.store.listMaterialReviewRows(200);
    const items: MaterialReviewRecordItem[] = [];
    for (const row of rows) {
      const tasks = normalizeMaterialReviewTasks(row.body.preparation?.materialReviewTasks);
      const title = deriveProjectTitle(row.body);
      for (const task of tasks) {
        if (!task.decision || !task.decidedAt || !task.decidedBy) continue;
        if (account.role !== 'developer' && task.decidedBy !== account.userId) continue;
        const decision = task.decision;
        items.push({
          taskId: task.taskId,
          taskType: 'material',
          projectId: row.id,
          projectTitle: title,
          displayTitle: title,
          ownerId: row.ownerId,
          ownerName: null,
          issueId: task.issueId,
          ...(task.materialId ? { materialId: task.materialId } : {}),
          materialTitle: task.materialTitle,
          materialVersion: task.materialVersion,
          issue: task.issue,
          status: task.status,
          decision,
          decisionLabel: MATERIAL_REVIEW_DECISION_LABELS[decision],
          ...(task.scope ? { scope: task.scope } : {}),
          ...(task.scope ? { scopeLabel: MATERIAL_REVIEW_SCOPE_LABELS[task.scope] } : {}),
          note: task.note || '',
          requestedBy: task.requestedBy,
          requestedByName: task.requestedByName || task.requestedBy,
          requestedAt: task.requestedAt,
          decidedBy: task.decidedBy,
          decidedByName: task.decidedByName || task.decidedBy,
          decidedAt: task.decidedAt,
          assigneeId: task.assigneeId || null,
          assigneeName: task.assigneeName || null,
          authorizationLocked: task.authorizationLocked,
        });
      }
    }
    const names = await this.accounts.displayNames([
      ...items.map((item) => item.ownerId),
      ...items.map((item) => item.requestedBy),
      ...items.map((item) => item.decidedBy),
    ]);
    return items
      .map((item) => ({
        ...item,
        ownerName: item.ownerId ? names.get(item.ownerId) || '系统示例' : null,
        requestedByName: names.get(item.requestedBy) || item.requestedByName,
        decidedByName: names.get(item.decidedBy) || item.decidedByName,
      }))
      .sort((a, b) => (a.decidedAt < b.decidedAt ? 1 : -1))
      .slice(0, 100);
  }
}
