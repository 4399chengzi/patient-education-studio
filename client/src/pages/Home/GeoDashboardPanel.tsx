import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  GeoDashboardOverview,
  GeoDashboardProductMetrics,
} from "@shared/geo";
import { Icon } from "@/icons";
import { ContentSkeleton } from "@/motion";
import { geoAdminApi } from "@/geo/api";
import { PanelButton, errorText } from "./panel-ui";

interface GeoDashboardPanelProps {
  refreshKey: number;
}

const PLATFORM_LABELS: Record<string, string> = {
  deepseek: "DeepSeek",
  doubao: "豆包",
  qwen: "通义千问",
  yuanbao: "腾讯元宝",
};

const platformName = (platform: string): string => PLATFORM_LABELS[platform] || platform;

const percent = (value: number | null | undefined): string =>
  typeof value === "number" && Number.isFinite(value)
    ? `${(value * 100).toFixed(1)}%`
    : "—";

const numberText = (value: number): string =>
  new Intl.NumberFormat("zh-CN").format(Math.round(value));

const metricCards = (
  metric: GeoDashboardProductMetrics,
): Array<{ label: string; value: string; sub: string }> => [
  {
    label: "提及率",
    value: percent(metric.mentionRate),
    sub: `${numberText(metric.mentionCount)} / ${numberText(metric.validCount)}`,
  },
  {
    label: "问题覆盖率",
    value: percent(metric.coverageRate),
    sub: `${metric.coveredCount} / ${metric.totalCount} 个问题`,
  },
  {
    label: "明确推荐率",
    value: percent(metric.recommendRate),
    sub: `${numberText(metric.recommendedCount)} / ${numberText(metric.recommendedValidCount)}`,
  },
  {
    label: "平均排名",
    value: metric.avgRank === null ? "—" : metric.avgRank.toFixed(1),
    sub: "上榜回答平均",
  },
  {
    label: "Top3 占比",
    value: percent(metric.top3Rate),
    sub: "进入前三名的比例",
  },
  {
    label: "首位占比",
    value: percent(metric.firstRankRate),
    sub: "排名第一的比例",
  },
  {
    label: "推荐胜率",
    value: percent(metric.winRate),
    sub: "同题竞争胜出比例",
  },
  {
    label: "声量份额",
    value: percent(metric.shareRate),
    sub: `提及 ${numberText(metric.shareCount)}`,
  },
  {
    label: "负面态度率",
    value: percent(metric.negativeRate),
    sub: `负面 ${metric.attitudeNegative} / 可评估 ${metric.attitudeEvaluable}`,
  },
];

