import { Inject, Injectable, Logger } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { desc } from 'drizzle-orm';
import { auditLogTable } from '@server/database/schema';

export interface AuditRow {
  id: string;
  actor: string;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

@Injectable()
export class WorkshopAuditService {
  private readonly logger = new Logger(WorkshopAuditService.name);

  constructor(@Inject(PG_DATABASE) private readonly db: PostgresJsDatabase) {}

  async record(
    actor: string,
    actorRole: string | null,
    action: string,
    targetType?: string,
    targetId?: string,
    detail: Record<string, unknown> = {},
  ): Promise<void> {
    try {
      await this.db.insert(auditLogTable).values({
        actor,
        actorRole,
        action,
        targetType: targetType ?? null,
        targetId: targetId ?? null,
        detail: detail as never,
      });
    } catch (error) {
      this.logger.warn(`审计写入失败 ${action}: ${(error as Error).message}`);
    }
  }

  async list(limit = 100): Promise<AuditRow[]> {
    const rows = await this.db
      .select()
      .from(auditLogTable)
      .orderBy(desc(auditLogTable.createdAt))
      .limit(Math.min(200, Math.max(1, limit)));
    return rows.map((row) => ({
      id: row.id,
      actor: row.actor,
      actorRole: row.actorRole ?? null,
      action: row.action,
      targetType: row.targetType ?? null,
      targetId: row.targetId ?? null,
      detail: (row.detail ?? {}) as Record<string, unknown>,
      createdAt: (row.createdAt as Date).toISOString(),
    }));
  }
}
