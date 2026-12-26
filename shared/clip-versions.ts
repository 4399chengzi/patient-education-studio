export const CLIP_VERSION_KINDS = ['image', 'video'] as const;
export type ClipVersionKind = (typeof CLIP_VERSION_KINDS)[number];

export const CLIP_VERSION_KIND_LABELS: Record<ClipVersionKind, string> = {
  image: '参考图片版本',
  video: '视频片段版本',
};

export const CLIP_VERSION_SOURCE_LABELS: Record<string, string> = {
  initial: '首次生成',
  regenerate: '重新生成',
  legacy: '历史版本',
  manual: '手动保存',
};

export type ClipVersionSource = 'initial' | 'regenerate' | 'legacy' | 'manual';

export interface ClipMediaVersion {
  id: string;
  kind: ClipVersionKind;
  /** 同一分镜同一媒体类型内从 v1 递增 */
  version: number;
  url: string;
  /** 该版本生成时实际使用的图片或视频提示词 */
  prompt: string;
  createdAt: string;
  isActive: boolean;
  source?: ClipVersionSource;
  /** 视频版本对应的参考图（用于缩略图占位） */
  poster?: string;
  duration?: number;
}

export interface ClipVersionHost {
  id?: string;
  title?: string;
  visual?: string;
  prompt?: string;
  imagePrompt?: string;
  videoPrompt?: string;
  image?: string | null;
  video?: string | null;
  imageVersions?: ClipMediaVersion[];
  videoVersions?: ClipMediaVersion[];
}

export interface ClipVersionNormalizeOptions {
  createdAt?: string;
  legacyPrompt?: string;
}

const versionsKeyOf = (kind: ClipVersionKind): 'imageVersions' | 'videoVersions' =>
  kind === 'image' ? 'imageVersions' : 'videoVersions';

const isKind = (value: unknown): value is ClipVersionKind =>
  value === 'image' || value === 'video';

const asSource = (value: unknown): ClipVersionSource | undefined => {
  if (
    value === 'initial' ||
    value === 'regenerate' ||
    value === 'legacy' ||
    value === 'manual'
  ) {
    return value;
  }
  return undefined;
};

export function basePromptOfClip(clip: ClipVersionHost, kind: ClipVersionKind): string {
  const base =
    kind === 'image'
      ? clip.imagePrompt || clip.prompt || clip.visual || clip.title
      : clip.videoPrompt || clip.prompt || clip.visual || clip.title;
  return String(base || '').trim();
}

/** 读取分镜的媒体版本；历史项目没有版本数组时按当前媒体兜底合成 v1，不修改入参。 */
export function clipVersionsOf(
  clip: ClipVersionHost | null | undefined,
  kind: ClipVersionKind,
  options: ClipVersionNormalizeOptions = {},
): ClipMediaVersion[] {
  if (!clip) return [];
  const raw = clip[versionsKeyOf(kind)];
  const stored: ClipMediaVersion[] = Array.isArray(raw)
    ? raw
        .filter((item): item is ClipMediaVersion => Boolean(item && typeof item.url === 'string' && item.url))
        .map((item, index) => {
          const version = Number(item.version);
          return {
            id:
              typeof item.id === 'string' && item.id
                ? item.id
                : `legacy:${kind}:${clip.id || 'clip'}:${index + 1}`,
            kind: isKind(item.kind) ? item.kind : kind,
            version: Number.isFinite(version) && version > 0 ? Math.round(version) : index + 1,
            url: item.url,
            prompt:
              typeof item.prompt === 'string'
                ? item.prompt
                : options.legacyPrompt ?? basePromptOfClip(clip, kind),
            createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
            isActive: false,
            ...(asSource(item.source) ? { source: asSource(item.source) } : {}),
            ...(typeof item.poster === 'string' && item.poster ? { poster: item.poster } : {}),
            ...(typeof item.duration === 'number' && Number.isFinite(item.duration)
              ? { duration: item.duration }
              : {}),
          };
        })
        .sort((a, b) => a.version - b.version)
    : [];

  const activeUrl = kind === 'image' ? clip.image || '' : clip.video || '';
  if (activeUrl && !stored.some((item) => item.url === activeUrl)) {
    const nextVersion = stored.reduce((max, item) => Math.max(max, item.version), 0) + 1;
    stored.push({
      id: `legacy:${kind}:${clip.id || 'clip'}:base`,
      kind,
      version: nextVersion,
      url: activeUrl,
      prompt: options.legacyPrompt ?? basePromptOfClip(clip, kind),
      createdAt: options.createdAt || '',
      isActive: true,
      source: 'legacy',
    });
  }

  let activeMarked = false;
  return stored.map((item) => {
    const active = Boolean(activeUrl && item.url === activeUrl && !activeMarked);
    if (active) activeMarked = true;
    return { ...item, isActive: active };
  });
}

function setClipVersions(
  clip: ClipVersionHost,
  kind: ClipVersionKind,
  versions: ClipMediaVersion[],
): void {
  clip[versionsKeyOf(kind)] = versions;
}

export function clipActiveVersion(
  clip: ClipVersionHost | null | undefined,
  kind: ClipVersionKind,
  options: ClipVersionNormalizeOptions = {},
): ClipMediaVersion | null {
  const versions = clipVersionsOf(clip, kind, options);
  if (!versions.length) return null;
  return versions.find((item) => item.isActive) ?? versions[versions.length - 1];
}

