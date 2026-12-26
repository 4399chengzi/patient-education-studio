import { Component, lazy, Suspense } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { logger } from "@lark-apaas/client-toolkit/logger";
import { Icon } from "@/icons";
import type { AccessReport } from "@/types/workshop";
import { stamp } from "./panel-ui";

const AccessTrendChart = lazy(() => import("./AccessTrendChart"));

interface ChartBoundaryProps {
  children: ReactNode;
}

interface ChartBoundaryState {
  failed: boolean;
}

class ChartErrorBoundary extends Component<ChartBoundaryProps, ChartBoundaryState> {
  state: ChartBoundaryState = { failed: false };

  static getDerivedStateFromError(): ChartBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logger.warn("访问趋势图加载失败", error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <div className="adm-report-chart-fallback">
          趋势图暂时无法加载，下方每日明细仍可正常查看。
        </div>
      );
    }
    return this.props.children;
  }
}

export interface AccessReportPanelProps {
  report: AccessReport;
}

const formatNumber = (value: number): string => new Intl.NumberFormat("zh-CN").format(value);

const sharePercent = (part: number, total: number): number =>
  total > 0 ? Math.round((part / total) * 100) : 0;

const sourceLabel = (day: AccessReport["days"][number]): string => {
  if (day.source === "miaoda") return "妙搭报告";
  return day.isFinal ? "应用统计" : "实时统计";
};

export function AccessReportPanel({ report }: AccessReportPanelProps) {
  const { summary, days } = report;
  const chartDays = days.slice(-14);
  const detailDays = [...days].slice(-14).reverse();
  const deviceTotal = summary.rangeDesktopViews + summary.rangeMobileViews;
  const desktopPercent = sharePercent(summary.rangeDesktopViews, deviceTotal);
  const mobilePercent = deviceTotal > 0 ? 100 - desktopPercent : 0;
  const latestData = report.latestDataDate ?? "暂无";

  return (
    <section className="panel adm-report" aria-label="访问报告概览">
      <div className="adm-report-head">
        <div>
          <h2>访问报告概览</h2>
          <p>统计访问量、活跃用户与设备分布，数据按 Asia/Shanghai 自然日汇总。</p>
        </div>
        <div className="adm-report-meta">
          <span>每日 00:10 自动汇总</span>
          <span>{report.lastRollupAt ? `最近汇总 ${stamp(report.lastRollupAt)}` : "等待首次自动汇总"}</span>
        </div>
      </div>

      <div className="adm-report-kpis">
        <article className="adm-kpi">
          <span className="adm-kpi-icon blue"><Icon name="chart" size={18} /></span>
          <small>今日访问量 · PV</small>
          <strong>{formatNumber(summary.todayPageViews)}</strong>
          <em>日均 {formatNumber(summary.averageDailyPageViews)} 次</em>
        </article>
        <article className="adm-kpi">
          <span className="adm-kpi-icon green"><Icon name="users" size={18} /></span>
          <small>今日活跃用户 · UV</small>
          <strong>{formatNumber(summary.todayActiveUsers)}</strong>
          <em>日均 {formatNumber(summary.averageDailyActiveUsers)} 人</em>
        </article>
        <article className="adm-kpi">
          <span className="adm-kpi-icon amber"><Icon name="plus" size={18} /></span>
          <small>今日新增用户</small>
          <strong>{formatNumber(summary.todayNewUsers)}</strong>
          <em>近 30 天新增 {formatNumber(summary.rangeNewUsers)} 人</em>
        </article>
        <article className="adm-kpi">
          <span className="adm-kpi-icon purple"><Icon name="monitor" size={18} /></span>
          <small>近 30 天访问量</small>
          <strong>{formatNumber(summary.rangePageViews)}</strong>
          <em>累计账号 {formatNumber(summary.totalAccounts)} 个</em>
        </article>
      </div>

      <div className="adm-report-grid">
        <section className="adm-report-card adm-report-chart-card" aria-label="近 14 天访问趋势">
          <div className="adm-report-card-head">
            <h3>近 14 天访问趋势</h3>
            <span>访问量 PV / 活跃用户 UV</span>
          </div>
          <ChartErrorBoundary>
            <Suspense fallback={<div className="adm-report-chart-skeleton" aria-label="趋势图加载中" />}>
              <AccessTrendChart days={chartDays} />
            </Suspense>
          </ChartErrorBoundary>
        </section>

        <aside className="adm-report-card adm-report-side" aria-label="设备与最近访问">
          <div className="adm-report-card-head">
            <h3>设备分布</h3>
            <span>近 30 天</span>
          </div>
          <div className="adm-report-device">
            <div className="adm-report-device-track" role="img" aria-label={`桌面端 ${desktopPercent}%，移动端 ${mobilePercent}%`}>
              {deviceTotal > 0 ? (
                <>
                  <span className="desktop" style={{ width: `${desktopPercent}%` }} />
                  <span className="mobile" style={{ width: `${mobilePercent}%` }} />
                </>
              ) : null}
            </div>
            <div className="adm-report-device-legend">
              <span><i className="desktop" />桌面端 {desktopPercent}% · {formatNumber(summary.rangeDesktopViews)} 次</span>
              <span><i className="mobile" />移动端 {mobilePercent}% · {formatNumber(summary.rangeMobileViews)} 次</span>
            </div>
          </div>

          <div className="adm-report-card-head adm-report-visitors-head">
            <h3>最近访问账号</h3>
            <span>按最近访问时间</span>
          </div>
          {report.recentVisitors.length ? (
            <ul className="adm-report-visitors">
              {report.recentVisitors.map((visitor) => (
                <li key={visitor.userId}>
                  <span className="adm-report-avatar" aria-hidden="true">{visitor.name.slice(0, 1)}</span>
                  <div>
                    <strong>{visitor.name}</strong>
                    <small>{visitor.roleLabel} · {stamp(visitor.lastSeenAt)}</small>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted adm-report-empty">暂无访问记录。</p>
          )}
        </aside>
      </div>

      <section className="adm-report-card adm-report-table-card" aria-label="每日访问明细">
        <div className="adm-report-card-head">
          <h3>每日访问明细</h3>
          <span>最新数据日期：{latestData}</span>
        </div>
        <div className="adm-report-table-wrap">
          <table className="adm-report-table">
            <thead>
              <tr>
                <th>日期</th>
                <th>访问量</th>
                <th>活跃用户</th>
                <th>新增用户</th>
                <th>桌面端</th>
                <th>移动端</th>
                <th>来源</th>
              </tr>
            </thead>
            <tbody>
              {detailDays.map((day) => (
                <tr key={day.date} className={day.isToday ? "is-today" : ""}>
                  <td>
                    <strong>{day.date}</strong>
                    {day.isToday && <span className="adm-report-today">今天</span>}
                  </td>
                  <td>{day.hasData || day.isToday ? formatNumber(day.pageViews) : "—"}</td>
                  <td>{day.hasData || day.isToday ? formatNumber(day.activeUsers) : "—"}</td>
                  <td>{day.hasData || day.isToday ? formatNumber(day.newUsers) : "—"}</td>
                  <td>{day.hasData || day.isToday ? formatNumber(day.desktopViews) : "—"}</td>
                  <td>{day.hasData || day.isToday ? formatNumber(day.mobileViews) : "—"}</td>
                  <td>
                    <span className={`adm-report-source ${day.source}`}>{sourceLabel(day)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="adm-report-note">{report.dataNote}</p>
    </section>
  );
}
