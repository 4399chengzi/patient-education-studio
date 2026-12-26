import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';
import { WorkshopAccountsService, ROLE_LABELS, type Account } from './workshop.accounts.service';
import { WorkshopAuditService } from './workshop.audit.service';
import { WorkshopReviewService } from './workshop.review.service';
import { WorkshopMaterialReviewService } from './workshop.material-review.service';
import { WorkshopStore, isFilm } from './workshop.store';
import { WorkshopGeoService } from './workshop.geo.service';
import { WorkshopAdminConfigService } from './workshop.admin-config.service';
import { WorkshopTaskService } from './workshop.task.service';
import { WorkshopWorkflowService } from './workshop.workflow.service';
import { deriveProjectTitle } from '../../../shared/project-title';
import type { GeoAdminConfigUpdate } from '../../../shared/geo';

interface AuthedRequest {
  userContext?: { userId?: string; userName?: string };
}

@Controller('api')
@NeedLogin()
export class WorkshopAdminController {
  constructor(
    private readonly accounts: WorkshopAccountsService,
    private readonly audit: WorkshopAuditService,
    private readonly store: WorkshopStore,
    private readonly review: WorkshopReviewService,
    private readonly materialReview: WorkshopMaterialReviewService,
    private readonly tasks: WorkshopTaskService,
    private readonly workflow: WorkshopWorkflowService,
    private readonly geo: WorkshopGeoService,
    private readonly adminConfig: WorkshopAdminConfigService,
  ) {}

  private async accountOf(req: AuthedRequest): Promise<Account> {
    const userId = req.userContext?.userId;
    if (!userId) throw new BadRequestException('请先登录后再操作患教工坊');
    const displayName = typeof req.userContext?.userName === 'string' ? req.userContext.userName : undefined;
    return this.accounts.resolve(userId, displayName);
  }

  @Get('accounts/me')
  async me(@Req() req: AuthedRequest) {
    return { account: await this.accountOf(req) };
  }

  @Post('accounts/init-developer')
  async initDeveloper(@Req() req: AuthedRequest, @Body() body: { token?: string }) {
    const userId = req.userContext?.userId;
    if (!userId) throw new BadRequestException('请先登录');
    const displayName = typeof req.userContext?.userName === 'string' ? req.userContext.userName : undefined;
    const account = await this.accounts.initDeveloper(userId, String(body?.token ?? ''), displayName);
    return { account };
  }

  @Get('reviews/queue')
  async queue(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    return { items: await this.review.queue(account) };
  }

  @Get('reviews/records')
  async records(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    return { items: await this.review.records(account) };
  }

  @Get('material-reviews/queue')
  async materialReviewQueue(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    return { items: await this.materialReview.queue(account) };
  }

  @Get('material-reviews/records')
  async materialReviewRecords(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    return { items: await this.materialReview.records(account) };
  }

  @Post('material-reviews/:projectId/tasks/:taskId/decide')
  async decideMaterialReview(
    @Req() req: AuthedRequest,
    @Param('projectId') projectId: string,
    @Param('taskId') taskId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    const task = await this.materialReview.decide(account, projectId, taskId, body || {});
    return { ok: true, task };
  }

  @Get('my/reviews')
  async myReviews(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    return { items: await this.review.myResults(account) };
  }

