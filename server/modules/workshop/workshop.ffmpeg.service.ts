import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { FileService } from '@lark-apaas/fullstack-nestjs-core';
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, statSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FfmpegEngineInfo } from './workshop.types';

export interface FfmpegRunOptions {
  timeoutMs?: number;
  /** 传了这两个就在命令里加 `-progress pipe:1`，按真实 out_time 回调 0–1 进度 */
  durationSeconds?: number;
  onProgress?: (ratio: number) => void;
}

/**
 * 当前实例没有可用的 FFmpeg。调用方（workflow）据此把任务放回队列换实例重试，
 * 而不是把任务直接判失败——同一应用里有的运行实例带 ffmpeg，有的不带。
 */
export class FfmpegUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FfmpegUnavailableError';
  }
}

/** 单次 spawn 就没起来（ENOENT / 权限等）：只换候选重试，不当成处理失败。 */
class FfmpegStartFailure extends Error {}

/** 编码超时（0.5C 容器里长片跑不完）：单独一个类型，交给任务层降档续跑而不是直接判失败。 */
export class FfmpegTimeoutError extends Error {}

// libass 只能用系统里真实存在的中文字体，按优先级挑第一个可用的。
const FONT_CANDIDATES = [
  'Noto Sans CJK SC',
  'Source Han Sans SC',
  'WenQuanYi Micro Hei',
  'Microsoft YaHei',
  'PingFang SC',
];

/** 探测失败后的冷却时间：避免频繁重复检查。 */
const AVAILABILITY_RETRY_MS = 15_000;

const FFMPEG_BINARY_CANDIDATES = [
  '/usr/local/bin/ffmpeg',
  '/usr/bin/ffmpeg',
  '/opt/homebrew/bin/ffmpeg',
];

/**
 * 随依赖包自带的静态 FFmpeg（可选）：装了 `ffmpeg-static` 就能在没有系统 FFmpeg 的镜像里合成。
 * 完整的 linux 静态二进制约 80MB，只认 60MB 以上，避开下载中断的残留文件。
 */
const BUNDLED_MIN_BYTES = 60 * 1024 * 1024;
const BUNDLED_BINARY_CANDIDATES = [
  // 随构建产物打包的静态 ffmpeg（编译后位于 dist/server/modules/workshop，
  // 两层上一级才是 dist/server/assets），nest-cli.json 的 assets 负责把它带进产物。
  path.resolve(__dirname, '../../assets/bin/ffmpeg'),
  path.join(process.cwd(), 'node_modules/ffmpeg-static/ffmpeg'),
  path.resolve(__dirname, '../../../node_modules/ffmpeg-static/ffmpeg'),
  path.resolve(__dirname, '../../../../node_modules/ffmpeg-static/ffmpeg'),
];

function completeBundledBinary(file: string): boolean {
  try {
    return existsSync(file) && statSync(file).size >= BUNDLED_MIN_BYTES;
  } catch {
    return false;
  }
}

/**
 * 应用文件存储里的静态 FFmpeg：发布环境的运行实例没有系统 ffmpeg，76MB 二进制也进不了部署包
 * （实测发布后产物里缺失），于是放到对象存储，由运行时按需下载到本机临时目录复用。
 */
const REMOTE_BINARY_BUCKET = process.env.WORKSHOP_FFMPEG_BUCKET || '';
const REMOTE_BINARY_PATH = process.env.WORKSHOP_FFMPEG_PATH || '';
const LOCAL_BINARY_PATH = path.join(tmpdir(), 'workshop-ffmpeg', 'ffmpeg');

/**
 * libass 靠 fontconfig 找字体。系统 ffmpeg 有的编译时没启 fontconfig，烧字幕会报
 * 「Fontconfig error: Cannot load default config file」；显式给出配置文件路径能让
 * 静态构建读到系统字体，系统没有配置时回退到随包带的 fonts.conf。
 */
const SYSTEM_FONTCONFIG = '/etc/fonts/fonts.conf';
const BUNDLED_FONTCONFIG = path.resolve(__dirname, '../../assets/fonts/fonts.conf');

function ffmpegEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (env.FONTCONFIG_FILE || env.FONTCONFIG_PATH) return env;
  const config = existsSync(SYSTEM_FONTCONFIG)
    ? SYSTEM_FONTCONFIG
    : existsSync(BUNDLED_FONTCONFIG)
      ? BUNDLED_FONTCONFIG
      : '';
  if (!config) return env;
  env.FONTCONFIG_FILE = config;
  env.FONTCONFIG_PATH = path.dirname(config);
  return env;
}

function findOnPath(command: string): string | null {
  const dirs = String(process.env.PATH ?? '')
    .split(path.delimiter)
    .filter(Boolean);
  const hit = dirs
    .map((dir: string) => path.join(dir, command))
    .find((file: string) => existsSync(file));
  return hit ?? null;
}

function safeCwd(): string {
  try {
    return process.cwd();
  } catch {
    return '<unavailable>';
  }
}

/** `-progress` 的 out_time 单位是微秒（out_time_us 与 out_time_ms 同值），只取这一个字段。 */
function progressMicros(line: string): number | null {
  if (!line.startsWith('out_time_us=') && !line.startsWith('out_time_ms=')) return null;
  const value = Number(line.slice(line.indexOf('=') + 1).trim());
  return Number.isFinite(value) && value > 0 ? value : null;
}

@Injectable()
export class WorkshopFfmpegService {
  private readonly logger = new Logger(WorkshopFfmpegService.name);
  private cachedAvailability: boolean | null = null;
  private availabilityRetryAt = 0;
  private cachedFontFamily: string | null = null;
  private cachedBinary: string | null = null;
  private cachedEngine: FfmpegEngineInfo | null = null;
  private engineProbeAt = 0;
  private engineProbe: Promise<FfmpegEngineInfo> | null = null;
  private downloading: Promise<string | null> | null = null;

  constructor(private readonly files: FileService) {}

  /**
   * 候选二进制，按「环境变量 → 系统常见路径 → PATH → 随依赖包自带」排序去重。
   * 不做存在性预筛就逐条真跑：进程 PATH 与交互式 shell 不同、文件偶尔不可 stat，
   * 只有真正 spawn 成功才算这条候选可用。
   */
  private candidateBinaries(): string[] {
    const list: string[] = [];
    const fromEnv = String(process.env.FFMPEG_PATH ?? '').trim();
    if (fromEnv) list.push(fromEnv);
    // 自带静态构建排在系统前：它的 libass 带 fontconfig，系统包有没启 fontconfig 的版本，
    // 选中后烧字幕会报 Fontconfig error（见 ffmpegEnv）。
    for (const file of BUNDLED_BINARY_CANDIDATES) {
      if (completeBundledBinary(file)) list.push(file);
    }
    if (completeBundledBinary(LOCAL_BINARY_PATH)) list.push(LOCAL_BINARY_PATH);
    list.push(...FFMPEG_BINARY_CANDIDATES);
    const onPath = findOnPath('ffmpeg');
    if (onPath) list.push(onPath);
    return [...new Set(list)];
  }

  private sourceOf(binary: string): FfmpegEngineInfo['source'] {
    const fromEnv = String(process.env.FFMPEG_PATH ?? '').trim();
    if (fromEnv && binary === fromEnv) return 'env';
    if (BUNDLED_BINARY_CANDIDATES.includes(binary) || binary === LOCAL_BINARY_PATH) {
      return 'bundled';
    }
    return 'system';
  }

  /** 只做同步的文件存在性检查：不 spawn、不阻塞事件循环，供占位视频等前置判断使用。 */
  available(): boolean {
    if (this.cachedAvailability === true) return true;
    if (this.availabilityRetryAt > Date.now()) return false;
    const found = this.cachedBinary
      ? existsSync(this.cachedBinary)
      : this.candidateBinaries().length > 0;
    this.cachedAvailability = found;
    if (!found) {
      this.availabilityRetryAt = Date.now() + AVAILABILITY_RETRY_MS;
      this.logger.warn('未找到 ffmpeg 可执行文件，成片合成会放回队列等待带 FFmpeg 的实例');
    }
    return found;
  }

