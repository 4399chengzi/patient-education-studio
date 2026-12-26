import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CapabilityService, FileService } from '@lark-apaas/fullstack-nestjs-core';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { WorkshopFfmpegService } from './workshop.ffmpeg.service';
import { WorkshopMediaService } from './workshop.media.service';
import { WorkshopStore } from './workshop.store';
import type { Clip } from './workshop.types';

/** 语音识别插件实例：把片段原声转成文字，字幕以识别结果为准。 */
const PLUGIN_INSTANCE_ID = 'patient_education_video_subtitle_speech_to_text_1';
const ACTION_KEY = 'speechToText';
/** 短字幕单条上限字数：识别文本按标点切成不超过这个长度的短句。 */
const MAX_SENTENCE_CHARS = 12;
/** 单个片段最多生成多少条字幕，避免呼吸声之类的碎句把画面塞满。 */
const MAX_SENTENCES = 12;
/** 静音检测阈值与最短静音：用说话之间的停顿给字幕卡时间点。 */
const SILENCE_NOISE = '-32dB';
const SILENCE_MIN_SECONDS = '0.18';
const MEDIA_URL = /^(?:\/api)?\/media\/([^/?#]+)\/([^/?#]+)$/u;
/** 不能出现在句首的字：切句时遇到它们要把这个字留给前一句。 */
const NO_LEADING = [
  '者', '们', '的', '了', '地', '得', '着', '过', '吗', '呢', '吧', '啊', '和', '与', '或', '及',
];

export interface CaptionTiming {
  /** 在片段音频里的起止位置，按总时长归一化到 0–1 */
  from: number;
  to: number;
}

export interface TranscribedClip {
  clipId: string;
  /** 识别出的完整文本（前端用于展示与排查） */
  text: string;
  /** 切好的短句，按顺序对应片段内的台词 */
  sentences: string[];
  /** 每句在片段内的时间占比，缺省时前端按字数比例铺开 */
  timings: CaptionTiming[];
  /** 断句是否用了文案模型 */
  ai: boolean;
}

function mediaNameOf(url: string | null | undefined): string | null {
  const match = MEDIA_URL.exec(String(url ?? ''));
  return match ? decodeURIComponent(match[2]) : null;
}

function readRecognizedText(output: unknown): string {
  if (!output || typeof output !== 'object') return '';
  const value = (output as { text?: unknown }).text;
  return typeof value === 'string' ? value.trim() : '';
}

/** 插件错误对象往往是嵌套结构，取出可读文案，不要暴露 [object Object] */
function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    for (const key of ['message', 'detail', 'error', 'code']) {
      const value = record[key];
      if (typeof value === 'string' && value) return value;
      if (value && typeof value === 'object') {
        const nested = (value as Record<string, unknown>).message;
        if (typeof nested === 'string' && nested) return nested;
      }
    }
    try {
      return JSON.stringify(error).slice(0, 200);
    } catch {
      return '未知错误';
    }
  }
  return String(error ?? '未知错误');
}

/** 去掉标点与空白，只留文字和数字，用于校验断句是否逐字保留原文。 */
const textOnly = (value: string): string => value.replace(/[^\p{L}\p{N}]/gu, '');

/** 超长句子在虚词或数字/英文边界处断开，避免把「参与者」切成「参与」+「者」 */
const BREAK_AFTER = ['的', '了', '是', '和', '与', '在', '把', '让', '给', '就', '也', '都', '而', '但', '等'];

function naturalCut(text: string): number {
  const tail = text.slice(0, MAX_SENTENCE_CHARS);
  let cut = MAX_SENTENCE_CHARS;
  for (let index = tail.length - 1; index >= 6; index -= 1) {
    if (BREAK_AFTER.includes(tail[index])) {
      cut = index + 1;
      break;
    }
  }
  if (cut === MAX_SENTENCE_CHARS) {
    const isWordChar = (char: string): boolean => /[0-9A-Za-z]/.test(char);
    for (let index = tail.length - 1; index >= 6; index -= 1) {
      if (isWordChar(tail[index - 1]) !== isWordChar(tail[index])) {
        cut = index;
        break;
      }
    }
  }
  // 切点后若是不能独立开头的字（者/们/的…），往回收，避免把词切断
  let safe = cut;
  while (safe > 6 && text[safe] && NO_LEADING.includes(text[safe])) safe -= 1;
  return safe;
}

