import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Logger,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';
import { AuthNPaasService } from '@lark-apaas/nestjs-authnpaas';
import type { Response } from 'express';
import { WorkshopAccountsService, type Account } from './workshop.accounts.service';
import { WorkshopAgentsService } from './workshop.agents.service';
import { WorkshopAuditService } from './workshop.audit.service';
import { WorkshopChatService, type ChatRequest } from './workshop.chat.service';
import { withFilmDuration } from './workshop.duration';
import { approvedVersions, findApprovedVersion } from '../../../shared/approved-version';
import { cleanTitleText, deriveProjectTitle } from '../../../shared/project-title';
import { WorkshopEditService, type ClipPatch } from './workshop.edit.service';
import { WorkshopFfmpegService } from './workshop.ffmpeg.service';
import { WorkshopLibraryService } from './workshop.library.service';
import { WorkshopMaterialsService, type UploadedMaterial } from './workshop.materials.service';
import { WorkshopMediaService } from './workshop.media.service';
import { WorkshopPlansService } from './workshop.plans.service';
import { WorkshopPrecheckService, type PrecheckRunInput } from './workshop.precheck.service';
import { WorkshopPreparationService } from './workshop.preparation.service';
import { WorkshopInternalMaterialsService } from './workshop.internal-materials.service';
import { INTERNAL_MATERIAL_CATEGORIES } from '../../../shared/preparation';
import type { EducationMaterialItem } from '../../../shared/reference-governance';
import { presentCatalog, presentMedia } from './workshop.present';
import { WorkshopProductsService } from './workshop.products.service';
import { WorkshopProvidersService } from './workshop.providers.service';
import {
  WorkshopReviewService,
  type ReviewAnnotationCreateRequest,
  type ReviewRequest,
  assertExportable,
} from './workshop.review.service';
import { WorkshopReviewSheetService } from './workshop.review-sheet.service';
import { WorkshopSettingsService } from './workshop.settings.service';
import { WorkshopStore } from './workshop.store';
import { WorkshopTaskService } from './workshop.task.service';
import { WorkshopTranscribeService } from './workshop.transcribe.service';
import type { MediaRecord, WorkshopProjectBody } from './workshop.types';
import { WorkshopWorkflowService, type RunRequest } from './workshop.workflow.service';

/** 成片直链有效期（秒）：够慢速网络把下载跑起来，过期重新申请即可。 */
const EXPORT_LINK_TTL = 900;

/** 主题取标题首句（遇句末标点即停），避免把整段导语塞进文件名。 */
function topicOf(title: string): string {
  const firstLine = title.split(/\r?\n/u)[0] ?? '';
  const head = firstLine.match(/^[^。！？!?；;]{2,40}[。！？!?；;]?/u);
  return head ? head[0] : firstLine.slice(0, 40);
}