  /** 真实执行一次 `-version` 探测引擎能力（异步、不阻塞事件循环），结果缓存。 */
  async engine(): Promise<FfmpegEngineInfo> {
    if (this.cachedEngine?.available) return this.cachedEngine;
    if (this.cachedEngine && this.engineProbeAt > Date.now()) return this.cachedEngine;
    if (this.engineProbe) return this.engineProbe;
    this.engineProbe = this.probeEngine().finally(() => {
      this.engineProbe = null;
    });
    return this.engineProbe;
  }

  private async probeEngine(): Promise<FfmpegEngineInfo> {
    const candidates = this.candidateBinaries();
    let lastError = '';
    for (const binary of candidates) {
      const probe = await this.readVersion(binary);
      if (probe.ok) {
        return this.rememberEngine(binary, probe.text);
      }
      lastError = `${binary}：${probe.error}`;
    }

    const local = await this.ensureLocalBinary();
    if (local && !candidates.includes(local)) {
      const probe = await this.readVersion(local);
      if (probe.ok) return this.rememberEngine(local, probe.text);
      lastError = `${local}：${probe.error}`;
    }
    this.cachedEngine = {
      available: false,
      binary: null,
      source: 'none',
      libass: false,
      fontconfig: false,
      message: lastError
        ? `当前运行环境没有可用的视频合成组件（FFmpeg）：${lastError}`
        : '当前运行环境没有找到 ffmpeg（已尝试 FFMPEG_PATH、/usr/local/bin、/usr/bin、PATH 与 ffmpeg-static 依赖）',
    };
    this.engineProbeAt = Date.now() + AVAILABILITY_RETRY_MS;
    this.logger.warn(this.cachedEngine.message);
    return this.cachedEngine;
  }

  /**
   * 同步返回最近一次探测结果，不触发新一轮探测与二进制下载。
   * 供 bootstrap 等高频接口使用：探测可能要下载内置二进制（数十秒），不能占住请求。
   */
  engineInfo(): FfmpegEngineInfo {
    if (this.cachedEngine) return this.cachedEngine;
    return {
      available: this.available(),
      binary: this.cachedBinary ?? null,
      source: 'probing',
      libass: false,
      fontconfig: false,
      message: '正在探测视频合成组件…',
    };
  }

  private rememberEngine(binary: string, versionText: string): FfmpegEngineInfo {
    this.cachedBinary = binary;
    this.cachedEngine = {
      available: true,
      binary,
      source: this.sourceOf(binary),
      libass: /--enable-libass/.test(versionText),
      fontconfig: /--enable-fontconfig/.test(versionText),
      message: '',
    };
    this.logger.log(`FFmpeg 可执行文件：${binary}（${this.sourceOf(binary)}）`);
    return this.cachedEngine;
  }