export interface ClipVersionAppendInput {
  url: string;
  prompt: string;
  createdAt: string;
  id?: string;
  source?: ClipVersionSource;
  poster?: string;
  duration?: number;
}

/** 追加新版本并设为采用版本，之前的所有版本原样保留并取消 isActive。 */
export function appendClipVersion(
  clip: ClipVersionHost,
  kind: ClipVersionKind,
  input: ClipVersionAppendInput,
): ClipMediaVersion {
  const existing = clipVersionsOf(clip, kind).map((item) => ({ ...item, isActive: false }));
  const nextVersion = existing.reduce((max, item) => Math.max(max, item.version), 0) + 1;
  const record: ClipMediaVersion = {
    id:
      input.id ||
      `${kind}-v${nextVersion}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    kind,
    version: nextVersion,
    url: input.url,
    prompt: input.prompt,
    createdAt: input.createdAt,
    isActive: true,
    source: input.source || 'regenerate',
    ...(input.poster ? { poster: input.poster } : {}),
    ...(typeof input.duration === 'number' ? { duration: input.duration } : {}),
  };
  setClipVersions(clip, kind, [...existing, record]);
  if (kind === 'image') clip.image = input.url;
  else clip.video = input.url;
  return record;
}

/** 取消某类媒体的采用指针但保留全部历史版本（用于换图时归档旧视频）。 */
export function deactivateClipVersions(
  clip: ClipVersionHost,
  kind: ClipVersionKind,
  options: ClipVersionNormalizeOptions = {},
): ClipMediaVersion[] {
  const versions = clipVersionsOf(clip, kind, options);
  if (!versions.length) return [];
  const next = versions.map((item) => ({ ...item, isActive: false }));
  setClipVersions(clip, kind, next);
  return next;
}

export interface ClipVersionActivation {
  version: ClipMediaVersion;
  changed: boolean;
}

/** 切换活跃版本指针，保留全部历史；同步修改分镜的 image/video 字段。 */
export function activateClipVersionInClip(
  clip: ClipVersionHost,
  kind: ClipVersionKind,
  versionId: string,
  options: ClipVersionNormalizeOptions = {},
): ClipVersionActivation | null {
  const versions = clipVersionsOf(clip, kind, options);
  const target = versions.find((item) => item.id === versionId);
  if (!target) return null;
  const activeUrl = kind === 'image' ? clip.image || '' : clip.video || '';
  const wasActive =
    activeUrl === target.url && versions.some((item) => item.isActive && item.id === versionId);
  const next = versions.map((item) => ({ ...item, isActive: item.id === versionId }));
  setClipVersions(clip, kind, next);
  if (kind === 'image') clip.image = target.url;
  else clip.video = target.url;
  return {
    version: { ...target, isActive: true },
    changed: !wasActive,
  };
}

export interface PromptDiffPart {
  type: 'equal' | 'removed' | 'added';
  text: string;
}

const tokenizePrompt = (text: string): string[] =>
  text.match(/[A-Za-z0-9_]+|\s+|[\s\S]/g) ?? [];

const pushPart = (parts: PromptDiffPart[], type: PromptDiffPart['type'], text: string): void => {
  if (!text) return;
  const last = parts[parts.length - 1];
  if (last && last.type === type) last.text += text;
  else parts.push({ type, text });
};

/** 提示词字符级 Diff：返回等长/删除/新增片段，供折叠区高亮显示。 */
export function diffPromptText(before: string, after: string): PromptDiffPart[] {
  if (before === after) return before ? [{ type: 'equal', text: before }] : [];
  const a = tokenizePrompt(before);
  const b = tokenizePrompt(after);
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const parts: PromptDiffPart[] = [];
  if (prefix > 0) pushPart(parts, 'equal', a.slice(0, prefix).join(''));
  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const n = midA.length;
  const m = midB.length;
  if (n * m > 600000) {
    pushPart(parts, 'removed', midA.join(''));
    pushPart(parts, 'added', midB.join(''));
  } else if (n === 0) {
    pushPart(parts, 'added', midB.join(''));
  } else if (m === 0) {
    pushPart(parts, 'removed', midA.join(''));
  } else {
    const width = m + 1;
    const dp = new Int32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        dp[i * width + j] =
          midA[i] === midB[j]
            ? dp[(i + 1) * width + j + 1] + 1
            : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        pushPart(parts, 'equal', midA[i]);
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
        pushPart(parts, 'removed', midA[i]);
        i += 1;
      } else {
        pushPart(parts, 'added', midB[j]);
        j += 1;
      }
    }
    if (i < n) pushPart(parts, 'removed', midA.slice(i).join(''));
    if (j < m) pushPart(parts, 'added', midB.slice(j).join(''));
  }
  if (suffix > 0) pushPart(parts, 'equal', a.slice(a.length - suffix).join(''));
  return parts.length ? parts : [{ type: 'equal', text: after }];
}

export function promptDiffHasChanges(parts: PromptDiffPart[]): boolean {
  return parts.some((part) => part.type !== 'equal');
}

export function formatClipVersionTime(value?: string | null): string {
  if (!value) return '早期版本';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '时间未记录';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}
