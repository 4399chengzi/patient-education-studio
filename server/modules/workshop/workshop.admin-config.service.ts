import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { eq } from 'drizzle-orm';
import { appSettingTable } from '@server/database/schema';
import {
  ADMIN_CONFIG_VERSION,
  normalizeComplianceRuleConfig,
  normalizeMaterialReviewerConfig,
  normalizeMaterialUsagePolicyConfig,
  normalizeSourceGovernanceConfig,
  type ComplianceRuleConfig,
  type ComplianceRuleItem,
  type MaterialReviewerCandidate,
  type MaterialReviewerConfig,
  type MaterialReviewerConfigView,
  type MaterialUsagePolicyConfig,
  type SourceGovernanceConfig,
} from '../../../shared/admin-config';
import { WorkshopAccountsService, type Account } from './workshop.accounts.service';
import { WorkshopStore } from './workshop.store';

const SOURCE_GOVERNANCE_KEY = 'workshop:admin:source-governance';
const MATERIAL_USAGE_KEY = 'workshop:admin:material-usage-policy';
const COMPLIANCE_RULES_KEY = 'workshop:admin:compliance-rules';
const MATERIAL_REVIEWERS_KEY = 'workshop:admin:material-reviewers';

const nowIso = (): string => new Date().toISOString();

const actorLabel = (actor: Account): string => actor.displayName || actor.userId;

@Injectable()
export class WorkshopAdminConfigService {
  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly accounts: WorkshopAccountsService,
    private readonly store: WorkshopStore,
  ) {}

  private async readSetting<T>(key: string): Promise<unknown> {
    const rows = await this.db
      .select({ value: appSettingTable.value })
      .from(appSettingTable)
      .where(eq(appSettingTable.key, key))
      .limit(1);
    return rows.length ? rows[0].value : null;
  }

  private async writeSetting(key: string, value: unknown): Promise<void> {
    await this.db
      .insert(appSettingTable)
      .values({ key, value: value as never })
      .onConflictDoUpdate({
        target: appSettingTable.key,
        set: { value: value as never, updatedAt: new Date() },
      });
  }

  async sourceGovernance(): Promise<SourceGovernanceConfig> {
    return normalizeSourceGovernanceConfig(await this.readSetting(SOURCE_GOVERNANCE_KEY));
  }

  async saveSourceGovernance(
    actor: Account,
    input: unknown,
  ): Promise<SourceGovernanceConfig> {
    const next = normalizeSourceGovernanceConfig(input);
    if (!next.allowedSourceTypes.length) {
      throw new BadRequestException('至少允许一种资料来源类型');
    }
    const saved: SourceGovernanceConfig = {
      ...next,
      version: next.version || ADMIN_CONFIG_VERSION,
      updatedAt: nowIso(),
      updatedBy: actorLabel(actor),
    };
    await this.writeSetting(SOURCE_GOVERNANCE_KEY, saved);
    return saved;
  }

  async materialUsagePolicy(): Promise<MaterialUsagePolicyConfig> {
    return normalizeMaterialUsagePolicyConfig(await this.readSetting(MATERIAL_USAGE_KEY));
  }

  async saveMaterialUsagePolicy(
    actor: Account,
    input: unknown,
  ): Promise<MaterialUsagePolicyConfig> {
    const next = normalizeMaterialUsagePolicyConfig(input);
    const saved: MaterialUsagePolicyConfig = {
      ...next,
      version: next.version || ADMIN_CONFIG_VERSION,
      updatedAt: nowIso(),
      updatedBy: actorLabel(actor),
    };
    await this.writeSetting(MATERIAL_USAGE_KEY, saved);
    return saved;
  }

  async complianceRules(): Promise<ComplianceRuleConfig> {
    return normalizeComplianceRuleConfig(await this.readSetting(COMPLIANCE_RULES_KEY));
  }

  async saveComplianceRules(actor: Account, input: unknown): Promise<ComplianceRuleConfig> {
    const next = normalizeComplianceRuleConfig(input);
    const rules: ComplianceRuleItem[] = [];
    const seen = new Set<string>();
    for (const rule of next.rules) {
      if (!rule.id || seen.has(rule.id)) continue;
      if (rule.pattern.trim()) {
        try {
          new RegExp(rule.pattern, 'u');
        } catch {
          throw new BadRequestException(`规则「${rule.name}」的匹配表达式无效，请检查后重试`);
        }
      }
      seen.add(rule.id);
      rules.push({
        ...rule,
        source: rule.source === 'builtin' ? 'builtin' : 'enterprise',
        approvedBy: actorLabel(actor),
        approvedAt: nowIso(),
      });
    }
    if (!rules.length) throw new BadRequestException('至少保留一条合规审核规则');
    const now = nowIso();
    const saved: ComplianceRuleConfig = {
      ...next,
      version: next.version || ADMIN_CONFIG_VERSION,
      rules,
      updatedAt: now,
      updatedBy: actorLabel(actor),
      approvedBy: actorLabel(actor),
      approvedAt: now,
    };
    await this.writeSetting(COMPLIANCE_RULES_KEY, saved);
    return saved;
  }

  async materialReviewerConfig(): Promise<MaterialReviewerConfig> {
    return normalizeMaterialReviewerConfig(await this.readSetting(MATERIAL_REVIEWERS_KEY));
  }

  async materialReviewerView(): Promise<MaterialReviewerConfigView> {
    const config = await this.materialReviewerConfig();
    const rows = await this.store.listMaterialReviewRows(200);
    const pending = new Map<string, number>();
    for (const row of rows) {
      const tasks = row.body.preparation?.materialReviewTasks || [];
      for (const task of tasks) {
        if (task.status !== 'pending' || !task.assigneeId) continue;
        pending.set(task.assigneeId, (pending.get(task.assigneeId) || 0) + 1);
      }
    }
    const accounts = await this.accounts.list();
    const selected = new Set(config.reviewerIds);
    const candidates: MaterialReviewerCandidate[] = accounts
      .filter(
        (item: Account) =>
          item.status === 'active' && this.accounts.hasRole(item, 'reviewer'),
      )
      .map((item: Account) => ({
        userId: item.userId,
        displayName:
          item.displayName && !/^\d+$/u.test(item.displayName) ? item.displayName : '系统示例',
        role: item.role,
        status: item.status,
        selected: selected.has(item.userId),
        pendingCount: pending.get(item.userId) || 0,
      }))
      .sort((a, b) => b.pendingCount - a.pendingCount || a.userId.localeCompare(b.userId));
    return { config, candidates };
  }

  async saveMaterialReviewers(
    actor: Account,
    input: unknown,
  ): Promise<MaterialReviewerConfigView> {
    const next = normalizeMaterialReviewerConfig(input);
    const accounts = await this.accounts.list();
    const eligible = new Set(
      accounts
        .filter(
          (item: Account) =>
            item.status === 'active' && this.accounts.hasRole(item, 'reviewer'),
        )
        .map((item: Account) => item.userId),
    );
    const reviewerIds = next.reviewerIds.filter((id) => eligible.has(id));
    if (next.mode === 'roster' && !reviewerIds.length) {
      throw new BadRequestException('名单模式下请至少选择一名审核人员');
    }
    const saved: MaterialReviewerConfig = {
      mode: next.mode,
      reviewerIds,
      updatedAt: nowIso(),
      updatedBy: actorLabel(actor),
    };
    await this.writeSetting(MATERIAL_REVIEWERS_KEY, saved);
    return this.materialReviewerView();
  }
}
