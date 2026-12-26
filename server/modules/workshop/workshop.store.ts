import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { and, desc, eq, sql } from 'drizzle-orm';
import { auditLogTable, projectTable } from '@server/database/schema';
import { cleanTitleText, deriveProjectTitle, shortenTitle } from '../../../shared/project-title';
import { createEmptyPreparation } from '../../../shared/preparation';
import type {
  ChatMode,
  ProjectCounts,
  ProjectSummary,
  WorkshopProjectBody,
} from './workshop.types';

export interface CreateProjectInput {
  title?: string;
  brief?: string;
  materials?: string;
  audience?: string;
  style?: string;
  ratio?: string;
  chatMode?: ChatMode;
  duration?: number;
}

const DEFAULT_STYLE = '写实短剧';
const DEFAULT_RATIO = '16:9';

/**
 * 成片只认工作流（chatMode=side）的合成产物；主聊天与旁聊调用视频模型生成的视频不算成片。
 * 读取出口、导出闸门与资源库都按这个判定，历史遗留的非工作流 artifact 也不会被当成片。
 */
export function isFilm(body: Pick<WorkshopProjectBody, 'chatMode' | 'artifact'>): boolean {
  return body.chatMode === 'side' && Boolean(body.artifact);
}

export const WORKFLOW_ONLY_MESSAGE =
  '只有工作流项目可以进入制作流程并合成成片；主聊天与旁聊生成的视频不算成片';

const newId = (): string => globalThis.crypto.randomUUID();

let projectDataRevision = 0;

export function projectDataVersion(): number {
  return projectDataRevision;
}

export function touchProjectDataRevision(): void {
  projectDataRevision += 1;
}

export function normalizeChatMode(value: unknown): ChatMode {
  return value === 'aside' || value === 'side' ? value : 'main';
}

export function recordEvent(
  body: WorkshopProjectBody,
  message: string,
  kind: 'info' | 'success' | 'warning' | 'error' = 'info',
): void {
  const event = { id: newId(), at: new Date().toISOString(), kind, message };
  body.events = [...(body.events || []), event].slice(-60);
}

export function invalidate(body: WorkshopProjectBody): void {
  if (body.artifact || body.review) {
    body.versions = [
      ...(body.versions || []),
      ...(body.artifact
        ? [{ ...body.artifact, review: body.review ?? undefined } as never]
        : []),
    ].slice(-20) as never;
  }
  body.artifact = null;
  body.review = null;
  body.contentVersion = (body.contentVersion || 1) + 1;
}

export function emptyBody(input: CreateProjectInput): WorkshopProjectBody {
  const now = new Date().toISOString();
  return {
    title: shortenTitle(cleanTitleText(input.title)).slice(0, 100) || '未命名项目',
    chatMode: normalizeChatMode(input.chatMode),
    pinned: false,
    archived: false,
    style: input.style || DEFAULT_STYLE,
    audience: (input.audience || '').slice(0, 1000),
    brief: (input.brief || '').slice(0, 20000),
    materials: (input.materials || '').slice(0, 120000),
    sources: [],
    ingestion: null,
    preparation: createEmptyPreparation(),
    strategyPlan: null,
    scriptPlan: null,
    storyboardPlan: null,
    editPlan: null,
    selectedStrategyId: null,
    ratio: input.ratio === '9:16' ? '9:16' : DEFAULT_RATIO,
    duration: typeof input.duration === 'number' ? input.duration : 60,
    resolution: '1080p',
    status: 'draft',
    phase: 'brief',
    clips: [],
    characterPrompt: '',
    characterImage: null,
    events: [],
    messages: [],
    review: null,
    reviews: [],
    artifact: null,
    contentVersion: 1,
    createdAt: now,
    updatedAt: now,
    error: null,
    task: null,
    raw: {},
  };
}

/** 摘要里可由 SQL 预计算的部分：列表查询裁掉大字段后，用这些值替代对完整 body 的遍历。 */
export interface SummaryPrecomputed {
  messagesCount?: number;
  eventsCount?: number;
  clipsCount?: number;
  clipsDone?: number;
  images?: number;
  videos?: number;
  hasStrategy?: boolean;
  hasScript?: boolean;
  hasEditPlan?: boolean;
  prepConfirmed?: boolean | null;
}