/** 识别文本切成短句（规则版）：按标点断开，超长再在自然边界切，碎片拼回前一句。 */
export function shortSentences(text: string): string[] {
  const cleaned = String(text ?? '')
    .replace(/[「」『』“”"'（）()【】[\]]/gu, '')
    .trim();
  if (!cleaned) return [];
  const pieces: Array<{ text: string; fragment: boolean }> = [];
  for (const part of cleaned.split(/[，。！？；、,.!?;…—\s]+/u)) {
    const sentence = part.trim();
    if (!sentence) continue;
    if (sentence.length <= MAX_SENTENCE_CHARS) {
      pieces.push({ text: sentence, fragment: false });
      continue;
    }
    let rest = sentence;
    while (rest.length > MAX_SENTENCE_CHARS) {
      const cut = naturalCut(rest);
      pieces.push({ text: rest.slice(0, cut), fragment: false });
      rest = rest.slice(cut);
    }
    if (rest) pieces.push({ text: rest, fragment: true });
  }
  const rows: string[] = [];
  for (const piece of pieces) {
    const last = rows[rows.length - 1];
    // 只把硬切剩下的尾巴拼回前一句；标点断出的独立短句保持独立，不粘住两句台词
    if (last && piece.fragment && last.length + piece.text.length <= MAX_SENTENCE_CHARS) {
      rows[rows.length - 1] = last + piece.text;
      continue;
    }
    rows.push(piece.text);
  }
  return rows.slice(0, MAX_SENTENCES);
}

/** 从 ffmpeg 日志里取音频时长与静音区间（silencedetect 结果） */
function parseSilences(log: string): {
  duration: number;
  silences: Array<{ start: number; end: number }>;
} {
  const durationMatch = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(log);
  const duration = durationMatch
    ? Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3])
    : 0;
  const silences: Array<{ start: number; end: number }> = [];
  let pending: number | null = null;
  for (const line of log.split('\n')) {
    const startMatch = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (startMatch) {
      pending = Math.max(0, Number(startMatch[1]));
      continue;
    }
    const endMatch = /silence_end:\s*([\d.]+)/.exec(line);
    if (endMatch && pending !== null) {
      const end = Number(endMatch[1]);
      if (Number.isFinite(end) && end > pending) silences.push({ start: pending, end });
      pending = null;
    }
  }
  // 末尾还在静音里（没等到 silence_end）时按整段余量算
  if (pending !== null && duration > pending) silences.push({ start: pending, end: duration });
  return { duration, silences };
}

/**
 * 把句子按字数比例映射到「真正的发声时间」上：
 * 先按字数比例在语音总轴上分配，再把语音轴上的位置换算回真实时间（跳过静音段），
 * 这样每句的起止都落在两段说话之间的停顿处，而不是均匀铺满整个片段。
 */
function alignTimings(
  sentences: string[],
  duration: number,
  silences: Array<{ start: number; end: number }>,
): CaptionTiming[] {
  if (!sentences.length || !(duration > 0)) return [];
  const gaps: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const silence of silences) {
    const start = Math.max(cursor, Math.min(duration, silence.start));
    const end = Math.max(start, Math.min(duration, silence.end));
    if (start > cursor) gaps.push({ start: cursor, end: start });
    cursor = Math.max(cursor, end);
  }
  if (cursor < duration) gaps.push({ start: cursor, end: duration });
  const speech = gaps.reduce((sum: number, gap) => sum + (gap.end - gap.start), 0);
  if (speech <= 0) return [];

  const toReal = (offset: number): number => {
    let acc = 0;
    for (const gap of gaps) {
      const length = gap.end - gap.start;
      if (offset <= acc + length) return gap.start + Math.max(0, offset - acc);
      acc += length;
    }
    return gaps[gaps.length - 1]?.end ?? duration;
  };

  const weights: number[] = sentences.map((text: string) => Math.max(1, text.length));
  const totalWeight = weights.reduce((sum: number, weight: number) => sum + weight, 0) || 1;
  const timings: CaptionTiming[] = [];
  let offset = 0;
  sentences.forEach((text: string, index: number) => {
    const isLast = index === sentences.length - 1;
    const share = (speech * weights[index]) / totalWeight;
    const from = toReal(offset);
    offset += share;
    const to = isLast ? toReal(speech) : toReal(offset);
    timings.push({
      from: Math.max(0, Math.min(1, from / duration)),
      to: Math.max(0, Math.min(1, Math.max(from + 0.2, to) / duration)),
    });
  });
  return timings;
}

