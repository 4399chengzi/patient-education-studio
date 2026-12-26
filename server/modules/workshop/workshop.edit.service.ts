import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { WorkshopFfmpegService } from './workshop.ffmpeg.service';
import { WorkshopMediaService, mediaUrl } from './workshop.media.service';
import { WorkshopStore, WORKFLOW_ONLY_MESSAGE, invalidate, recordEvent } from './workshop.store';
import { isReviewBound } from '../../../shared/approved-version';
import {
  basePromptOfClip,
  deactivateClipVersions,
} from '../../../shared/clip-versions';
import type {
  Artifact,
  CaptionCue,
  CaptionStyle,
  Clip,
  ComposeSegment,
  ComposeState,
  EditGrade,
  EditItem,
  EditPlan,
  WorkshopProjectBody,
} from './workshop.types';

export interface ClipPatch {
  title?: unknown;
  visual?: unknown;
  prompt?: unknown;
  imagePrompt?: unknown;
  videoPrompt?: unknown;
  dialogue?: unknown;
  evidence?: unknown;
  duration?: unknown;
}

interface OrderedSegment {
  item: EditItem;
  clip: Clip;
  file: string;
}

interface FrameSize {
  width: number;
  height: number;
}

/** 合成过程中交给上层（workflow）的两个时机：取消检查与断点落库。 */
export interface ComposeHooks {
  /** 每个分片开始前调用，让暂停/取消能及时生效。 */
  checkpoint?: () => Promise<void>;
  /** 每渲完一个分片回调：上层负责写 composeState 并续租任务。 */
  onSegment?: (state: ComposeState) => Promise<void>;
}