export function summarize(
  body: WorkshopProjectBody,
  id: string,
  updatedAt: string,
  ownerId: string | null = null,
  precomputed: SummaryPrecomputed = {},
): ProjectSummary {
  const clips = body.clips || [];
  const clipsCount = precomputed.clipsCount ?? clips.length;
  const counts: ProjectCounts = {
    clips: clipsCount,
    clipsDone: precomputed.clipsDone ?? clips.filter((clip) => clip.state === 'done').length,
    images: precomputed.images ?? clips.filter((clip) => Boolean(clip.image)).length,
    videos: precomputed.videos ?? clips.filter((clip) => Boolean(clip.video)).length,
    messages: precomputed.messagesCount ?? (body.messages || []).length,
    events: precomputed.eventsCount ?? (body.events || []).length,
  };
  return {
    id,
    ownerId,
    ownerName: null,
    title: body.title,
    displayTitle: deriveProjectTitle({
      title: body.title,
      titleManual: body.titleManual ?? null,
      brief: body.brief,
      scriptPlan:
        body.scriptPlan ?? (body.scriptTitle ? { title: body.scriptTitle } : null),
      strategyPlan:
        body.strategyPlan ??
        (body.strategyNames
          ? {
              options: body.strategyNames,
              recommendedId: body.strategyRecommendedId ?? null,
            }
          : null),
      selectedStrategyId: body.selectedStrategyId,
      createdAt: body.createdAt,
    }),
    scriptTitle: body.scriptTitle ?? body.scriptPlan?.title ?? '',
    strategyNames: body.strategyNames ?? body.strategyPlan?.options ?? null,
    chatMode: body.chatMode,
    pinned: Boolean(body.pinned),
    archived: Boolean(body.archived),
    archiveSourceId: body.archiveSourceId ?? null,
    style: body.style,
    ratio: body.ratio,
    duration: body.duration,
    status: body.status,
    phase: body.phase,
    createdAt: body.createdAt,
    updatedAt,
    error: body.error ?? null,
    taskKind: body.task?.kind ?? null,
    contentVersion: body.contentVersion,
    counts,
    artifact:
      body.artifact && isFilm(body)
        ? { url: body.artifact.url, version: body.artifact.version }
        : null,
    review: body.review
      ? { decision: body.review.decision, version: body.review.version, auto: body.review.auto }
      : null,
    ingestion: body.ingestion
      ? {
          status: body.ingestion.status,
          progress: body.ingestion.progress,
          message: body.ingestion.message,
          fileCount: body.ingestion.fileCount,
          parsedCount: body.ingestion.parsedCount,
        }
      : null,
    brief: (body.brief || '').slice(0, 200),
    prepConfirmed:
      precomputed.prepConfirmed !== undefined
        ? precomputed.prepConfirmed
        : body.preparation
          ? Boolean(body.preparation.demand?.confirmed)
          : null,
    hasStrategy: precomputed.hasStrategy ?? Boolean(body.strategyPlan),
    selectedStrategyId: body.selectedStrategyId ?? null,
    hasScript: precomputed.hasScript ?? Boolean(body.scriptPlan),
    hasStoryboard: clipsCount > 0,
    hasEditPlan: precomputed.hasEditPlan ?? Boolean(body.editPlan),
  };
}

@Injectable()
export class WorkshopStore {
  constructor(@Inject(PG_DATABASE) private readonly db: PostgresJsDatabase) {}

