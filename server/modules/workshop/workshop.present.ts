import { WorkshopMediaService } from './workshop.media.service';

const MEDIA_PATTERN = /\/api\/media\/([a-f0-9-]{36})\/([a-zA-Z0-9_.-]+)/g;

/** 播放地址有效期：6 小时。项目详情不轮询，有效期过短时用户停留较久后点播放会一直转圈。 */
const MEDIA_URL_TTL_SECONDS = 6 * 60 * 60;

interface SignedEntry {
  url: string;
  expiresAt: number;
}

/**
 * 同一媒体在有效期内复用同一签名地址：项目详情每 3 秒轮询，地址一变 <video> 就会重新加载，
 * 分镜视频会反复请求、点了播放也播不起来。
 */
const signedCache = new Map<string, SignedEntry>();
const SIGNED_CACHE_LIMIT = 1000;
const SIGN_CONCURRENCY = 8;

async function signedUrlFor(
  media: WorkshopMediaService,
  projectId: string,
  name: string,
): Promise<string | null> {
  const key = `${projectId}/${name}`;
  const hit = signedCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.url;
  const record = await media.find(projectId, name);
  if (!record) return null;
  try {
    const url = await media.signedUrl(record, MEDIA_URL_TTL_SECONDS);
    if (signedCache.size >= SIGNED_CACHE_LIMIT) {
      const now = Date.now();
      for (const [cacheKey, entry] of signedCache) {
        if (entry.expiresAt <= now) signedCache.delete(cacheKey);
      }
      while (signedCache.size >= SIGNED_CACHE_LIMIT) {
        const oldest = signedCache.keys().next().value;
        if (oldest === undefined) break;
        signedCache.delete(oldest);
      }
    }
    signedCache.set(key, {
      url,
      expiresAt: Date.now() + (MEDIA_URL_TTL_SECONDS - 300) * 1000,
    });
    return url;
  } catch {
    return null;
  }
}

async function signKeys(
  media: WorkshopMediaService,
  keys: string[],
): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(SIGN_CONCURRENCY, keys.length) },
    async () => {
      while (cursor < keys.length) {
        const key = keys[cursor];
        cursor += 1;
        const splitAt = key.indexOf('/');
        const url = await signedUrlFor(
          media,
          key.slice(0, splitAt),
          key.slice(splitAt + 1),
        );
        if (url) urls.set(key, url);
      }
    },
  );
  await Promise.all(workers);
  return urls;
}

/**
 * 把项目 body 里的 /api/media/<projectId>/<name> 换成对象存储签名地址。
 * 浏览器 <img>/<video> 不带网关鉴权头，必须直连存储；成片下载仍由 /api/.../export 做审核校验。
 * 归档旁聊的消息引用的是来源项目下的媒体，relatedProjectIds 允许一并签名。
 */
function collectMediaKeys(
  value: unknown,
  allowed: ReadonlySet<string>,
  keys: Set<string>,
): void {
  if (typeof value === 'string') {
    if (!value.includes('/api/media/')) return;
    MEDIA_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = MEDIA_PATTERN.exec(value)) !== null) {
      if (allowed.has(match[1])) keys.add(`${match[1]}/${match[2]}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectMediaKeys(item, allowed, keys);
    return;
  }
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) collectMediaKeys(child, allowed, keys);
  }
}

function replaceMediaUrls(
  value: unknown,
  allowed: ReadonlySet<string>,
  urls: ReadonlyMap<string, string>,
): unknown {
  if (typeof value === 'string') {
    if (!value.includes('/api/media/')) return value;
    return value.replace(MEDIA_PATTERN, (whole, id: string, name: string) => {
      if (!allowed.has(id)) return whole;
      return urls.get(`${id}/${name}`) ?? whole;
    });
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const replaced = replaceMediaUrls(item, allowed, urls);
      if (replaced !== item) changed = true;
      return replaced;
    });
    return changed ? next : value;
  }
  if (value && typeof value === 'object') {
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      const replaced = replaceMediaUrls(child, allowed, urls);
      if (replaced !== child) changed = true;
      next[key] = replaced;
    }
    return changed ? next : value;
  }
  return value;
}

export async function presentMedia(
  media: WorkshopMediaService,
  projectId: string,
  value: unknown,
  relatedProjectIds: readonly string[] = [],
): Promise<unknown> {
  if (!value || typeof value !== 'object') return value;
  const allowed = new Set<string>([projectId, ...relatedProjectIds]);
  const keys = new Set<string>();
  collectMediaKeys(value, allowed, keys);
  if (!keys.size) return value;
  const urls = await signKeys(media, [...keys]);
  if (!urls.size) return value;
  return replaceMediaUrls(value, allowed, urls);
}

/** 资源库目录里的媒体地址同样换成签名地址。 */
export async function presentCatalog(
  media: WorkshopMediaService,
  value: {
    items?: { url?: string; poster?: string | null }[];
    collections?: { items?: { url?: string; poster?: string | null }[] }[];
  },
): Promise<unknown> {
  const keyOf = (url?: string | null): string | null => {
    if (!url) return null;
    const match = /\/api\/media\/([a-f0-9-]{36})\/([a-zA-Z0-9_.-]+)/.exec(url);
    return match ? `${match[1]}/${match[2]}` : null;
  };
  const entries: Array<{
    item: { url?: string; poster?: string | null };
    field: 'url' | 'poster';
    key: string | null;
  }> = [];
  const keys = new Set<string>();
  const collect = (item: { url?: string; poster?: string | null }): void => {
    for (const field of ['url', 'poster'] as const) {
      const key = keyOf(item[field]);
      if (key) keys.add(key);
      entries.push({ item, field, key });
    }
  };
  for (const item of value.items ?? []) collect(item);
  for (const collection of value.collections ?? []) {
    for (const item of collection.items ?? []) collect(item);
  }
  if (!keys.size) return value;
  const urls = await signKeys(media, [...keys]);
  for (const entry of entries) {
    if (!entry.key) continue;
    const signed = urls.get(entry.key);
    if (signed) entry.item[entry.field] = signed;
  }
  return value;
}
