const BASE_PATH = (process.env.CLIENT_BASE_PATH || '/').replace(/\/+$/, '');

const isAbsolute = (path: string): boolean => /^(https?:|data:|blob:)/i.test(path);

export function apiUrl(path: string): string {
  if (isAbsolute(path)) return path;
  return `${BASE_PATH}${path.startsWith('/') ? path : `/${path}`}`;
}

export function mediaUrl(path?: string | null): string {
  if (!path) return '';
  if (isAbsolute(path)) return path;
  if (path.startsWith('/media/') || path.startsWith('/api/media/') || path.startsWith('/api/')) {
    return apiUrl(path);
  }
  return path;
}

function walk(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.startsWith('/media/') || value.startsWith('/api/media/')
      ? apiUrl(value)
      : value;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const next = walk(value[index]);
      if (next !== value[index]) value[index] = next;
    }
    return value;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      const next = walk(record[key]);
      if (next !== record[key]) record[key] = next;
    }
    return record;
  }
  return value;
}

export function withMediaBase<T>(value: T): T {
  if (!BASE_PATH) return value;
  return walk(value) as T;
}