  private readVersion(binary: string): Promise<{ ok: boolean; text: string; error: string }> {
    return new Promise((resolve) => {
      let out = '';
      let settled = false;
      const finish = (ok: boolean, error = '') => {
        if (settled) return;
        settled = true;
        resolve({ ok, text: out, error });
      };
      const child = spawn(binary, ['-version'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: ffmpegEnv(),
      });
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        finish(false, '探测超时');
      }, 5000);
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
      });
      child.on('error', (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        finish(false, error.code === 'ENOENT' ? '文件不存在或不可执行' : error.message);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        finish(code === 0, code === 0 ? '' : `退出码 ${code}`);
      });
    });
  }

  // 探测中文字体族名；结果缓存，避免每次合成都跑一遍 fc-list。
  async chineseFontFamily(): Promise<string> {
    if (this.cachedFontFamily) return this.cachedFontFamily;
    const installed: string[] = await this.listChineseFonts();
    if (!installed.length) {
      this.logger.warn(
        '未探测到中文字体（fc-list :lang=zh 为空），字幕回落到 sans-serif，可能出现方框',
      );
      this.cachedFontFamily = 'sans-serif';
      return this.cachedFontFamily;
    }
    const matched = FONT_CANDIDATES.find((name: string) =>
      installed.some((line: string) => line.toLowerCase().includes(name.toLowerCase())),
    );
    this.cachedFontFamily = matched ?? installed[0] ?? 'sans-serif';
    this.logger.log(`字幕字体：${this.cachedFontFamily}`);
    return this.cachedFontFamily;
  }

  private listChineseFonts(): Promise<string[]> {
    return new Promise<string[]>((resolve) => {
      let out = '';
      let settled = false;
      const finish = (value: string[]) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      const child = spawn('fc-list', [':lang=zh', 'family'], {
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        finish([]);
      }, 8000);
      child.on('error', () => {
        clearTimeout(timer);
        finish([]);
      });
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
      });
      child.on('close', () => {
        clearTimeout(timer);
        finish(
          out
            .split('\n')
            .flatMap((line: string) => line.split(','))
            .map((line: string) => line.trim())
            .filter(Boolean),
        );
      });
    });
  }

  /**
   * 依次尝试各候选二进制：启动失败（ENOENT/权限）就换下一个，处理失败（编码报错/超时）直接抛。
   * 本地一个都起不来时（发布环境没有系统 ffmpeg），从应用存储取一份静态二进制再试一次。
   * 全部起不来时抛 `FfmpegUnavailableError`，由调用方决定重试而不是判死。
   */
  async run(args: string[], options: FfmpegRunOptions = {}): Promise<void> {
    await this.execute(args, options);
  }

  /** 跑一次 ffmpeg 并返回 stderr：silencedetect 这类把检测结果写进日志的滤镜要用 */
  async runCapture(args: string[], options: FfmpegRunOptions = {}): Promise<string> {
    return this.execute(args, options);
  }

  private async execute(args: string[], options: FfmpegRunOptions): Promise<string> {
    const timeoutMs = options.timeoutMs ?? 15 * 60 * 1000;
    const progress =
      options.onProgress && options.durationSeconds
        ? { durationSeconds: options.durationSeconds, report: options.onProgress }
        : undefined;
    const failures: string[] = [];
    const attempt = async (binaries: string[]): Promise<string | null> => {
      for (const binary of binaries) {
        try {
          const stderr = await this.spawnOnce(binary, args, timeoutMs, progress);
          this.cachedBinary = binary;
          this.cachedAvailability = true;
          return stderr;
        } catch (error) {
          if (error instanceof FfmpegStartFailure) {
            failures.push(`${binary}（${error.message}）`);
            continue;
          }
          throw error;
        }
      }
      return null;
    };

    const first = await attempt(this.candidateBinaries());
    if (first !== null) return first;

    const local = await this.ensureLocalBinary();
    if (local) {
      const second = await attempt([local]);
      if (second !== null) return second;
    }

    const detail = failures.length ? failures.join('；') : '未找到任何候选可执行文件';
    this.logger.error(
      `FFmpeg 无法启动：cwd=${safeCwd()} PATH=${String(process.env.PATH ?? '').slice(0, 200)} 候选=${detail}`,
    );
    throw new FfmpegUnavailableError(`当前运行环境没有可用的视频合成组件（FFmpeg）：${detail}`);
  }

  /** 本机没有可用 FFmpeg 时从应用文件存储取一份到临时目录；同一实例并发只下载一次。 */
  private async ensureLocalBinary(): Promise<string | null> {
    if (completeBundledBinary(LOCAL_BINARY_PATH)) return LOCAL_BINARY_PATH;
    if (this.downloading) return this.downloading;
    this.downloading = this.fetchLocalBinary();
    try {
      return await this.downloading;
    } finally {
      this.downloading = null;
    }
  }

  private async fetchLocalBinary(): Promise<string | null> {
    try {
      await mkdir(path.dirname(LOCAL_BINARY_PATH), { recursive: true });
      const downloader = this.files.from(REMOTE_BINARY_BUCKET).download(REMOTE_BINARY_PATH);
      const result = (await downloader.asStream()) as unknown as { content?: unknown };
      const source = (result.content ?? result) as {
        pipe?: unknown;
        getReader?: unknown;
      };
      const stream =
        typeof source.pipe === 'function'
          ? (source as unknown as Readable)
          : typeof source.getReader === 'function'
            ? (Readable.fromWeb(source as never) as Readable)
            : Readable.from(source as AsyncIterable<Uint8Array>);
      await pipeline(stream, createWriteStream(LOCAL_BINARY_PATH));
      await chmod(LOCAL_BINARY_PATH, 0o755);
      if (!completeBundledBinary(LOCAL_BINARY_PATH)) {
        await rm(LOCAL_BINARY_PATH, { force: true });
        this.logger.warn('应用文件存储里的 FFmpeg 不完整，已丢弃');
        return null;
      }
      this.logger.log(`已从应用文件存储获取 FFmpeg：${LOCAL_BINARY_PATH}`);
      return LOCAL_BINARY_PATH;
    } catch (error) {
      this.logger.warn(
        `从应用文件存储获取 FFmpeg 失败：${String((error as Error)?.message ?? error)}`,
      );
      return null;
    }
  }

  private nicePath(): string | null {
    const candidates: string[] = ['/usr/bin/nice', '/bin/nice'];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }

  private spawnOnce(
    binary: string,
    args: string[],
    timeoutMs: number,
    progress?: { durationSeconds: number; report: (ratio: number) => void },
  ): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      // cwd 固定到临时目录：沿用进程 cwd 时若目录失效会变成 ENOENT，误导成「找不到 ffmpeg」。
      const head = progress ? ['-progress', 'pipe:1', '-nostats'] : [];
      const ffmpegArgs: string[] = ['-hide_banner', '-nostdin', '-y', ...head, ...args];
      // 容器只有 0.5C，整片编码会把 CPU 占满，导致同实例的 HTTP 请求（含 bootstrap 轮询）
      // 抢不到时间片而被网关判 502。用系统 nice 把编码进程降到较低优先级，让它只在 CPU
      // 空闲时推进；用 10 而不是 19，避免 Node 自身轮询把编码饿死而拉长总时长。
      const nicePath: string | null = this.nicePath();
      const child = nicePath
        ? spawn(nicePath, ['-n', '10', binary, ...ffmpegArgs], {
            stdio: ['ignore', progress ? 'pipe' : 'ignore', 'pipe'],
            cwd: tmpdir(),
            env: ffmpegEnv(),
          })
        : spawn(binary, ffmpegArgs, {
            stdio: ['ignore', progress ? 'pipe' : 'ignore', 'pipe'],
            cwd: tmpdir(),
            env: ffmpegEnv(),
          });
      let stderr = '';
      if (progress) {
        let pending = '';
        child.stdout?.on('data', (chunk: Buffer) => {
          pending += chunk.toString('utf8');
          const lines = pending.split('\n');
          pending = lines.pop() ?? '';
          for (const line of lines) {
            const micros = progressMicros(line);
            if (micros === null) continue;
            progress.report(Math.min(1, micros / 1_000_000 / progress.durationSeconds));
          }
        });
      }
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new FfmpegTimeoutError('FFmpeg 处理超时'));
      }, timeoutMs);
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString('utf8')).slice(-6000);
      });
      child.on('error', (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        reject(
          new FfmpegStartFailure(
            error.code === 'ENOENT' ? '文件不存在或无法执行' : error.message,
          ),
        );
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(stderr);
        else reject(new ServiceUnavailableException(this.summarize(stderr, code)));
      });
    });
  }

  private summarize(stderr: string, code: number | null): string {
    const lines = stderr
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('configuration') && !line.startsWith('built with'));
    const tail = lines.slice(-4).join(' | ');
    this.logger.warn(`ffmpeg 退出码 ${code}: ${tail}`);
    return `剪辑合成失败（ffmpeg ${code ?? 'unknown'}）：${tail || '未返回详细原因'}`;
  }

  async withTempDir<T>(handler: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(path.join(tmpdir(), 'workshop-'));
    try {
      return await handler(dir);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async writeTemp(dir: string, name: string, data: Buffer): Promise<string> {
    const file = path.join(dir, name);
    await writeFile(file, data);
    return file;
  }
}
