import { useCallback, useEffect, useState } from "react";
import {
  ADMIN_CONFIG_VERSION,
  type ComplianceRuleConfig,
  type ComplianceRuleItem,
  type MaterialReviewerConfigView,
  type MaterialUsagePolicyConfig,
  type SourceGovernanceConfig,
} from "@shared/admin-config";
import {
  INTERNAL_MATERIAL_CATEGORIES,
  DELIVERY_CHANNEL_OPTIONS,
  INTERNAL_MATERIAL_USAGE_SCOPES,
  USAGE_SCOPE_LABELS,
  REFERENCE_SOURCE_TYPES,
  REFERENCE_SOURCE_TYPE_LABELS,
} from "@shared/preparation";
import { ContentSkeleton } from "@/motion";
import type { Notify } from "@/types/workshop";
import { requestJson } from "@/lib/http";
import { PanelButton, errorText, stamp } from "./panel-ui";

interface PanelProps {
  notify: Notify;
}

const linesOf = (value: string): string[] =>
  Array.from(
    new Set(
      value
        .split(/[\n,，;；]+/u)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );

const toggleItem = (list: string[], value: string, checked: boolean): string[] =>
  checked
    ? Array.from(new Set([...list, value]))
    : list.filter((item) => item !== value);

function ConfigLoading() {
  return <ContentSkeleton layout="document" count={2} />;
}

function ConfigError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="gov-error" role="alert">
      <p>{message}</p>
      <PanelButton kind="small" icon="refresh" onClick={onRetry}>
        重新加载
      </PanelButton>
    </div>
  );
}

