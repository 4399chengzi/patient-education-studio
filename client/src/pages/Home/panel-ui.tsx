import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon } from "@/icons";
import { requestJson } from "@/lib/http";
import type { ReviewForm } from "@/types/workshop";

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export async function api<T>(
  url: string,
  method: HttpMethod = "GET",
  data?: unknown,
): Promise<T> {
  return requestJson<T>(url, { method, data });
}

export const errorText = (error: unknown): string =>
  error instanceof Error && error.message ? error.message : "操作未完成，请稍后重试";

/** 原始数字用户 ID（或空值）不能直接展示，统一回退为用户名/系统示例。 */
export const isRawNumericUserId = (value: string | null | undefined): boolean =>
  Boolean(value && /^\d+$/u.test(String(value).trim()));

export const personLabel = (name: string | null | undefined, fallback = "系统示例"): string => {
  const text = String(name ?? "").trim();
  if (!text || isRawNumericUserId(text)) return fallback;
  return text;
};

/** 读取请求错误上的 HTTP 状态码（后端回「已完成」等状态时用于刷新最新结果）。 */
export const statusOf = (error: unknown): number | undefined => {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  const value = error.status;
  return typeof value === "number" ? value : undefined;
};

/** 审核记录精确到秒的时间：同一天内多条记录靠它区分。 */
export const stampExact = (at?: string): string => {
  if (!at) return "—";
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
};

export const stamp = (at?: string): string => {
  if (!at) return "—";
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
};

/** 医学审核核对项：与服务端 setReview 的四项全勾规则保持一致。 */
export const REVIEW_CHECKS: Array<[string, string]> = [
  ["medical", "医学事实、适应症、剂量与禁忌符合依据"],
  ["wording", "药名、数字、字幕与口播表述准确"],
  ["audiovisual", "画面、声音、口型与字幕时序正常"],
  ["compliance", "无疗效承诺、误导表达或隐私风险"],
];

export const emptyReview = (): ReviewForm => ({
  decision: "approved",
  note: "",
  checks: Object.fromEntries(
    REVIEW_CHECKS.map(([key]): [string, boolean] => [key, false]),
  ),
  timePoints: [],
});

export const checksComplete = (checks?: Record<string, boolean>): boolean =>
  REVIEW_CHECKS.every(([key]) => Boolean(checks?.[key]));

export const DECISION_LABELS: Record<string, string> = {
  approved: "已通过",
  changes: "退回修改",
};

const PROJECT_STATUS_LABELS: Record<string, string> = {
  draft: "待策划",
  ready: "待制作",
  running: "制作中",
  paused: "已暂停",
  failed: "需要处理",
  review: "待审核",
  approved: "已通过",
  changes: "退回修改",
};

export const statusText = (status: string): string =>
  PROJECT_STATUS_LABELS[status] || status;

export interface StatusBadgeProps {
  status: string;
  text?: string;
}

export function StatusBadge({ status, text }: StatusBadgeProps) {
  return (
    <span className={`badge ${status}`}>
      <span />
      {text || statusText(status)}
    </span>
  );
}

export interface PanelButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: string;
  kind?: string;
}

export function PanelButton({ children, icon, kind = "", ...props }: PanelButtonProps) {
  return (
    <button type="button" className={`btn ${kind}`} {...props}>
      {icon ? <Icon name={icon} size={17} /> : null}
      <span>{children}</span>
    </button>
  );
}

export interface PanelEmptyProps {
  icon?: string;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  tone?: "normal" | "error";
}

export function PanelEmpty({ icon = "film", title, children, action, tone = "normal" }: PanelEmptyProps) {
  return (
    <div className={`rw-empty ${tone === "error" ? "is-error" : ""}`} role={tone === "error" ? "alert" : undefined}>
      <Icon name={icon} size={30} />
      <h2>{title}</h2>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}
