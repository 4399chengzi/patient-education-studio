import { useMemo } from "react";
import ReactECharts from "echarts-for-react";
import type { EChartsOption } from "echarts";
import { ensureUdTheme } from "@/lib/echarts-theme";
import type { AccessReportDay } from "@/types/workshop";

export interface AccessTrendChartProps {
  days: AccessReportDay[];
}

export default function AccessTrendChart({ days }: AccessTrendChartProps) {
  ensureUdTheme();
  const light =
    typeof document !== "undefined" && document.documentElement.dataset.theme === "light";

  const option = useMemo<EChartsOption>(() => {
    const axisColor = light ? "#6B7280" : "#9CA3AF";
    const splitColor = light ? "#E5E7EB" : "#2F3033";
    const tooltipBg = light ? "#FFFFFF" : "#1F1F20";
    const tooltipText = light ? "#111827" : "#F5F5F6";
    const tooltipBorder = light ? "#E5E7EB" : "#3F3F42";
    return {
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 12 },
      },
      legend: {
        bottom: 0,
        data: ["访问量", "活跃用户"],
        textStyle: { color: axisColor, fontSize: 12 },
        itemWidth: 14,
        itemHeight: 8,
      },
      grid: { left: 8, right: 12, top: 20, bottom: "22%", containLabel: true },
      xAxis: {
        type: "category",
        boundaryGap: true,
        data: days.map((day) => day.date.slice(5)),
        axisLabel: { color: axisColor, fontSize: 11 },
        axisLine: { lineStyle: { color: splitColor } },
        axisTick: { show: false },
      },
      yAxis: {
        type: "value",
        minInterval: 1,
        axisLabel: { color: axisColor, fontSize: 11 },
        splitLine: { lineStyle: { color: splitColor, type: "dashed" } },
      },
      series: [
        {
          name: "访问量",
          type: "bar",
          barMaxWidth: 18,
          itemStyle: { color: "#3B82F6", borderRadius: [4, 4, 0, 0] },
          data: days.map((day) => day.pageViews),
        },
        {
          name: "活跃用户",
          type: "line",
          smooth: true,
          symbol: "circle",
          symbolSize: 6,
          lineStyle: { width: 2, color: "#10B981" },
          itemStyle: { color: "#10B981" },
          data: days.map((day) => day.activeUsers),
        },
      ],
    };
  }, [days, light]);

  return (
    <ReactECharts
      option={option}
      theme="ud"
      notMerge
      lazyUpdate
      className="adm-report-chart-canvas"
      style={{ height: 300, width: "100%" }}
    />
  );
}
