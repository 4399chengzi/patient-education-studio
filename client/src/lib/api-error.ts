/**
 * 从接口错误中取出给用户看的文案（catch、toast.error、页面错误态统一用它）。
 *
 * 后端异常结构：{ error: { code, message, fieldErrors?: { 字段: ['错误'] } } }，顶层没有 message。
 * 读取顺序：error.response.data.error.message → 第一条 fieldErrors 文案 → 调用方兜底文案。
 * 不读 axios 的 error.message（它是 "Request failed with status code 400" 这类英文）。
 */
function friendlyMessage(raw: string): string {
  const message = raw.trim();
  if (!message) return message;
  if (/Unexpected end of form|Multipart:/iu.test(message)) {
    return "上传通道未完整接收文件，请重试（系统已切换为分片上传）";
  }
  if (/PayloadTooLarge|request entity too large|entity too large|body.*too large/iu.test(message)) {
    return "上传内容超过平台大小限制，请稍后重试";
  }
  if (/Unexpected token|JSON\.parse|invalid json/iu.test(message)) {
    return "上传请求格式异常，请重试";
  }
  if (/socket hang up|ECONNRESET|network error|timeout/iu.test(message)) {
    return "网络连接中断，请检查网络后重试";
  }
  return message;
}

interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
    fieldErrors?: Record<string, string[] | undefined>;
  };
}

export function getApiErrorMessage(
  error: unknown,
  fallback = '操作失败，请稍后重试',
): string {
  if (typeof error !== 'object' || error === null) return fallback;
  const body = (error as { response?: { data?: ApiErrorBody } }).response?.data;
  const detail = body?.error;

  if (typeof detail?.message === 'string' && detail.message.trim()) {
    return friendlyMessage(detail.message);
  }

  for (const messages of Object.values(detail?.fieldErrors ?? {})) {
    const first = Array.isArray(messages)
      ? messages.find((m) => typeof m === 'string' && m.trim())
      : undefined;
    if (first) return friendlyMessage(first);
  }

  return fallback;
}

/**
 * 从 fetch 响应体里取出可读错误文案。
 * 兼容三种形态：`{ error: { message } }`（平台异常）、`{ error: '文案' }`、`{ message: '文案' }`。
 */
export function readApiError(body: unknown, fallback = '操作未完成'): string {
  if (typeof body === 'string' && body.trim()) return body;
  if (typeof body !== 'object' || body === null) return fallback;
  const record = body as { error?: unknown; message?: unknown };
  const detail = record.error;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (typeof detail === 'object' && detail !== null) {
    const error = detail as { message?: unknown; fieldErrors?: Record<string, string[] | undefined> };
    if (typeof error.message === 'string' && error.message.trim()) return error.message;
    for (const messages of Object.values(error.fieldErrors ?? {})) {
      const first = Array.isArray(messages)
        ? messages.find((item) => typeof item === 'string' && item.trim())
        : undefined;
      if (first) return first;
    }
  }
  if (typeof record.message === 'string' && record.message.trim()) return record.message;
  return fallback;
}
