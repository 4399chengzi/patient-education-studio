import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { and, desc, eq, gt, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { taskTable } from '@server/database/schema';
import type { ActiveTaskRow } from './workshop.types';
import type { TaskExecution } from './task-reliability';

export const TASK_LEASE_MS = 120000;
const LEASE_MS = TASK_LEASE_MS;
// 0.5C 容器上并行跑两个 ffmpeg 只会把两边都拖到函数超时：合成全局串行，
// 锁存在 app_setting，租约比任务租约长（分片会上报进度续租）。
const COMPOSE_LOCK_KEY = 'compose_lock';
const COMPOSE_LOCK_LEASE_MS = 180000;

function toRow(row: typeof taskTable.$inferSelect): ActiveTaskRow {
  return {
    id: row.id,
    projectId: row.projectId,
    ownerId: row.owner ?? null,
    kind: row.kind,
    status: row.status,
    phase: row.phase ?? null,
    progress: row.progress,
    payload: row.payload,
    error: row.error ?? null,
    leaseUntil: row.leaseUntil ?? null,
    heartbeatAt: row.heartbeatAt ?? null,
    attempts: row.attempts,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class WorkshopTaskService {
  constructor(@Inject(PG_DATABASE) private readonly db: PostgresJsDatabase) {}

  async enqueue(
    userId: string,
    projectId: string,
    kind: string,
    payload: Record<string, unknown>,
    options: { id?: string } = {},
  ): Promise<string> {
    const active = await this.db
      .select({ id: taskTable.id })
      .from(taskTable)
      .where(
        and(
          eq(taskTable.projectId, projectId),
          inArray(taskTable.status, ['queued', 'running']),
        ),
      )
      .limit(1);
    if (active.length) throw new ConflictException('项目正在执行，请先暂停或等待完成');
    const rows = await this.db
      .insert(taskTable)
      .values({
        ...(options.id ? { id: options.id } : {}),
        projectId,
        kind,
        status: 'queued',
        payload: payload as never,
        owner: userId,
      })
      .returning({ id: taskTable.id });
    return rows[0].id;
  }

  async claim(taskId: string): Promise<ActiveTaskRow | null> {
    const now = new Date();
    const rows = await this.db
      .update(taskTable)
      .set({
        status: 'running',
        leaseUntil: new Date(now.getTime() + LEASE_MS),
        heartbeatAt: now,
        attempts: sql`${taskTable.attempts} + 1`,
        updatedAt: now,
      })
      .where(
        and(
          eq(taskTable.id, taskId),
          inArray(taskTable.status, ['queued', 'running']),
          or(isNull(taskTable.leaseUntil), lt(taskTable.leaseUntil, now)),
        ),
      )
      .returning();
    if (!rows.length) return null;
    return toRow(rows[0]);
  }

  private async attempts(taskId: string): Promise<number> {
    const rows = await this.db
      .select({ attempts: taskTable.attempts })
      .from(taskTable)
      .where(eq(taskTable.id, taskId))
      .limit(1);
    return rows.length ? rows[0].attempts : 0;
  }

  async patchPayload(
    taskId: string,
    payload: Record<string, unknown>,
    execution?: TaskExecution,
  ): Promise<boolean> {
    const conditions: SQL[] = [eq(taskTable.id, taskId)];
    if (execution) conditions.push(...this.executionConditions(execution));
    const rows = await this.db
      .update(taskTable)
      .set({ payload: payload as never, updatedAt: new Date() })
      .where(and(...conditions))
      .returning({ id: taskTable.id });
    return rows.length > 0;
  }

  private executionConditions(execution: TaskExecution): SQL[] {
    const now = new Date();
    return [
      eq(taskTable.status, 'running'),
      eq(taskTable.attempts, execution.attempt),
      gt(taskTable.leaseUntil, now),
    ];
  }

  async find(taskId: string): Promise<ActiveTaskRow | null> {
    const rows = await this.db
      .select()
      .from(taskTable)
      .where(eq(taskTable.id, taskId))
      .limit(1);
    return rows.length ? toRow(rows[0]) : null;
  }

  async heartbeat(
    taskId: string,
    timeoutMs = LEASE_MS,
    execution?: TaskExecution,
  ): Promise<boolean> {
    const now = new Date();
    const nowIso = now.toISOString();
    const candidateIso = new Date(now.getTime() + timeoutMs).toISOString();
    const conditions: SQL[] = [eq(taskTable.id, taskId)];
    if (execution) conditions.push(...this.executionConditions(execution));
    const rows = await this.db
      .update(taskTable)
      .set({
        // 只在现有租约更短时延长，绝不能把 5 分钟长租约缩短成 120 秒。
        leaseUntil: sql`GREATEST(COALESCE(${taskTable.leaseUntil}, ${nowIso}::timestamptz), ${candidateIso}::timestamptz)`,
        heartbeatAt: now,
        updatedAt: now,
      })
      .where(and(...conditions))
      .returning({ id: taskTable.id });
    return rows.length > 0;
  }

  /**
   * exportProgress 是剪辑台导出进度条用的真实合成比例（0–100），与 task.progress
   * 的「六阶段整体进度」语义不同，单独写进 payload，不覆盖任务已有的其它 payload 字段。
   */
  async setProgress(
    taskId: string,
    phase: string,
    progress: number,
    exportProgress?: number,
    execution?: TaskExecution,
  ): Promise<boolean> {
    const now = new Date();
    const nowIso = now.toISOString();
    const candidateIso = new Date(now.getTime() + LEASE_MS).toISOString();
    const patch: {
      phase: string;
      progress: number;
      updatedAt: Date;
      leaseUntil: SQL<Date>;
      payload?: SQL;
    } = {
      phase,
      progress: Math.max(0, Math.min(100, Math.round(progress))),
      updatedAt: now,
      // 进度上报只延长租约，不覆盖已有更晚的租约；否则 5 分钟长租约会被缩短回 120 秒。
      leaseUntil: sql`GREATEST(COALESCE(${taskTable.leaseUntil}, ${nowIso}::timestamptz), ${candidateIso}::timestamptz)`,
    };
    if (typeof exportProgress === 'number') {
      patch.payload = sql`${taskTable.payload} || ${JSON.stringify({ exportProgress })}::jsonb`;
    }
    const conditions: SQL[] = [eq(taskTable.id, taskId)];
    if (execution) conditions.push(...this.executionConditions(execution));
    const rows = await this.db
      .update(taskTable)
      .set(patch)
      .where(and(...conditions))
      .returning({ id: taskTable.id });
    return rows.length > 0;
  }

  async markDone(taskId: string, execution?: TaskExecution): Promise<boolean> {
    const conditions: SQL[] = [eq(taskTable.id, taskId)];
    if (execution) {
      conditions.push(eq(taskTable.status, 'running'), eq(taskTable.attempts, execution.attempt));
    }
    const rows = await this.db
      .update(taskTable)
      .set({ status: 'done', progress: 100, leaseUntil: null, updatedAt: new Date() })
      .where(and(...conditions))
      .returning({ id: taskTable.id });
    return rows.length > 0;
  }

  async markFailed(taskId: string, error: string, execution?: TaskExecution): Promise<boolean> {
    const conditions: SQL[] = [eq(taskTable.id, taskId)];
    if (execution) {
      conditions.push(eq(taskTable.status, 'running'), eq(taskTable.attempts, execution.attempt));
    }
    const rows = await this.db
      .update(taskTable)
      .set({ status: 'failed', error: error.slice(0, 1500), leaseUntil: null, updatedAt: new Date() })
      .where(and(...conditions))
      .returning({ id: taskTable.id });
    return rows.length > 0;
  }

  async markPaused(taskId: string, execution?: TaskExecution): Promise<boolean> {
    const conditions: SQL[] = [eq(taskTable.id, taskId)];
    if (execution) {
      conditions.push(
        eq(taskTable.attempts, execution.attempt),
        inArray(taskTable.status, ['running', 'paused']),
      );
    }
    const rows = await this.db
      .update(taskTable)
      .set({ status: 'paused', leaseUntil: null, updatedAt: new Date() })
      .where(and(...conditions))
      .returning({ id: taskTable.id });
    return rows.length > 0;
  }

  async cancel(taskId: string): Promise<void> {
    await this.db
      .update(taskTable)
      .set({ status: 'failed', error: '任务已暂停', leaseUntil: null, updatedAt: new Date() })
      .where(eq(taskTable.id, taskId));
  }

  async activeFor(projectId: string): Promise<ActiveTaskRow | null> {
    const rows = await this.db
      .select()
      .from(taskTable)
      .where(
        and(eq(taskTable.projectId, projectId), inArray(taskTable.status, ['queued', 'running'])),
      )
      .orderBy(desc(taskTable.createdAt))
      .limit(1);
    return rows.length ? toRow(rows[0]) : null;
  }

  async latestFor(projectId: string): Promise<ActiveTaskRow | null> {
    const rows = await this.db
      .select()
      .from(taskTable)
      .where(eq(taskTable.projectId, projectId))
      .orderBy(desc(taskTable.createdAt))
      .limit(1);
    return rows.length ? toRow(rows[0]) : null;
  }

  async pauseProject(projectId: string): Promise<boolean> {
    const active = await this.activeFor(projectId);
    if (!active) return false;
    await this.markPaused(active.id);
    return true;
  }

  async assertIdle(projectId: string): Promise<void> {
    const active = await this.activeFor(projectId);
    if (active) throw new ConflictException('项目正在执行，请先暂停或等待完成');
  }

  async get(taskId: string): Promise<ActiveTaskRow> {
    const rows = await this.db
      .select()
      .from(taskTable)
      .where(eq(taskTable.id, taskId))
      .limit(1);
    if (!rows.length) throw new NotFoundException('任务不存在');
    return toRow(rows[0]);
  }

  async recent(limit = 60): Promise<ActiveTaskRow[]> {
    const rows = await this.db
      .select()
      .from(taskTable)
      .orderBy(desc(taskTable.createdAt))
      .limit(Math.min(200, Math.max(1, limit)));
    return rows.map(toRow);
  }

  async attemptsOf(taskId: string): Promise<number> {
    const rows = await this.db
      .select({ attempts: taskTable.attempts })
      .from(taskTable)
      .where(eq(taskTable.id, taskId))
      .limit(1);
    return rows[0]?.attempts ?? 0;
  }

  async requeue(
    taskId: string,
    delayMs = 0,
    execution?: TaskExecution,
  ): Promise<boolean> {
    const conditions: SQL[] = [eq(taskTable.id, taskId)];
    if (execution) conditions.push(eq(taskTable.attempts, execution.attempt));
    const rows = await this.db
      .update(taskTable)
      .set({
        status: 'queued',
        error: null,
        leaseUntil: delayMs > 0 ? new Date(Date.now() + delayMs) : null,
        updatedAt: new Date(),
      })
      .where(and(...conditions))
      .returning({ id: taskTable.id });
    return rows.length > 0;
  }

  /** 入队前先看一眼：同时只允许一个成片在合成，第二个请求直接告知服务器繁忙。 */
  async assertComposeSlot(projectId: string): Promise<void> {
    const now = new Date();
    const rows = await this.db
      .select({ id: taskTable.id })
      .from(taskTable)
      .where(
        and(
          eq(taskTable.kind, 'compose'),
          inArray(taskTable.status, ['queued', 'running']),
          ne(taskTable.projectId, projectId),
          // 租约过期的 running 是僵尸任务，不应长期占着名额
          or(eq(taskTable.status, 'queued'), gt(taskTable.leaseUntil, now)),
        ),
      )
      .limit(1);
    if (rows.length) {
      throw new ConflictException('服务器正在合成其它成片，请等当前成片完成后再试');
    }
  }

  /** 抢合成锁：拿不到说明另一台实例正在合成，本任务应让路而不是一起拖慢。 */
  async acquireComposeLock(taskId: string): Promise<boolean> {
    const leaseUntil = new Date(Date.now() + COMPOSE_LOCK_LEASE_MS).toISOString();
    const value = JSON.stringify({ taskId, leaseUntil });
    const rows = (await this.db.execute(sql`
      INSERT INTO app_setting ("key", "value")
      VALUES (${COMPOSE_LOCK_KEY}, ${value}::jsonb)
      ON CONFLICT ("key") DO UPDATE
        SET "value" = EXCLUDED."value", "_updated_at" = now()
        WHERE app_setting."value"->>'leaseUntil' < ${new Date().toISOString()}
           OR app_setting."value"->>'taskId' = ${taskId}
      RETURNING "key"
    `)) as unknown as unknown[];
    return Array.isArray(rows) && rows.length > 0;
  }

  /** 每渲完一个分片续一次锁：分片渲染可能几分钟，锁租约不能被自己拖过期。 */
  async refreshComposeLock(taskId: string): Promise<void> {
    const leaseUntil = new Date(Date.now() + COMPOSE_LOCK_LEASE_MS).toISOString();
    await this.db.execute(sql`
      UPDATE app_setting
      SET "value" = jsonb_set("value", '{leaseUntil}', ${JSON.stringify(leaseUntil)}::jsonb),
          "_updated_at" = now()
      WHERE "key" = ${COMPOSE_LOCK_KEY} AND "value"->>'taskId' = ${taskId}
    `);
  }

  async releaseComposeLock(taskId: string): Promise<void> {
    await this.db.execute(sql`
      DELETE FROM app_setting
      WHERE "key" = ${COMPOSE_LOCK_KEY} AND "value"->>'taskId' = ${taskId}
    `);
  }

  async isCancelled(taskId: string, execution?: TaskExecution): Promise<boolean> {
    const rows = await this.db
      .select({
        status: taskTable.status,
        attempts: taskTable.attempts,
        leaseUntil: taskTable.leaseUntil,
      })
      .from(taskTable)
      .where(eq(taskTable.id, taskId))
      .limit(1);
    if (!rows.length) return true;
    const row = rows[0];
    if (row.status !== 'running') return true;
    if (!execution) return false;
    if (row.attempts !== execution.attempt) return true;
    if (row.leaseUntil && row.leaseUntil.getTime() <= Date.now()) return true;
    return false;
  }

  async isExecutionActive(taskId: string, execution: TaskExecution): Promise<boolean> {
    return !(await this.isCancelled(taskId, execution));
  }

  async executionStatus(
    taskId: string,
    execution: TaskExecution,
  ): Promise<'active' | 'cancelled' | 'lost'> {
    const rows = await this.db
      .select({
        status: taskTable.status,
        attempts: taskTable.attempts,
        leaseUntil: taskTable.leaseUntil,
      })
      .from(taskTable)
      .where(eq(taskTable.id, taskId))
      .limit(1);
    if (!rows.length) return 'lost';
    const row = rows[0];
    if (row.attempts !== execution.attempt) return 'lost';
    if (row.status === 'paused' || row.status === 'failed' || row.status === 'cancelled') {
      return 'cancelled';
    }
    if (row.status !== 'running') return 'lost';
    if (row.leaseUntil && row.leaseUntil.getTime() <= Date.now()) return 'lost';
    return 'active';
  }

  async staleCandidate(projectId: string, kinds?: string[]): Promise<ActiveTaskRow | null> {
    const now = new Date();
    const rows = await this.db
      .select()
      .from(taskTable)
      .where(
        and(
          eq(taskTable.projectId, projectId),
          inArray(taskTable.status, ['queued', 'running']),
          or(isNull(taskTable.leaseUntil), lt(taskTable.leaseUntil, now)),
          ...(kinds?.length ? [inArray(taskTable.kind, kinds)] : []),
        ),
      )
      .orderBy(desc(taskTable.createdAt))
      .limit(1);
    return rows.length ? toRow(rows[0]) : null;
  }

  async staleCandidates(kinds: string[], limit = 10): Promise<ActiveTaskRow[]> {
    const now = new Date();
    const rows = await this.db
      .select()
      .from(taskTable)
      .where(
        and(
          inArray(taskTable.kind, kinds),
          inArray(taskTable.status, ['queued', 'running']),
          or(isNull(taskTable.leaseUntil), lt(taskTable.leaseUntil, now)),
        ),
      )
      .orderBy(desc(taskTable.createdAt))
      .limit(Math.min(50, Math.max(1, limit)));
    return rows.map(toRow);
  }
}
