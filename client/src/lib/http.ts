import { axiosForBackend } from '@lark-apaas/client-toolkit/utils/getAxiosForBackend';
import { getApiErrorMessage } from './api-error';
import { withMediaBase } from './api-base';

export interface HttpOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  data?: unknown;
  signal?: AbortSignal;
  quietGatewayErrors?: boolean;
}

interface AxiosLikeError {
  name?: string;
  code?: string;
  response?: { status?: number; data?: unknown };
}

function normalizeError(
  error: unknown,
  fallback: string,
): Error & { status?: number; transient?: boolean } {
  const axiosError = error as AxiosLikeError;
  const status = axiosError?.response?.status;
  const aborted = axiosError?.name === 'CanceledError' || axiosError?.code === 'ERR_CANCELED';
  if (aborted) {
    const abortError = new Error('请求已取消');
    abortError.name = 'AbortError';
    return abortError;
  }
  if (status === 403) {
    const forbidden = new Error('没有权限执行该操作，请确认已登录且是本应用成员') as Error & {
      status?: number;
    };
    forbidden.status = 403;
    return forbidden;
  }
  // 调用点自造的面向用户错误（403 等）文案已经是中文，不能再被 axios 的英文 message 盖掉
  if (axiosError?.name === 'ForbiddenError') {
    const denied = new Error((error as Error).message || '没有权限执行该操作') as Error & {
      status?: number;
    };
    denied.name = 'ForbiddenError';
    denied.status = 403;
    return denied;
  }
  const wrapped = new Error(getApiErrorMessage(error, fallback)) as Error & {
    status?: number;
    transient?: boolean;
  };
  wrapped.status = status;
  // 没有拿到任何 HTTP 响应（断网、网关断连、超时）属于可重试的瞬时失败
  if (status === undefined) wrapped.transient = true;
  return wrapped;
}

/**
 * 网关 502/503/504 与网络中断通常发生在服务重启窗口，调用方可以静默重试；
 * 4xx 与业务异常（无 status）不在此列。
 */
export function isTransientError(error: unknown): boolean {
  const typed = error as { status?: number; transient?: boolean } | null;
  if (typeof typed?.status === 'number') return typed.status >= 500;
  return typed?.transient === true;
}

export async function requestJson<T>(
  url: string,
  options: HttpOptions = {},
  fallback = '操作未完成',
): Promise<T> {
  try {
    const response = await axiosForBackend({
      url,
      method: options.method ?? 'GET',
      data: options.data,
      signal: options.signal,
      ...(options.quietGatewayErrors
        ? {
            validateStatus: (status: number): boolean =>
              status < 400 || status === 502 || status === 503 || status === 504,
          }
        : {}),
    });
    if (response.status === 403) {
      const forbidden = new Error('没有权限执行该操作，请确认已登录且是本应用成员');
      forbidden.name = 'ForbiddenError';
      throw forbidden;
    }
    if (options.quietGatewayErrors && response.status >= 500) {
      throw {
        message: `Gateway ${response.status}`,
        response: { status: response.status, data: response.data },
      };
    }
    return withMediaBase(response.data as T);
  } catch (error) {
    throw normalizeError(error, fallback);
  }
}

export async function uploadFiles<T>(url: string, payload: FormData, fallback = '资料上传失败'): Promise<T> {
  try {
    const response = await axiosForBackend({ url, method: 'POST', data: payload });
    if (response.status === 403) {
      const forbidden = new Error('没有权限执行该操作，请确认已登录且是本应用成员') as Error & {
        name: string;
        status?: number;
      };
      forbidden.name = 'ForbiddenError';
      forbidden.status = 403;
      throw forbidden;
    }
    return response.data as T;
  } catch (error) {
    throw normalizeError(error, fallback);
  }
}

export async function downloadFile(url: string): Promise<{ blob: Blob; filename: string | null }> {
  try {
    const response = await axiosForBackend({ url, method: 'GET', responseType: 'blob' });
    if (response.status === 403) {
      const forbidden = new Error('没有权限下载该文件，请确认已登录且是本应用成员') as Error & {
        name: string;
        status?: number;
      };
      forbidden.name = 'ForbiddenError';
      forbidden.status = 403;
      throw forbidden;
    }
    const disposition = String(response.headers?.['content-disposition'] || '');
    const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    const plain = disposition.match(/filename="?([^";]+)"?/);
    let filename: string | null = plain ? plain[1] : null;
    if (encoded?.[1]) {
      try {
        filename = decodeURIComponent(encoded[1]);
      } catch {
        filename = encoded[1];
      }
    }
    return { blob: response.data as Blob, filename };
  } catch (error) {
    throw normalizeError(error, '文件下载失败，请稍后重试');
  }
}