const TRANSITIONS = ['cut', 'fade', 'fadeblack', 'wipeleft', 'wiperight'];
const ACTIVE_CLIP_STATES = ['generating', 'downloading', 'submitting', 'uncertain'];
// 低性能服务器（线上 0.5C）的渲染方式：逐段编码 + concat 直拼。
// 单个分片远小于平台函数超时，被回收也只丢这一段；主机进程被杀后靠 composeState 续渲。
const SEGMENT_TIMEOUT_MS = 240_000;
const CONCAT_TIMEOUT_MS = 180_000;
const FPS = 24;
const SAMPLE_RATE = 48000;
// 0.5C 只有一个可用核算力，x264 按探测到的核数开线程只会增加调度开销与内存。
const SEGMENT_THREADS = '1';
const MEDIA_URL = /^(?:\/api)?\/media\/([^/?#]+)\/([^/?#]+)$/u;

const nowIso = (): string => new Date().toISOString();

const round2 = (value: number): number => Number(value.toFixed(2));

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const objectLine = (item: unknown): string => {
  if (typeof item === 'string') return item;
  const row = asRecord(item);
  if (!row) return '';
  const who = row.speaker ?? row.role ?? row.name ?? row.character ?? '';
  const says = row.line ?? row.text ?? row.content ?? row.dialogue ?? row.claim ?? '';
  return [who, says]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join('：');
};

// 模型常把对白/依据返回成 [{speaker,line}, ...]，直接 String() 会写成
// "[object Object]" 并进入分镜，所以统一归一化成「说话人：内容」。
const normalizeDialogue = (value: unknown, limit = 4000): string => {
  const text = Array.isArray(value)
    ? value.map((item: unknown) => objectLine(item)).filter(Boolean).join('\n')
    : asRecord(value)
      ? objectLine(value)
      : String(value ?? '');
  return text.trim().slice(0, limit);
};

const MAX_CAPTION_CUES = 200;
const MAX_CAPTION_TEXT = 16;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/u;
const CAPTION_ALIGNS: readonly CaptionStyle['align'][] = ['left', 'center', 'right'];
const ASS_ALIGN: Record<CaptionStyle['align'], number> = { left: 1, center: 2, right: 3 };

type Aspect = EditPlan['aspect'];

// 默认字幕样式：白字 + 黑色描边，水平居中、距画面底部 14%（画面中下方）。
const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  fontSize: 54,
  color: '#FFFFFF',
  outlineColor: '#000000',
  outline: 4,
  shadow: 0,
  background: false,
  positionY: 8,
  align: 'center',
  bold: true,
};

const defaultCaptionStyle = (): CaptionStyle => ({ ...DEFAULT_CAPTION_STYLE });

const clampNumber = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const readNumber = (value: unknown, fallback: number): number => {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const readBoolean = (value: unknown, fallback: boolean): boolean => {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return fallback;
};

const readColor = (value: unknown, fallback: string): string => {
  const text = typeof value === 'string' ? value.trim() : '';
  return HEX_COLOR.test(text) ? text.toUpperCase() : fallback;
};

const readAspect = (value: unknown, fallback: Aspect): Aspect =>
  value === '9:16' || value === '16:9' ? value : fallback;

// 角色前缀（旁白：/ 角色名：）与标点不进字幕：字幕只显示说的话，且始终单行。
const SPEAKER_PREFIX = /^(?:旁白|画外音|解说|旁述|OS|VO|[\u4e00-\u9fa5]{2,4})\s*[：:]\s*/u;
const CAPTION_PUNCTUATION =
  /[\s，。！？、；：""''（）《》【】…—～·,.!?;:'"()[\]<>]/gu;

// 字幕文本统一成单行：多轮对白只取第一句，去角色前缀，按分句累加到不超过上限，
// 保证字幕是完整短句而不是硬截断的半句。
const captionText = (value: unknown): string => {
  const firstLine =
    normalizeDialogue(value)
      .split('\n')
      .map((line: string) => line.trim())
      .find(Boolean) || '';
  const spoken = firstLine.replace(SPEAKER_PREFIX, '').trim() || firstLine;
  const parts: string[] = spoken
    .split(/[，。！？；、,.!?;…—\s]+/u)
    .map((part: string) => part.replace(CAPTION_PUNCTUATION, ''))
    .filter(Boolean);
  let text = '';
  for (const part of parts) {
    if (!text) {
      text = part.slice(0, MAX_CAPTION_TEXT);
      continue;
    }
    if (text.length + part.length > MAX_CAPTION_TEXT) break;
    text += part;
  }
  return text;
};

// 旧数据里 captionStyle 可能是字符串（如 'patient-education'），一律安全回落默认样式。
const normalizeCaptionStyle = (input: unknown): CaptionStyle => {
  const row = asRecord(input);
  if (!row) return defaultCaptionStyle();
  const alignRaw = String(row.align ?? '');
  const align = (CAPTION_ALIGNS as readonly string[]).includes(alignRaw)
    ? (alignRaw as CaptionStyle['align'])
    : DEFAULT_CAPTION_STYLE.align;
  return {
    fontSize: round2(
      clampNumber(readNumber(row.fontSize, DEFAULT_CAPTION_STYLE.fontSize), 24, 96),
    ),
    color: readColor(row.color, DEFAULT_CAPTION_STYLE.color),
    outlineColor: readColor(row.outlineColor, DEFAULT_CAPTION_STYLE.outlineColor),
    outline: round2(
      clampNumber(readNumber(row.outline, DEFAULT_CAPTION_STYLE.outline), 0, 8),
    ),
    shadow: round2(
      clampNumber(readNumber(row.shadow, DEFAULT_CAPTION_STYLE.shadow), 0, 4),
    ),
    background: readBoolean(row.background, DEFAULT_CAPTION_STYLE.background),
    positionY: round2(
      clampNumber(readNumber(row.positionY, DEFAULT_CAPTION_STYLE.positionY), 0, 80),
    ),
    align,
    bold: readBoolean(row.bold, DEFAULT_CAPTION_STYLE.bold),
  };
};

const readGrade = (input: unknown): EditGrade | null => {
  const row = asRecord(input);
  if (!row) return null;
  return {
    brightness: round2(clampNumber(readNumber(row.brightness, 0), -1, 1)),
    contrast: round2(clampNumber(readNumber(row.contrast, 1), 0, 2)),
    saturation: round2(clampNumber(readNumber(row.saturation, 1), 0, 2)),
  };
};

const speedOf = (item: EditItem): number => (item.speed > 0 ? item.speed : 1);

// 变速之后该段在成片时间线上的实际长度。
const spanOf = (item: EditItem): number =>
  Math.max(0.2, (item.trimEnd - item.trimStart) / speedOf(item));

const gradeFilterOf = (grade: EditGrade | null): string | null => {
  if (!grade) return null;
  const neutral = grade.brightness === 0 && grade.contrast === 1 && grade.saturation === 1;
  if (neutral) return null;
  return (
    `eq=brightness=${grade.brightness}:` +
    `contrast=${grade.contrast}:saturation=${grade.saturation}`
  );
};

// 单段的视频滤镜链：trim → 变速（setpts）→ 调色（eq）→ 画幅适配。
const videoFiltersOf = (item: EditItem, size: FrameSize): string =>
  [
    `trim=start=${item.trimStart}:end=${item.trimEnd}`,
    'setpts=PTS-STARTPTS',
    speedOf(item) === 1 ? null : `setpts=PTS/${speedOf(item)}`,
    gradeFilterOf(item.grade),
    `scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease`,
    `pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2`,
    'setsar=1',
    `fps=${FPS}`,
  ]
    .filter((part: string | null): part is string => Boolean(part))
    .join(',');

// 每段在成片里的起点，与 captionTrack（含转场回退）用同一套 cursor 规则。
const segmentStarts = (items: EditItem[]): number[] => {
  const starts: number[] = [];
  let cursor = 0;
  items.forEach((item: EditItem, index: number) => {
    starts.push(cursor);
    const end = cursor + spanOf(item);
    const next = items[index + 1];
    cursor = Math.max(cursor, end - (next ? next.transitionDuration : 0));
  });
  return starts;
};

// 单段的音频滤镜链：变速用 atempo，静音直接按 0 音量；非静音追加响度均衡与首尾淡变。
const audioFiltersOf = (item: EditItem): string => {
  const speed: number = speedOf(item);
  const filters: Array<string | null> = [
    `atrim=start=${item.trimStart}:end=${item.trimEnd}`,
    'asetpts=PTS-STARTPTS',
    `aresample=${SAMPLE_RATE}`,
    speed === 1 ? null : `atempo=${speed}`,
    `volume=${item.muted ? 0 : item.volume}`,
  ];
  if (!item.muted) {
    const span: number = Math.max(0.5, spanOf(item));
    if (Number.isFinite(span) && span > 0) {
      const fadeOutStart: number = Math.max(0, Number((span - 0.2).toFixed(2)));
      filters.push(
        'dynaudnorm=f=150:g=15:p=0.9',
        'afade=t=in:st=0:d=0.15',
        `afade=t=out:st=${fadeOutStart}:d=0.2`,
      );
    }
  }
  return filters
    .filter((part: string | null): part is string => Boolean(part))
    .join(',');
};

// 默认字幕时序（与前端一致）：按 items 顺序累计，中间按下一段转场时长回退游标。
const defaultCaptionTrack = (clips: Clip[], items: EditItem[]): CaptionCue[] => {
  const cues: CaptionCue[] = [];
  let cursor = 0;
  items.forEach((item: EditItem, index: number) => {
    const start = cursor;
    const end = start + spanOf(item);
    const next = items[index + 1];
    cursor = Math.max(start, end - (next ? next.transitionDuration : 0));
    const clip = clips.find((entry: Clip) => entry.id === item.clipId);
    const text = captionText(clip?.dialogue);
    if (!text) return;
    cues.push({
      id: `cap-${item.id}`,
      clipId: item.clipId,
      start: round2(start),
      end: round2(end),
      text,
    });
  });
  return cues.slice(0, MAX_CAPTION_CUES);
};

// 手工字幕轨道逐条校验：片段必须存在、时间递增、文本非空且 id 唯一；不合法条目丢弃。
const normalizeCaptionTrack = (clips: Clip[], input: unknown): CaptionCue[] | null => {
  if (!Array.isArray(input)) return null;
  const rows: unknown[] = input;
  if (!rows.length) return null;
  const clipIds = new Set<string>(clips.map((clip: Clip) => clip.id));
  const seen = new Set<string>();
  const cues: CaptionCue[] = [];
  for (const row of rows) {
    if (cues.length >= MAX_CAPTION_CUES) break;
    const entry = asRecord(row);
    if (!entry) continue;
    const id = String(entry.id ?? '').trim().slice(0, 100);
    const clipId = String(entry.clipId ?? '');
    if (!id || seen.has(id) || !clipIds.has(clipId)) continue;
    const start = Number(entry.start);
    const end = Number(entry.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (start < 0 || end <= start) continue;
    const text = captionText(entry.text);
    if (!text) continue;
    seen.add(id);
    cues.push({ id, clipId, start: round2(start), end: round2(end), text });
  }
  if (!cues.length) return null;
  return cues.sort((left: CaptionCue, right: CaptionCue) => left.start - right.start);
};

const defaultEditPlan = (clips: Clip[], fallbackAspect: Aspect = '16:9'): EditPlan => {
  const items: EditItem[] = clips.map((clip: Clip, index: number) => ({
    id: `edit-${clip.id}`,
    clipId: clip.id,
    order: index,
    trimStart: 0,
    trimEnd: Number(clip.duration) || 10,
    volume: 1,
    transition: index === 0 ? 'cut' : 'fade',
    transitionDuration: index === 0 ? 0 : 0.35,
    speed: 1,
    grade: null,
    muted: false,
  }));
  return {
    version: 1,
    captions: true,
    captionStyle: defaultCaptionStyle(),
    captionTrack: defaultCaptionTrack(clips, items),
    aspect: fallbackAspect,
    items,
    updatedAt: nowIso(),
  };
};

const normalizeEditPlan = (
  clips: Clip[],
  input: unknown,
  fallbackAspect: Aspect = '16:9',
): EditPlan => {
  const source = asRecord(input);
  const rows: unknown[] = Array.isArray(source?.items) ? source.items : [];
  // 分割会让同一分镜出现多段，也允许把片段从时间线移除：只要求至少一段且都指向有效分镜。
  if (!rows.length) {
    throw new BadRequestException('剪辑时间线至少需要一个片段');
  }
  const seenIds = new Set<string>();
  const ranges = new Map<string, Array<[number, number]>>();
  const items: EditItem[] = rows.map((row: unknown, index: number) => {
    const item = asRecord(row);
    const clipId = String(item?.clipId ?? '');
    const clip = clips.find((entry: Clip) => entry.id === clipId);
    if (!clip) {
      throw new BadRequestException('剪辑时间线包含无效片段');
    }
    const id = String(item?.id || `edit-${clip.id}`).slice(0, 100);
    if (seenIds.has(id)) {
      throw new BadRequestException('剪辑时间线包含重复的片段标识');
    }
    seenIds.add(id);
    const duration = Number(clip.duration) || 10;
    const trimStart = Math.max(0, Math.min(duration - 0.2, Number(item?.trimStart) || 0));
    const trimEnd = Math.max(
      trimStart + 0.2,
      Math.min(duration, Number(item?.trimEnd) || duration),
    );
    const rawTransition = String(item?.transition ?? '');
    const transition = TRANSITIONS.includes(rawTransition) ? rawTransition : 'cut';
    const maxTransition = Math.min(1.5, (trimEnd - trimStart) / 2);
    // 同一分镜被分割成多段时，各段的入出点不允许重叠，否则成片会重复同一段画面。
    const used = ranges.get(clip.id) ?? [];
    if (used.some(([from, to]: [number, number]) => trimStart < to && trimEnd > from)) {
      throw new BadRequestException('同一分镜的片段时间范围重叠，请调整入出点');
    }
    used.push([trimStart, trimEnd]);
    ranges.set(clip.id, used);
    const first = index === 0;
    return {
      id,
      clipId: clip.id,
      order: index,
      trimStart: round2(trimStart),
      trimEnd: round2(trimEnd),
      volume: round2(Math.max(0, Math.min(2, Number(item?.volume) || 0))),
      transition: first ? 'cut' : transition,
      transitionDuration:
        first || transition === 'cut'
          ? 0
          : round2(
              Math.max(
                0.1,
                Math.min(maxTransition, Number(item?.transitionDuration) || 0.35),
              ),
            ),
      speed: round2(clampNumber(readNumber(item?.speed, 1), 0.5, 2)),
      grade: readGrade(item?.grade),
      muted: readBoolean(item?.muted, false),
    };
  });
  return {
    version: 1,
    captions: source?.captions !== false,
    captionStyle: normalizeCaptionStyle(source?.captionStyle),
    captionTrack:
      normalizeCaptionTrack(clips, source?.captionTrack) ?? defaultCaptionTrack(clips, items),
    captionOptimized: source?.captionOptimized === true,
    captionSource: source?.captionSource === 'asr' ? 'asr' : 'script',
    aspect: readAspect(source?.aspect, fallbackAspect),
    items,
    updatedAt: nowIso(),
  };
};

const stamp = (seconds: number): string => {
  const ms = Math.round(seconds * 1000);
  const pad = (value: number, width = 2): string => String(value).padStart(width, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(
    Math.floor(ms / 1000) % 60,
  )},${pad(ms % 1000, 3)}`;
};

// filtergraph 里的路径要转义：反斜杠统一成 /，引号和冒号必须转义，
// 否则临时目录不在工作目录下时 ffmpeg 会把盘符当成选项分隔符。
const escapeFilterPath = (file: string): string =>
  file.replaceAll('\\', '/').replaceAll("'", "\\'").replaceAll(':', '\\:');

// #RRGGBB → ASS 的 &HAABBGGRR（这里不透明，AA 固定 00）。
const toAssColor = (value: string): string => {
  const hex = HEX_COLOR.test(value) ? value.slice(1) : 'FFFFFF';
  return `&H00${hex.slice(4, 6)}${hex.slice(2, 4)}${hex.slice(0, 2)}`.toUpperCase();
};

// ASS 事件时间：h:mm:ss.cc（小时不补零，厘秒两位）。
const assTime = (seconds: number): string => {
  const total = Math.max(0, Math.round(Number(seconds) * 100));
  const pad = (value: number): string => String(value).padStart(2, '0');
  const hours = Math.floor(total / 360000);
  const minutes = Math.floor(total / 6000) % 60;
  const secs = Math.floor(total / 100) % 60;
  const centis = total % 100;
  return `${hours}:${pad(minutes)}:${pad(secs)}.${pad(centis)}`;
};

// 换行转 ASS 硬换行，并把花括号换成空格，避免字幕文本被当成标签注入。
const assText = (text: string): string =>
  text.replace(/\r?\n/gu, '\\N').replace(/[{}]/gu, ' ');

@Injectable()
export class WorkshopEditService {
  private readonly logger = new Logger(WorkshopEditService.name);

  constructor(
    private readonly store: WorkshopStore,
    private readonly media: WorkshopMediaService,
    private readonly ffmpeg: WorkshopFfmpegService,
  ) {}

  /** 字幕优化已移除 AI Agent，统一按本地规则整理对白。 */
  async optimizeCaptions(texts: string[]): Promise<{ texts: string[]; ai: boolean }> {
    const sources: string[] = texts.map((text: string) => captionText(text));
    return { texts: sources, ai: false };
  }

  /** 上传替换人物参考图：旧图保留在对象存储，内容版本失效并记录事件。 */
  async replaceCharacterImage(
    userId: string,
    projectId: string,
    file: { originalname?: string; mimetype?: string; size?: number; buffer?: Buffer },
  ): Promise<WorkshopProjectBody> {
    if (!file?.buffer?.length) throw new BadRequestException('请选择人物参考图');
    const mime = String(file.mimetype || '').toLowerCase();
    const allowed: Record<string, string> = {
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/jpg': '.jpg',
      'image/webp': '.webp',
    };
    const ext = allowed[mime];
    if (!ext) throw new BadRequestException('仅支持 PNG、JPG、WebP 格式的图片');
    if (Number(file.size || file.buffer.length) > 8 * 1024 * 1024) {
      throw new BadRequestException('人物参考图不能超过 8MB');
    }
    const name = `characters-custom-${globalThis.crypto.randomUUID()}${ext}`;
    await this.media.put(userId, projectId, name, file.buffer, mime === 'image/jpg' ? 'image/jpeg' : mime);
    const url = mediaUrl(projectId, name);
    try {
      const { body } = await this.store.update(userId, projectId, (current) => {
        if (current.chatMode !== 'side') throw new BadRequestException(WORKFLOW_ONLY_MESSAGE);
        if (current.status === 'running') {
          throw new BadRequestException('工作流正在生成中，请等待当前任务结束后再替换人物参考图');
        }
        invalidate(current);
        current.characterImage = url;
        current.status = 'ready';
        recordEvent(current, '已替换人物参考图', 'success');
        return null;
      });
      this.logger.log(`项目 ${projectId} 替换人物参考图`);
      return body;
    } catch (error) {
      await this.media.remove(projectId, name).catch(() => undefined);
      throw error;
    }
  }

  async saveStoryboard(
    userId: string,
    projectId: string,
    dto: { clipsJson?: unknown; clips?: unknown; characterPrompt?: unknown },
  ): Promise<{ clips: number }> {
    const { result } = await this.store.update(userId, projectId, (body) => {
      if (body.chatMode !== 'side') throw new BadRequestException(WORKFLOW_ONLY_MESSAGE);
      const rows = this.parseStoryboardRows(dto);
      if (!rows.length || rows.length > 40) {
        throw new BadRequestException('分镜必须包含 1—40 个片段');
      }
      const clips: Clip[] = rows.map((row, index) => {
        const raw = asRecord(row) ?? {};
        const duration = Number(raw.duration);
        if (!Number.isInteger(duration) || duration < 4 || duration > 15) {
          throw new BadRequestException(`第 ${index + 1} 段时长必须为 4—15 秒的整数`);
        }
        const dialogue = normalizeDialogue(raw.dialogue);
        const visual = String(raw.visual ?? '').trim();
        if (!dialogue || !visual) {
          throw new BadRequestException(`第 ${index + 1} 段需要画面描述和人物对白`);
        }
        const prompt = raw.imagePrompt || raw.prompt || raw.visual;
        return {
          id: globalThis.crypto.randomUUID(),
          title: String(raw.title || `第 ${index + 1} 段`).slice(0, 120),
          duration,
          visual: String(raw.visual).slice(0, 8000),
          prompt: String(prompt ?? '').slice(0, 12000),
          imagePrompt: String(prompt ?? '').slice(0, 12000),
          videoPrompt: String(raw.videoPrompt || prompt).slice(0, 12000),
          transitionIn: String(raw.transitionIn || '').slice(0, 1200),
          transitionOut: String(raw.transitionOut || '').slice(0, 1200),
          dialogue,
          evidence: normalizeDialogue(raw.evidence || '待核对资料来源', 6000),
          state: 'planned',
          image: null,
          video: null,
          taskId: null,
          error: null,
        };
      });

      invalidate(body);
      body.clips = clips;
      body.storyboardPlan = null;
      body.characterPrompt = String(dto.characterPrompt || '').slice(0, 8000);
      body.characterImage = null;
      body.phase = 'storyboard';
      if (body.status !== 'running') body.status = 'ready';
      const total = clips.reduce((sum: number, clip: Clip) => sum + clip.duration, 0);
      recordEvent(body, `已保存 ${clips.length} 个分镜，总时长 ${total} 秒`);
      this.logger.log(`项目 ${projectId} 保存分镜 ${clips.length} 段`);
      return { clips: clips.length };
    });
    return result;
  }

  async saveEditPlan(
    userId: string,
    projectId: string,
    plan: unknown,
  ): Promise<WorkshopProjectBody> {
    const { body } = await this.store.update(userId, projectId, (current) => {
      if (current.chatMode !== 'side') throw new BadRequestException(WORKFLOW_ONLY_MESSAGE);
      const clips = current.clips || [];
      if (!clips.length || clips.some((clip: Clip) => !clip.video || clip.state !== 'done')) {
        throw new BadRequestException('请先完成全部视频片段');
      }
      // 保存时不能覆盖已有画幅：输入没带 aspect 时沿用当前值。
      const fallbackAspect: Aspect =
        current.editPlan?.aspect === '9:16' ? '9:16' : '16:9';
      const next = normalizeEditPlan(clips, plan, fallbackAspect);
      const previous = current.editPlan;
      // 字幕轨道、样式与画幅都会改变成片，必须纳入「内容是否变化」的判断。
      const changed =
        JSON.stringify(previous?.items ?? []) !== JSON.stringify(next.items) ||
        JSON.stringify(previous?.captionTrack ?? []) !==
          JSON.stringify(next.captionTrack) ||
        JSON.stringify(normalizeCaptionStyle(previous?.captionStyle)) !==
          JSON.stringify(next.captionStyle) ||
        previous?.aspect !== next.aspect ||
        previous?.captions !== next.captions;
      if (changed) invalidate(current);
      current.editPlan = next;
      current.phase = 'compose';
      current.status = 'ready';
      recordEvent(
        current,
        `剪辑时间线已保存：${next.items.length} 段，字幕${next.captions ? '开启' : '关闭'}`,
      );
      this.logger.log(`项目 ${projectId} 保存剪辑时间线 ${next.items.length} 段`);
      return null;
    });
    return body;
  }

  async editClip(
    userId: string,
    projectId: string,
    clipId: string,
    patch: ClipPatch,
  ): Promise<WorkshopProjectBody> {
    const { body } = await this.store.update(userId, projectId, (current) => {
      if (current.chatMode !== 'side') throw new BadRequestException(WORKFLOW_ONLY_MESSAGE);
      const clip = (current.clips || []).find((row: Clip) => row.id === clipId);
      if (!clip) throw new NotFoundException('找不到分段');
      if (clip.taskId && ACTIVE_CLIP_STATES.includes(String(clip.state ?? ''))) {
        throw new BadRequestException('原任务结果尚未核实，请先恢复查询');
      }

      // 编辑前先把当前图片/视频归档为历史版本（isActive=false），再清空当前素材。
      const archivedAt = new Date().toISOString();
      deactivateClipVersions(clip, 'image', {
        createdAt: archivedAt,
        legacyPrompt: basePromptOfClip(clip, 'image'),
      });
      deactivateClipVersions(clip, 'video', {
        createdAt: archivedAt,
        legacyPrompt: basePromptOfClip(clip, 'video'),
      });

      if (typeof patch.title === 'string') clip.title = patch.title.slice(0, 12000);
      if (typeof patch.visual === 'string') clip.visual = patch.visual.slice(0, 12000);
      if (typeof patch.prompt === 'string') clip.prompt = patch.prompt.slice(0, 12000);
      if (typeof patch.imagePrompt === 'string') {
        clip.imagePrompt = patch.imagePrompt.slice(0, 12000);
      }
      if (typeof patch.videoPrompt === 'string') {
        clip.videoPrompt = patch.videoPrompt.slice(0, 12000);
      }
      if (typeof patch.dialogue === 'string') clip.dialogue = patch.dialogue.slice(0, 12000);
      if (typeof patch.evidence === 'string') clip.evidence = patch.evidence.slice(0, 12000);
      if (typeof patch.prompt === 'string' && typeof patch.imagePrompt !== 'string') {
        clip.imagePrompt = clip.prompt;
      }
      if (patch.duration !== undefined) {
        const duration = Number(patch.duration);
        if (!Number.isInteger(duration) || duration < 4 || duration > 15) {
          throw new BadRequestException('每段时长必须为 4—15 秒的整数');
        }
        clip.duration = duration;
      }

      // 文案或素材身份已变，旧成片与审核结论不再对应当前内容，必须作废。
      invalidate(current);
      clip.image = null;
      clip.video = null;
      clip.taskId = null;
      clip.state = 'planned';
      clip.error = null;
      current.status = 'ready';
      recordEvent(current, `${clip.title}已修改，需要重新生成该段`);
      this.logger.log(`项目 ${projectId} 修改分段 ${clipId}，旧审核已失效`);
      return null;
    });
    return body;
  }

  async compose(
    userId: string,
    projectId: string,
    onProgress?: (ratio: number) => void,
    level = 0,
    hooks: ComposeHooks = {},
  ): Promise<WorkshopProjectBody> {
    const report: (ratio: number) => void = onProgress ?? ((): void => undefined);
    let body = await this.store.get(userId, projectId);
    if (body.chatMode !== 'side') throw new BadRequestException(WORKFLOW_ONLY_MESSAGE);
    const clips: Clip[] = body.clips || [];
    if (!clips.length || clips.some((clip: Clip) => !clip.video || clip.state !== 'done')) {
      throw new BadRequestException('请先完成全部视频片段');
    }

    // 已获批/已送审的成片不能被重新合成覆盖：旧成片与审核记录归档保留，新成片进入新内容版本。
    const access = await this.store.access(projectId);
    if (isReviewBound(body, access?.submittedVersion ?? null)) {
      const { body: bumped } = await this.store.update(userId, projectId, (current) => {
        if (!isReviewBound(current, access?.submittedVersion ?? null)) return null;
        const keptVersion = current.artifact?.version ?? current.contentVersion ?? 1;
        invalidate(current);
        recordEvent(
          current,
          `成片 v${keptVersion} 的审核关系已保留，重新出片将生成新版本 v${current.contentVersion}，需重新提交医学审核`,
          'warning',
        );
      });
      body = bumped;
    }

    const version = body.contentVersion || 1;
    const aspectFallback: Aspect = body.ratio === '9:16' ? '9:16' : '16:9';
    // AI 自动剪辑：不再使用手工时间线，按分镜顺序整段拼接，且不烧字幕。
    const plan = normalizeEditPlan(
      clips,
      { ...defaultEditPlan(clips, aspectFallback), captions: false, captionTrack: [] },
      aspectFallback,
    );

    const ordered: OrderedSegment[] = [];
    for (const item of plan.items) {
      const clip = clips.find((row: Clip) => row.id === item.clipId);
      if (!clip) {
        throw new BadRequestException('剪辑时间线包含无效片段');
      }
      const file = this.mediaNameOf(clip.video);
      if (!file) {
        throw new BadRequestException('该分镜的视频地址无效，请重新生成这段视频后再合成');
      }
      ordered.push({ item, clip, file });
    }

    const size: FrameSize =
      plan.aspect === '9:16'
        ? { width: 1080, height: 1920 }
        : { width: 1920, height: 1080 };
    const cues: CaptionCue[] = plan.captions ? plan.captionTrack : [];
    const srt = cues
      .map(
        (cue: CaptionCue, index: number) =>
          `${index + 1}\n${stamp(cue.start)} --> ${stamp(cue.end)}\n${cue.text}\n`,
      )
      .join('\n');
    const filmName = `film-v${version}.mp4`;
    const subtitleName = `film-v${version}.srt`;

    const fingerprint = this.fingerprintOf(plan, size);
    const starts = segmentStarts(plan.items);
    const totalSeconds = Math.max(
      1,
      ordered.reduce(
        (sum: number, entry: OrderedSegment) => sum + spanOf(entry.item),
        0,
      ),
    );
    const profile = this.encodeProfile(totalSeconds, level);
    const font = cues.length ? await this.ffmpeg.chineseFontFamily() : '';

    // 断点续渲：只有内容版本与时间线指纹都没变，已渲分片才能复用。
    const previous = body.composeState ?? null;
    const reusable =
      previous && previous.version === version && previous.fingerprint === fingerprint
        ? previous.segments
        : [];
    if (previous && previous.segments.length && !reusable.length) {
      void this.dropComposeSegments(previous);
    }
    const state: ComposeState = {
      version,
      fingerprint,
      segments: reusable
        .filter((seg: ComposeSegment) => seg.index >= 0 && seg.index < ordered.length)
        .sort((a: ComposeSegment, b: ComposeSegment) => a.index - b.index)
        .map((seg: ComposeSegment) => ({ ...seg })),
      updatedAt: nowIso(),
    };
    const rendered = new Set<number>(state.segments.map((seg: ComposeSegment) => seg.index));
    if (rendered.size) {
      this.logger.log(
        `项目 ${projectId} 断点续渲：复用 ${rendered.size}/${ordered.length} 个已渲分段`,
      );
    }
    report(0.04 + (0.88 * rendered.size) / ordered.length);

    this.logger.log(
      `项目 ${projectId} 开始合成成片 v${version}（${ordered.length} 段，${profile.preset}/crf${profile.crf}）`,
    );

    const output = await this.ffmpeg.withTempDir(async (dir: string) => {
      // 已下载过的源片段按文件名缓存：分割产生的多段共用同一个源文件。
      const sources = new Map<string, Buffer>();
      for (const [index, entry] of ordered.entries()) {
        if (rendered.has(index)) continue;
        await hooks.checkpoint?.();
        const span = Math.max(1, spanOf(entry.item));
        let source = sources.get(entry.file);
        if (!source) {
          const record = await this.media.find(projectId, entry.file);
          if (!record) {
            throw new BadRequestException(
              `分段视频文件缺失（${entry.file}），请重新生成该段后再合成`,
            );
          }
          source = await this.media.buffer(record);
          sources.set(entry.file, source);
        }
        const sourcePath = await this.ffmpeg.writeTemp(dir, `src-${index}.mp4`, source);
        // 字幕在本段编码时就烧进去：最终成片只做 concat 直拼，不再全片重编一遍。
        const start = starts[index] ?? 0;
        const segmentAss = font
          ? this.buildAss(cues, plan.captionStyle, font, size, {
              start,
              end: start + span,
            })
          : '';
        const assPath = segmentAss
          ? await this.ffmpeg.writeTemp(
              dir,
              `seg-${index}.ass`,
              Buffer.from(segmentAss, 'utf8'),
            )
          : null;
        const filters = assPath
          ? `${videoFiltersOf(entry.item, size)},ass=filename='${escapeFilterPath(assPath)}'`
          : videoFiltersOf(entry.item, size);
        const chunkPath = path.join(dir, `chunk-${index}.mp4`);
        await this.ffmpeg.run(
          [
            '-loglevel',
            'error',
            '-i',
            sourcePath,
            '-vf',
            filters,
            '-af',
            audioFiltersOf(entry.item),
            '-c:v',
            'libx264',
            '-preset',
            profile.preset,
            '-threads',
            SEGMENT_THREADS,
            '-crf',
            profile.crf,
            '-maxrate',
            '5M',
            '-bufsize',
            '10M',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-ar',
            String(SAMPLE_RATE),
            '-ac',
            '2',
            '-movflags',
            '+faststart',
            chunkPath,
          ],
          {
            timeoutMs: SEGMENT_TIMEOUT_MS,
            durationSeconds: span,
            onProgress: (ratio: number) =>
              report(0.04 + (0.88 * (rendered.size + ratio)) / ordered.length),
          },
        );
        const uploaded = await this.media.putObject(
          `workshop/compose/${projectId}/v${version}/${fingerprint}-seg-${index}.mp4`,
          await readFile(chunkPath),
          'video/mp4',
        );
        state.segments = [...state.segments, {
          index,
          bucketId: uploaded.bucketId,
          filePath: uploaded.filePath,
          span,
        } as ComposeSegment].sort((a: ComposeSegment, b: ComposeSegment) => a.index - b.index);
        state.updatedAt = nowIso();
        rendered.add(index);
        // 立刻落库：进程下一刻被回收，也能从下一个分片继续。
        await hooks.onSegment?.(state);
        report(0.04 + (0.88 * rendered.size) / ordered.length);
      }

      // 所有分片参数一致，concat 直接 copy：这一步是秒级，真正的耗时都在上一步分片里。
      const chunkPaths: string[] = [];
      for (const [index] of ordered.entries()) {
        const segment = state.segments.find((seg: ComposeSegment) => seg.index === index);
        if (!segment) throw new Error(`分片 ${index + 1} 缺失，请重新合成`);
        const buffer = await this.media.bufferKey(segment.bucketId, segment.filePath);
        chunkPaths.push(await this.ffmpeg.writeTemp(dir, `play-${index}.mp4`, buffer));
      }
      const listPath = await this.ffmpeg.writeTemp(
        dir,
        'concat.txt',
        Buffer.from(
          chunkPaths
            .map((file: string) => `file '${file.replaceAll("'", "'\\''")}'`)
            .join('\n'),
          'utf8',
        ),
      );
      const target = path.join(dir, filmName);
      await this.ffmpeg.run(
        [
          '-loglevel',
          'error',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          listPath,
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          target,
        ],
        { timeoutMs: CONCAT_TIMEOUT_MS },
      );
      report(0.96);
      return {
        film: await readFile(target),
        subtitle: srt ? Buffer.from(srt, 'utf8') : null,
      };
    });

    await this.media.put(userId, projectId, filmName, output.film, 'video/mp4');
    report(0.97);
    if (output.subtitle) {
      await this.media.put(
        userId,
        projectId,
        subtitleName,
        output.subtitle,
        'text/plain; charset=utf-8',
      );
    }

    const { body: updated } = await this.store.update(userId, projectId, (current) => {
      if ((current.contentVersion || 1) !== version) {
        throw new BadRequestException('合成期间项目内容已变化，请重新合成成片');
      }
      if (current.artifact) {
        const archived: Artifact & { review?: unknown } = {
          ...current.artifact,
          review: current.review ?? undefined,
        };
        current.versions = [...(current.versions ?? []), archived].slice(-20);
      }
      current.composeState = null;
      current.editPlan = plan;
      current.artifact = {
        url: `/api/media/${projectId}/${filmName}`,
        subtitle: output.subtitle ? `/api/media/${projectId}/${subtitleName}` : null,
        version,
        subtitleSource: plan.captionSource === 'asr' ? 'asr' : 'script',
        editPlan: plan,
        checks: { dialogueSync: false, lipSync: false, subtitleTiming: false },
      };
      current.phase = 'review';
      current.review = null;
      current.status = 'review';
      recordEvent(
        current,
        `成片 v${version} 已合成：${plan.items.length} 段，${plan.aspect} 画幅，${
          output.subtitle
            ? `字幕为白字黑边、底部居中样式（${plan.captionTrack.length} 条，台词${plan.captionSource === 'asr' ? '取自片段原声识别' : '取自分镜对白'}）`
            : '本次未生成字幕'
        }`,
        'success',
      );
      if (output.subtitle) {
        recordEvent(
          current,
          plan.captionSource === 'asr'
            ? '字幕台词来自语音识别，合成前仍建议人工核对口型与文字'
            : '字幕时序取自字幕轨道，仍需人工核对口型与对白',
          'warning',
        );
      }
      return null;
    });

    // 成片已落库，分片缓存是纯中间产物，成功后立即清理。
    await this.dropComposeSegments(state);

    this.logger.log(`项目 ${projectId} 成片 v${version} 合成完成`);
    return updated;
  }

  /** 时间线指纹：剪辑项、字幕、字幕样式或画幅任一变化，已渲分片都不能再用。 */
  private fingerprintOf(plan: EditPlan, size: FrameSize): string {
    const payload = JSON.stringify({
      size,
      items: plan.items.map((item: EditItem) => ({
        id: item.id,
        clipId: item.clipId,
        trimStart: item.trimStart,
        trimEnd: item.trimEnd,
        speed: item.speed,
        muted: item.muted,
        volume: item.volume,
        grade: item.grade,
        transition: item.transition,
        transitionDuration: item.transitionDuration,
      })),
      captions: plan.captions,
      captionTrack: plan.captions ? plan.captionTrack : [],
      captionStyle: plan.captionStyle,
    });
    return createHash('sha1').update(payload).digest('hex').slice(0, 16);
  }

  private async dropComposeSegments(state: ComposeState | null): Promise<void> {
    if (!state?.segments.length) return;
    for (const segment of state.segments) {
      await this.media.removeObject(segment.filePath);
    }
  }

  private parseStoryboardRows(dto: {
    clipsJson?: unknown;
    clips?: unknown;
  }): unknown[] {
    if (typeof dto.clipsJson === 'string') {
      try {
        const parsed: unknown = JSON.parse(dto.clipsJson);
        return Array.isArray(parsed) ? parsed : [];
      } catch (error) {
        this.logger.warn(`分镜 JSON 解析失败：${(error as Error).message}`);
        throw new BadRequestException('分镜内容格式无效');
      }
    }
    return Array.isArray(dto.clips) ? dto.clips : [];
  }

  private mediaNameOf(url: string | null | undefined): string | null {
    const match = MEDIA_URL.exec(String(url ?? ''));
    return match ? decodeURIComponent(match[2]) : null;
  }

  // 生成 ASS 字幕文件：白字黑边、底部居中，MarginV 按 positionY 百分比换算。
  // window 用于分段渲染：只保留与该段时间重叠的字幕，并把时间平移到段内。
  private buildAss(
    cues: CaptionCue[],
    style: CaptionStyle,
    font: string,
    size: FrameSize,
    window?: { start: number; end: number },
  ): string {
    const marginV = Math.round((size.height * style.positionY) / 100);
    const primary = toAssColor(style.color);
    const outline = toAssColor(style.outlineColor);
    const back = style.background ? '&H80000000' : '&H00000000';
    // 字幕一律单行：ASS 不自动换行，字号按最长一条收窄到画面宽度内。
    const longest = cues.reduce(
      (max: number, cue: CaptionCue) => Math.max(max, [...cue.text].length),
      1,
    );
    const fontSize = Math.max(
      24,
      Math.min(style.fontSize, Math.floor((size.width * 0.9) / longest)),
    );
    const header: string[] = [
      '[Script Info]',
      'ScriptType: v4.00+',
      `PlayResX: ${size.width}`,
      `PlayResY: ${size.height}`,
      'WrapStyle: 2',
      'ScaledBorderAndShadow: yes',
      '',
      '[V4+ Styles]',
      'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, ' +
        'OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ' +
        'ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, ' +
        'MarginL, MarginR, MarginV, Encoding',
      `Style: Default,${font},${fontSize},${primary},${primary},${outline},` +
        `${back},${style.bold ? -1 : 0},0,0,0,100,100,0,0,` +
        `${style.background ? 3 : 1},${style.outline},${style.shadow},` +
        `${ASS_ALIGN[style.align]},40,40,${marginV},1`,
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ];
    const events: string[] = cues
      .map((cue: CaptionCue): { start: number; end: number; text: string } | null => {
        if (!window) return { start: cue.start, end: cue.end, text: cue.text };
        const start = Math.max(cue.start, window.start);
        const end = Math.min(cue.end, window.end);
        if (end - start < 0.05) return null;
        return { start: start - window.start, end: end - window.start, text: cue.text };
      })
      .filter((row): row is { start: number; end: number; text: string } => row !== null)
      .map((row: { start: number; end: number; text: string }) => {
        const time = `${assTime(row.start)},${assTime(row.end)}`;
        return `Dialogue: 0,${time},Default,,0,0,0,,${assText(row.text)}`;
      });
    return `${[...header, ...events].join('\n')}\n`;
  }

  // 换算基准：线上容器是 0.5C（dev 容器 2 核，`taskset -c 0` 单核实测要再乘 2 才是线上耗时）。
  // 单核实测 1080p veryfast 约 6.6 倍实时、superfast 3.4 倍、ultrafast 1.1 倍，
  // 折算到 0.5C：约 13x / 7x / 2.2x。平台函数硬超时约 540s，除 ffmpeg 下载 49s、
  // 分段下载与上传约 70s，编码要压在 300s 内，否则任务拿不到结果就被杀。
  private encodeProfile(totalSeconds: number, level = 0): { preset: string; crf: string } {
    // level 跟随任务重试次数：合成超时被放回队列后逐级降档，宁可画质降一点也要出片。
    if (level >= 2) return { preset: 'ultrafast', crf: '23' };
    if (level >= 1) return { preset: 'ultrafast', crf: '20' };
    if (totalSeconds <= 20) return { preset: 'veryfast', crf: '20' };
    if (totalSeconds <= 35) return { preset: 'superfast', crf: '19' };
    return { preset: 'ultrafast', crf: '18' };
  }

}
