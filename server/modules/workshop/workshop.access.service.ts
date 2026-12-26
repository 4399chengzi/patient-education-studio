import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { and, asc, gte, like, lt, sql } from 'drizzle-orm';
import { accountTable, appSettingTable } from '@server/database/schema';
import { ROLE_LABELS, type Role } from './workshop.accounts.service';
import type {
  AccessReport,
  AccessReportDay,
  AccessReportVisitor,
} from './workshop.types';

const PLATFORM_PREFIX = 'access:platform:';
const LIVE_PREFIX = 'access:live:';
const FINAL_PREFIX = 'access:final:';
const META_KEY = 'access:rollup:meta';
const TIMEZONE = 'Asia/Shanghai';
const REPORT_DAYS = 30;
const MAX_REPORT_DAYS = 90;
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

type DeviceType = 'desktop' | 'mobile';

interface PlatformDayRecord {
  date: string;
  pageViews: number;
  activeUsers: number;
  newUsers: number;
  desktopViews: number;
  mobileViews: number;
  source: 'miaoda';
  updatedAt: string;
}

interface LiveDayRecord {
  date: string;
  pageViews: number;
  desktopViews: number;
  mobileViews: number;
  activeUserIds: string[];
  source: 'app';
  updatedAt: string;
}

interface FinalDayRecord {
  date: string;
  pageViews: number;
  activeUsers: number;
  newUsers: number;
  desktopViews: number;
  mobileViews: number;
  source: 'app';
  updatedAt: string;
  finalizedAt: string;
}

interface RollupMeta {
  lastRunAt: string;
  latestDate: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const asNumber = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;

const asText = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const safeDisplayName = (value: unknown): string => {
  const text = String(value ?? '').trim();
  return text && !/^\d+$/u.test(text) ? text : '系统示例';
};

const isRole = (value: unknown): value is Role =>
  value === 'visitor' || value === 'user' || value === 'reviewer' || value === 'developer';

/** 业务日期统一按 Asia/Shanghai 计算，输出 YYYY-MM-DD。 */
export function shanghaiDate(at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const year = parts.find((part) => part.type === 'year')?.value ?? '1970';
  const month = parts.find((part) => part.type === 'month')?.value ?? '01';
  const day = parts.find((part) => part.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

function shiftDate(date: string, offsetDays: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + offsetDays));
  return next.toISOString().slice(0, 10);
}

function shanghaiDayBounds(date: string): { start: Date; end: Date } {
  const [year, month, day] = date.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, day) - SHANGHAI_OFFSET_MS);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

const parsePlatformRecord = (value: unknown): PlatformDayRecord | null => {
  if (!isRecord(value)) return null;
  return {
    date: asText(value.date),
    pageViews: asNumber(value.pageViews),
    activeUsers: asNumber(value.activeUsers),
    newUsers: asNumber(value.newUsers),
    desktopViews: asNumber(value.desktopViews),
    mobileViews: asNumber(value.mobileViews),
    source: 'miaoda',
    updatedAt: asText(value.updatedAt),
  };
};

const parseLiveRecord = (value: unknown): LiveDayRecord | null => {
  if (!isRecord(value)) return null;
  const activeUserIds = Array.isArray(value.activeUserIds)
    ? value.activeUserIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : [];
  return {
    date: asText(value.date),
    pageViews: asNumber(value.pageViews),
    desktopViews: asNumber(value.desktopViews),
    mobileViews: asNumber(value.mobileViews),
    activeUserIds,
    source: 'app',
    updatedAt: asText(value.updatedAt),
  };
};

const parseFinalRecord = (value: unknown): FinalDayRecord | null => {
  if (!isRecord(value)) return null;
  return {
    date: asText(value.date),
    pageViews: asNumber(value.pageViews),
    activeUsers: asNumber(value.activeUsers),
    newUsers: asNumber(value.newUsers),
    desktopViews: asNumber(value.desktopViews),
    mobileViews: asNumber(value.mobileViews),
    source: 'app',
    updatedAt: asText(value.updatedAt),
    finalizedAt: asText(value.finalizedAt),
  };
};

const parseRollupMeta = (value: unknown): RollupMeta | null => {
  if (!isRecord(value)) return null;
  const lastRunAt = asText(value.lastRunAt);
  if (!lastRunAt) return null;
  return { lastRunAt, latestDate: asText(value.latestDate) };
};

@Injectable()
export class WorkshopAccessService {
  private readonly logger = new Logger(WorkshopAccessService.name);

  constructor(@Inject(PG_DATABASE) private readonly db: PostgresJsDatabase) {}

