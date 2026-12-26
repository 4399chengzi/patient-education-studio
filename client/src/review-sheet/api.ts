import { axiosForBackend } from "@lark-apaas/client-toolkit/utils/getAxiosForBackend";
import { readApiError } from "@/lib/api-error";
import type { ReviewSheetExportOptions } from "@shared/review-sheet";

export interface ReviewSheetDownload {
  blob: Blob;
  filename: string;
}

interface ErrorShape {
  response?: { status?: number; data?: unknown };
}

function filenameFromDisposition(disposition: string): string | null {
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/iu);
  const plain = disposition.match(/filename="?([^";]+)"?/iu);
  let filename: string | null = plain ? plain[1] : null;
  if (encoded?.[1]) {
    try {
      filename = decodeURIComponent(encoded[1]);
    } catch {
      filename = encoded[1];
    }
  }
  return filename;
}

async function reviewSheetError(error: unknown): Promise<string> {
  const shaped = error as ErrorShape | null;
  const status = shaped?.response?.status;
  if (status === 403) return "没有权限导出该项目的审稿单";
  const data = shaped?.response?.data;
  if (data instanceof Blob) {
    try {
      const text = await data.text();
      const parsed: unknown = JSON.parse(text);
      const message = readApiError(parsed, "");
      if (message) return message;
    } catch {
      // 非 JSON 错误响应，继续走兜底文案
    }
  } else if (data && typeof data === "object") {
    const message = readApiError(data, "");
    if (message) return message;
  }
  return "审稿单生成失败，请稍后重试";
}

async function fetchReviewSheetBlob(projectId: string, options: ReviewSheetExportOptions) {
  try {
    return await axiosForBackend({
      url: `/api/projects/${encodeURIComponent(projectId)}/review-sheet`,
      method: "POST",
      data: options,
      responseType: "blob",
    });
  } catch (error) {
    throw new Error(await reviewSheetError(error));
  }
}

export async function exportReviewSheet(
  projectId: string,
  options: ReviewSheetExportOptions,
  fallbackFileName: string,
): Promise<ReviewSheetDownload> {
  const response = await fetchReviewSheetBlob(projectId, options);
  if (response.status === 403) {
    throw new Error("没有权限导出该项目的审稿单");
  }
  const disposition = String(response.headers?.["content-disposition"] || "");
  const filename = filenameFromDisposition(disposition) || fallbackFileName;
  return { blob: response.data as Blob, filename };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}