export function SourceGovernancePanel({ notify }: PanelProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadTick, setLoadTick] = useState(0);
  const [config, setConfig] = useState<SourceGovernanceConfig | null>(null);
  const [institutionsText, setInstitutionsText] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    requestJson<SourceGovernanceConfig>("/api/admin/config/source-governance")
      .then((data) => {
        if (cancelled) return;
        setConfig(data);
        setInstitutionsText(data.trustedInstitutions.join("\n"));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorText(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadTick]);

  const save = async (): Promise<void> => {
    if (!config || saving) return;
    setSaving(true);
    setError("");
    try {
      const saved = await requestJson<SourceGovernanceConfig>(
        "/api/admin/config/source-governance",
        {
          method: "PUT",
          data: {
            ...config,
            trustedInstitutions: linesOf(institutionsText),
          },
        },
      );
      setConfig(saved);
      setInstitutionsText(saved.trustedInstitutions.join("\n"));
      notify("资料来源治理配置已保存", "success");
    } catch (err) {
      const message = errorText(err);
      setError(message);
      notify(message, "error");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <ConfigLoading />;
  if (error && !config) return <ConfigError message={error} onRetry={() => setLoadTick((v) => v + 1)} />;
  if (!config) return null;
  return (
    <section className="panel gov-panel">
      <div className="panel-head">
        <h2>资料来源管理</h2>
        <span>配置企业允许的来源类型、可信来源机构及来源核验规则；仅开发者可修改</span>
      </div>
      {error ? <p className="gov-inline-error" role="alert">{error}</p> : null}
      <div className="gov-grid">
        <div className="gov-field">
          <label htmlFor="gov-source-version">配置版本</label>
          <input
            id="gov-source-version"
            value={config.version}
            onChange={(event) => setConfig({ ...config, version: event.target.value })}
            maxLength={60}
          />
        </div>
        <div className="gov-field gov-field-full">
          <span className="gov-label">允许的来源类型</span>
          <div className="gov-check-grid">
            {REFERENCE_SOURCE_TYPES.map((sourceType) => (
              <label key={sourceType} className="gov-check">
                <input
                  type="checkbox"
                  checked={config.allowedSourceTypes.includes(sourceType)}
                  onChange={(event) =>
                    setConfig({
                      ...config,
                      allowedSourceTypes: event.target.checked
                        ? Array.from(new Set([...config.allowedSourceTypes, sourceType]))
                        : config.allowedSourceTypes.filter((item) => item !== sourceType),
                    })
                  }
                />
                <span>{REFERENCE_SOURCE_TYPE_LABELS[sourceType]}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="gov-field gov-field-full">
          <label htmlFor="gov-trusted-institutions">可信来源机构（每行一个，留空表示不限制机构）</label>
          <textarea
            id="gov-trusted-institutions"
            rows={4}
            value={institutionsText}
            onChange={(event) => setInstitutionsText(event.target.value)}
            placeholder="例如：国家卫生健康委员会"
          />
        </div>
        <div className="gov-field gov-field-full">
          <span className="gov-label">来源核验规则</span>
          <label className="gov-check">
            <input
              type="checkbox"
              checked={config.requirePublisher}
              onChange={(event) =>
                setConfig({ ...config, requirePublisher: event.target.checked })
              }
            />
            <span>公开/上传资料必须填写发布机构</span>
          </label>
          <label className="gov-check">
            <input
              type="checkbox"
              checked={config.requirePublishedAt}
              onChange={(event) =>
                setConfig({ ...config, requirePublishedAt: event.target.checked })
              }
            />
            <span>公开/上传资料必须填写发表或发布日期</span>
          </label>
          <label className="gov-check">
            <input
              type="checkbox"
              checked={config.requireIdentifierForAcademic}
              onChange={(event) =>
                setConfig({
                  ...config,
                  requireIdentifierForAcademic: event.target.checked,
                })
              }
            />
            <span>学术论文必须提供 DOI 或 PMID 标识</span>
          </label>
          <label className="gov-check">
            <input
              type="checkbox"
              checked={config.requireUrlForPublicArticle}
              onChange={(event) =>
                setConfig({ ...config, requireUrlForPublicArticle: event.target.checked })
              }
            />
            <span>公开文章必须提供可访问原文链接</span>
          </label>
        </div>
        <div className="gov-field gov-field-full">
          <label htmlFor="gov-source-rules">来源核验说明</label>
          <textarea
            id="gov-source-rules"
            rows={3}
            value={config.verificationRules}
            onChange={(event) =>
              setConfig({ ...config, verificationRules: event.target.value })
            }
            maxLength={2000}
          />
        </div>
      </div>
      <div className="gov-actions">
        <span className="gov-meta">
          {config.updatedAt ? `最近保存：${stamp(config.updatedAt)} · ${config.updatedBy || ""}` : "尚未保存过企业配置"}
        </span>
        <PanelButton kind="primary" icon="check" disabled={saving} onClick={() => { void save(); }}>
          {saving ? "保存中…" : "保存资料来源配置"}
        </PanelButton>
      </div>
    </section>
  );
}

export function MaterialUsagePolicyPanel({ notify }: PanelProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadTick, setLoadTick] = useState(0);
  const [config, setConfig] = useState<MaterialUsagePolicyConfig | null>(null);
  const [departmentsText, setDepartmentsText] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    requestJson<MaterialUsagePolicyConfig>("/api/admin/config/material-usage-policy")
      .then((data) => {
        if (cancelled) return;
        setConfig(data);
        setDepartmentsText(data.authorizedDepartments.join("\n"));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorText(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadTick]);

  const save = async (): Promise<void> => {
    if (!config || saving) return;
    setSaving(true);
    setError("");
    try {
      const saved = await requestJson<MaterialUsagePolicyConfig>(
        "/api/admin/config/material-usage-policy",
        {
          method: "PUT",
          data: { ...config, authorizedDepartments: linesOf(departmentsText) },
        },
      );
      setConfig(saved);
      setDepartmentsText(saved.authorizedDepartments.join("\n"));
      notify("资料使用范围配置已保存", "success");
    } catch (err) {
      const message = errorText(err);
      setError(message);
      notify(message, "error");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <ConfigLoading />;
  if (error && !config) return <ConfigError message={error} onRetry={() => setLoadTick((v) => v + 1)} />;
  if (!config) return null;
  const channelOptions = Array.from(
    new Set([...DELIVERY_CHANNEL_OPTIONS.filter((item) => item !== "其他"), ...config.allowedChannels]),
  );
  return (
    <section className="panel gov-panel">
      <div className="panel-head">
        <h2>资料使用范围管理</h2>
        <span>配置内部资料分类、授权部门、允许渠道与模型处理权限；留空表示不额外限制</span>
      </div>
      {error ? <p className="gov-inline-error" role="alert">{error}</p> : null}
      <div className="gov-grid">
        <div className="gov-field">
          <label htmlFor="gov-usage-version">配置版本</label>
          <input
            id="gov-usage-version"
            value={config.version}
            onChange={(event) => setConfig({ ...config, version: event.target.value })}
            maxLength={60}
          />
        </div>
        <div className="gov-field gov-field-full">
          <span className="gov-label">允许的内部资料分类（留空不限制）</span>
          <div className="gov-check-grid">
            {INTERNAL_MATERIAL_CATEGORIES.map((category) => (
              <label key={category} className="gov-check">
                <input
                  type="checkbox"
                  checked={config.categories.includes(category)}
                  onChange={(event) =>
                    setConfig({
                      ...config,
                      categories: toggleItem(config.categories, category, event.target.checked),
                    })
                  }
                />
                <span>{category}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="gov-field">
          <label htmlFor="gov-departments">授权部门（每行一个，留空不限制）</label>
          <textarea
            id="gov-departments"
            rows={4}
            value={departmentsText}
            onChange={(event) => setDepartmentsText(event.target.value)}
            placeholder="例如：市场部、医学部"
          />
        </div>
        <div className="gov-field">
          <span className="gov-label">允许渠道（留空不限制）</span>
          <div className="gov-check-grid">
            {channelOptions.map((channel) => (
              <label key={channel} className="gov-check">
                <input
                  type="checkbox"
                  checked={config.allowedChannels.includes(channel)}
                  onChange={(event) =>
                    setConfig({
                      ...config,
                      allowedChannels: toggleItem(
                        config.allowedChannels,
                        channel,
                        event.target.checked,
                      ),
                    })
                  }
                />
                <span>{channel}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="gov-field gov-field-full">
          <span className="gov-label">模型与用途权限（企业关闭后，内部资料创建与更新时强制收紧）</span>
          <div className="gov-check-grid">
            <label className="gov-check">
              <input
                type="checkbox"
                checked={config.allowAIProcessing}
                onChange={(event) =>
                  setConfig({ ...config, allowAIProcessing: event.target.checked })
                }
              />
              <span>允许 AI 处理</span>
            </label>
            <label className="gov-check">
              <input
                type="checkbox"
                checked={config.allowExternalModel}
                onChange={(event) =>
                  setConfig({ ...config, allowExternalModel: event.target.checked })
                }
              />
              <span>允许发送至外部模型</span>
            </label>
            <label className="gov-check">
              <input
                type="checkbox"
                checked={config.allowPatientEducation}
                onChange={(event) =>
                  setConfig({ ...config, allowPatientEducation: event.target.checked })
                }
              />
              <span>允许用于患者教育</span>
            </label>
          </div>
        </div>
        <div className="gov-field gov-field-full">
          <span className="gov-label">受限使用范围（命中后强制关闭模型处理与患教用途）</span>
          <div className="gov-check-grid">
            {INTERNAL_MATERIAL_USAGE_SCOPES.map((scope) => (
              <label key={scope} className="gov-check">
                <input
                  type="checkbox"
                  checked={config.restrictedScopes.includes(scope)}
                  onChange={(event) =>
                    setConfig({
                      ...config,
                      restrictedScopes: event.target.checked
                        ? Array.from(new Set([...config.restrictedScopes, scope]))
                        : config.restrictedScopes.filter((item) => item !== scope),
                    })
                  }
                />
                <span>{USAGE_SCOPE_LABELS[scope]}</span>
              </label>
            ))}
          </div>
        </div>
      </div>
      <div className="gov-actions">
        <span className="gov-meta">
          {config.updatedAt ? `最近保存：${stamp(config.updatedAt)} · ${config.updatedBy || ""}` : "尚未保存过企业配置"}
        </span>
        <PanelButton kind="primary" icon="check" disabled={saving} onClick={() => { void save(); }}>
          {saving ? "保存中…" : "保存使用范围配置"}
        </PanelButton>
      </div>
    </section>
  );
}

export function ComplianceRulesPanel({ notify }: PanelProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadTick, setLoadTick] = useState(0);
  const [config, setConfig] = useState<ComplianceRuleConfig | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    requestJson<ComplianceRuleConfig>("/api/admin/config/compliance-rules")
      .then((data) => {
        if (!cancelled) setConfig(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorText(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadTick]);

  const patchRule = (id: string, patch: Partial<ComplianceRuleItem>): void => {
    setConfig((current) =>
      current
        ? {
            ...current,
            rules: current.rules.map((rule) =>
              rule.id === id ? { ...rule, ...patch } : rule,
            ),
          }
        : current,
    );
  };

  const addRule = (): void => {
    setConfig((current) =>
      current
        ? {
            ...current,
            rules: [
              ...current.rules,
              {
                id: `rule-${Date.now()}`,
                name: "新的企业合规规则",
                description: "",
                category: "MISLEADING_EXPRESSION",
                severity: "WARNING",
                active: true,
                pattern: "",
                suggestion: "",
                applicableProducts: [],
                applicableChannels: [],
                source: "enterprise",
              },
            ],
          }
        : current,
    );
  };

  const removeRule = (id: string): void => {
    setConfig((current) =>
      current ? { ...current, rules: current.rules.filter((rule) => rule.id !== id) } : current,
    );
  };

  const save = async (): Promise<void> => {
    if (!config || saving) return;
    setSaving(true);
    setError("");
    try {
      const saved = await requestJson<ComplianceRuleConfig>(
        "/api/admin/config/compliance-rules",
        { method: "PUT", data: config },
      );
      setConfig(saved);
      notify("企业合规规则已保存并经管理员确认生效", "success");
    } catch (err) {
      const message = errorText(err);
      setError(message);
      notify(message, "error");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <ConfigLoading />;
  if (error && !config) return <ConfigError message={error} onRetry={() => setLoadTick((v) => v + 1)} />;
  if (!config) return null;
  return (
    <section className="panel gov-panel">
      <div className="panel-head">
        <h2>合规审核规则</h2>
        <span>企业规则保存后由当前管理员确认生效；AI 生成的规则建议不会自动成为已批准规则</span>
      </div>
      {error ? <p className="gov-inline-error" role="alert">{error}</p> : null}
      <div className="gov-grid">
        <div className="gov-field">
          <label htmlFor="gov-rule-version">规则版本</label>
          <input
            id="gov-rule-version"
            value={config.version}
            onChange={(event) => setConfig({ ...config, version: event.target.value })}
            maxLength={60}
          />
        </div>
        <div className="gov-field gov-field-full gov-rule-note">
          <p>
            内置规则由确定性审核引擎固定执行；下方可新增、启停、调整企业规则的风险等级、适用产品与渠道。规则表达式使用正则语法，保存前会校验合法性。
          </p>
        </div>
      </div>
      <div className="gov-rules">
        {config.rules.map((rule) => {
          const builtin = rule.source === "builtin";
          return (
            <article key={rule.id} className={`gov-rule ${builtin ? "is-builtin" : ""}`}>
              <div className="gov-rule-head">
                <div>
                  <strong>{rule.name}</strong>
                  <span className={`gov-badge ${builtin ? "is-builtin" : "is-enterprise"}`}>
                    {builtin ? "内置规则（固定执行）" : "企业规则"}
                  </span>
                  {rule.approvedBy ? (
                    <span className="gov-rule-approved">
                      已由 {rule.approvedBy} 于 {rule.approvedAt ? stamp(rule.approvedAt) : ""} 确认
                    </span>
                  ) : null}
                </div>
                <div className="gov-rule-tools">
                  <label className="gov-check">
                    <input
                      type="checkbox"
                      checked={rule.active}
                      disabled={builtin}
                      onChange={(event) => patchRule(rule.id, { active: event.target.checked })}
                    />
                    <span>生效</span>
                  </label>
                  {!builtin ? (
                    <PanelButton kind="small" icon="trash" onClick={() => removeRule(rule.id)}>
                      删除
                    </PanelButton>
                  ) : null}
                </div>
              </div>
              <div className="gov-grid">
                <div className="gov-field">
                  <label>规则名称</label>
                  <input
                    value={rule.name}
                    disabled={builtin}
                    onChange={(event) => patchRule(rule.id, { name: event.target.value })}
                    maxLength={120}
                  />
                </div>
                <div className="gov-field">
                  <label>风险等级</label>
                  <select
                    value={rule.severity}
                    disabled={builtin}
                    onChange={(event) =>
                      patchRule(rule.id, {
                        severity: event.target.value as ComplianceRuleItem["severity"],
                      })
                    }
                  >
                    <option value="BLOCKING">阻断</option>
                    <option value="WARNING">需要确认</option>
                    <option value="INFO">提示</option>
                  </select>
                </div>
                <div className="gov-field">
                  <label>风险类别</label>
                  <input
                    value={rule.category}
                    disabled={builtin}
                    onChange={(event) => patchRule(rule.id, { category: event.target.value })}
                    maxLength={80}
                  />
                </div>
                <div className="gov-field">
                  <label>匹配表达式（正则）</label>
                  <input
                    value={rule.pattern}
                    disabled={builtin}
                    onChange={(event) => patchRule(rule.id, { pattern: event.target.value })}
                    maxLength={500}
                  />
                </div>
                <div className="gov-field gov-field-full">
                  <label>规则说明</label>
                  <textarea
                    rows={2}
                    value={rule.description}
                    disabled={builtin}
                    onChange={(event) => patchRule(rule.id, { description: event.target.value })}
                    maxLength={800}
                  />
                </div>
                <div className="gov-field gov-field-full">
                  <label>修改建议</label>
                  <input
                    value={rule.suggestion}
                    disabled={builtin}
                    onChange={(event) => patchRule(rule.id, { suggestion: event.target.value })}
                    maxLength={600}
                  />
                </div>
                <div className="gov-field">
                  <label>适用产品（逗号分隔，留空表示全部）</label>
                  <input
                    value={rule.applicableProducts.join("，")}
                    disabled={builtin}
                    onChange={(event) =>
                      patchRule(rule.id, { applicableProducts: linesOf(event.target.value) })
                    }
                  />
                </div>
                <div className="gov-field">
                  <label>适用渠道（逗号分隔，留空表示全部）</label>
                  <input
                    value={rule.applicableChannels.join("，")}
                    disabled={builtin}
                    onChange={(event) =>
                      patchRule(rule.id, { applicableChannels: linesOf(event.target.value) })
                    }
                  />
                </div>
              </div>
            </article>
          );
        })}
      </div>
      <div className="gov-actions">
        <div className="gov-actions-left">
          <PanelButton kind="small" icon="plus" onClick={addRule}>
            新增企业规则
          </PanelButton>
          <span className="gov-meta">
            {config.updatedAt ? `最近保存：${stamp(config.updatedAt)} · ${config.updatedBy || ""}` : `默认版本 ${ADMIN_CONFIG_VERSION}`}
          </span>
        </div>
        <PanelButton kind="primary" icon="check" disabled={saving} onClick={() => { void save(); }}>
          {saving ? "保存中…" : "保存并经管理员确认生效"}
        </PanelButton>
      </div>
    </section>
  );
}

export function MaterialReviewersPanel({ notify }: PanelProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadTick, setLoadTick] = useState(0);
  const [view, setView] = useState<MaterialReviewerConfigView | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    requestJson<MaterialReviewerConfigView>("/api/admin/config/material-reviewers")
      .then((data) => {
        if (!cancelled) setView(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorText(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadTick]);

  const save = async (): Promise<void> => {
    if (!view || saving) return;
    setSaving(true);
    setError("");
    try {
      const saved = await requestJson<MaterialReviewerConfigView>(
        "/api/admin/config/material-reviewers",
        {
          method: "PUT",
          data: {
            mode: view.config.mode,
            reviewerIds: view.candidates
              .filter((item) => item.selected)
              .map((item) => item.userId),
          },
        },
      );
      setView(saved);
      notify("资料审核人员分配已保存", "success");
    } catch (err) {
      const message = errorText(err);
      setError(message);
      notify(message, "error");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <ConfigLoading />;
  if (error && !view) return <ConfigError message={error} onRetry={() => setLoadTick((v) => v + 1)} />;
  if (!view) return null;
  return (
    <section className="panel gov-panel">
      <div className="panel-head">
        <h2>资料审核人员分配</h2>
        <span>复用现有审核角色体系；自动分配会排除申请人并优先选择待复核任务较少的人员</span>
      </div>
      {error ? <p className="gov-inline-error" role="alert">{error}</p> : null}
      <div className="gov-grid">
        <div className="gov-field gov-field-full">
          <span className="gov-label">分配模式</span>
          <label className="gov-check">
            <input
              type="radio"
              name="gov-reviewer-mode"
              checked={view.config.mode === "auto"}
              onChange={() => setView({ ...view, config: { ...view.config, mode: "auto" } })}
            />
            <span>自动分配：在全部审核角色中按待复核负载分配</span>
          </label>
          <label className="gov-check">
            <input
              type="radio"
              name="gov-reviewer-mode"
              checked={view.config.mode === "roster"}
              onChange={() => setView({ ...view, config: { ...view.config, mode: "roster" } })}
            />
            <span>名单分配：仅分配给下方勾选的资料审核人员</span>
          </label>
        </div>
        <div className="gov-field gov-field-full">
          <span className="gov-label">资料审核人员候选（审核角色 / 开发者）</span>
          {view.candidates.length ? (
            <ul className="gov-candidate-list">
              {view.candidates.map((candidate) => (
                <li key={candidate.userId}>
                  <label className="gov-check">
                    <input
                      type="checkbox"
                      checked={candidate.selected}
                      onChange={(event) =>
                        setView({
                          ...view,
                          candidates: view.candidates.map((item) =>
                            item.userId === candidate.userId
                              ? { ...item, selected: event.target.checked }
                              : item,
                          ),
                        })
                      }
                    />
                    <span>
                      {candidate.displayName}
                      <em>
                        {candidate.role === "developer" ? "开发者" : "审核"}
                        {" · "}待复核 {candidate.pendingCount} 条
                      </em>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">暂无审核角色成员，请先在「账号与角色管理」中分配审核角色。</p>
          )}
        </div>
      </div>
      <div className="gov-actions">
        <span className="gov-meta">
          {view.config.updatedAt
            ? `最近保存：${stamp(view.config.updatedAt)} · ${view.config.updatedBy || ""}`
            : "尚未保存过资料审核人员配置"}
        </span>
        <PanelButton kind="primary" icon="check" disabled={saving} onClick={() => { void save(); }}>
          {saving ? "保存中…" : "保存资料审核人员分配"}
        </PanelButton>
      </div>
    </section>
  );
}