  @Get('admin/overview')
  async overview(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const [projects, tasks, accountRows] = await Promise.all([
      this.store.listAllCompact(200),
      this.tasks.recent(60),
      this.accounts.list(),
    ]);
    const names = new Map<string, string>();
    for (const row of accountRows) {
      const raw = String(row.displayName ?? '').trim();
      names.set(row.userId, raw && !/^\d+$/u.test(raw) ? raw : '系统示例');
    }
    return {
      projects: projects.map((row) => ({
        id: row.id,
        title: deriveProjectTitle(row.body),
        ownerId: row.ownerId,
        ownerName: row.ownerId ? names.get(row.ownerId) ?? '系统示例' : null,
        assigneeId: row.assigneeId,
        assigneeName: row.assigneeId ? names.get(row.assigneeId) ?? '系统示例' : null,
        status: row.body.status,
        phase: row.body.phase,
        chatMode: row.body.chatMode,
        contentVersion: row.body.contentVersion,
        taskKind: row.body.task?.kind ?? null,
        hasArtifact: isFilm(row.body),
        reviewDecision: row.body.review?.decision ?? null,
        updatedAt: row.updatedAt,
      })),
      tasks: tasks.map((task) => ({
        id: task.id,
        projectId: task.projectId,
        ownerId: task.ownerId,
        ownerName: task.ownerId ? names.get(task.ownerId) ?? '系统示例' : null,
        kind: task.kind,
        status: task.status,
        phase: task.phase,
        progress: task.progress,
        error: task.error,
        attempts: task.attempts,
        createdAt: task.createdAt.toISOString(),
      })),
    };
  }

  @Get('admin/accounts')
  async listAccounts(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const items = await this.accounts.list();
    return {
      items: items.map((row) => ({ ...row, roleLabel: ROLE_LABELS[row.role] })),
    };
  }

  @Patch('admin/accounts/:userId')
  async updateAccount(
    @Req() req: AuthedRequest,
    @Param('userId') targetUserId: string,
    @Body() body: { role?: unknown; status?: unknown; displayName?: unknown },
  ) {
    const account = await this.accountOf(req);
    const updated = await this.accounts.update(account, targetUserId, body || {});
    return { account: updated };
  }

  @Delete('admin/accounts/:userId')
  async removeAccount(@Req() req: AuthedRequest, @Param('userId') targetUserId: string) {
    const account = await this.accountOf(req);
    await this.accounts.remove(account, targetUserId);
    return { ok: true };
  }