/** 下载文件名：制作人-主题.mp4；去掉文件系统与响应头里的非法字符并限长。 */
function exportFileName(maker: string, topic: string, fallback: string, version?: number | null): string {
  const clean = (value: string, max: number): string =>
    Array.from(
      value
        .replace(/[\\/:*?"<>|'\u0000-\u001f]/gu, '')
        .replace(/\s+/gu, ' ')
        .trim(),
    )
      .slice(0, max)
      .join('')
      .trim()
      .replace(/[. ]+$/u, '');
  const parts = [clean(maker, 20), clean(topicOf(topic), 40)].filter(Boolean);
  const suffix = typeof version === 'number' && version > 0 ? `-v${version}` : '';
  return parts.length ? `${parts.join('-')}${suffix}.mp4` : fallback;
}

/** 中文文件名走 RFC 5987 的 filename*，ASCII 兑底保证旧客户端也能下载。 */
function attachmentHeader(fileName: string): string {
  const ascii = fileName
    .replace(/\.mp4$/iu, '')
    .replace(/[^0-9A-Za-z_-]/gu, '')
    .slice(0, 60);
  const fallback = `${ascii || 'film'}.mp4`;
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

function reviewSheetAttachmentHeader(fileName: string, format: string): string {
  const ext = format === 'docx' ? 'docx' : 'pdf';
  const ascii = fileName
    .replace(new RegExp(`\\.${ext}$`, 'iu'), '')
    .replace(/[^0-9A-Za-z_-]/gu, '')
    .replace(/^[-_]+|[-_]+$/gu, '')
    .slice(0, 50);
  const version = fileName.match(/-v(\d+)/u)?.[1];
  const base = /[0-9A-Za-z]/u.test(ascii)
    ? ascii
    : `review-sheet${version ? `-v${version}` : ''}`;
  return `attachment; filename="${base}.${ext}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** 资源库原文件下载：通用扩展名，中文文件名走 RFC 5987。 */
function libraryAttachmentHeader(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const ext = dot >= 0 ? fileName.slice(dot).replace(/[^0-9A-Za-z.]/gu, '') : '';
  const base = dot >= 0 ? fileName.slice(0, dot) : fileName;
  const ascii = base.replace(/[^0-9A-Za-z_-]/gu, '').slice(0, 60) || 'asset';
  return `attachment; filename="${ascii}${ext}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** 导出进度存在 task.payload.exportProgress（见 WorkshopTaskService.setProgress）。 */
function readExportProgress(payload: unknown): number | null {
  if (typeof payload !== 'object' || payload === null || !('exportProgress' in payload)) {
    return null;
  }
  const value = payload.exportProgress;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

interface AuthedRequest {
  userContext?: { userId?: string; userName?: string; appId?: string };
  /** Express 请求事件：客户端中途断开时触发 close，用于中止上游模型请求。 */
  on?: (event: 'close', listener: () => void) => void;
  off?: (event: 'close', listener: () => void) => void;
}

const MAX_FILES = 10;
const MAX_FILE_BYTES = 120 * 1024 * 1024;
/** bootstrap 轮询间隔 3 秒，缓存窗口要略大于它才能命中（2 秒会让每次轮询都落空）。 */
const BOOTSTRAP_CACHE_MS = 3500;
const BOOTSTRAP_CACHE_MAX = 200;
/** 详情读取触发的过期任务探测按项目限频，避免每次轮询都查 task 表。 */
const TASK_PROBE_INTERVAL_MS = 10_000;
const TASK_PROBE_CACHE_MAX = 500;

@Controller('api')
@NeedLogin()
export class WorkshopController {
  private readonly logger = new Logger(WorkshopController.name);
  /** 按用户缓存 bootstrap 结果：避免 3 秒轮询反复重算项目摘要（0.5C 上单次可达 800ms）。 */
  private readonly bootstrapCache = new Map<
    string,
    { at: number; data: Record<string, unknown> }
  >();
  private readonly taskProbeAt = new Map<string, number>();

  constructor(
    private readonly store: WorkshopStore,
    private readonly settings: WorkshopSettingsService,
    private readonly media: WorkshopMediaService,
    private readonly providers: WorkshopProvidersService,
    private readonly ffmpeg: WorkshopFfmpegService,
    private readonly tasks: WorkshopTaskService,
    private readonly agents: WorkshopAgentsService,
    private readonly materials: WorkshopMaterialsService,
    private readonly chat: WorkshopChatService,
    private readonly workflow: WorkshopWorkflowService,
    private readonly edit: WorkshopEditService,
    private readonly plans: WorkshopPlansService,
    private readonly precheck: WorkshopPrecheckService,
    private readonly preparation: WorkshopPreparationService,
    private readonly internalMaterials: WorkshopInternalMaterialsService,
    private readonly products: WorkshopProductsService,
    private readonly review: WorkshopReviewService,
    private readonly reviewSheet: WorkshopReviewSheetService,
    private readonly library: WorkshopLibraryService,
    private readonly accounts: WorkshopAccountsService,
    private readonly audit: WorkshopAuditService,
    private readonly authn: AuthNPaasService,
    private readonly transcribe: WorkshopTranscribeService,
  ) {}

  private async accountOf(req: AuthedRequest): Promise<Account> {
    const userId = req.userContext?.userId;
    if (!userId) throw new BadRequestException('请先登录后再操作患教工坊');
    const displayName = typeof req.userContext?.userName === 'string' ? req.userContext.userName : undefined;
    return this.accounts.resolve(userId, displayName);
  }

  /** 只有项目归属人可以修改生产内容；他人一律拒绝（不因前端隐藏按钮而放行）。 */
  private async assertOwner(account: Account, projectId: string, action = '修改'): Promise<void> {
    const access = await this.store.ownerAccess(projectId);
    if (!access.exists) throw new BadRequestException('找不到这个项目');
    if (!access.ownerId) {
      throw new ForbiddenException('该项目尚未分配归属，请联系开发者分配后再操作');
    }
    if (access.ownerId !== account.userId) {
      throw new ForbiddenException(`只能${action}自己的项目`);
    }
  }

  /** 生图、生视频与成片制作只对用户及以上开放；访问者只能聊天。 */
  private assertCanGenerate(account: Account): void {
    if (this.accounts.canGenerate(account)) return;
    throw new ForbiddenException(
      '当前是访问者角色，只能使用聊天；生成图片和视频需要用户及以上权限',
    );
  }

  /** 从组织架构按 ID 回填姓名；取不到时留空，不阻断加入成员。 */
  private async memberNames(
    req: AuthedRequest,
    userIds: string[],
  ): Promise<Map<string, string>> {
    const appId = typeof req.userContext?.appId === 'string' ? req.userContext.appId : '';
    const ids = [...new Set(userIds)];
    if (!appId || !ids.length) return new Map();
    try {
      const users = await this.authn.listUsersByIds(ids);
      const names = new Map<string, string>();
      users.forEach((user, index) => {
        if (!user) return;
        const name = user.name?.zh_cn || user.name?.en_us || '';
        const userId = user.miaodaUserID || ids[index];
        if (name && userId) names.set(userId, name);
      });
      return names;
    } catch (error) {
      this.logger.warn(
        `读取组织架构成员姓名失败：${error instanceof Error ? error.message : String(error)}`,
      );
      return new Map();
    }
  }

  /**
   * 读取范围：归属人、开发者（全部）；医学审核只能读分配给自己审核的成片项目，
   * 看不到其他人的对话与项目。
   */
  /** bootstrap 缓存键为 `${userId}:${role}:${status}`，按用户前缀统一失效并保留角色/账号隔离。 */
  private invalidateBootstrap(userIdOrAccount: string | { userId?: string }): void {
    const userId = typeof userIdOrAccount === 'string'
      ? userIdOrAccount
      : userIdOrAccount.userId || '';
    if (!userId) return;
    const prefix = `${userId}:`;
    for (const key of [...this.bootstrapCache.keys()]) {
      if (key.startsWith(prefix)) this.bootstrapCache.delete(key);
    }
  }

  /**
   * 详情读取触发的任务探测：合并 chat-media 与工作流任务为一次 staleCandidate 查询，
   * 并按项目限频；两类任务仍各自走原有 claim / 租约 / 续跑逻辑。
   */
  private async probeProjectTasks(
    id: string,
    access: { ownerId: string | null; assigneeId: string | null; body: WorkshopProjectBody },
    body: WorkshopProjectBody,
  ): Promise<void> {
    const now = Date.now();
    const last = this.taskProbeAt.get(id) ?? 0;
    if (now - last < TASK_PROBE_INTERVAL_MS) return;
    this.taskProbeAt.set(id, now);
    if (this.taskProbeAt.size > TASK_PROBE_CACHE_MAX) {
      let oldestKey: string | null = null;
      let oldestAt = Number.POSITIVE_INFINITY;
      for (const [key, at] of this.taskProbeAt) {
        if (at < oldestAt) {
          oldestAt = at;
          oldestKey = key;
        }
      }
      if (oldestKey) this.taskProbeAt.delete(oldestKey);
    }
    const candidate = await this.tasks.staleCandidate(id);
    if (candidate) {
      if (candidate.kind === 'chat-media') {
        await this.chat.resumeCandidate(candidate, access.ownerId);
      } else {
        await this.workflow.resumeCandidate(candidate, access.ownerId);
      }
      return;
    }
    const hasGenerating = (body.messages || []).some(
      (message) => message.generationConfirmation?.status === 'generating',
    );
    if (hasGenerating) {
      await this.chat.reconcileOrphansForProject(id, body, access.ownerId);
    }
  }

  private async assertReadableAccess(
    account: Account,
    projectId: string,
  ): Promise<{ body: WorkshopProjectBody; ownerId: string | null; assigneeId: string | null }> {
    const access = await this.store.access(projectId);
    if (!access) throw new BadRequestException('找不到这个项目');
    if (access.ownerId === account.userId) return access;
    if (account.role === 'developer') return access;
    if (account.role === 'reviewer' && access.assigneeId === account.userId) return access;
    throw new ForbiddenException('没有权限查看该项目');
  }

  private async assertReadable(account: Account, projectId: string): Promise<WorkshopProjectBody> {
    return (await this.assertReadableAccess(account, projectId)).body;
  }

  private async present(
    id: string,
    body: WorkshopProjectBody,
    knownOwnerId?: string | null,
  ): Promise<WorkshopProjectBody> {
    const sourceId = typeof body.archiveSourceId === 'string' ? body.archiveSourceId : null;
    const related = sourceId && sourceId !== id ? [sourceId] : [];
    const [signedRaw, ownerId] = await Promise.all([
      presentMedia(this.media, id, body, related),
      knownOwnerId === undefined ? this.store.ownerOf(id) : Promise.resolve(knownOwnerId),
    ]);
    const signed = signedRaw as WorkshopProjectBody;
    const names = ownerId ? await this.accounts.displayNames([ownerId]) : null;
    const scoped = signed.chatMode === 'side'
      ? { ...signed, artifact: withFilmDuration(signed.artifact) }
      : { ...signed, artifact: null };
    return {
      ...scoped,
      ownerId,
      ownerName: ownerId
        ? (() => {
            const name = names?.get(ownerId);
            return name && !/^\d+$/u.test(name) ? name : '系统示例';
          })()
        : null,
      displayTitle: deriveProjectTitle(body),
    };
  }

  @Get('bootstrap')
  async bootstrap(@Req() req: AuthedRequest) {
    // 用户切页面、关掉再回来都会持续拉 bootstrap：顺带接管遗留任务，已提交的生成任务不依赖当前页面
    this.workflow.sweepStaleIfDue();
    this.chat.sweepStaleIfDue();
    // 探测在缓存失效时会逐个 spawn 候选并可能下载内置二进制（数十秒到数分钟），
    // 合成占满 CPU 时更慢；这里只读缓存、后台异步刷新，避免 bootstrap 被拖住导致网关 502。
    void this.ffmpeg.engine().catch(() => undefined);
    // 摘要 SQL 在 0.5C 上单次可达 800ms（项目多时每个都要做 4 次 jsonb 数组展开），
    // 而前端每 3 秒轮询一次；2 秒内复用上次结果，把重复计算挡掉。
    const account = await this.accountOf(req);
    const cacheKey = `${account.userId}:${account.role}:${account.status}`;
    const cached = this.bootstrapCache.get(cacheKey);
    if (cached && Date.now() - cached.at < BOOTSTRAP_CACHE_MS) {
      return cached.data;
    }
    const payload = await this.buildBootstrap(account);
    this.bootstrapCache.set(cacheKey, { at: Date.now(), data: payload });
    if (this.bootstrapCache.size > BOOTSTRAP_CACHE_MAX) {
      const oldest = [...this.bootstrapCache.entries()].sort(
        (a, b) => a[1].at - b[1].at,
      )[0];
      if (oldest) this.bootstrapCache.delete(oldest[0]);
    }
    return payload;
  }

  private async buildBootstrap(
    account: Account,
  ): Promise<Record<string, unknown>> {
    // 审核角色只看自己的对话；分配给自己的成片走 /api/reviews/queue，不进对话列表
    const seeAll = account.role === 'developer';
    const [summaries, settings] = await Promise.all([
      this.store.listSummaries(account.userId, { all: seeAll }),
      this.settings.publicSettings(account.userId),
    ]);
    const compose = this.ffmpeg.engineInfo();
    const names = await this.accounts.displayNames(summaries.map((item) => item.ownerId));
    const projects = summaries.map((item) => ({
      ...item,
      ownerName: item.ownerId ? names.get(item.ownerId) ?? null : null,
    }));
    return {
      projects,
      settings,
      account,
      runtime: {
        dshVersion: '平台内编排（无 dsh 子进程）',
        node: process.versions.node,
        ffmpeg: this.ffmpeg.available(),
        compose,
        directDeepSeek: true,
        compatibility: null,
        db: { engine: 'postgresql' },
        providerMode: this.providers.mode,
      },
    };
  }

  @Put('settings')
  async saveSettings(@Req() req: AuthedRequest, @Body() body: Record<string, unknown>) {
    const account = await this.accountOf(req);
    const isDeveloper = this.accounts.hasRole(account, 'developer');
    const saved = await this.settings.save(account.userId, isDeveloper ? body : { mode: body?.mode });
    await this.audit.record(account.userId, account.role, 'settings_saved', 'settings', account.userId, {
      note: isDeveloper ? '模型与服务配置已更新（密钥不回显）' : '工作流模式已更新',
    });
    return saved;
  }

  @Post('admin/accounts')
  async addAccounts(
    @Req() req: AuthedRequest,
    @Body() body: { userIds?: unknown; role?: unknown },
  ) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const rawRole = body?.role;
    if (rawRole !== 'user' && rawRole !== 'reviewer') {
      throw new BadRequestException('初始角色只能是用户或审核；访问者无需分配');
    }
    const userIds = Array.isArray(body?.userIds)
      ? body.userIds.filter(
          (id): id is string => typeof id === 'string' && Boolean(id.trim()),
        )
      : [];
    if (!userIds.length) throw new BadRequestException('请选择要加入的成员');
    const names = await this.memberNames(req, userIds);
    return this.accounts.addMembers(
      account,
      userIds.map((userId) => ({ userId, displayName: names.get(userId) })),
      rawRole,
    );
  }

  @Get('library')
  async libraryCatalog(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, string | undefined>,
  ) {
    const account = await this.accountOf(req);
    const all = account.role === 'developer';
    const paged = ['cursor', 'limit', 'type', 'projectId', 'authorId', 'sort', 'view']
      .some((key) => query[key] !== undefined);
    if (!paged) {
      const catalog = await this.library.catalog(account.userId, {
        all,
        query: typeof query.q === 'string' ? query.q : undefined,
      });
      return (await presentCatalog(this.media, catalog)) as typeof catalog;
    }
    const page = await this.library.search(account.userId, {
      all,
      query: query.q,
      cursor: query.cursor,
      limit: query.limit,
      type: query.type,
      projectId: query.projectId,
      authorId: query.authorId,
      sort: query.sort,
      view: query.view,
    });
    return (await presentCatalog(this.media, page)) as typeof page;
  }

  @Get('library/education-materials')
  async educationMaterials(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, string | undefined>,
  ) {
    const account = await this.accountOf(req);
    const [internal, projectRefs] = await Promise.all([
      this.internalMaterials.list(account, {}, { includeVersions: false }),
      this.library.educationReferences(account.userId, account.role === 'developer'),
    ]);
    const internalItems: EducationMaterialItem[] = internal.map((material) => ({
      id: material.id,
      sourceKind: 'internal' as const,
      title: material.title,
      materialId: material.id,
      sourceType: material.sourceType || 'INTERNAL_EDUCATION',
      documentCode: material.documentCode || '',
      version: material.version || 1,
      reviewStatus: material.reviewStatus || 'pending_review',
      usageScope: material.usageScope,
      productIds: [...(material.productIds || [])],
      productNames: material.productName ? [material.productName] : [],
      diseaseAreas: [...(material.diseaseAreas || [])],
      ...(material.departmentId ? { departmentId: material.departmentId } : {}),
      ...(material.department ? { department: material.department } : {}),
      allowedChannels: [...(material.allowedChannels || [])],
      targetAudiences: [...(material.targetAudiences || [])],
      ...(material.effectiveDate ? { effectiveDate: material.effectiveDate } : {}),
      ...(material.expirationDate ? { expirationDate: material.expirationDate } : {}),
      allowAIProcessing: material.allowAIProcessing !== false,
      allowExternalModel: material.allowExternalModel !== false,
      allowPatientEducation: material.allowPatientEducation !== false,
      ownerId: material.ownerId,
      ...(material.ownerName ? { ownerName: material.ownerName } : {}),
      contentPreview: String(material.content || '').slice(0, 180),
      content: material.content,
      ...(material.fileId ? { fileId: material.fileId } : {}),
      ...(material.fileName ? { fileName: material.fileName } : {}),
      contentHash: material.contentHash || '',
      usable: material.usable,
      usableReason: material.usableReason,
      canManage: material.canManage,
      canReview: material.canReview,
      createdAt: material.createdAt,
      updatedAt: material.updatedAt,
    }));
    const combined: EducationMaterialItem[] = [...internalItems, ...projectRefs];
    const q = String(query.q || '').trim().toLowerCase();
    const now = Date.now();
    const filtered = combined.filter((item) => {
      if (q) {
        const haystack = [
          item.title,
          item.contentPreview,
          item.projectTitle || '',
          item.ownerName || '',
          item.documentCode || '',
          item.department || '',
          item.departmentId || '',
          item.publisher || '',
          item.author || '',
          ...item.productNames,
          ...item.diseaseAreas,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      if (query.productId && !item.productIds.includes(query.productId)) return false;
      if (query.diseaseArea && !item.diseaseAreas.includes(query.diseaseArea)) return false;
      if (query.departmentId && item.departmentId !== query.departmentId) return false;
      if (query.usageScope && item.usageScope !== query.usageScope) return false;
      if (query.reviewStatus && item.reviewStatus !== query.reviewStatus) return false;
      if (query.sourceType && item.sourceType !== query.sourceType) return false;
      if (query.expiry) {
        const expiry = item.expirationDate
          ? new Date(`${item.expirationDate}T23:59:59`).getTime()
          : null;
        const expired = expiry !== null && expiry < now;
        const expiring = expiry !== null && !expired && expiry - now <= 30 * 24 * 3600 * 1000;
        if (query.expiry === 'expired' && !expired) return false;
        if (query.expiry === 'expiring' && !expiring) return false;
        if (query.expiry === 'valid' && expired) return false;
      }
      return true;
    });
    const facetOf = (values: string[]): string[] =>
      [...new Set(values.map((item) => item.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
    return {
      items: filtered,
      total: filtered.length,
      facets: {
        products: facetOf(combined.flatMap((item) => item.productNames)),
        diseaseAreas: facetOf(combined.flatMap((item) => item.diseaseAreas)),
        departments: facetOf(
          combined.flatMap((item) =>
            [item.department, item.departmentId].filter((value): value is string => Boolean(value)),
          ),
        ),
        usageScopes: facetOf(
          combined.map((item) => item.usageScope || '').filter(Boolean),
        ),
        reviewStatuses: facetOf(combined.map((item) => item.reviewStatus)),
        sourceTypes: facetOf(combined.map((item) => item.sourceType)),
      },
    };
  }

  @Get('library/download')
  async downloadLibrary(
    @Req() req: AuthedRequest,
    @Query('url') url: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const account = await this.accountOf(req);
    const result = await this.library.download(account.userId, String(url || ''), {
      all: account.role === 'developer',
    });
    if (result.film) {
      await this.audit.record(account.userId, account.role, 'artifact_downloaded', 'media', String(url || ''), {
        source: 'library',
      });
    }
    res.setHeader('Content-Type', result.record.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', libraryAttachmentHeader(result.fileName));
    res.setHeader('Content-Length', String(result.record.size));
    const stream = await this.media.stream(result.record);
    stream.pipe(res);
  }

  @Get('library/reuse-targets')
  async libraryReuseTargets(@Req() req: AuthedRequest) {
    const account = await this.accountOf(req);
    return { targets: await this.library.reuseTargets(account.userId) };
  }

  @Post('library/cite-material')
  @HttpCode(200)
  async citeLibraryMaterial(
    @Req() req: AuthedRequest,
    @Body() body: { materialId?: string; targetProjectId?: string },
  ) {
    const account = await this.accountOf(req);
    this.assertCanGenerate(account);
    const materialId = String(body?.materialId || '').trim();
    const targetProjectId = String(body?.targetProjectId || '').trim();
    if (!materialId) throw new BadRequestException('请选择要引用的内部资料');
    if (!targetProjectId) throw new BadRequestException('请选择要引用到的目标工作流');
    await this.assertOwner(account, targetProjectId);
    const target = await this.store.get(account.userId, targetProjectId);
    if (target.chatMode !== 'side') {
      throw new BadRequestException('内部患教资料只能引用到患教工作流');
    }
    await this.preparation.addReference(account, targetProjectId, {
      kind: 'internal',
      internalMaterialId: materialId,
    });
    await this.audit.record(
      account.userId,
      account.role,
      'internal_material_cited',
      'internal_material',
      materialId,
      { projectId: targetProjectId },
    );
    this.invalidateBootstrap(account.userId);
    return { ok: true, targetProjectId };
  }

  @Post('library/reuse')
  async libraryReuse(
    @Req() req: AuthedRequest,
    @Body() body: { url?: string; targetProjectId?: string; slot?: string; clipId?: string | null },
  ) {
    const account = await this.accountOf(req);
    this.assertCanGenerate(account);
    const result = await this.library.reuse(account.userId, body || {}, {
      all: account.role === 'developer',
    });
    await this.audit.record(account.userId, account.role, 'media_reused', 'project', result.targetProjectId, {
      url: body?.url,
      slot: result.slotLabel,
    });
    this.invalidateBootstrap(account.userId);
    return result;
  }

  @Delete('library')
  async removeLibrary(@Req() req: AuthedRequest, @Body() body: { url?: string }) {
    const account = await this.accountOf(req);
    if (!body?.url) throw new BadRequestException('资源地址无效');
    const result = await this.library.remove(account.userId, body.url);
    await this.audit.record(account.userId, account.role, 'media_deleted', 'media', body.url, {});
    this.invalidateBootstrap(account.userId);
    return result;
  }

  @Post('projects')
  async createProject(@Req() req: AuthedRequest, @Body() body: Record<string, unknown>) {
    const account = await this.accountOf(req);
    if (body.chatMode === 'side') this.assertCanGenerate(account);
    const created = await this.store.create(account.userId, {
      title: typeof body.title === 'string' ? body.title : undefined,
      brief: typeof body.brief === 'string' ? body.brief : undefined,
      materials: typeof body.materials === 'string' ? body.materials : undefined,
      audience: typeof body.audience === 'string' ? body.audience : undefined,
      style: typeof body.style === 'string' ? body.style : undefined,
      ratio: typeof body.ratio === 'string' ? body.ratio : undefined,
      chatMode: body.chatMode as never,
    });
    this.invalidateBootstrap(account.userId);
    return created;
  }

  @Get('projects/:id/progress')
  async projectProgress(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    const access = await this.store.accessProgress(id);
    if (!access) throw new BadRequestException('找不到这个项目');
    const readable = access.ownerId === account.userId ||
      account.role === 'developer' ||
      (account.role === 'reviewer' && access.assigneeId === account.userId);
    if (!readable) throw new ForbiddenException('没有权限查看该项目');
    const latestTask = await this.tasks.latestFor(id);
    return {
      id,
      status: access.status,
      phase: access.phase,
      taskKind: access.taskKind || latestTask?.kind || null,
      taskStatus: latestTask?.status ?? null,
      taskProgress: latestTask?.progress ?? null,
      exportProgress: latestTask?.kind === 'compose' && latestTask.status !== 'done'
        ? readExportProgress(latestTask.payload)
        : null,
      updatedAt: access.updatedAt,
    };
  }

  @Get('projects/:id')
  async getProject(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    const access = await this.assertReadableAccess(account, id);
    const body = access.body;
    let effectiveBody = body;
    if (body.preparation && access.ownerId === account.userId) {
      try {
        const refreshed = await this.preparation.refreshReferenceRevalidation(
          account.userId,
          id,
          body,
        );
        effectiveBody = { ...body, preparation: refreshed };
      } catch (error) {
        this.logger.warn(
          `刷新参考资料核验状态失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    void this.probeProjectTasks(id, access, body).catch((error: unknown) => {
      this.logger.warn(`恢复任务失败：${(error as Error).message}`);
    });
    const [project, latestTask] = await Promise.all([
      this.present(id, effectiveBody, access.ownerId),
      this.tasks.latestFor(id),
    ]);
    project.taskProgress = latestTask?.progress ?? null;
    project.exportProgress =
      latestTask?.kind === 'compose' && latestTask.status !== 'done'
        ? readExportProgress(latestTask.payload)
        : null;
    return project;
  }

  @Patch('projects/:id')
  async patchProject(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    await this.tasks.assertIdle(id);
    const result = await this.store
      .update(account.userId, id, (project) => {
        if (project.clips.length) {
          throw new BadRequestException('已有分镜时请新建项目更新原始资料，以免与既有结果混淆');
        }
        if (typeof body.title === 'string') {
          const title = cleanTitleText(body.title).slice(0, 100);
          if (!title) throw new BadRequestException('项目名称不能为空');
          project.title = title;
          project.titleManual = true;
        }
        if (typeof body.brief === 'string') project.brief = body.brief.slice(0, 20000);
        if (typeof body.title !== 'string' && !project.titleManual) {
          const currentTitle = cleanTitleText(project.title || '');
          if (!currentTitle || currentTitle === '未命名创作准备' || currentTitle === '未命名项目') {
            const autoTitle = deriveProjectTitle({
              ...project,
              title: '',
              titleManual: false,
              createdAt: null,
            });
            if (autoTitle && autoTitle !== '未命名项目') project.title = autoTitle;
          }
        }
        if (typeof body.materials === 'string') project.materials = body.materials.slice(0, 120000);
        if (typeof body.audience === 'string') project.audience = body.audience.slice(0, 1000);
        if (typeof body.style === 'string' && body.style.trim()) {
          project.style = body.style.trim().slice(0, 40);
        }
        if (typeof body.ratio === 'string' && ['16:9', '9:16', '1:1', '4:3', '3:4'].includes(body.ratio)) {
          project.ratio = body.ratio;
        }
        if (typeof body.duration === 'number' && Number.isFinite(body.duration)) {
          project.duration = Math.min(300, Math.max(10, Math.round(body.duration)));
        }
        return project;
      });
    this.invalidateBootstrap(account.userId);
    return this.present(id, result.body);
  }

  @Delete('projects/:id')
  async deleteProject(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    await this.tasks.assertIdle(id);
    const result = await this.store.remove(account.userId, id);
    await this.audit.record(account.userId, account.role, 'project_deleted', 'project', id, {});
    this.invalidateBootstrap(account.userId);
    return result;
  }

  @Patch('projects/:id/conversation')
  async patchConversation(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    await this.tasks.assertIdle(id);
    const project = await this.store.updateMeta(account.userId, id, body);
    // 改名/置顶/归档会改变列表与搜索结果，立即作废 bootstrap 缓存，避免下一轮轮询回退旧名称
    this.invalidateBootstrap(account.userId);
    return this.present(id, project);
  }

  @Post('projects/:id/run')
  @HttpCode(202)
  async run(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: RunRequest) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    return this.workflow.queueRun(account.userId, id, body);
  }

  @Post('projects/:id/pause')
  @HttpCode(202)
  async pause(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    return this.workflow.pause(account.userId, id);
  }

  @Post('projects/:id/messages')
  async saveMessage(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { text?: string },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    return this.chat.saveMessage(account.userId, id, String(body?.text ?? ''));
  }

  @Post('projects/:id/chat')
  async chatReply(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: ChatRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    if (body?.confirmGenerationId || body?.mode === 'image' || body?.mode === 'video') {
      this.assertCanGenerate(account);
    }
    // 前端点「停止」会 abort 请求：响应尚未结束时把连接断开转成上游请求的中止信号
    const controller = new AbortController();
    const onClose = (): void => {
      if (!res.writableEnded) controller.abort();
    };
    req.on?.('close', onClose);
    try {
      const result = await this.chat.reply(account.userId, id, body, controller.signal);
      this.invalidateBootstrap(account.userId);
      // 已经断开就不必再签名媒体地址，直接把当前项目返回给框架
      if (controller.signal.aborted) return result;
      result.project = await this.present(id, result.project);
      return result;
    } finally {
      req.off?.('close', onClose);
    }
  }

  /** 「停止生成」：中止进行中的上游模型请求，并保证本次回答不落库。 */
  @Post('projects/:id/chat/stop')
  async stopChat(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { clientMessageId?: string },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    const stopped = await this.chat.requestStop(
      account.userId,
      id,
      String(body?.clientMessageId ?? ''),
    );
    return { stopped };
  }

  @Post('projects/:id/chat/archive')
  async archiveChat(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    const result = await this.chat.archive(account.userId, id);
    result.project = await this.present(id, result.project);
    return result;
  }

  @Post('projects/:id/chat/clear')
  async clearChat(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    const result = await this.chat.clear(account.userId, id);
    result.project = await this.present(id, result.project);
    return result;
  }

  @Get('preparation/meta')
  async preparationMeta(@Req() req: AuthedRequest) {
    await this.accountOf(req);
    return {
      geo: await this.preparation.geoStatus(),
      textConfigured: this.providers.capabilities().text,
      internalMaterialCategories: [...INTERNAL_MATERIAL_CATEGORIES],
      mandatoryProhibitions: this.preparation.mandatoryProhibitions(),
      products: await this.products.status(),
    };
  }

  @Get('preparation/products')
  async listPreparationProducts(
    @Req() req: AuthedRequest,
    @Query('q') q?: string,
  ) {
    await this.accountOf(req);
    return this.products.list(String(q || ''));
  }

  @Post('preparation/products')
  async createPreparationProduct(
    @Req() req: AuthedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    this.assertCanGenerate(account);
    const product = await this.products.createManual(body || {});
    await this.audit.record(
      account.userId,
      account.role,
      'preparation_product_created',
      'preparation_product',
      product.id,
      { name: product.name, diseaseArea: product.diseaseArea, source: product.source },
    );
    return product;
  }

  @Patch('projects/:id/preparation')
  async updatePreparation(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    const updated = await this.preparation.update(account, id, body || {});
    this.invalidateBootstrap(account.userId);
    return this.present(id, updated.body, account.userId);
  }

  @Post('projects/:id/preparation/analyze')
  @HttpCode(200)
  async analyzePreparation(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body?: { text?: unknown },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    const text = typeof body?.text === 'string' ? body.text : undefined;
    const extraction = await this.preparation.analyze(account.userId, id, text);
    this.invalidateBootstrap(account.userId);
    return {
      project: await this.present(id, await this.store.get(account.userId, id)),
      extraction,
    };
  }

  @Post('projects/:id/preparation/product-context')
  @HttpCode(200)
  async applyPreparationProductContext(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    const result = await this.preparation.applyProductContext(account, id);
    this.invalidateBootstrap(account.userId);
    return {
      project: await this.present(id, await this.store.get(account.userId, id)),
      message: result.message,
      materialsAdded: result.materialsAdded,
      geoConnected: result.geoConnected,
      geoMessage: result.geoMessage,
      questionCount: result.questionCount,
      ...(result.questionReconfirm ? { questionReconfirm: result.questionReconfirm } : {}),
    };
  }

  @Post('projects/:id/preparation/optimize-message')
  @HttpCode(200)
  async optimizePreparationMessage(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    return this.preparation.optimizeMessage(account.userId, id, body || {});
  }

  @Post('projects/:id/preparation/merge-suggestions')
  @HttpCode(200)
  async preparationMergeSuggestions(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    return {
      suggestions: await this.preparation.mergeSuggestions(account.userId, id, body || {}),
    };
  }

  @Post('projects/:id/preparation/patient-expression')
  @HttpCode(200)
  async preparationPatientExpression(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    return this.preparation.suggestPatientExpression(account, id);
  }

  @Post('projects/:id/preparation/geo-questions')
  @HttpCode(200)
  async fetchPreparationGeoQuestions(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body?: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    const result = await this.preparation.fetchGeoQuestions(account, id, {
      refresh: body?.refresh === true,
    });
    return {
      connected: result.connected,
      message: result.message,
      project: await this.present(id, await this.store.get(account.userId, id)),
      questionCount: result.questionCount,
      ...(result.updatedAt ? { updatedAt: result.updatedAt } : {}),
      ...(result.stale !== undefined ? { stale: result.stale } : {}),
      ...(result.status ? { status: result.status } : {}),
      ...(result.questionReconfirm ? { questionReconfirm: result.questionReconfirm } : {}),
    };
  }

  @Post('projects/:id/preparation/recommend-questions')
  @HttpCode(200)
  async recommendPreparationQuestions(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    return this.preparation.recommendQuestions(account, id);
  }

  @Post('projects/:id/preparation/suggest-questions')
  @HttpCode(200)
  async suggestPreparationQuestions(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    return this.preparation.suggestQuestions(account, id);
  }

  @Post('projects/:id/preparation/references')
  async addPreparationReference(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.preparation.addReference(account, id, body || {});
    return this.present(id, await this.store.get(account.userId, id));
  }

  @Post('projects/:id/preparation/knowledge-bases/:kbId/attach')
  @HttpCode(200)
  async attachPreparationKnowledgeBase(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('kbId') kbId: string,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.preparation.attachKnowledgeBase(account, id, kbId);
    this.invalidateBootstrap(account.userId);
    return this.present(id, await this.store.get(account.userId, id));
  }

  @Patch('projects/:id/preparation/references/:referenceId')
  async updatePreparationReference(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('referenceId') referenceId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.preparation.updateReference(account.userId, id, referenceId, body || {});
    return this.present(id, await this.store.get(account.userId, id));
  }

  @Delete('projects/:id/preparation/references/:referenceId')
  async removePreparationReference(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('referenceId') referenceId: string,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.preparation.removeReference(account.userId, id, referenceId);
    return this.present(id, await this.store.get(account.userId, id));
  }

  @Post('projects/:id/preparation/public-article/inspect')
  @HttpCode(200)
  async inspectPublicArticle(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { url?: string; doi?: string; pmid?: string },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    return this.preparation.inspectPublicArticle(body || {});
  }

  @Post('projects/:id/preparation/text-check')
  @HttpCode(200)
  async checkReferenceText(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { content?: string },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    return this.preparation.checkTextInput(body || {});
  }

  @Post('projects/:id/preparation/compliance-confirm')
  @HttpCode(200)
  async confirmReferenceCompliance(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.preparation.recordComplianceConfirmation(account, id, body || {});
    this.invalidateBootstrap(account.userId);
    return this.present(id, await this.store.get(account.userId, id));
  }

  @Post('projects/:id/preparation/compliance/issues/:issueId/resolve')
  @HttpCode(200)
  async resolvePreparationComplianceIssue(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('issueId') issueId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.preparation.resolveComplianceIssue(
      account,
      id,
      issueId,
      body?.action,
      typeof body?.note === 'string' ? body.note : undefined,
    );
    this.invalidateBootstrap(account.userId);
    return this.present(id, await this.store.get(account.userId, id));
  }

  @Post('projects/:id/preparation/compliance/issues/:issueId/apply-suggestion')
  @HttpCode(200)
  async applyPreparationComplianceSuggestion(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('issueId') issueId: string,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.preparation.applyComplianceSuggestion(account, id, issueId);
    this.invalidateBootstrap(account.userId);
    return this.present(id, await this.store.get(account.userId, id));
  }

  @Post('projects/:id/preparation/compliance/apply-suggestions')
  @HttpCode(200)
  async applyPreparationComplianceSuggestions(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    const rawIssueIds = body?.issueIds;
    const issueIds = Array.isArray(rawIssueIds)
      ? rawIssueIds.filter((item: unknown): item is string => typeof item === 'string')
      : undefined;
    await this.preparation.applyComplianceSuggestions(account, id, issueIds);
    this.invalidateBootstrap(account.userId);
    return this.present(id, await this.store.get(account.userId, id));
  }

  @Post('projects/:id/preparation/references/:referenceId/revalidate')
  @HttpCode(200)
  async revalidatePreparationReference(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('referenceId') referenceId: string,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.preparation.revalidateReference(account, id, referenceId);
    this.invalidateBootstrap(account.userId);
    return this.present(id, await this.store.get(account.userId, id));
  }

  @Post('projects/:id/preparation/references/:referenceId/verify-source')
  @HttpCode(200)
  async verifyPreparationReferenceSource(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('referenceId') referenceId: string,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.preparation.verifyReferenceSource(account, id, referenceId);
    return this.present(id, await this.store.get(account.userId, id));
  }

  @Post('projects/:id/preparation/references/:referenceId/reparse')
  @HttpCode(200)
  async reparsePreparationReference(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('referenceId') referenceId: string,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.preparation.reparseReference(account, id, referenceId);
    return this.present(id, await this.store.get(account.userId, id));
  }

  @Post('projects/:id/preparation/references/:referenceId/supplement-file')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024 } }))
  async supplementPreparationReferenceFile(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('referenceId') referenceId: string,
    @UploadedFile() file: UploadedMaterial,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    if (!file) throw new BadRequestException('请选择要上传的文章原文文件');
    await this.preparation.supplementReferenceFile(account, id, referenceId, file);
    return this.present(id, await this.store.get(account.userId, id));
  }

  @Post('projects/:id/preparation/precheck')
  @HttpCode(200)
  async runPreparationPrecheck(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.preparation.runPrecheck(account.userId, id);
    this.invalidateBootstrap(account.userId);
    return this.present(id, await this.store.get(account.userId, id));
  }

  @Post('projects/:id/preparation/confirm')
  @HttpCode(200)
  async confirmPreparation(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.preparation.confirm(account, id);
    this.invalidateBootstrap(account.userId);
    return this.present(id, await this.store.get(account.userId, id));
  }

  @Post('projects/:id/preparation/auto-organize')
  @HttpCode(200)
  async autoOrganizePreparation(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { confirm?: boolean },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    const result = await this.preparation.autoOrganize(account, id, {
      confirm: body?.confirm !== false,
    });
    this.invalidateBootstrap(account.userId);
    return {
      project: await this.present(id, await this.store.get(account.userId, id)),
      readiness: result.readiness,
      systemQuestionsAdded: result.systemQuestionsAdded,
      notice: result.notice,
      needsEvidenceSupplement: result.needsEvidenceSupplement,
      autoGate: result.autoGate,
    };
  }

  @Post('projects/:id/preparation/fork')
  @HttpCode(200)
  async forkPreparation(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    const mode = body?.mode === 'legacy-draft' ? 'legacy-draft' : 'new-version';
    const created = await this.preparation.forkProject(account, id, mode);
    const newId = typeof created.id === 'string' ? created.id : '';
    if (!newId) throw new BadRequestException('创建新版本失败，未返回工作流编号');
    await this.audit.record(account.userId, account.role, 'preparation_forked', 'project', newId, {
      sourceProjectId: id,
      mode,
    });
    this.invalidateBootstrap(account.userId);
    return { project: await this.present(newId, created) };
  }

  @Get('internal-materials')
  async listInternalMaterials(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, string | undefined>,
  ) {
    const account = await this.accountOf(req);
    this.assertCanGenerate(account);
    return {
      items: await this.internalMaterials.list(account, {
        q: query.q,
        productId: query.productId,
        diseaseArea: query.diseaseArea,
        departmentId: query.departmentId,
        usageScope: query.usageScope,
        reviewStatus: query.reviewStatus,
        expiry: query.expiry,
        sourceType: query.sourceType,
      }),
    };
  }

  @Get('internal-materials/:id')
  async getInternalMaterial(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    this.assertCanGenerate(account);
    return this.internalMaterials.getRow(id, account);
  }

  @Get('internal-materials/:id/versions')
  async listInternalMaterialVersions(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    this.assertCanGenerate(account);
    return { items: await this.internalMaterials.getVersions(account, id) };
  }

  @Post('internal-materials')
  async createInternalMaterial(
    @Req() req: AuthedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    this.assertCanGenerate(account);
    const material = await this.internalMaterials.create(account, body || {});
    await this.audit.record(account.userId, account.role, 'internal_material_created', 'internal_material', material.id, {
      title: material.title,
      licenseStatus: material.licenseStatus,
      version: material.version,
      reviewStatus: material.reviewStatus,
    });
    return material;
  }

  @Post('internal-materials/upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES } }))
  async uploadInternalMaterial(
    @Req() req: AuthedRequest,
    @UploadedFile() file: UploadedMaterial | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    this.assertCanGenerate(account);
    if (!file) throw new BadRequestException('请选择要上传的内部资料文件');
    const parsed = await this.materials.parseUploadedFile(file.originalname, file.buffer);
    const fileName = String(file.originalname || '内部资料').slice(0, 200);
    const content = parsed.text.trim() || `[${parsed.fileType.toUpperCase()} 资料] ${fileName}`;
    const material = await this.internalMaterials.create(account, {
      ...(body || {}),
      content,
      fileId: `internal-file-${globalThis.crypto.randomUUID()}`,
      fileName,
    });
    await this.audit.record(account.userId, account.role, 'internal_material_created', 'internal_material', material.id, {
      title: material.title,
      version: material.version,
      fileId: material.fileId,
    });
    return material;
  }

  @Patch('internal-materials/:id')
  async updateInternalMaterial(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    this.assertCanGenerate(account);
    const material = await this.internalMaterials.update(account, id, body || {});
    await this.audit.record(account.userId, account.role, 'internal_material_updated', 'internal_material', id, {
      title: material.title,
      licenseStatus: material.licenseStatus,
      version: material.version,
      reviewStatus: material.reviewStatus,
    });
    return material;
  }

  @Post('internal-materials/:id/upload-version')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES } }))
  async uploadInternalMaterialVersion(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @UploadedFile() file: UploadedMaterial | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    const account = await this.accountOf(req);
    this.assertCanGenerate(account);
    if (!file) throw new BadRequestException('请选择要上传的新版本文件');
    const parsed = await this.materials.parseUploadedFile(file.originalname, file.buffer);
    const fileName = String(file.originalname || '内部资料').slice(0, 200);
    const content = parsed.text.trim() || `[${parsed.fileType.toUpperCase()} 资料] ${fileName}`;
    const material = await this.internalMaterials.update(account, id, {
      ...(body || {}),
      content,
      fileId: `internal-file-${globalThis.crypto.randomUUID()}`,
      fileName,
    });
    await this.audit.record(account.userId, account.role, 'internal_material_updated', 'internal_material', id, {
      title: material.title,
      version: material.version,
    });
    return material;
  }

  @Post('internal-materials/:id/request-review')
  @HttpCode(200)
  async requestInternalMaterialReview(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    this.assertCanGenerate(account);
    const material = await this.internalMaterials.requestReview(account, id);
    await this.audit.record(account.userId, account.role, 'internal_material_review_requested', 'internal_material', id, {
      version: material.version,
    });
    return material;
  }

  @Post('internal-materials/:id/review')
  @HttpCode(200)
  async reviewInternalMaterial(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { decision?: string; note?: string },
  ) {
    const account = await this.accountOf(req);
    const decision = body?.decision === 'approve' ? 'approve' : body?.decision === 'reject' ? 'reject' : null;
    if (!decision) throw new BadRequestException('审核结论无效');
    const material = await this.internalMaterials.review(account, id, decision, body?.note || '');
    await this.audit.record(account.userId, account.role, decision === 'approve' ? 'internal_material_approved' : 'internal_material_rejected', 'internal_material', id, {
      version: material.version,
      note: body?.note || '',
    });
    return material;
  }

  @Post('internal-materials/:id/disable')
  @HttpCode(200)
  async disableInternalMaterial(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    this.assertCanGenerate(account);
    const material = await this.internalMaterials.disable(account, id);
    await this.audit.record(account.userId, account.role, 'internal_material_disabled', 'internal_material', id, {
      version: material.version,
    });
    return material;
  }

  @Post('internal-materials/:id/archive')
  @HttpCode(200)
  async archiveInternalMaterial(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    this.assertCanGenerate(account);
    const material = await this.internalMaterials.archive(account, id);
    await this.audit.record(account.userId, account.role, 'internal_material_archived', 'internal_material', id, {
      version: material.version,
    });
    return material;
  }

  @Delete('internal-materials/:id')
  async removeInternalMaterial(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    this.assertCanGenerate(account);
    const result = await this.internalMaterials.remove(account, id);
    await this.audit.record(account.userId, account.role, 'internal_material_deleted', 'internal_material', id, {});
    return result;
  }

  @Post('projects/:id/materials')
  @UseInterceptors(FilesInterceptor('files', MAX_FILES, { limits: { fileSize: MAX_FILE_BYTES } }))
  async uploadMaterials(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @UploadedFiles() files: UploadedMaterial[],
    @Query('purpose') purpose?: string,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    if (!files?.length) throw new BadRequestException('请选择要上传的资料');
    return this.materials.ingest(account.userId, id, files, {
      skipPreparationReference: purpose === 'attachment',
    });
  }

  @Post('projects/:id/strategy')
  @HttpCode(202)
  async strategy(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { requirement?: string },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.preparation.autoOrganize(account, id);
    return this.agents.generateStrategies(account.userId, id, String(body?.requirement ?? ''));
  }

  @Post('projects/:id/strategy/select')
  async selectStrategy(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { strategyId?: string },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    if (!body?.strategyId) throw new BadRequestException('请选择一套患教策略');
    return this.present(
      id,
      await this.agents.selectStrategy(account.userId, id, body.strategyId),
    );
  }

  @Post('projects/:id/script')
  @HttpCode(202)
  async script(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { style?: string; direction?: string },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    return this.agents.generateScript(account.userId, id, body || {});
  }

  @Post('projects/:id/storyboard/generate')
  @HttpCode(202)
  async storyboard(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { duration?: number; direction?: string },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    return this.agents.generateStoryboard(account.userId, id, body || {});
  }

  @Post('projects/:id/auto')
  @HttpCode(202)
  async auto(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { style?: string; direction?: string },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    const current = await this.store.get(account.userId, id);
    const hasDownstream = Boolean(
      current.scriptPlan ||
        current.storyboardPlan ||
        (current.clips?.length ?? 0) > 0 ||
        current.editPlan ||
        current.characterPrompt ||
        current.characterImage ||
        current.artifact ||
        current.review,
    );
    if (!hasDownstream) {
      const organized = await this.preparation.autoOrganize(account, id, { confirm: false });
      const gate = organized.autoGate;
      if (gate.status === 'blocked' || !gate.canContinue) {
        const blocker = gate.blockers[0];
        const message = blocker
          ? [
              blocker.title,
              blocker.detail,
              blocker.requirement ? `涉及内容：${blocker.requirement}` : '',
              blocker.suggestion ? `建议：${blocker.suggestion}` : '',
            ]
              .filter(Boolean)
              .join('；')
          : '当前创作准备暂时不能开始自动生成，请补充或调整后重试。';
        throw new BadRequestException(message);
      }
      await this.preparation.confirm(account, id);
    }
    return this.workflow.startAuto(account.userId, id, body || {});
  }

  @Post('projects/:id/character-image')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 } }))
  async replaceCharacterImage(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @UploadedFile() file: UploadedMaterial,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.tasks.assertIdle(id);
    const body = await this.edit.replaceCharacterImage(account.userId, id, file);
    return this.present(id, body);
  }

  @Put('projects/:id/storyboard')
  async saveStoryboard(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { clipsJson?: unknown; clips?: unknown; characterPrompt?: unknown },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.tasks.assertIdle(id);
    return this.edit.saveStoryboard(account.userId, id, body || {});
  }

  @Put('projects/:id/edit-plan')
  async saveEditPlan(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.tasks.assertIdle(id);
    return this.present(id, await this.edit.saveEditPlan(account.userId, id, body));
  }

  @Post('projects/:id/captions/optimize')
  async optimizeCaptions(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { texts?: unknown },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    const texts: string[] = Array.isArray(body?.texts)
      ? body.texts.map((text: unknown) => String(text ?? '')).slice(0, 60)
      : [];
    if (!texts.length) throw new BadRequestException('没有需要优化的字幕');
    return this.edit.optimizeCaptions(texts);
  }

  @Post('projects/:id/captions/transcribe')
  async transcribeCaption(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { clipId?: unknown },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    const clipId = String(body?.clipId ?? '').trim();
    if (!clipId) throw new BadRequestException('没有指定要识别台词的分镜');
    return this.transcribe.transcribeClip(account.userId, id, clipId);
  }

  @Patch('projects/:id/plan')
  async savePlan(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: { kind?: string; data?: unknown },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.tasks.assertIdle(id);
    if (!body?.kind) throw new BadRequestException('不支持的内容类型');
    return this.present(
      id,
      await this.plans.savePlan(account.userId, id, body.kind, body.data ?? {}),
    );
  }

  @Post('projects/:id/compliance-precheck')
  async compliancePrecheck(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: PrecheckRunInput,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    return this.precheck.run(account.userId, id, body ?? {});
  }

  @Post('projects/:id/review/submit')
  async submitReview(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body?: { ignoreReason?: unknown },
  ) {
    const account = await this.accountOf(req);
    const result = await this.review.submit(account, id, body ?? {});
    const project = await this.present(id, result);
    this.invalidateBootstrap(account.userId);
    if (project.ownerId) this.invalidateBootstrap(project.ownerId);
    return project;
  }

  @Post('projects/:id/review')
  async setReview(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: ReviewRequest,
  ) {
    const account = await this.accountOf(req);
    const decided = await this.review.decide(account, id, body || {});
    const project = await this.present(id, decided);
    this.invalidateBootstrap(account.userId);
    if (project.ownerId) this.invalidateBootstrap(project.ownerId);
    return project;
  }

  @Post('projects/:id/review/annotations')
  @HttpCode(200)
  async addReviewAnnotation(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: ReviewAnnotationCreateRequest,
  ) {
    const account = await this.accountOf(req);
    const updated = await this.review.addAnnotation(account, id, body || {});
    const project = await this.present(id, updated);
    this.invalidateBootstrap(account.userId);
    if (project.ownerId) this.invalidateBootstrap(project.ownerId);
    return project;
  }

  @Patch('projects/:id/review-annotations/:annotationId')
  async reviseReviewAnnotation(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('annotationId') annotationId: string,
    @Body() body: { revisionNote?: unknown },
  ) {
    const account = await this.accountOf(req);
    const updated = await this.review.reviseAnnotation(account, id, annotationId, body || {});
    const project = await this.present(id, updated);
    this.invalidateBootstrap(account.userId);
    if (project.ownerId) this.invalidateBootstrap(project.ownerId);
    return project;
  }

  @Post('projects/:id/review-annotations/:annotationId/verify')
  @HttpCode(200)
  async verifyReviewAnnotation(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('annotationId') annotationId: string,
    @Body() body: { accepted?: unknown; note?: unknown },
  ) {
    const account = await this.accountOf(req);
    const updated = await this.review.verifyAnnotation(account, id, annotationId, body || {});
    const project = await this.present(id, updated);
    this.invalidateBootstrap(account.userId);
    if (project.ownerId) this.invalidateBootstrap(project.ownerId);
    return project;
  }

  @Patch('projects/:id/clips/:clipId')
  async editClip(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('clipId') clipId: string,
    @Body() body: ClipPatch,
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    return this.present(id, await this.edit.editClip(account.userId, id, clipId, body || {}));
  }

  @Post('projects/:id/recover/:clipId')
  async recoverClip(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('clipId') clipId: string,
    @Body() body: { taskId?: string },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    this.assertCanGenerate(account);
    await this.tasks.assertIdle(id);
    return this.present(
      id,
      await this.workflow.recoverClip(account.userId, id, clipId, String(body?.taskId ?? '')),
    );
  }

  @Post('projects/:id/clips/:clipId/versions/activate')
  @HttpCode(200)
  async activateClipVersion(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('clipId') clipId: string,
    @Body() body: { kind?: unknown; versionId?: unknown },
  ) {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id);
    const updated = await this.workflow.activateClipVersion(
      account.userId,
      id,
      clipId,
      body || {},
    );
    await this.audit.record(
      account.userId,
      account.role,
      'clip_version_activated',
      'project',
      id,
      {
        clipId,
        kind: body?.kind === 'video' ? 'video' : 'image',
        versionId: String(body?.versionId ?? '').slice(0, 120),
        contentVersion: updated.contentVersion,
      },
    );
    this.invalidateBootstrap(account.userId);
    return this.present(id, updated);
  }

  @Get('projects/:id/export')
  async exportArtifact(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Res() res: Response,
    @Query('version') version?: string,
  ): Promise<void> {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id, '导出');
    const { record, fileName } = await this.prepareExport(account, id, version);
    const stream = await this.media.stream(record);
    res.setHeader('Content-Type', record.mime || 'video/mp4');
    res.setHeader('Content-Disposition', attachmentHeader(fileName));
    res.setHeader('Content-Length', String(record.size));
    res.setHeader('Cache-Control', 'private, no-store');
    stream.pipe(res);
  }

  /**
   * 成片直链：校验与 /export 完全一致（归属 + 审核闸门 + 审计），
   * 返回对象存储签名地址由浏览器直连下载，避免几十兆成片经应用实例中转。
   */
  @Get('projects/:id/export/link')
  async exportLink(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Query('version') version?: string,
  ): Promise<{ url: string; filename: string; size: number; version: number }> {
    const account = await this.accountOf(req);
    await this.assertOwner(account, id, '导出');
    const { record, fileName, exportVersion } = await this.prepareExport(account, id, version);
    const signed = await this.media.signedUrl(record, EXPORT_LINK_TTL);
    const joiner = signed.includes('?') ? '&' : '?';
    const url = `${signed}${joiner}response-content-disposition=${encodeURIComponent(attachmentHeader(fileName))}`;
    return { url, filename: fileName, size: record.size, version: exportVersion };
  }

  /** 历史获批成片：只列出确实带人工审核通过的版本，供追溯与下载。 */
  @Get('projects/:id/approved-versions')
  async approvedVersionList(@Req() req: AuthedRequest, @Param('id') id: string) {
    const account = await this.accountOf(req);
    await this.assertReadable(account, id);
    const body = await this.store.get(account.userId, id);
    return { items: approvedVersions(body) };
  }

  /** 一键导出结构化医学审稿单（PDF / Word），供专家线下审阅签字。 */
  @Post('projects/:id/review-sheet')
  @HttpCode(200)
  async exportReviewSheet(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<void> {
    const account = await this.accountOf(req);
    await this.assertReadable(account, id);
    const result = await this.reviewSheet.generate(account, id, body || {});
    await this.audit.record(account.userId, account.role, 'review_sheet_exported', 'project', id, {
      format: result.format,
      version: result.version,
      leanMode: result.options.leanMode,
      scopes: result.options.scopes,
    });
    res.setHeader('Content-Type', result.mime);
    res.setHeader('Content-Disposition', reviewSheetAttachmentHeader(result.fileName, result.format));
    res.setHeader('Content-Length', String(result.buffer.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(result.buffer);
  }

  /** 导出前统一校验：已获批版本 → 成片文件 → 审计；返回存储记录与规范下载文件名。 */
  private async prepareExport(
    account: Account,
    id: string,
    version?: string,
  ): Promise<{ record: MediaRecord; fileName: string; exportVersion: number }> {
    const body = await this.store.get(account.userId, id);
    const requested = String(version ?? '').trim();
    const approved = requested ? findApprovedVersion(body, requested) : null;
    if (requested && !approved) {
      throw new BadRequestException('该版本未通过医学审核，无法作为获批成片导出');
    }
    let name: string;
    let exportVersion: number;
    if (approved) {
      name = approved.url.split('/').pop() as string;
      exportVersion = approved.version;
    } else {
      assertExportable(body);
      name = (body.artifact as { url: string }).url.split('/').pop() as string;
      exportVersion = body.contentVersion ?? 1;
    }
    const record = await this.media.find(id, name);
    if (!record) throw new BadRequestException('成片文件不存在');
    await this.audit.record(account.userId, account.role, 'artifact_downloaded', 'project', id, {
      version: exportVersion,
    });
    const fileName = exportFileName(
      account.displayName,
      body.title,
      name,
      approved ? approved.version : null,
    );
    return { record, fileName, exportVersion };
  }
}

@Controller('api/media')
@NeedLogin()
export class WorkshopMediaController {
  constructor(
    private readonly store: WorkshopStore,
    private readonly media: WorkshopMediaService,
    private readonly accounts: WorkshopAccountsService,
  ) {}

  @Get(':projectId/:name')
  async serve(
    @Req() req: AuthedRequest,
    @Param('projectId') projectId: string,
    @Param('name') name: string,
    @Query('download') download: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const userId = req.userContext?.userId;
    if (!userId) throw new BadRequestException('请先登录');
    const account = await this.accounts.resolve(userId);
    if (name.startsWith('film-')) {
      throw new ForbiddenException('成片请通过审核后在项目内导出，不能直接访问资源地址');
    }
    const access = await this.store.access(projectId);
    if (!access) {
      res.status(404).send('素材不存在');
      return;
    }
    const allowed =
      access.ownerId === account.userId ||
      account.role === 'developer' ||
      (account.role === 'reviewer' && access.assigneeId === account.userId);
    if (!allowed) throw new ForbiddenException('没有权限访问该项目的素材');
    const record = await this.media.find(projectId, name);
    if (!record) {
      res.status(404).send('素材不存在');
      return;
    }
    if (download === '1') {
      const stream = await this.media.stream(record);
      res.setHeader('Content-Type', record.mime);
      res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
      res.setHeader('Content-Length', String(record.size));
      stream.pipe(res);
      return;
    }
    const signed = await this.media.signedUrl(record, 900);
    res.redirect(302, signed);
  }
}