  /** all=true 时返回全部项目（医学审核 / 开发者），否则只返回归属人自己的。 */
  async listSummaries(userId: string, options: { all?: boolean } = {}): Promise<ProjectSummary[]> {
    const body = projectTable.body;
    const clipArray = sql`CASE WHEN jsonb_typeof(${body}->'clips') = 'array' THEN ${body}->'clips' ELSE '[]'::jsonb END`;
    // 摘要只要 messages/events/clips 的数量与三个方案的存在性，完整 body 常有几百 KB
    //（versions 版本快照、raw 原始资料、各阶段方案是主要体积）：在 SQL 层裁掉大字段并预计算，
    // 避免每 3 秒一次的 bootstrap 把整份 JSONB 拉回 Node。
    const trimmed = sql`${body} - 'messages' - 'events' - 'clips' - 'strategyPlan' - 'scriptPlan' - 'storyboardPlan' - 'editPlan' - 'sources' - 'materials' - 'versions' - 'raw' - 'preparation' - 'reviews' - 'reviewAnnotations' - 'chatStops'`;
    const clipStats = sql<Record<string, number>>`(
      SELECT jsonb_build_object(
        'clipsCount', count(*),
        'clipsDone', count(*) FILTER (WHERE c->>'state' = 'done'),
        'images', count(*) FILTER (WHERE coalesce(c->>'image', '') <> ''),
        'videos', count(*) FILTER (WHERE coalesce(c->>'video', '') <> '')
      )
      FROM jsonb_array_elements(${clipArray}) c
    )`;
    const rows = await this.db
      .select({
        id: projectTable.id,
        owner: projectTable.owner,
        body: sql<WorkshopProjectBody>`${trimmed} || jsonb_build_object('brief', left(coalesce(${body}->>'brief', ''), 200), 'scriptTitle', coalesce(${body}->'scriptPlan'->>'title', ''), 'strategyRecommendedId', coalesce(${body}->'strategyPlan'->>'recommendedId', ''), 'strategyNames', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o->>'id', 'name', o->>'name')), '[]'::jsonb) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${body}->'strategyPlan'->'options') = 'array' THEN ${body}->'strategyPlan'->'options' ELSE '[]'::jsonb END) o))`,
        updatedAt: projectTable.updatedAt,
        messagesCount: sql<number>`CASE WHEN jsonb_typeof(${body}->'messages') = 'array' THEN jsonb_array_length(${body}->'messages') ELSE 0 END`,
        eventsCount: sql<number>`CASE WHEN jsonb_typeof(${body}->'events') = 'array' THEN jsonb_array_length(${body}->'events') ELSE 0 END`,
        clipStats,
        hasStrategy: sql<boolean>`COALESCE(${body}->'strategyPlan' <> 'null'::jsonb, false)`,
        hasScript: sql<boolean>`COALESCE(${body}->'scriptPlan' <> 'null'::jsonb, false)`,
        hasEditPlan: sql<boolean>`COALESCE(${body}->'editPlan' <> 'null'::jsonb, false)`,
        prepConfirmed: sql<boolean | null>`CASE WHEN jsonb_typeof(${body}->'preparation') IS NULL OR jsonb_typeof(${body}->'preparation') = 'null' THEN NULL WHEN COALESCE(${body}->'preparation'->'demand'->>'confirmed', 'false') = 'true' THEN true ELSE false END`,
      })
      .from(projectTable)
      .where(options.all ? undefined : eq(projectTable.owner, userId))
      .orderBy(desc(projectTable.updatedAt))
      .limit(60);
    return rows.map((row) => {
      const stats = row.clipStats || {};
      return summarize(
        row.body as WorkshopProjectBody,
        row.id,
        (row.updatedAt as Date).toISOString(),
        row.owner ?? null,
        {
          messagesCount: Number(row.messagesCount),
          eventsCount: Number(row.eventsCount),
          clipsCount: Number(stats.clipsCount) || 0,
          clipsDone: Number(stats.clipsDone) || 0,
          images: Number(stats.images) || 0,
          videos: Number(stats.videos) || 0,
          hasStrategy: Boolean(row.hasStrategy),
          hasScript: Boolean(row.hasScript),
          hasEditPlan: Boolean(row.hasEditPlan),
          prepConfirmed: row.prepConfirmed === null ? null : Boolean(row.prepConfirmed),
        },
      );
    });
  }

  async create(
    userId: string,
    input: CreateProjectInput,
  ): Promise<WorkshopProjectBody & { id: string }> {
    const body = emptyBody(input);
    if (!body.title.trim()) throw new Error('项目名称不能为空');
    const rows = await this.db
      .insert(projectTable)
      .values({
        title: body.title,
        status: body.status,
        chatMode: body.chatMode,
        body: body as never,
        owner: userId,
      })
      .returning({ id: projectTable.id });
    touchProjectDataRevision();
    return { ...body, id: rows[0].id };
  }