  async recordVisit(userId: string, device: DeviceType): Promise<void> {
    if (!userId) throw new BadRequestException('缺少账号信息');
    if (device !== 'desktop' && device !== 'mobile') {
      throw new BadRequestException('设备类型无效');
    }
    const now = new Date();
    const date = shanghaiDate(now);
    const key = `${LIVE_PREFIX}${date}`;
    const nowIso = now.toISOString();
    const desktop = device === 'desktop' ? 1 : 0;
    const mobile = device === 'mobile' ? 1 : 0;
    await this.db.execute(sql`
      INSERT INTO app_setting AS s ("key", "value")
      VALUES (
        ${key},
        jsonb_build_object(
          'date', ${date}::text,
          'pageViews', 1,
          'desktopViews', ${desktop}::int,
          'mobileViews', ${mobile}::int,
          'activeUserIds', jsonb_build_array(${userId}::text),
          'source', 'app',
          'updatedAt', ${nowIso}::text
        )
      )
      ON CONFLICT ("key") DO UPDATE SET
        "value" = jsonb_build_object(
          'date', ${date}::text,
          'pageViews', COALESCE((s."value"->>'pageViews')::int, 0) + 1,
          'desktopViews', COALESCE((s."value"->>'desktopViews')::int, 0) + ${desktop}::int,
          'mobileViews', COALESCE((s."value"->>'mobileViews')::int, 0) + ${mobile}::int,
          'activeUserIds',
            CASE
              WHEN jsonb_exists(COALESCE(s."value"->'activeUserIds', '[]'::jsonb), ${userId}::text)
              THEN COALESCE(s."value"->'activeUserIds', '[]'::jsonb)
              ELSE COALESCE(s."value"->'activeUserIds', '[]'::jsonb) || jsonb_build_array(${userId}::text)
            END,
          'source', 'app',
          'updatedAt', ${nowIso}::text
        ),
        "_updated_at" = now()
    `);
  }

  private async readSetting(key: string): Promise<unknown> {
    const rows = await this.db
      .select({ value: appSettingTable.value })
      .from(appSettingTable)
      .where(sql`${appSettingTable.key} = ${key}`)
      .limit(1);
    return rows.length ? rows[0].value : null;
  }

  private async writeSetting(key: string, value: Record<string, unknown>): Promise<void> {
    await this.db
      .insert(appSettingTable)
      .values({ key, value: value as never })
      .onConflictDoUpdate({
        target: appSettingTable.key,
        set: { value: value as never, updatedAt: new Date() },
      });
  }

  private async countNewUsers(date: string): Promise<number> {
    const { start, end } = shanghaiDayBounds(date);
    const rows = await this.db
      .select({ userId: accountTable.userId })
      .from(accountTable)
      .where(and(gte(accountTable.createdAt, start), lt(accountTable.createdAt, end)));
    return rows.length;
  }

  private async finalizeDate(date: string): Promise<FinalDayRecord | null> {
    const live = parseLiveRecord(await this.readSetting(`${LIVE_PREFIX}${date}`));
    if (!live) return null;
    const nowIso = new Date().toISOString();
    const finalRecord: FinalDayRecord = {
      date,
      pageViews: live.pageViews,
      activeUsers: new Set(live.activeUserIds).size,
      newUsers: await this.countNewUsers(date),
      desktopViews: live.desktopViews,
      mobileViews: live.mobileViews,
      source: 'app',
      updatedAt: nowIso,
      finalizedAt: nowIso,
    };
    await this.writeSetting(`${FINAL_PREFIX}${date}`, finalRecord as unknown as Record<string, unknown>);
    return finalRecord;
  }

  /** 每日自动汇总：把最近若干天的应用访问记录固化为日报快照。 */
  async rollupRecent(days = 7): Promise<{ processed: number; latestDate: string }> {
    const span = Math.min(Math.max(Math.floor(days), 1), 31);
    const today = shanghaiDate();
    let processed = 0;
    for (let offset = span; offset >= 1; offset -= 1) {
      const date = shiftDate(today, -offset);
      const finalized = await this.finalizeDate(date);
      if (finalized) processed += 1;
    }
    const latestDate = shiftDate(today, -1);
    await this.writeSetting(META_KEY, {
      lastRunAt: new Date().toISOString(),
      latestDate,
    });
    this.logger.log(`访问报告日汇总完成：固化 ${processed} 天，最新日期 ${latestDate}`);
    return { processed, latestDate };
  }

