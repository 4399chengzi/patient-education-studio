import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  GEO_AUTH_TYPES,
  GEO_AUTH_TYPE_LABELS,
  GEO_CONNECTION_MODES,
  GEO_CONNECTION_MODE_LABELS,
  GEO_SYNC_MODES,
  GEO_SYNC_MODE_LABELS,
  type GeoAdminConfigView,
  type GeoAuthType,
  type GeoConnectionMode,
  type GeoProduct,
  type GeoProductMapping,
  type GeoSyncMode,
} from "@shared/geo";
import type { PreparationProduct } from "@shared/preparation";
import { Icon } from "@/icons";
import { ContentSkeleton } from "@/motion";
import type { Notify } from "@/types/workshop";
import { preparationApi } from "@/preparation/api";
import { geoAdminApi, geoInternalApi } from "@/geo/api";
import { PanelButton, errorText, stamp } from "./panel-ui";
import { GeoDashboardPanel } from "./GeoDashboardPanel";

interface GeoIntegrationPanelProps {
  notify: Notify;
}

interface GeoConfigForm {
  connectionMode: GeoConnectionMode;
  baseUrl: string;
  authType: GeoAuthType;
  authHeader: string;
  authScheme: string;
  syncMode: GeoSyncMode;
  cacheTtlSeconds: string;
}

const formFromConfig = (config: GeoAdminConfigView): GeoConfigForm => ({
  connectionMode: config.connectionMode,
  baseUrl: config.baseUrl,
  authType: config.authType,
  authHeader: config.authHeader,
  authScheme: config.authScheme,
  syncMode: config.syncMode,
  cacheTtlSeconds: String(config.cacheTtlSeconds),
});

const productLabel = (product: PreparationProduct): string =>
  `${product.name}${product.diseaseArea ? ` · ${product.diseaseArea}` : ""}（${product.id}）`;

const geoProductLabel = (product: GeoProduct): string =>
  `${product.productName}${product.diseaseArea ? ` · ${product.diseaseArea}` : ""}（${product.productId}）`;

