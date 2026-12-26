import { BadRequestException, ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { asc, eq, inArray } from 'drizzle-orm';
import { accountTable } from '@server/database/schema';
import { WorkshopAuditService } from './workshop.audit.service';

export const ROLES = ['visitor', 'user', 'reviewer', 'developer'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_RANK: Record<Role, number> = {
  visitor: 0,
  user: 1,
  reviewer: 2,
  developer: 3,
};
export const ROLE_LABELS: Record<Role, string> = {
  visitor: '访问者',
  user: '用户',
  reviewer: '审核',
  developer: '开发者',
};

export interface Account {
  userId: string;
  role: Role;
  status: 'active' | 'disabled';
  displayName: string;
  lastSeenAt: string | null;
}

const isRole = (value: unknown): value is Role =>
  typeof value === 'string' && (ROLES as readonly string[]).includes(value);

/** 最近访问时间写入节流：5 分钟内不重复更新，避免每个请求都写库。 */
const SEEN_TOUCH_MS = 5 * 60 * 1000;

@Injectable()
export class WorkshopAccountsService {
  private readonly logger = new Logger(WorkshopAccountsService.name);

  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly audit: WorkshopAuditService,
  ) {}

  private developerAllowlist(): string[] {
    return (process.env.WORKSHOP_DEVELOPER_USER_IDS || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  private toAccount(row: typeof accountTable.$inferSelect): Account {
    return {
      userId: row.userId,
      role: isRole(row.role) ? row.role : 'visitor',
      status: row.status === 'disabled' ? 'disabled' : 'active',
      displayName: row.displayName || row.userId,
      lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
    };
  }

  /** 每次请求都从数据库取角色：角色变更、停用立即生效，旧会话不保留原权限。 */
  async resolve(userId: string, displayName?: string): Promise<Account> {
    const rows = await this.db
      .select()
      .from(accountTable)
      .where(eq(accountTable.userId, userId))
      .limit(1);
    const now = new Date();
    if (!rows.length) {
      const role: Role = this.developerAllowlist().includes(userId) ? 'developer' : 'visitor';
      await this.db
        .insert(accountTable)
        .values({
          userId,
          role,
          status: 'active',
          displayName: displayName ? displayName.slice(0, 120) : null,
          lastSeenAt: now,
        })
        .onConflictDoNothing();
      await this.audit.record(userId, role, 'account_created', 'account', userId, {
        note: role === 'developer' ? '环境变量白名单初始化为开发者' : '新账号默认访问者角色',
      });
      const created = await this.db
        .select()
        .from(accountTable)
        .where(eq(accountTable.userId, userId))
        .limit(1);
      if (!created.length) throw new ForbiddenException('账号初始化失败，请重试');
      return this.toAccount(created[0]);
    }
    const account = this.toAccount(rows[0]);
    if (account.status === 'disabled') {
      throw new ForbiddenException('账号已被停用，请联系开发者');
    }
    const patch: Partial<typeof accountTable.$inferInsert> = {};
    if (displayName && !rows[0].displayName) {
      patch.displayName = displayName.slice(0, 120);
    }
    const lastSeen = rows[0].lastSeenAt;
    if (!lastSeen || now.getTime() - lastSeen.getTime() > SEEN_TOUCH_MS) {
      patch.lastSeenAt = now;
    }
    if (Object.keys(patch).length) {
      await this.db
        .update(accountTable)
        .set({ ...patch, updatedAt: now })
        .where(eq(accountTable.userId, userId));
      if (patch.displayName) account.displayName = patch.displayName;
      if (patch.lastSeenAt) account.lastSeenAt = now.toISOString();
    }
    return account;
  }

  async list(): Promise<Account[]> {
    const rows = await this.db.select().from(accountTable).orderBy(asc(accountTable.createdAt));
    return rows.map((row) => this.toAccount(row));
  }

  async find(userId: string): Promise<Account | null> {
    const rows = await this.db
      .select()
      .from(accountTable)
      .where(eq(accountTable.userId, userId))
      .limit(1);
    return rows.length ? this.toAccount(rows[0]) : null;
  }

  async countActiveDevelopers(): Promise<number> {
    const rows = await this.db
      .select({ userId: accountTable.userId })
      .from(accountTable)
      .where(eq(accountTable.role, 'developer'));
    return rows.length;
  }

  /** 批量取归属人展示名，用于列表里标出数据属于谁；查不到时回退为 userId。 */
  async displayNames(userIds: (string | null | undefined)[]): Promise<Map<string, string>> {
    const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
    if (!ids.length) return new Map();
    const rows = await this.db
      .select({ userId: accountTable.userId, displayName: accountTable.displayName })
      .from(accountTable)
      .where(inArray(accountTable.userId, ids));
    return new Map(
      rows.map((row) => {
        const name = String(row.displayName ?? '').trim();
        const safe = name && !/^\d+$/u.test(name) ? name : '系统示例';
        return [row.userId, safe];
      }),
    );
  }

  assertRole(account: Account, min: Role): void {
    if (ROLE_RANK[account.role] < ROLE_RANK[min]) {
      throw new ForbiddenException(`需要${ROLE_LABELS[min]}角色才能执行该操作`);
    }
  }

  hasRole(account: Account, min: Role): boolean {
    return ROLE_RANK[account.role] >= ROLE_RANK[min];
  }

  /** 生图、生视频与成片制作只对用户及以上开放；访问者只能聊天。 */
  canGenerate(account: Account): boolean {
    return this.hasRole(account, 'user');
  }

  async update(
    actor: Account,
    targetUserId: string,
    patch: { role?: unknown; status?: unknown; displayName?: unknown },
  ): Promise<Account> {
    this.assertRole(actor, 'developer');
    const target = await this.find(targetUserId);
    if (!target) throw new BadRequestException('账号不存在');
    const nextRole = patch.role === undefined ? target.role : patch.role;
    const nextStatus = patch.status === undefined ? target.status : patch.status;
    if (!isRole(nextRole)) throw new BadRequestException('角色无效');
    if (nextStatus !== 'active' && nextStatus !== 'disabled') {
      throw new BadRequestException('账号状态无效');
    }
    const losesDeveloper =
      target.role === 'developer' && (nextRole !== 'developer' || nextStatus === 'disabled');
    if (losesDeveloper) {
      const others = await this.db.select().from(accountTable);
      const activeDevelopers = others.filter(
        (row) => row.role === 'developer' && row.status !== 'disabled' && row.userId !== targetUserId,
      );
      if (activeDevelopers.length === 0) {
        throw new BadRequestException('不能移除或停用最后一个有效开发者账号');
      }
    }
    const displayName =
      typeof patch.displayName === 'string' && patch.displayName.trim()
        ? patch.displayName.trim().slice(0, 120)
        : target.displayName;
    await this.db
      .update(accountTable)
      .set({ role: nextRole, status: nextStatus, displayName, updatedAt: new Date() })
      .where(eq(accountTable.userId, targetUserId));
    await this.audit.record(actor.userId, actor.role, 'account_updated', 'account', targetUserId, {
      before: `${target.role}/${target.status}`,
      after: `${nextRole}/${nextStatus}`,
    });
    this.logger.log(`账号 ${targetUserId} 变更为 ${nextRole}/${nextStatus}（操作人 ${actor.userId}）`);
    return { ...target, role: nextRole, status: nextStatus, displayName };
  }

  /** 删除角色：移除账号行，该用户回到访问者；再次访问会按新账号重新登记。 */
  async remove(actor: Account, targetUserId: string): Promise<void> {
    this.assertRole(actor, 'developer');
    if (!targetUserId) throw new BadRequestException('缺少账号');
    if (targetUserId === actor.userId) throw new BadRequestException('不能移除自己的角色');
    const target = await this.find(targetUserId);
    if (!target) throw new BadRequestException('账号不存在');
    if (target.role === 'developer') {
      throw new BadRequestException(
        '开发者角色不能移除，请先调整 WORKSHOP_DEVELOPER_USER_IDS',
      );
    }
    await this.db.delete(accountTable).where(eq(accountTable.userId, targetUserId));
    await this.audit.record(actor.userId, actor.role, 'account_removed', 'account', targetUserId, {
      before: `${target.role}/${target.status}`,
      note: '移除角色，回到访问者（只能聊天）；再次访问会重新登记',
    });
    this.logger.log(`移除账号 ${targetUserId}（操作人 ${actor.userId}）`);
  }

  /** 开发者从组织架构批量加入成员：只分配用户/审核，访问者由系统默认，已存在账号跳过。 */
  async addMembers(
    actor: Account,
    members: Array<{ userId: string; displayName?: string }>,
    role: Role,
  ): Promise<{ added: number; skipped: number }> {
    this.assertRole(actor, 'developer');
    if (role !== 'user' && role !== 'reviewer') {
      throw new BadRequestException('初始角色只能是用户或审核；访问者无需分配');
    }
    const names = new Map<string, string>();
    for (const member of members) {
      const userId = String(member.userId ?? '').trim();
      if (!userId || names.has(userId)) continue;
      names.set(userId, String(member.displayName ?? '').trim().slice(0, 120));
    }
    const userIds = [...names.keys()];
    if (!userIds.length) throw new BadRequestException('请选择要加入的成员');
    if (userIds.length > 100) throw new BadRequestException('一次最多加入 100 名成员');
    const existing = await this.db
      .select({ userId: accountTable.userId })
      .from(accountTable)
      .where(inArray(accountTable.userId, userIds));
    const existingIds = new Set(existing.map((row) => row.userId));
    const targets = userIds.filter((userId) => !existingIds.has(userId));
    if (targets.length) {
      await this.db
        .insert(accountTable)
        .values(
          targets.map((userId) => ({
            userId,
            role,
            status: 'active',
            displayName: names.get(userId) || null,
          })),
        )
        .onConflictDoNothing();
      await this.audit.record(
        actor.userId,
        actor.role,
        'account_added',
        'account',
        targets.join(','),
        { note: `从组织架构加入 ${targets.length} 名成员（${ROLE_LABELS[role]}）` },
      );
    }
    this.logger.log(
      `批量加入成员：新增 ${targets.length}，跳过 ${userIds.length - targets.length}`,
    );
    return { added: targets.length, skipped: userIds.length - targets.length };
  }

  /** 安全初始化：仅当系统还没有任何开发者时，凭一次性令牌建立首个开发者。 */
  async initDeveloper(userId: string, token: string, displayName?: string): Promise<Account> {
    const expected = process.env.WORKSHOP_DEVELOPER_INIT_TOKEN || '';
    if (!expected) throw new ForbiddenException('未配置初始化令牌，无法建立首个开发者');
    if (!token || token !== expected) throw new ForbiddenException('初始化令牌不正确');
    const existing = await this.db.select().from(accountTable);
    if (existing.some((row) => row.role === 'developer')) {
      throw new BadRequestException('系统已存在开发者账号，请由开发者分配角色');
    }
    const current = await this.resolve(userId, displayName);
    await this.db
      .update(accountTable)
      .set({ role: 'developer', updatedAt: new Date() })
      .where(eq(accountTable.userId, userId));
    await this.audit.record(userId, 'developer', 'developer_initialized', 'account', userId, {
      before: `${current.role}/${current.status}`,
      after: 'developer/active',
    });
    return { ...current, role: 'developer' };
  }
}
