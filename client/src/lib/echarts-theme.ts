import * as echarts from "echarts";

let registered = false;

/** 注册项目统一的 ud 主题，供开发者管理访问趋势图使用。 */
export function ensureUdTheme(): void {
  if (registered) return;
  registered = true;
  echarts.registerTheme("ud", {
    color: ["#3B82F6", "#10B981", "#F59E0B", "#8B5CF6", "#EF4444"],
    backgroundColor: "transparent",
    textStyle: { fontFamily: "inherit" },
  });
}