  @Post('admin/review-assign')
  async assign(
    @Req() req: AuthedRequest,
    @Body() body: { projectId?: string; assigneeUserId?: string },
  ) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    if (!body?.projectId) throw new BadRequestException('缺少项目');
    await this.review.assign(account, body.projectId, String(body.assigneeUserId ?? ''));
    return { ok: true };
  }

  @Post('admin/projects/:id/owner')
  async assignOwner(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { ownerUserId?: string },
  ) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const ownerUserId = String(body?.ownerUserId ?? '');
    if (!ownerUserId) throw new BadRequestException('请选择归属账号');
    const target = await this.accounts.find(ownerUserId);
    if (!target) throw new BadRequestException('账号不存在');
    await this.store.setOwner(id, ownerUserId);
    await this.audit.record(account.userId, account.role, 'project_owner_assigned', 'project', id, {
      after: ownerUserId,
    });
    return { ok: true };
  }

  @Post('admin/tasks/:taskId/retry')
  async retryTask(@Req() req: AuthedRequest, @Param('taskId') taskId: string) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const task = await this.tasks.get(taskId);
    if (task.status === 'running' || task.status === 'queued') {
      throw new BadRequestException('任务正在执行，无需重试');
    }
    await this.tasks.requeue(taskId);
    await this.audit.record(account.userId, account.role, 'task_retried', 'task', taskId, {
      projectId: task.projectId,
      kind: task.kind,
    });
    void this.workflow.resumeIfStale(task.projectId);
    return { ok: true };
  }

  @Get('admin/integrations/geo')
  async geoConfig(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    return this.geo.adminConfig();
  }

  @Put('admin/integrations/geo')
  async updateGeoConfig(
    @Req() req: AuthedRequest,
    @Body() body: GeoAdminConfigUpdate,
  ) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const config = await this.geo.updateConfig(body || {}, account);
    await this.audit.record(
      account.userId,
      account.role,
      'geo_config_updated',
      'geo_integration',
      'geo',
      {
        connectionMode: config.connectionMode,
        baseUrl: config.baseUrl,
        authType: config.authType,
        syncMode: config.syncMode,
        cacheTtlSeconds: config.cacheTtlSeconds,
        mappingCount: config.productMappings.length,
      },
    );
    return config;
  }

  @Post('admin/integrations/geo/test')
  async testGeoConnection(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const result = await this.geo.testConnection();
    await this.audit.record(
      account.userId,
      account.role,
      'geo_connection_tested',
      'geo_integration',
      'geo',
      { ok: result.ok, state: result.state, latencyMs: result.latencyMs ?? null },
    );
    return result;
  }

  @Post('admin/integrations/geo/sync')
  async syncGeoData(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const result = await this.geo.syncAll();
    await this.audit.record(
      account.userId,
      account.role,
      'geo_data_synced',
      'geo_integration',
      'geo',
      {
        ok: result.ok,
        state: result.state,
        products: result.products,
        categories: result.categories,
        questions: result.questions,
        failures: result.failures.length,
      },
    );
    return result;
  }

  @Get('admin/integrations/geo/dashboard')
  async geoDashboard(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, string | string[] | undefined>,
  ) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const first = (value: string | string[] | undefined): string =>
      Array.isArray(value) ? String(value[0] ?? '').trim() : String(value ?? '').trim();
    return this.geo.getDashboardOverview({
      category: first(query.category) || undefined,
      productId: first(query.productId) || undefined,
      start: first(query.start) || undefined,
      end: first(query.end) || undefined,
      platform: first(query.platform) || undefined,
    });
  }

  @Get('admin/config/source-governance')
  async sourceGovernance(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    return this.adminConfig.sourceGovernance();
  }

  @Put('admin/config/source-governance')
  async saveSourceGovernance(
    @Req() req: AuthedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const saved = await this.adminConfig.saveSourceGovernance(account, body || {});
    await this.audit.record(account.userId, account.role, 'admin_config_updated', 'admin_config', 'source-governance', {
      version: saved.version,
      allowedSourceTypes: saved.allowedSourceTypes,
      trustedInstitutions: saved.trustedInstitutions.length,
    });
    return saved;
  }

  @Get('admin/config/material-usage-policy')
  async materialUsagePolicy(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    return this.adminConfig.materialUsagePolicy();
  }

  @Put('admin/config/material-usage-policy')
  async saveMaterialUsagePolicy(
    @Req() req: AuthedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const saved = await this.adminConfig.saveMaterialUsagePolicy(account, body || {});
    await this.audit.record(account.userId, account.role, 'admin_config_updated', 'admin_config', 'material-usage-policy', {
      version: saved.version,
      allowExternalModel: saved.allowExternalModel,
      allowAIProcessing: saved.allowAIProcessing,
      allowPatientEducation: saved.allowPatientEducation,
    });
    return saved;
  }

  @Get('admin/config/compliance-rules')
  async complianceRules(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    return this.adminConfig.complianceRules();
  }

  @Put('admin/config/compliance-rules')
  async saveComplianceRules(
    @Req() req: AuthedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const saved = await this.adminConfig.saveComplianceRules(account, body || {});
    await this.audit.record(account.userId, account.role, 'admin_config_updated', 'admin_config', 'compliance-rules', {
      version: saved.version,
      ruleCount: saved.rules.length,
      approvedBy: saved.approvedBy,
    });
    return saved;
  }

  @Get('admin/config/material-reviewers')
  async materialReviewers(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    return this.adminConfig.materialReviewerView();
  }

  @Put('admin/config/material-reviewers')
  async saveMaterialReviewers(
    @Req() req: AuthedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const saved = await this.adminConfig.saveMaterialReviewers(account, body || {});
    await this.audit.record(account.userId, account.role, 'admin_config_updated', 'admin_config', 'material-reviewers', {
      mode: saved.config.mode,
      reviewerCount: saved.config.reviewerIds.length,
    });
    return saved;
  }

  @Get('admin/audit')
  async auditLog(@Req() req: AuthedRequest, @Query('limit') limit?: string) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const parsed = Number(limit ?? 100);
    const rows = await this.audit.list(Number.isFinite(parsed) ? parsed : 100);
    const names = await this.accounts.displayNames(rows.map((row) => row.actor));
    return {
      items: rows.map((row) => ({ ...row, actorName: names.get(row.actor) ?? '系统示例' })),
    };
  }
}