export function GeoDashboardPanel({ refreshKey }: GeoDashboardPanelProps) {
  const [dashboard, setDashboard] = useState<GeoDashboardOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const selectedRef = useRef("");
  const requestSeq = useRef(0);

  const load = useCallback(async (category?: string): Promise<void> => {
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    setLoading(true);
    setError("");
    try {
      const result = await geoAdminApi.dashboard(
        category ? { category } : undefined,
      );
      if (requestSeq.current !== seq) return;
      setDashboard(result);
      if (result.selectedCategory) {
        selectedRef.current = result.selectedCategory;
        setSelectedCategory(result.selectedCategory);
      }
      if (result.configured && !result.connected && result.message) {
        setError(result.message);
      }
    } catch (err) {
      if (requestSeq.current !== seq) return;
      setDashboard(null);
      setError(errorText(err));
    } finally {
      if (requestSeq.current === seq) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(selectedRef.current || undefined);
  }, [load, refreshKey]);

  useEffect(
    () => () => {
      requestSeq.current += 1;
    },
    [],
  );

  const chooseCategory = (category: string): void => {
    selectedRef.current = category;
    setSelectedCategory(category);
    void load(category);
  };

  const topHomeProducts = useMemo(() => {
    if (!dashboard?.home) return [];
    return [...dashboard.home.products]
      .sort((a, b) => b.mentionCount - a.mentionCount)
      .slice(0, 5);
  }, [dashboard]);

  const firstTrend = dashboard?.trends?.series[0];
  const latestTrendPoints = firstTrend ? firstTrend.points.slice(-7) : [];

  return (
    <section className="geo-int-card geo-dash-card" aria-label="GEO 看板指标">
      <div className="geo-int-card-head">
        <h3>GEO 看板指标（只读）</h3>
        <span>
          来自 GEO 系统的产品与品牌资料、问题覆盖和看板指标；仅读取展示，不写回 GEO。
        </span>
      </div>

      {loading && !dashboard ? (
        <ContentSkeleton layout="document" count={1} />
      ) : error ? (
        <div className="geo-int-feedback is-error" role="alert">
          <Icon name="alert" size={15} />
          <span>GEO 看板读取失败：{error}</span>
          <PanelButton
            icon="refresh"
            onClick={() => {
              void load(selectedRef.current || undefined);
            }}
          >
            重试
          </PanelButton>
        </div>
      ) : !dashboard ? null : !dashboard.configured ? (
        <div className="geo-int-feedback is-info" role="status">
          <Icon name="link" size={15} />
          <span>
            配置并测试 GEO 连接后，这里会展示实时看板指标、问题覆盖与全产品监测数据。
          </span>
        </div>
      ) : !dashboard.connected ? (
        <div className="geo-int-feedback is-info" role="status">
          <Icon name="clock" size={15} />
          <span>{dashboard.message || "暂时无法获取 GEO 看板数据，请稍后重试。"}</span>
        </div>
      ) : (
        <>
          <div className="geo-dash-meta">
            {dashboard.window ? (
              <span>
                数据窗口：{dashboard.window.start || "—"} ~ {dashboard.window.end || "—"}
              </span>
            ) : null}
            <span>
              覆盖平台：
              {dashboard.platforms.length
                ? dashboard.platforms.map(platformName).join(" / ")
                : "—"}
            </span>
            <button
              type="button"
              className="geo-dash-refresh"
              onClick={() => {
                void load(selectedRef.current || undefined);
              }}
              disabled={loading}
              aria-busy={loading}
            >
              <Icon name="refresh" size={13} />
              {loading ? "刷新中…" : "刷新指标"}
            </button>
          </div>

          {dashboard.groups.length ? (
            <div className="geo-dash-tabs" role="tablist" aria-label="GEO 业务组">
              {dashboard.groups.map((group) => (
                <button
                  key={group.category}
                  type="button"
                  role="tab"
                  aria-selected={group.category === selectedCategory}
                  className={`geo-dash-tab ${
                    group.category === selectedCategory ? "is-active" : ""
                  }`}
                  onClick={() => chooseCategory(group.category)}
                  disabled={loading}
                >
                  {group.category}
                </button>
              ))}
            </div>
          ) : null}

          {dashboard.summary ? (
            <div className="geo-dash-summary">
              {dashboard.summary.metrics.map((metric: GeoDashboardProductMetrics) => (
                <div key={metric.productId} className="geo-dash-product">
                  <div className="geo-dash-product-head">
                    <strong>{metric.productName}</strong>
                    <span>
                      {metric.platforms.length
                        ? metric.platforms
                            .map((item) => `${platformName(item.platform)} ${percent(item.mentionRate)}`)
                            .join(" · ")
                        : "暂无平台数据"}
                    </span>
                  </div>
                  <div className="geo-dash-metrics">
                    {metricCards(metric).map((card) => (
                      <div key={`${metric.productId}-${card.label}`} className="geo-dash-metric">
                        <span>{card.label}</span>
                        <strong>{card.value}</strong>
                        <small>{card.sub}</small>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="geo-int-empty">当前业务组暂无可展示的看板指标。</p>
          )}

          {latestTrendPoints.length ? (
            <div className="geo-dash-block">
              <div className="geo-dash-block-head">
                <strong>近期提及率趋势</strong>
                <span>{firstTrend?.productName || ""} · 最近 {latestTrendPoints.length} 个数据点</span>
              </div>
              <div className="geo-dash-trend-list">
                {latestTrendPoints.map((point) => (
                  <span key={`${point.date}-${point.mentionCount}`} className="geo-dash-trend-item">
                    <small>{point.date.slice(5)}</small>
                    <strong>{percent(point.mentionRate)}</strong>
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {dashboard.summary?.opportunities.length ? (
            <div className="geo-dash-block">
              <div className="geo-dash-block-head">
                <strong>未覆盖机会</strong>
                <span>当前业务组前 {Math.min(5, dashboard.summary.opportunities.length)} 条</span>
              </div>
              <ul className="geo-dash-opportunities">
                {dashboard.summary.opportunities.slice(0, 5).map((item) => (
                  <li key={item.promptId}>
                    <strong>{item.promptText}</strong>
                    <span>
                      {item.platforms.map(platformName).join(" / ") || "暂无平台"}
                      {item.validAnswerCount
                        ? ` · 有效回答 ${item.validAnswerCount}`
                        : ""}
                      {item.competitorNames.length
                        ? ` · 竞品：${item.competitorNames.join("、")}`
                        : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {topHomeProducts.length ? (
            <div className="geo-dash-block">
              <div className="geo-dash-block-head">
                <strong>全产品监测概览</strong>
                <span>
                  {dashboard.home?.products.length || 0} 个产品 · 按提及数排序
                </span>
              </div>
              <div className="geo-dash-home-list">
                {topHomeProducts.map((product, index) => (
                  <div key={product.productId} className="geo-dash-home-row">
                    <span className="geo-dash-home-rank">{index + 1}</span>
                    <div className="geo-dash-home-main">
                      <strong>{product.productName}</strong>
                      <span>{product.category || "未分组"}</span>
                    </div>
                    <div className="geo-dash-home-side">
                      <strong>{percent(product.mentionRate)}</strong>
                      <span>
                        提及 {numberText(product.mentionCount)} · 推荐{" "}
                        {numberText(product.recommendedCount)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