@Injectable()
export class WorkshopTranscribeService {
  private readonly logger = new Logger(WorkshopTranscribeService.name);

  constructor(
    @Inject(CapabilityService) private readonly capabilityService: CapabilityService,
    private readonly files: FileService,
    private readonly store: WorkshopStore,
    private readonly media: WorkshopMediaService,
    private readonly ffmpeg: WorkshopFfmpegService,
  ) {}

  /** 识别单个分镜片段的原声台词，返回完整文本、短句以及每句在片段内的时间占比。 */
  async transcribeClip(
    userId: string,
    projectId: string,
    clipId: string,
  ): Promise<TranscribedClip> {
    const project = await this.store.get(userId, projectId);
    const clip = project.clips.find((entry: Clip) => entry.id === clipId);
    if (!clip) throw new NotFoundException('分镜不存在');
    const name = mediaNameOf(clip.video);
    if (!name) {
      throw new BadRequestException('该分镜还没有可识别的视频，请先生成视频再识别字幕');
    }
    const record = await this.media.find(projectId, name);
    if (!record) throw new NotFoundException('该分镜的视频文件不存在，请重新生成视频');

    const video: Buffer = await this.media.buffer(record);
    const { audio, log } = await this.extractAudio(video);
    if (!audio.length) {
      throw new ServiceUnavailableException('该分镜没有音轨，无法识别台词');
    }

    const objectName = `workshop/asr/${projectId}/${clipId}-${Date.now()}.mp3`;
    const meta = await this.files.upload(audio, {
      fileName: objectName,
      contentType: 'audio/mpeg',
      upsert: true,
    });
    let signedUrl = '';
    try {
      signedUrl = await this.files.from(meta.bucketID).createSignedUrl(meta.filePath, 600);
    } catch (error) {
      this.logger.warn(`识别音频签名失败 ${clipId}: ${(error as Error).message}`);
    }
    if (!signedUrl) {
      throw new ServiceUnavailableException('识别字幕时音频地址生成失败，请重试');
    }

    let text = '';
    try {
      text = await this.recognize(signedUrl);
    } finally {
      void this.files.remove([meta.filePath]).catch(() => undefined);
    }

    if (!textOnly(text)) {
      throw new ServiceUnavailableException('没有识别到台词，这个片段可能没有人物说话');
    }
    const sentences = shortSentences(text);
    const { duration, silences } = parseSilences(log);
    const timings = alignTimings(sentences, duration, silences);
    this.logger.log(
      `分镜 ${clipId} 识别到 ${sentences.length} 句台词（断句用规则，静音 ${silences.length} 段，时长 ${duration.toFixed(1)}s）`,
    );
    return { clipId, text, sentences, timings, ai: false };
  }

  /** 调识别插件：插件偶发超时/限流重试一次，两次都失败才报错。 */
  private async recognize(signedUrl: string): Promise<string> {
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const output: unknown = await this.capabilityService
          .load(PLUGIN_INSTANCE_ID)
          .call(ACTION_KEY, { audio_file: [signedUrl] });
        const text = readRecognizedText(output);
        if (textOnly(text)) return text;
        lastError = new Error('插件没有返回识别文本');
      } catch (error) {
        lastError = error;
      }
      this.logger.warn(
        `语音识别第 ${attempt} 次失败 pluginInstanceId=${PLUGIN_INSTANCE_ID} error=${describeError(lastError).slice(0, 300)}`,
      );
    }
    throw new ServiceUnavailableException(
      `语音识别失败：${describeError(lastError).slice(0, 160)}`,
    );
  }

  /** 从片段视频里抽出单声道 16k mp3，同时用 silencedetect 拿到说话停顿点。 */
  private async extractAudio(video: Buffer): Promise<{ audio: Buffer; log: string }> {
    return this.ffmpeg.withTempDir(async (dir: string) => {
      const input = await this.ffmpeg.writeTemp(dir, 'clip.mp4', video);
      const output = path.join(dir, 'clip.mp3');
      const log = await this.ffmpeg.runCapture(
        [
          '-i',
          input,
          '-vn',
          '-ac',
          '1',
          '-ar',
          '16000',
          '-af',
          `silencedetect=noise=${SILENCE_NOISE}:d=${SILENCE_MIN_SECONDS}`,
          '-c:a',
          'libmp3lame',
          '-b:a',
          '64k',
          output,
        ],
        { timeoutMs: 180_000 },
      );
      return { audio: await readFile(output), log };
    });
  }
}