  async report(days = REPORT_DAYS): Promise<AccessReport> {
    const span = Math.min(
      Math.max(Number.isFinite(days) ? Math.floor(days) : REPORT_DAYS, 7),
      MAX_REPORT_DAYS,
    );
    const today = shanghaiDate();
    const start = shiftDate(today, -(span - 1));

    const [settingRows, accountRows, metaValue] = await Promise.all([
      this.db
        .select({ key: appSettingTable.key, value: appSettingTable.value })
        .from(appSettingTable)
        .where(like(appSettingTable.key, 'access:%'))
        .limit(500),
      this.db
        .select({
          userId: accountTable.userId,
          displayName: accountTable.displayName,
          role: accountTable.role,
          lastSeenAt: accountTable.lastSeenAt,
          createdAt: accountTable.createdAt,
        })
        .from(accountTable)
        .orderBy(asc(accountTable.createdAt)),
      this.readSetting(META_KEY),
    ]);

    const platformByDate = new Map<string, PlatformDayRecord>();
    const liveByDate = new Map<string, LiveDayRecord>();
    const finalByDate = new Map<string, FinalDayRecord>();
    for (const row of settingRows) {
      if (row.key.startsWith(PLATFORM_PREFIX)) {
        const record = parsePlatformRecord(row.value);
        if (record?.date) platformByDate.set(record.date, record);
      } else if (row.key.startsWith(LIVE_PREFIX)) {
        const record = parseLiveRecord(row.value);
        if (record?.date) liveByDate.set(record.date, record);
      } else if (row.key.startsWith(FINAL_PREFIX)) {
        const record = parseFinalRecord(row.value);
        if (record?.date) finalByDate.set(record.date, record);
      }
    }

    const newUsersByDate = new Map<string, number>();
    for (const row of accountRows) {
      const date = shanghaiDate(row.createdAt);
      if (date >= start && date <= today) {
        newUsersByDate.set(date, (newUsersByDate.get(date) ?? 0) + 1);
      }
    }

    const daysList: AccessReportDay[] = [];
    for (let index = 0; index < span; index += 1) {
      const date = shiftDate(start, index);
      const isToday = date === today;
      const finalRecord = finalByDate.get(date);
      if (finalRecord) {
        daysList.push({
          date,
          pageViews: finalRecord.pageViews,
          activeUsers: finalRecord.activeUsers,
          newUsers: finalRecord.newUsers,
          desktopViews: finalRecord.desktopViews,
          mobileViews: finalRecord.mobileViews,
          source: 'app',
          isFinal: true,
          hasData: true,
          isToday,
        });
        continue;
      }
      const liveRecord = liveByDate.get(date);
      if (liveRecord) {
        daysList.push({
          date,
          pageViews: liveRecord.pageViews,
          activeUsers: new Set(liveRecord.activeUserIds).size,
          newUsers: newUsersByDate.get(date) ?? 0,
          desktopViews: liveRecord.desktopViews,
          mobileViews: liveRecord.mobileViews,
          source: 'app',
          isFinal: false,
          hasData: true,
          isToday,
        });
        continue;
      }
      const platformRecord = platformByDate.get(date);
      if (platformRecord) {
        daysList.push({
          date,
          pageViews: platformRecord.pageViews,
          activeUsers: platformRecord.activeUsers,
          newUsers: platformRecord.newUsers,
          desktopViews: platformRecord.desktopViews,
          mobileViews: platformRecord.mobileViews,
          source: 'miaoda',
          isFinal: true,
          hasData: true,
          isToday,
        });
        continue;
      }
      daysList.push({
        date,
        pageViews: 0,
        activeUsers: 0,
        newUsers: 0,
        desktopViews: 0,
        mobileViews: 0,
        source: 'app',
        isFinal: false,
        hasData: false,
        isToday,
      });
    }

    const todayDay = daysList.find((day) => day.date === today) ?? {
      date: today,
      pageViews: 0,
      activeUsers: 0,
      newUsers: 0,
      desktopViews: 0,
      mobileViews: 0,
      source: 'app' as const,
      isFinal: false,
      hasData: false,
      isToday: true,
    };
    const sum = (pick: (day: AccessReportDay) => number): number =>
      daysList.reduce((total, day) => total + pick(day), 0);
    const rangePageViews = sum((day) => day.pageViews);
    const rangeActiveUsers = sum((day) => day.activeUsers);
    const rangeDesktopViews = sum((day) => day.desktopViews);
    const rangeMobileViews = sum((day) => day.mobileViews);
    const latestDataDate =
      [...daysList].reverse().find((day) => day.hasData)?.date ?? null;

    const visitors: AccessReportVisitor[] = accountRows
      .filter((row): row is typeof row & { lastSeenAt: Date } => row.lastSeenAt instanceof Date)
      .sort((left, right) => right.lastSeenAt.getTime() - left.lastSeenAt.getTime())
      .slice(0, 8)
      .map((row) => {
        const role = isRole(row.role) ? row.role : 'visitor';
        return {
          userId: row.userId,
          name: safeDisplayName(row.displayName),
          role,
          roleLabel: ROLE_LABELS[role],
          lastSeenAt: row.lastSeenAt.toISOString(),
        };
      });

    return {
      generatedAt: new Date().toISOString(),
      today,
      timezone: TIMEZONE,
      days: daysList,
      summary: {
        todayPageViews: todayDay.pageViews,
        todayActiveUsers: todayDay.activeUsers,
        todayNewUsers: todayDay.newUsers,
        rangePageViews,
        rangeNewUsers: sum((day) => day.newUsers),
        rangeDesktopViews,
        rangeMobileViews,
        averageDailyPageViews: Math.round(rangePageViews / span),
        averageDailyActiveUsers: Math.round(rangeActiveUsers / span),
        totalAccounts: accountRows.length,
      },
      lastRollupAt: parseRollupMeta(metaValue)?.lastRunAt ?? null,
      latestDataDate,
      recentVisitors: visitors,
      dataNote:
        '历史数据来自妙搭访问分析；应用内访问自本版本上线后实时统计，每日 00:10 自动汇总归档。',
    };
  }
}