export function GeoIntegrationPanel({ notify }: GeoIntegrationPanelProps) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadTick, setLoadTick] = useState(0);
  const [config, setConfig] = useState<GeoAdminConfigView | null>(null);
  const [form, setForm] = useState<GeoConfigForm>({
    connectionMode: "api",
    baseUrl: "",
    authType: "none",
    authHeader: "X-API-Key",
    authScheme: "",
    syncMode: "realtime",
    cacheTtlSeconds: "600",
  });
  const [localProducts, setLocalProducts] = useState<PreparationProduct[]>([]);
  const [geoProducts, setGeoProducts] = useState<GeoProduct[]>([]);
  const [geoProductsError, setGeoProductsError] = useState("");
  const [feedback, setFeedback] = useState<{
    tone: "ok" | "error" | "info";
    text: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [mappingDraft, setMappingDraft] = useState<GeoProductMapping[]>([]);
  const [newLocalId, setNewLocalId] = useState("");
  const [newGeoId, setNewGeoId] = useState("");
  const [mappingError, setMappingError] = useState("");
  const [savingMappings, setSavingMappings] = useState(false);
  const [dashboardTick, setDashboardTick] = useState(0);
  const actionLock = useRef(false);

  const loadGeoProducts = useCallback(async (): Promise<void> => {
    try {
      const result = await geoInternalApi.products();
      setGeoProducts(result.items);
      setGeoProductsError("");
    } catch (error) {
      setGeoProducts([]);
      setGeoProductsError(errorText(error));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    Promise.allSettled([geoAdminApi.getConfig(), preparationApi.listProducts("")]).then(
      (results) => {
        if (cancelled) return;
        const configResult = results[0];
        const productsResult = results[1];
        if (configResult.status === "rejected") {
          setLoadError(errorText(configResult.reason));
          setLoading(false);
          return;
        }
        const loaded = configResult.value;
        setConfig(loaded);
        setForm(formFromConfig(loaded));
        setMappingDraft(loaded.productMappings);
        if (productsResult.status === "fulfilled") {
          setLocalProducts(productsResult.value.items);
        } else {
          setLocalProducts([]);
        }
        setLoading(false);
        void loadGeoProducts();
      },
    );
    return () => {
      cancelled = true;
    };
  }, [loadTick, loadGeoProducts]);

  const formDirty = useMemo(() => {
    if (!config) return false;
    return (
      form.connectionMode !== config.connectionMode ||
      form.baseUrl.trim() !== config.baseUrl ||
      form.authType !== config.authType ||
      form.authHeader.trim() !== config.authHeader ||
      form.authScheme.trim() !== config.authScheme ||
      form.syncMode !== config.syncMode ||
      String(form.cacheTtlSeconds).trim() !== String(config.cacheTtlSeconds)
    );
  }, [config, form]);

  const mappingDirty = useMemo(() => {
    if (!config) return false;
    return JSON.stringify(mappingDraft) !== JSON.stringify(config.productMappings);
  }, [config, mappingDraft]);

  const busy = saving || testing || syncing || savingMappings;

  const reloadConfig = async (): Promise<GeoAdminConfigView | null> => {
    try {
      const latest = await geoAdminApi.getConfig();
      setConfig(latest);
      return latest;
    } catch {
      return null;
    }
  };

  const saveConfig = async (): Promise<void> => {
    if (!config || actionLock.current || !formDirty) return;
    const baseUrl = form.baseUrl.trim();
    if (baseUrl && !/^https?:\/\//iu.test(baseUrl)) {
      setFeedback({ tone: "error", text: "GEO 服务地址需为 http 或 https 开头的完整地址" });
      return;
    }
    const ttl = Number(form.cacheTtlSeconds);
    if (!Number.isFinite(ttl) || ttl < 30 || ttl > 86400) {
      setFeedback({ tone: "error", text: "数据缓存有效期需为 30～86400 秒之间的整数" });
      return;
    }
    if (form.connectionMode === "api" && form.authType === "header" && !form.authHeader.trim()) {
      setFeedback({ tone: "error", text: "请填写自定义认证 Header 名称" });
      return;
    }
    actionLock.current = true;
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await geoAdminApi.updateConfig({
        connectionMode: form.connectionMode,
        baseUrl,
        authType: form.authType,
        authHeader: form.authHeader.trim(),
        authScheme: form.authScheme.trim(),
        syncMode: form.syncMode,
        cacheTtlSeconds: Math.floor(ttl),
      });
      setConfig(updated);
      setForm(formFromConfig(updated));
      setMappingDraft(updated.productMappings);
      setFeedback({
        tone: updated.status.state === "unconfigured" ? "info" : "ok",
        text:
          updated.status.state === "unconfigured"
            ? `配置已保存，当前状态：${updated.status.label}（${updated.status.message}）`
            : "配置已保存，请点击「测试连接」验证 GEO 监测系统连接。",
      });
      notify("GEO 配置已保存", "success");
      setDashboardTick((value) => value + 1);
      void loadGeoProducts();
    } catch (error) {
      const message = errorText(error);
      setFeedback({ tone: "error", text: message });
      notify(message, "error");
    } finally {
      actionLock.current = false;
      setSaving(false);
    }
  };

  const testConnection = async (): Promise<void> => {
    if (!config || actionLock.current) return;
    if (formDirty) {
      setFeedback({ tone: "error", text: "请先保存配置，再测试连接" });
      return;
    }
    actionLock.current = true;
    setTesting(true);
    setFeedback({ tone: "info", text: "正在测试 GEO 监测系统连接…" });
    try {
      const result = await geoAdminApi.test();
      await reloadConfig();
      void loadGeoProducts();
      setFeedback({
        tone: result.ok ? "ok" : "error",
        text: result.ok
          ? `${result.message}${result.latencyMs !== undefined ? `（${result.latencyMs}ms）` : ""}`
          : `连接测试失败：${result.message}`,
      });
      notify(result.ok ? "GEO 连接测试成功" : "GEO 连接测试失败", result.ok ? "success" : "error");
      setDashboardTick((value) => value + 1);
    } catch (error) {
      const message = errorText(error);
      setFeedback({ tone: "error", text: `连接测试失败：${message}` });
      notify(message, "error");
    } finally {
      actionLock.current = false;
      setTesting(false);
    }
  };

  const syncNow = async (): Promise<void> => {
    if (!config || actionLock.current) return;
    if (formDirty) {
      setFeedback({ tone: "error", text: "请先保存配置，再手动同步" });
      return;
    }
    if (!config.status.configured) {
      setFeedback({ tone: "error", text: "GEO 监测系统尚未配置，无法手动同步" });
      return;
    }
    actionLock.current = true;
    setSyncing(true);
    setFeedback({ tone: "info", text: "正在同步 GEO 产品与患者问题数据，请稍候…" });
    try {
      const result = await geoAdminApi.sync();
      await reloadConfig();
      void loadGeoProducts();
      setFeedback({
        tone: result.ok ? "ok" : "error",
        text: result.ok
          ? `${result.message}${result.syncedAt ? `（${stamp(result.syncedAt)}）` : ""}`
          : `同步未完全成功：${result.message}`,
      });
      notify(result.ok ? "GEO 数据同步完成" : "GEO 数据同步存在失败项", result.ok ? "success" : "error");
      setDashboardTick((value) => value + 1);
    } catch (error) {
      const message = errorText(error);
      setFeedback({ tone: "error", text: `同步失败：${message}` });
      notify(message, "error");
    } finally {
      actionLock.current = false;
      setSyncing(false);
    }
  };

  const addMapping = (): void => {
    if (!newLocalId || !newGeoId) {
      setMappingError("请选择本应用产品和对应的 GEO 产品");
      return;
    }
    if (mappingDraft.some((item) => item.localProductId === newLocalId)) {
      setMappingError("该本应用产品已有 GEO 产品映射，请先移除原映射");
      return;
    }
    const local = localProducts.find((item) => item.id === newLocalId);
    const geo = geoProducts.find((item) => item.productId === newGeoId);
    setMappingDraft((current) => [
      ...current,
      {
        localProductId: newLocalId,
        localProductName: local?.name || newLocalId,
        geoProductId: newGeoId,
        geoProductName: geo?.productName || newGeoId,
      },
    ]);
    setNewLocalId("");
    setNewGeoId("");
    setMappingError("");
  };

  const removeMapping = (localProductId: string): void => {
    setMappingDraft((current) =>
      current.filter((item) => item.localProductId !== localProductId),
    );
  };

  const saveMappings = async (): Promise<void> => {
    if (!config || actionLock.current || !mappingDirty) return;
    actionLock.current = true;
    setSavingMappings(true);
    setMappingError("");
    try {
      const updated = await geoAdminApi.updateConfig({ productMappings: mappingDraft });
      setConfig(updated);
      setMappingDraft(updated.productMappings);
      setFeedback({ tone: "ok", text: "产品映射已保存，选择对应产品时将自动加载 GEO 患者问题。" });
      notify("GEO 产品映射已保存", "success");
    } catch (error) {
      const message = errorText(error);
      setMappingError(message);
      notify(message, "error");
    } finally {
      actionLock.current = false;
      setSavingMappings(false);
    }
  };

  if (loading) {
    return (
      <section className="panel geo-int-panel" aria-label="外部系统集成">
        <ContentSkeleton layout="document" count={2} />
      </section>
    );
  }

  if (loadError || !config) {
    return (
      <section className="panel geo-int-panel" aria-label="外部系统集成">
        <div className="geo-int-load-error" role="alert">
          <Icon name="alert" size={20} />
          <div>
            <strong>GEO 集成配置读取失败</strong>
            <p>{loadError || "请稍后重试"}</p>
          </div>
          <PanelButton icon="refresh" onClick={() => setLoadTick((value) => value + 1)}>
            重新加载
          </PanelButton>
        </div>
      </section>
    );
  }

  const status = config.status;
  const credentialText = config.credential.configured
    ? `已配置 ${config.credential.masked}`
    : "未配置";
  const databaseCredentialText = config.databaseCredential.configured
    ? config.databaseCredential.masked
    : "未配置";

  return (
    <section className="panel geo-int-panel" aria-label="外部系统集成">
      <div className="panel-head">
        <h2>外部系统集成</h2>
        <span>
          连接公司 GEO 监测系统，获取产品清单与患者关注问题。连接凭证仅从服务端环境变量读取，页面只展示脱敏状态；普通用户无权查看或修改。
        </span>
      </div>

      <div className={`geo-int-status-card state-${status.state}`}>
        <div className="geo-int-status-main">
          <span className={`geo-int-status-badge state-${status.state}`}>
            <Icon
              name={
                status.state === "connected"
                  ? "checkMark"
                  : status.state === "syncing"
                    ? "refresh"
                    : status.state === "error"
                      ? "alert"
                      : status.state === "expired"
                        ? "clock"
                        : "link"
              }
              size={16}
            />
            {status.label}
          </span>
          <div className="geo-int-status-copy">
            <strong>GEO 监测系统</strong>
            <p>{status.message}</p>
            <div className="geo-int-meta">
              <span>连接方式：{GEO_CONNECTION_MODE_LABELS[config.connectionMode]}</span>
              <span>
                服务地址：
                {config.connectionMode === "api"
                  ? config.baseUrl || "未填写"
                  : "只读数据库连接（环境变量）"}
              </span>
              <span>最近更新时间：{config.lastSyncedAt ? stamp(config.lastSyncedAt) : "尚未同步"}</span>
              <span>数据缓存有效期：{config.cacheTtlSeconds} 秒</span>
            </div>
          </div>
        </div>
        <div className="geo-int-status-actions">
          <PanelButton
            icon="refresh"
            onClick={() => {
              void testConnection();
            }}
            disabled={busy || formDirty}
            aria-busy={testing}
          >
            {testing ? "测试中…" : "测试连接"}
          </PanelButton>
          <PanelButton
            icon="download"
            onClick={() => {
              void syncNow();
            }}
            disabled={busy || formDirty || !status.configured}
            aria-busy={syncing}
          >
            {syncing ? "同步中…" : "手动同步"}
          </PanelButton>
        </div>
      </div>

      {feedback ? (
        <div
          className={`geo-int-feedback is-${feedback.tone}`}
          role={feedback.tone === "error" ? "alert" : "status"}
        >
          <Icon
            name={feedback.tone === "error" ? "alert" : feedback.tone === "ok" ? "checkMark" : "clock"}
            size={15}
          />
          <span>{feedback.text}</span>
        </div>
      ) : null}

      <div className="geo-int-grid">
        <section className="geo-int-card" aria-label="GEO 连接配置">
          <div className="geo-int-card-head">
            <h3>连接配置</h3>
            <span>保存后需点击「测试连接」验证；未配置完成时状态保持未配置</span>
          </div>
          <div className="geo-int-form">
            <label className="geo-int-field">
              <span>连接方式</span>
              <select
                value={form.connectionMode}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    connectionMode: event.target.value as GeoConnectionMode,
                  }))
                }
                disabled={busy}
              >
                {GEO_CONNECTION_MODES.map((mode: GeoConnectionMode) => (
                  <option key={mode} value={mode}>
                    {GEO_CONNECTION_MODE_LABELS[mode]}
                  </option>
                ))}
              </select>
            </label>

            {form.connectionMode === "api" ? (
              <>
                <label className="geo-int-field">
                  <span>服务地址</span>
                  <input
                    value={form.baseUrl}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, baseUrl: event.target.value }))
                    }
                    placeholder="https://geo.example.com/openapi"
                    maxLength={500}
                    disabled={busy}
                  />
                </label>
                <label className="geo-int-field">
                  <span>认证配置</span>
                  <select
                    value={form.authType}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        authType: event.target.value as GeoAuthType,
                      }))
                    }
                    disabled={busy}
                  >
                    {GEO_AUTH_TYPES.map((type: GeoAuthType) => (
                      <option key={type} value={type}>
                        {GEO_AUTH_TYPE_LABELS[type]}
                      </option>
                    ))}
                  </select>
                </label>
                {form.authType === "header" ? (
                  <label className="geo-int-field">
                    <span>自定义 Header 名称</span>
                    <input
                      value={form.authHeader}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, authHeader: event.target.value }))
                      }
                      placeholder="X-API-Key"
                      maxLength={64}
                      disabled={busy}
                    />
                  </label>
                ) : null}
                {form.authType !== "none" ? (
                  <label className="geo-int-field">
                    <span>Header 前缀（可选）</span>
                    <input
                      value={form.authScheme}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, authScheme: event.target.value }))
                      }
                      placeholder={form.authType === "bearer" ? "Bearer（固定）" : "例如 Token；留空直接发送密钥"}
                      maxLength={20}
                      disabled={busy || form.authType === "bearer"}
                    />
                  </label>
                ) : null}
                <div className="geo-int-credential">
                  <span>认证凭证（脱敏）</span>
                  <strong>{credentialText}</strong>
                  <small>
                    仅从服务端环境变量 <code>{config.credential.envVar}</code> 读取；前端不保存、不回显明文。
                  </small>
                </div>
              </>
            ) : (
              <div className="geo-int-credential">
                <span>只读数据库连接（脱敏）</span>
                <strong>{databaseCredentialText}</strong>
                <small>
                  由服务端环境变量 <code>{config.env.databaseUrl}</code> 管理，仅使用只读视图 geo_products / geo_questions，不允许写入。
                </small>
              </div>
            )}

            <label className="geo-int-field">
              <span>数据同步方式</span>
              <select
                value={form.syncMode}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    syncMode: event.target.value as GeoSyncMode,
                  }))
                }
                disabled={busy}
              >
                {GEO_SYNC_MODES.map((mode: GeoSyncMode) => (
                  <option key={mode} value={mode}>
                    {GEO_SYNC_MODE_LABELS[mode]}
                  </option>
                ))}
              </select>
            </label>
            <label className="geo-int-field">
              <span>数据缓存有效期（秒）</span>
              <input
                type="number"
                min={30}
                max={86400}
                value={form.cacheTtlSeconds}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    cacheTtlSeconds: event.target.value,
                  }))
                }
                disabled={busy}
              />
            </label>
          </div>
          <div className="geo-int-card-actions">
            <PanelButton
              kind="primary"
              onClick={() => {
                void saveConfig();
              }}
              disabled={busy || !formDirty}
              aria-busy={saving}
            >
              {saving ? "保存中…" : "保存配置"}
            </PanelButton>
            {formDirty ? <span className="geo-int-dirty">有未保存的配置修改</span> : null}
          </div>
        </section>

        <section className="geo-int-card" aria-label="GEO 当前连接状态">
          <div className="geo-int-card-head">
            <h3>当前连接状态</h3>
            <span>状态只反映真实测试与同步结果；未配置或尚未验证时不会显示连接成功</span>
          </div>
          <dl className="geo-int-kv">
            <div>
              <dt>当前连接状态</dt>
              <dd>
                <span className={`geo-int-status-badge state-${status.state}`}>
                  {status.label}
                </span>
              </dd>
            </div>
            <div>
              <dt>连接提供方</dt>
              <dd>{status.provider}</dd>
            </div>
            <div>
              <dt>最近测试时间</dt>
              <dd>{config.lastTestAt ? stamp(config.lastTestAt) : "尚未测试"}</dd>
            </div>
            <div>
              <dt>最近更新时间</dt>
              <dd>{config.lastSyncedAt ? stamp(config.lastSyncedAt) : "尚未同步"}</dd>
            </div>
            <div>
              <dt>最近异常</dt>
              <dd>{config.lastSyncError || "无"}</dd>
            </div>
            <div>
              <dt>缓存数据</dt>
              <dd>
                {config.cache.products} 个产品 · {config.cache.categories} 个分类 ·{" "}
                {config.cache.questions} 条患者问题
              </dd>
            </div>
            <div>
              <dt>缓存有效期</dt>
              <dd>{config.cacheTtlSeconds} 秒</dd>
            </div>
            <div>
              <dt>服务端环境变量</dt>
              <dd className="geo-int-env-vars">
                <code>{config.env.baseUrl}</code>
                <code>{config.env.apiKey}</code>
                <code>{config.env.databaseUrl}</code>
              </dd>
            </div>
          </dl>
        </section>
      </div>

      <GeoDashboardPanel refreshKey={dashboardTick} />

      <section className="geo-int-card" aria-label="产品映射管理">
        <div className="geo-int-card-head">
          <h3>产品映射管理</h3>
          <span>把本应用产品映射到 GEO 产品；映射后选择该产品会自动加载对应的 GEO 患者问题</span>
        </div>
        {geoProductsError ? (
          <div className="geo-int-feedback is-error" role="alert">
            <Icon name="alert" size={15} />
            <span>
              GEO 产品清单读取失败：{geoProductsError}。请先完成连接配置并测试连接或手动同步后重试。
            </span>
          </div>
        ) : null}
        {mappingDraft.length ? (
          <ul className="geo-int-mapping-list">
            {mappingDraft.map((item) => (
              <li key={item.localProductId}>
                <div className="geo-int-mapping-side">
                  <small>本应用产品</small>
                  <strong>{item.localProductName || item.localProductId}</strong>
                  <span>{item.localProductId}</span>
                </div>
                <Icon name="chevron" size={16} />
                <div className="geo-int-mapping-side">
                  <small>GEO 产品</small>
                  <strong>{item.geoProductName || item.geoProductId}</strong>
                  <span>{item.geoProductId}</span>
                </div>
                <button
                  type="button"
                  className="geo-int-icon-btn"
                  onClick={() => removeMapping(item.localProductId)}
                  disabled={busy}
                  aria-label={`移除产品映射：${item.localProductName || item.localProductId}`}
                >
                  <Icon name="close" size={14} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="geo-int-empty">
            尚未配置产品映射。选择本应用产品与对应的 GEO 产品后添加映射。
          </p>
        )}
        <div className="geo-int-mapping-add">
          <label className="geo-int-field">
            <span>本应用产品</span>
            <select
              value={newLocalId}
              onChange={(event) => setNewLocalId(event.target.value)}
              disabled={busy}
            >
              <option value="">请选择本应用产品</option>
              {localProducts.map((product: PreparationProduct) => (
                <option key={product.id} value={product.id}>
                  {productLabel(product)}
                </option>
              ))}
            </select>
          </label>
          <label className="geo-int-field">
            <span>GEO 产品</span>
            <select
              value={newGeoId}
              onChange={(event) => setNewGeoId(event.target.value)}
              disabled={busy || !geoProducts.length}
            >
              <option value="">
                {geoProducts.length ? "请选择 GEO 产品" : "暂无可用 GEO 产品"}
              </option>
              {geoProducts.map((product: GeoProduct) => (
                <option key={product.productId} value={product.productId}>
                  {geoProductLabel(product)}
                </option>
              ))}
            </select>
          </label>
          <PanelButton
            icon="plus"
            onClick={addMapping}
            disabled={busy || !newLocalId || !newGeoId}
          >
            添加映射
          </PanelButton>
        </div>
        {mappingError ? (
          <p className="geo-int-error-text" role="alert">
            {mappingError}
          </p>
        ) : null}
        <div className="geo-int-card-actions">
          <PanelButton
            kind="primary"
            onClick={() => {
              void saveMappings();
            }}
            disabled={busy || !mappingDirty}
            aria-busy={savingMappings}
          >
            {savingMappings ? "保存中…" : "保存产品映射"}
          </PanelButton>
          {mappingDirty ? <span className="geo-int-dirty">有未保存的产品映射</span> : null}
        </div>
      </section>
    </section>
  );
}
