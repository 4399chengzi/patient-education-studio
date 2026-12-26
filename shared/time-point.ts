/**
 * 审核视频时间点的解析与校验（前后端共用同一份语义）。
 *
 * 支持：单个时间点 `00:12`、单个时间段 `01:05-01:20`、多个时间点/时间段混合，
 * 兼容中文逗号/冒号/分号、空格与换行分隔，以及 `HH:MM:SS` 小时级格式。
 */

export interface TimePointItem {
  /** 归一化后的文本，如 00:12、01:05-01:20 */
  text: string;
  /** 时间点或时间段的开始秒数 */
  start: number;
  /** 时间段结束秒数；单个时间点为 null */
  end: number | null;
}

export type TimePointResult =
  | { ok: true; items: TimePointItem[]; values: string[] }
  | { ok: false; message: string };

/** 单次最多登记的时间点/时间段条数，与后端历史上限一致。 */
export const TIME_POINT_LIMIT = 20;

/** 末秒容差：成片时长通常带小数，避免把合法的最后一秒判成超长。 */
export const TIME_POINT_DURATION_TOLERANCE = 0.5;

export const TIME_POINT_FORMAT_MESSAGE = '时间格式错误，请使用 00:12 或 00:12-00:20。';
export const TIME_POINT_SECONDS_MESSAGE = '秒数必须在 00～59 之间。';
export const TIME_POINT_MINUTES_MESSAGE = '分钟必须在 00～59 之间。';
export const TIME_POINT_ORDER_MESSAGE = '结束时间必须晚于开始时间。';
export const TIME_POINT_EMPTY_PART_MESSAGE = '时间格式错误，时间段需要同时填写开始和结束时间。';
export const TIME_POINT_DURATION_UNKNOWN_MESSAGE = '无法确认当前成片时长，请重新加载成片信息后再填写时间点。';

const FULLWIDTH_REPLACEMENTS: Record<string, string> = {
  '：': ':',
  '，': ',',
  '、': ',',
  '；': ';',
  '　': ' ',
  '～': '-',
  '~': '-',
  '－': '-',
};

const CHINESE_PUNCTUATION = /[：，、；　～~－]/gu;
const SEPARATORS = /[,;\s]+/u;

/** 统一中英文标点与首尾/分隔空格，返回可直接展示与拆分的文本。 */
export function normalizeTimePointInput(raw: string): string {
  return String(raw ?? '')
    .replace(CHINESE_PUNCTUATION, (char: string) => FULLWIDTH_REPLACEMENTS[char] ?? char)
    .replace(/\s*([-:])\s*/gu, '$1')
    .trim();
}

/** 秒数 → 展示文本：不足 1 小时用 MM:SS，超过用 HH:MM:SS。 */
export function formatTimestamp(seconds: number): string {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return '00:00';
  const total = Math.round(value);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(rest).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** 单个时间点文本 → 秒数；`MM:SS` 的分钟可累计，`HH:MM:SS` 的分与秒都必须 0～59。 */
export function parseTimestamp(text: string): { ok: true; seconds: number } | { ok: false; message: string } {
  const match = /^(\d{1,4}):(\d{1,2})(?::(\d{1,2}))?$/u.exec(text);
  if (!match) return { ok: false, message: TIME_POINT_FORMAT_MESSAGE };
  const first = Number(match[1]);
  const second = Number(match[2]);
  const third = match[3];
  if (third === undefined) {
    if (second > 59) return { ok: false, message: TIME_POINT_SECONDS_MESSAGE };
    return { ok: true, seconds: first * 60 + second };
  }
  if (second > 59) return { ok: false, message: TIME_POINT_MINUTES_MESSAGE };
  const seconds = Number(third);
  if (seconds > 59) return { ok: false, message: TIME_POINT_SECONDS_MESSAGE };
  return { ok: true, seconds: first * 3600 + second * 60 + seconds };
}

/** 一条「时间点或时间段」文本 → 结构化结果。 */
export function parseTimePointRange(
  text: string,
): { ok: true; item: TimePointItem } | { ok: false; message: string } {
  const parts = text.split('-');
  if (parts.length === 1) {
    const single = parseTimestamp(text);
    if (single.ok === false) return single;
    return { ok: true, item: { text, start: single.seconds, end: null } };
  }
  if (parts.length !== 2) return { ok: false, message: TIME_POINT_FORMAT_MESSAGE };
  const [startText, endText] = parts;
  if (!startText || !endText) return { ok: false, message: TIME_POINT_EMPTY_PART_MESSAGE };
  const start = parseTimestamp(startText);
  if (start.ok === false) return start;
  const end = parseTimestamp(endText);
  if (end.ok === false) return end;
  if (start.seconds >= end.seconds) return { ok: false, message: TIME_POINT_ORDER_MESSAGE };
  return { ok: true, item: { text, start: start.seconds, end: end.seconds } };
}

/**
 * 解析并校验时间点输入。
 * `durationSeconds` 为服务端可信的送审成片时长；无法确认时传 null，
 * 此时非空输入一律拒绝（不得把「未加载」当成 0 秒）。
 */
export function validateTimePoints(
  raw: string,
  durationSeconds: number | null | undefined,
): TimePointResult {
  const normalized = normalizeTimePointInput(raw);
  if (!normalized) return { ok: true, items: [], values: [] };
  const parts = normalized.split(SEPARATORS).filter((part: string) => Boolean(part));
  if (!parts.length) return { ok: true, items: [], values: [] };
  if (parts.length > TIME_POINT_LIMIT) {
    return { ok: false, message: `最多填写 ${TIME_POINT_LIMIT} 个时间点。` };
  }
  const items: TimePointItem[] = [];
  const values: string[] = [];
  for (const part of parts) {
    const parsed = parseTimePointRange(part);
    if (parsed.ok === false) return parsed;
    items.push(parsed.item);
    values.push(parsed.item.text);
  }
  const duration = Number(durationSeconds);
  if (!Number.isFinite(duration) || duration <= 0) {
    return { ok: false, message: TIME_POINT_DURATION_UNKNOWN_MESSAGE };
  }
  const limit = duration + TIME_POINT_DURATION_TOLERANCE;
  const overLimit = items.some((item: TimePointItem) =>
    (item.end === null ? item.start : item.end) > limit,
  );
  if (overLimit) {
    return {
      ok: false,
      message: `当前视频总时长为 ${formatTimestamp(duration)}，请输入有效时间范围。`,
    };
  }
  return { ok: true, items, values };
}