  async ownerOf(id: string): Promise<string | null> {
    const rows = await this.db
      .select({ owner: sql<string | null>`(owner).user_id` })
      .from(projectTable)
      .where(eq(projectTable.id, id))
      .limit(1);
    const owner = rows.length ? rows[0].owner : null;
    return typeof owner === 'string' && owner ? owner : null;
  }

  async ownerAccess(id: string): Promise<{ exists: boolean; ownerId: string | null }> {
    const rows = await this.db
      .select({ owner: sql<string | null>`(owner).user_id` })
      .from(projectTable)
      .where(eq(projectTable.id, id))
      .limit(1);
    if (!rows.length) return { exists: false, ownerId: null };
    const owner = rows[0].owner;
    return { exists: true, ownerId: typeof owner === 'string' && owner ? owner : null };
  }

  async get(userId: string, id: string): Promise<WorkshopProjectBody> {
    const rows = await this.db
      .select({ id: projectTable.id, body: projectTable.body })
      .from(projectTable)
      .where(and(eq(projectTable.id, id), eq(projectTable.owner, userId)))
      .limit(1);
    if (!rows.length) throw new NotFoundException('找不到这个项目');
    return { ...(rows[0].body as WorkshopProjectBody), id: rows[0].id };
  }

  async update<T>(
    userId: string,
    id: string,
    mutate: (body: WorkshopProjectBody) => T | Promise<T>,
  ): Promise<{ body: WorkshopProjectBody; result: T }> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select({ body: projectTable.body })
        .from(projectTable)
        .where(and(eq(projectTable.id, id), eq(projectTable.owner, userId)))
        .limit(1)
        .for('update');
      if (!rows.length) throw new NotFoundException('找不到这个项目');
      const body = rows[0].body as WorkshopProjectBody;
      const result = await mutate(body);
      body.updatedAt = new Date().toISOString();
      await tx
        .update(projectTable)
        .set({
          body: body as never,
          title: body.title,
          status: body.status,
          chatMode: body.chatMode,
          pinned: Boolean(body.pinned),
          archived: Boolean(body.archived),
          updatedAt: new Date(),
        })
        .where(and(eq(projectTable.id, id), eq(projectTable.owner, userId)));
      touchProjectDataRevision();
      return { body: { ...body, id }, result };
    });
  }

  async remove(
    userId: string,
    id: string,
  ): Promise<{ deleted: true; id: string; nextMainId: string | null }> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select({ body: projectTable.body })
        .from(projectTable)
        .where(and(eq(projectTable.id, id), eq(projectTable.owner, userId)))
        .limit(1)
        .for('update');
      if (!rows.length) throw new NotFoundException('找不到这个项目');
      const body = rows[0].body as WorkshopProjectBody;
      await tx.delete(projectTable).where(eq(projectTable.id, id));
      let nextMainId: string | null = null;
      if (body.chatMode === 'main') {
        const rest = await tx
          .select({ id: projectTable.id })
          .from(projectTable)
          .where(and(eq(projectTable.owner, userId), eq(projectTable.chatMode, 'main')))
          .orderBy(desc(projectTable.updatedAt))
          .limit(1);
        nextMainId = rest.length ? rest[0].id : null;
      }
      touchProjectDataRevision();
      return { deleted: true as const, id, nextMainId };
    });
  }

  async updateMeta(
    userId: string,
    id: string,
    meta: { title?: unknown; pinned?: unknown; archived?: unknown },
  ): Promise<WorkshopProjectBody> {
    const { body } = await this.update(userId, id, (current) => {
      if (typeof meta.title === 'string') {
        const title = cleanTitleText(meta.title).slice(0, 100);
        if (!title) throw new Error('项目名称不能为空');
        current.title = title;
        current.titleManual = true;
      }
      if (typeof meta.pinned === 'boolean') current.pinned = meta.pinned;
      if (typeof meta.archived === 'boolean') current.archived = meta.archived;
      return null;
    });
    return body;
  }

  /**
   * 审核决定：行锁事务内重新读取并校验（mutate 内抛异常即整体回滚），
   * 项目状态更新与审计写入同一事务，避免并发重复审核与部分成功。
   */
  async decideReview(
    id: string,
    mutate: (row: {
      ownerId: string | null;
      assigneeId: string | null;
      submittedVersion: number | null;
      body: WorkshopProjectBody;
    }) => { replay?: boolean },
    audit: {
      actor: string;
      actorRole: string | null;
      action: string;
      detail: Record<string, unknown>;
    },
  ): Promise<WorkshopProjectBody> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select({
          owner: projectTable.owner,
          assignee: projectTable.reviewAssignee,
          submittedVersion: projectTable.submittedVersion,
          body: projectTable.body,
        })
        .from(projectTable)
        .where(eq(projectTable.id, id))
        .limit(1)
        .for('update');
      if (!rows.length) throw new NotFoundException('找不到这个项目');
      const row = rows[0];
      const body = row.body as WorkshopProjectBody;
      const outcome = mutate({
        ownerId: row.owner ?? null,
        assigneeId: row.assignee ?? null,
        submittedVersion: row.submittedVersion ?? null,
        body,
      });
      // 幂等重放：同一次审核提交的重复请求直接返回已有结论，不写库、不重复记审计。
      if (outcome?.replay === true) return { ...body, id };
      body.updatedAt = new Date().toISOString();
      await tx
        .update(projectTable)
        .set({
          body: body as never,
          title: body.title,
          status: body.status,
          chatMode: body.chatMode,
          pinned: Boolean(body.pinned),
          archived: Boolean(body.archived),
          updatedAt: new Date(),
        })
        .where(eq(projectTable.id, id));
      await tx.insert(auditLogTable).values({
        actor: audit.actor,
        actorRole: audit.actorRole,
        action: audit.action,
        targetType: 'project',
        targetId: id,
        detail: audit.detail as never,
      });
      touchProjectDataRevision();
      return { ...body, id };
    });
  }

  async hasActiveTask(userId: string, id: string): Promise<boolean> {
    const body = await this.get(userId, id);
    return body.status === 'running';
  }

  /** 进度轮询用轻量访问信息：只投影状态字段，不读取完整 body。 */
  async accessProgress(id: string): Promise<{
    ownerId: string | null;
    assigneeId: string | null;
    status: string;
    phase: string;
    taskKind: string | null;
    updatedAt: string;
  } | null> {
    const rows = await this.db
      .select({
        owner: projectTable.owner,
        assignee: projectTable.reviewAssignee,
        status: sql<string | null>`${projectTable.body}->>'status'`,
        phase: sql<string | null>`${projectTable.body}->>'phase'`,
        taskKind: sql<string | null>`${projectTable.body}->'task'->>'kind'`,
        bodyUpdatedAt: sql<string | null>`${projectTable.body}->>'updatedAt'`,
        updatedAt: projectTable.updatedAt,
      })
      .from(projectTable)
      .where(eq(projectTable.id, id))
      .limit(1);
    if (!rows.length) return null;
    const row = rows[0];
    const rowUpdated = row.updatedAt instanceof Date
      ? row.updatedAt.toISOString()
      : new Date(String(row.updatedAt)).toISOString();
    const bodyUpdated = typeof row.bodyUpdatedAt === 'string' &&
      !Number.isNaN(Date.parse(row.bodyUpdatedAt))
      ? new Date(row.bodyUpdatedAt).toISOString()
      : rowUpdated;
    return {
      ownerId: row.owner ?? null,
      assigneeId: row.assignee ?? null,
      status: row.status || 'draft',
      phase: row.phase || '',
      taskKind: row.taskKind || null,
      updatedAt: bodyUpdated,
    };
  }

  /** 不做归属过滤的访问信息查询，供角色授权判断使用。 */
  async access(id: string): Promise<{
    ownerId: string | null;
    assigneeId: string | null;
    submittedBy: string | null;
    submittedVersion: number | null;
    body: WorkshopProjectBody;
  } | null> {
    const rows = await this.db
      .select({
        owner: projectTable.owner,
        assignee: projectTable.reviewAssignee,
        submittedBy: projectTable.submittedBy,
        submittedVersion: projectTable.submittedVersion,
        body: projectTable.body,
      })
      .from(projectTable)
      .where(eq(projectTable.id, id))
      .limit(1);
    if (!rows.length) return null;
    const row = rows[0];
    return {
      ownerId: row.owner ?? null,
      assigneeId: row.assignee ?? null,
      submittedBy: row.submittedBy ?? null,
      submittedVersion: row.submittedVersion ?? null,
      body: { ...(row.body as WorkshopProjectBody), id },
    };
  }

  private async listAllRows(limit: number, compact: boolean): Promise<
    {
      id: string;
      ownerId: string | null;
      assigneeId: string | null;
      submittedVersion: number | null;
      body: WorkshopProjectBody;
      updatedAt: string;
    }[]
  > {
    const bodyColumn = compact
      ? sql<WorkshopProjectBody>`(${projectTable.body} - 'raw' - 'materials' - 'versions' - 'editPlan' - 'messages' - 'events' - 'preparation' - 'chatStops')`
      : projectTable.body;
    const rows = await this.db
      .select({
        id: projectTable.id,
        owner: projectTable.owner,
        assignee: projectTable.reviewAssignee,
        submittedVersion: projectTable.submittedVersion,
        body: bodyColumn,
        updatedAt: projectTable.updatedAt,
      })
      .from(projectTable)
      .orderBy(desc(projectTable.updatedAt))
      .limit(limit);
    return rows.map((row) => ({
      id: row.id,
      ownerId: row.owner ?? null,
      assigneeId: row.assignee ?? null,
      submittedVersion: row.submittedVersion ?? null,
      body: { ...(row.body as WorkshopProjectBody), id: row.id },
      updatedAt: (row.updatedAt as Date).toISOString(),
    }));
  }

  async listAll(limit = 200): ReturnType<WorkshopStore['listAllRows']> {
    return this.listAllRows(limit, false);
  }

  async listAllCompact(limit = 200): ReturnType<WorkshopStore['listAllRows']> {
    return this.listAllRows(limit, true);
  }

  /** 资料复核队列需要读取 preparation 中的复核任务，但不需要 raw/messages 等大字段。 */
  async listMaterialReviewRows(limit = 200): ReturnType<WorkshopStore['listAllRows']> {
    const bodyColumn = sql<WorkshopProjectBody>`(${projectTable.body} - 'raw' - 'materials' - 'versions' - 'editPlan' - 'messages' - 'events' - 'chatStops')`;
    const rows = await this.db
      .select({
        id: projectTable.id,
        owner: projectTable.owner,
        assignee: projectTable.reviewAssignee,
        submittedVersion: projectTable.submittedVersion,
        body: bodyColumn,
        updatedAt: projectTable.updatedAt,
      })
      .from(projectTable)
      .orderBy(desc(projectTable.updatedAt))
      .limit(limit);
    return rows.map((row) => ({
      id: row.id,
      ownerId: row.owner ?? null,
      assigneeId: row.assignee ?? null,
      submittedVersion: row.submittedVersion ?? null,
      body: { ...(row.body as WorkshopProjectBody), id: row.id },
      updatedAt: (row.updatedAt as Date).toISOString(),
    }));
  }

  async setAssignment(
    id: string,
    patch: { assigneeId?: string | null; submittedBy?: string | null; submittedVersion?: number | null },
  ): Promise<void> {
    await this.db
      .update(projectTable)
      .set({
        ...(patch.assigneeId !== undefined ? { reviewAssignee: patch.assigneeId } : {}),
        ...(patch.submittedBy !== undefined ? { submittedBy: patch.submittedBy } : {}),
        ...(patch.submittedVersion !== undefined
          ? { submittedVersion: patch.submittedVersion }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(projectTable.id, id));
    touchProjectDataRevision();
  }

  async setOwner(id: string, ownerId: string): Promise<void> {
    await this.db
      .update(projectTable)
      .set({ owner: ownerId, updatedAt: new Date() })
      .where(eq(projectTable.id, id));
    touchProjectDataRevision();
  }
}
