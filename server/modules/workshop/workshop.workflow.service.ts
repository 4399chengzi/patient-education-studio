import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { eq, sql } from 'drizzle-orm';
import { projectTable } from '@server/database/schema';
import { WorkshopAgentsService } from './workshop.agents.service';
import { WorkshopPreparationService } from './workshop.preparation.service';
import { WorkshopEditService } from './workshop.edit.service';
import { FfmpegTimeoutError, FfmpegUnavailableError } from './workshop.ffmpeg.service';
import { mediaUrl, WorkshopMediaService } from './workshop.media.service';
import { WorkshopNotifyService } from './workshop.notify.service';
import { WorkshopProvidersService } from './workshop.providers.service';
import {
  WORKFLOW_ONLY_MESSAGE,
  invalidate,
  recordEvent,
  WorkshopStore,
} from './workshop.store';
import { TASK_LEASE_MS, WorkshopTaskService } from './workshop.task.service';
import {
  ControlledHeartbeat,
  TaskDeadlineExceededError,
  TaskExecutionLostError,
  type TaskExecution,
} from './task-reliability';
import { isStaleTaskVersion } from '../../../shared/approved-version';
import {
  activateClipVersionInClip,
  appendClipVersion,
  basePromptOfClip,
  deactivateClipVersions,
  type ClipVersionKind,
} from '../../../shared/clip-versions';
import type {
  ActiveTaskRow,
  AutoRunState,
  ChatMessage,
  Clip,
  WorkshopProjectBody,
} from './workshop.types';

export interface RunRequest {
  kind?: string;
  clipId?: string | null;
  instruction?: string;
  regenerate?: boolean;
}

const RUN_KINDS = [
  'strategy',
  'script',
  'storyboard',
  'content',
  'images',
  'videos',
  'compose',
  'all',
  'chat',
] as const;

type RunKind = (typeof RUN_KINDS)[number];

interface RunPayload {
  kind: RunKind;
  clipId: string | null;
  regenerate: boolean;
  instruction: string;
  /** 任务开始时的内容版本：回写结果前必须与当前 contentVersion 一致。 */
  inputVersion?: number;
  style?: string;
  direction?: string;
  autoRunId?: string;
}

interface PoolFailure<T> {
  item: T;
  error: string;
}

const KIND_PHASE: Record<RunKind, string> = {
  strategy: 'strategy',
  script: 'script',
  storyboard: 'storyboard',
  content: 'content',
  chat: 'content',
  images: 'images',
  videos: 'videos',
  compose: 'compose',
  all: 'content',
};

/** 阶段权重只来自真实阶段，禁止定时器造进度。 */
const PHASE_PROGRESS: Record<string, number> = {
  strategy: 30,
  script: 30,
  storyboard: 30,
  content: 30,
  images: 55,
  videos: 80,
  compose: 95,
  review: 100,
};

const ACTION_LABEL: Record<RunKind, string> = {
  strategy: '患教策略生成',
  script: '科普剧本撰写',
  storyboard: '分镜拆解',
  content: '内容策划',
  chat: '总控处理',
  images: '生成图片',
  videos: '生成视频',
  compose: '合成成片',
  all: '全流程制作',
};

const AUTO_LABEL: Record<string, string> = {
  strategy: '生成患教策略',
  script: '撰写科普剧本',
  storyboard: '拆解分镜镜头',
  images: '生成分镜参考图',
  videos: '生成有声视频',
  compose: '合成成片',
  review: '待人工审核',
};

const POLL_ROUNDS = 12;
const MAX_VIDEO_WAIT_ROUNDS = 25;
const POLL_INTERVAL_MS = 5000;
const IMAGE_CONCURRENCY = 2;
const IMAGE_STAGGER_MS = 300;
const VIDEO_CONCURRENCY = 2;
const MAX_INSTRUCTION = 12000;
const PROVIDER_TASK_ID = /^[-a-zA-Z0-9_]{3,200}$/;

const newId = (): string => globalThis.crypto.randomUUID();
const now = (): string => new Date().toISOString();

const CONCRETE_SCRIPT_STYLES = ['写实短剧', '卡通剧情', '长叙事'] as const;

const isConcreteScriptStyle = (value: unknown): value is string =>
  typeof value === 'string' &&
  (CONCRETE_SCRIPT_STYLES as readonly string[]).includes(value);

const styleVisualDirective = (style: string | undefined): string => {
  if (style === '卡通剧情') {
    return '2D 二维平面手绘大色块动画，干净利落的 2D 线条与鲜活扁平绘本质感，禁止 3D 立体建模渲染，非真人照片';
  }
  if (style === '长叙事') {
    return '电影感 3D 宏观场景融合 3D 生物荧光医学微观机制可视化，深邃影院蓝暗底搭配暖金与青绿发光粒子，画面纯净无密集文字标签，原创虚构 3D 角色，非真人照片';
  }
  return '3D 电影质感三维动画，柔和立体光影与细腻材质，原创虚构 3D 动画角色，非真人照片、禁止摄影写实';
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRunKind(value: string): value is RunKind {
  return (RUN_KINDS as readonly string[]).includes(value);
}

/** 供 execute 内部使用的暂停信号（不是对外异常）。 */
class WorkflowPausedError extends Error {}

/** 供应商仍在生成：本轮轮询到点释放，任务回到队列等下次接管继续查询（不是失败）。 */
class VideoStillGeneratingError extends Error {}

/** 任务启动后内容被改到新版本：旧任务结果一律丢弃，不写回当前版本。 */
class StaleTaskError extends Error {}

/** 另一台实例正在合成成片：本任务让路回队列，等锁释放后继续（已渲分片已落库，不会白干）。 */
class ComposeBusyError extends Error {}

/** 让路后的冷却时间：避开同时抢占，也给在跑的实例留出完成一片的时间。 */
const COMPOSE_BUSY_DELAY_MS = 45_000;

/** 合成组件不可用时允许换实例重试的次数（每次都会重跑整条 compose）。 */
const FFMPEG_RETRY_LIMIT = 4;
/** 合成超时最多续跑几轮（每轮自动降档），超过才判失败。 */
const COMPOSE_RETRY_LIMIT = 4;

@Injectable()
export class WorkshopWorkflowService implements OnApplicationBootstrap {
  private readonly logger = new Logger(WorkshopWorkflowService.name);
  private lastSweepAt = 0;

  constructor(
    private readonly store: WorkshopStore,
    private readonly tasks: WorkshopTaskService,
    private readonly providers: WorkshopProvidersService,
    private readonly media: WorkshopMediaService,
    private readonly agents: WorkshopAgentsService,
    private readonly preparation: WorkshopPreparationService,
    private readonly edit: WorkshopEditService,
    private readonly notify: WorkshopNotifyService,
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
  ) {}

  async queueRun(
    userId: string,
    projectId: string,
    dto: RunRequest,
  ): Promise<{ taskId: string }> {
    await this.tasks.assertIdle(projectId);
    const project = await this.store.get(userId, projectId);
    if (project.chatMode !== 'side') throw new BadRequestException(WORKFLOW_ONLY_MESSAGE);
    const kind = this.kindOf(dto.kind);
    if (['strategy', 'script', 'storyboard', 'content', 'all', 'chat'].includes(kind)) {
      this.preparation.assertStrategyReady(project);
    }
    // 0.5C 容器同一时刻只允许一个成片在合成：第二个请求直接告知服务器繁忙。
    if (kind === 'compose') await this.tasks.assertComposeSlot(projectId);
    const instruction =
      typeof dto.instruction === 'string' ? dto.instruction.trim() : '';
    if (instruction.length > MAX_INSTRUCTION) {
      throw new BadRequestException('需求描述不能超过 12000 字');
    }
    const clipId = dto.clipId ? String(dto.clipId) : null;
    const regenerate = dto.regenerate === true;
    const inputVersion = project.contentVersion || 1;
    const taskId = await this.tasks.enqueue(userId, projectId, kind, {
      kind,
      clipId,
      regenerate,
      instruction,
      inputVersion,
    });
    const startedAt = now();
    try {
      await this.store.update(userId, projectId, (body) => {
        if (instruction) {
          const message: ChatMessage = {
            role: 'user',
            text: instruction.slice(0, MAX_INSTRUCTION),
            at: startedAt,
          };
          body.messages = [...(body.messages || []), message].slice(-400);
        }
        body.status = 'running';
        body.error = null;
        body.phase = KIND_PHASE[kind];
        body.task = { id: taskId, kind, regenerate, startedAt };
        body.productionRequest = null;
        recordEvent(body, `开始${ACTION_LABEL[kind]}`);
      });
    } catch (error) {
      await this.tasks.markFailed(taskId, this.describe(error));
      throw error;
    }
    const payload: RunPayload = { kind, clipId, regenerate, instruction, inputVersion };
    void this.execute(userId, projectId, taskId, payload).catch((error: unknown) => {
      this.logger.error(`后台任务异常退出：${this.describe(error)}`);
    });
    return { taskId };
  }

  async pause(userId: string, projectId: string): Promise<{ ok: true }> {
    await this.store.get(userId, projectId);
    const paused = await this.tasks.pauseProject(projectId);
    await this.store.update(userId, projectId, (body) => {
      body.status = 'paused';
      body.task = null;
      const run = body.autoRun;
      if (run && run.status === 'running') {
        body.autoRun = {
          ...run,
          status: 'stopped',
          step: 'stopped',
          label: '已暂停',
          stoppedAt: now(),
          updatedAt: now(),
        };
      }
      recordEvent(
        body,
        paused
          ? '已暂停，已提交的远程任务将保留，可稍后恢复查询'
          : '当前没有运行中的任务，自动模式已停止',
        'warning',
      );
    });
    return { ok: true };
  }

  async startAuto(
    userId: string,
    projectId: string,
    input: { style?: string; direction?: string },
  ): Promise<{ started: true; runId: string }> {
    await this.tasks.assertIdle(projectId);
    const project = await this.store.get(userId, projectId);
    if (project.chatMode !== 'side') throw new BadRequestException(WORKFLOW_ONLY_MESSAGE);
    this.preparation.assertStrategyReady(project);
    const runId = newId();
    const style = typeof input?.style === 'string' ? input.style : '';
    const direction = typeof input?.direction === 'string' ? input.direction : '';
    const inputVersion = project.contentVersion || 1;
    const taskId = await this.tasks.enqueue(userId, projectId, 'all', {
      kind: 'all',
      clipId: null,
      regenerate: false,
      instruction: '',
      style,
      direction,
      autoRunId: runId,
      inputVersion,
    });
    const startedAt = now();
    try {
      await this.store.update(userId, projectId, (body) => {
        body.autoRun = {
          id: runId,
          status: 'running',
          step: 'strategy',
          label: AUTO_LABEL.strategy,
          startedAt,
          updatedAt: startedAt,
        };
        body.status = 'running';
        body.error = null;
        body.task = null;
        recordEvent(
          body,
          '自动模式启动：将连续完成策略、剧本、分镜、生图、视频与成片',
        );
      });
    } catch (error) {
      await this.tasks.markFailed(taskId, this.describe(error));
      throw error;
    }
    const payload: RunPayload = {
      kind: 'all',
      clipId: null,
      regenerate: false,
      instruction: '',
      style,
      direction,
      autoRunId: runId,
      inputVersion,
    };
    void this.execute(userId, projectId, taskId, payload).catch((error: unknown) => {
      this.logger.error(`自动模式异常退出：${this.describe(error)}`);
    });
    return { started: true, runId };
  }

  async recoverClip(
    userId: string,
    projectId: string,
    clipId: string,
    taskId: string,
  ): Promise<WorkshopProjectBody> {
    const value = String(taskId ?? '').trim();
    if (!PROVIDER_TASK_ID.test(value)) {
      throw new BadRequestException('原任务 ID 格式无效');
    }
    const { body } = await this.store.update(userId, projectId, (current) => {
      if (current.chatMode !== 'side') throw new BadRequestException(WORKFLOW_ONLY_MESSAGE);
      const clip = (current.clips || []).find((item) => item.id === clipId);
      if (!clip) throw new BadRequestException('找不到这个分段');
      clip.taskId = value;
      clip.state = 'generating';
      clip.error = null;
      recordEvent(current, `${clip.title}已登记原任务，下一步可恢复查询`);
    });
    return body;
  }

  /** 定时巡检用：批量接管所有项目里租约过期的工作流任务。 */
  async resumeAllStale(limit = 10): Promise<number> {
    const rows = await this.tasks.staleCandidates([...RUN_KINDS], limit);
    let resumed = 0;
    for (const row of rows) {
      const owner = await this.ownerOf(row.projectId);
      if (!owner) continue;
      const claimed = await this.tasks.claim(row.id);
      if (!claimed) continue;
      const payload = this.payloadOf(claimed.payload, claimed.kind);
      void this.execute(owner, row.projectId, claimed.id, payload, claimed).catch(
        (error: unknown) => {
          this.logger.error(`巡检续跑任务失败：${this.describe(error)}`);
        },
      );
      resumed += 1;
    }
    return resumed;
  }

  /** 启动后接管上次进程遗留的任务（含已提交到供应商、等待轮询的视频），不依赖用户打开页面。 */
  async onApplicationBootstrap(): Promise<void> {
    void this.resumeAllStale().catch((error: unknown) => {
      this.logger.error(`启动接管工作流任务失败：${this.describe(error)}`);
    });
  }

  /** 前端拉 bootstrap 时顺带推进遗留任务（限频），用户切页面或关掉再回来都不会让已提交的任务停住。 */
  sweepStaleIfDue(intervalMs = 60_000): void {
    const nowMs = Date.now();
    if (nowMs - this.lastSweepAt < intervalMs) return;
    this.lastSweepAt = nowMs;
    void this.resumeAllStale().catch((error: unknown) => {
      this.logger.warn(`巡检接管工作流任务失败：${this.describe(error)}`);
    });
  }

  async resumeIfStale(projectId: string): Promise<void> {
    const candidate = await this.tasks.staleCandidate(projectId, [...RUN_KINDS]);
    if (!candidate) return;
    await this.resumeCandidate(candidate);
  }

  /** 接管单个已过期的工作流任务；ownerId 可由调用方复用，避免重复查询。 */
  async resumeCandidate(candidate: ActiveTaskRow, ownerId?: string | null): Promise<void> {
    const owner = ownerId === undefined ? await this.ownerOf(candidate.projectId) : ownerId;
    if (!owner) return;
    const claimed = await this.tasks.claim(candidate.id);
    if (!claimed) return;
    const payload = this.payloadOf(claimed.payload, claimed.kind);
    void this.execute(owner, candidate.projectId, candidate.id, payload, claimed).catch(
      (error: unknown) => {
        this.logger.error(`续跑任务失败：${this.describe(error)}`);
      },
    );
  }

  // ---------------------------------------------------------------- execute

  /** 任务输入的内容版本：异步结果只写回同一版本，避免旧任务覆盖新版本。 */
  private readonly taskVersions = new Map<string, number>();

  /** 当前进程内任务执行权（attempt）映射：旧执行者失去租约后不能续租或回写。 */
  private readonly taskExecutions = new Map<string, TaskExecution>();

  /** 心跳续租失败记录：按 taskId 隔离，检查点优先抛出并中止后续写入/付费调用。 */
  private readonly heartbeatErrors = new Map<string, Error>();

  /** 切换单分镜的活跃图片/视频版本指针，保留全部历史并同步后续合成输入。 */
  async activateClipVersion(
    userId: string,
    projectId: string,
    clipId: string,
    input: { kind?: unknown; versionId?: unknown },
  ): Promise<WorkshopProjectBody> {
    const kind: ClipVersionKind | null =
      input?.kind === 'image' || input?.kind === 'video' ? input.kind : null;
    if (!kind) throw new BadRequestException('版本媒体类型无效');
    const versionId = String(input?.versionId ?? '').trim();
    if (!versionId) throw new BadRequestException('缺少要切换的历史版本');
    const { body } = await this.store.update(userId, projectId, (current) => {
      if (current.chatMode !== 'side') throw new BadRequestException(WORKFLOW_ONLY_MESSAGE);
      if (current.status === 'running') {
        throw new ConflictException('正在生成中，请等待当前任务结束后再切换版本');
      }
      const clip = (current.clips || []).find((row) => row.id === clipId);
      if (!clip) throw new NotFoundException('找不到分镜');
      const createdAt = now();
      const activation = activateClipVersionInClip(clip, kind, versionId, { createdAt });
      if (!activation) throw new NotFoundException('找不到该历史版本');
      if (!activation.changed) {
        return {
          clipTitle: clip.title,
          version: activation.version,
          changed: false,
          clearedVideo: false,
        };
      }
      let clearedVideo = false;
      if (kind === 'image') {
        if (clip.video || (clip.videoVersions || []).length > 0) {
          deactivateClipVersions(clip, 'video', {
            createdAt,
            legacyPrompt: basePromptOfClip(clip, 'video'),
          });
        }
        if (clip.video) {
          clip.video = null;
          clip.taskId = null;
          clearedVideo = true;
        }
        clip.state = 'image_ready';
        clip.error = null;
      } else {
        clip.state = 'done';
        clip.error = null;
      }
      invalidate(current);
      current.status = 'ready';
      const label = kind === 'image' ? '参考图片' : '视频片段';
      recordEvent(
        current,
        clearedVideo
          ? `已将「${clip.title}」${label}切换为 v${activation.version.version}，历史视频已保留，需重新激活或生成视频后再出片`
          : `已将「${clip.title}」${label}切换为 v${activation.version.version}，后续出片将使用该版本`,
        'info',
      );
      return {
        clipTitle: clip.title,
        version: activation.version,
        changed: true,
        clearedVideo,
      };
    });
    return body;
  }

  private rememberTaskVersion(taskId: string, inputVersion: number | undefined, fallback: number): void {
    const value =
      typeof inputVersion === 'number' && inputVersion > 0 ? inputVersion : fallback;
    if (this.taskVersions.size > 200) {
      const oldest = this.taskVersions.keys().next().value;
      if (typeof oldest === 'string') this.taskVersions.delete(oldest);
    }
    this.taskVersions.set(taskId, value);
  }

  /** 内容版本已变化时丢弃旧任务的写入，不覆盖当前版本。 */
  private guardWrite(taskId: string, current: WorkshopProjectBody, label: string): boolean {
    if (this.heartbeatErrors.has(taskId)) return false;
    const execution = this.taskExecutions.get(taskId);
    if (current.task && current.task.id !== taskId) return false;
    const currentAttempt =
      current.task?.id === taskId && typeof current.task.attempt === 'number'
        ? current.task.attempt
        : current.lastTaskAttempt;
    if (execution && typeof currentAttempt === 'number' && currentAttempt !== execution.attempt) {
      this.logger.warn(`旧执行者（attempt=${execution.attempt}）跳过回写：任务 ${taskId} 已由新轮次接管`);
      return false;
    }
    const expected = this.taskVersions.get(taskId);
    if (!isStaleTaskVersion(expected, current.contentVersion)) return true;
    recordEvent(
      current,
      `${label}：内容已更新到 v${current.contentVersion}，旧任务（v${expected}）的结果已丢弃`,
      'warning',
    );
    return false;
  }

  /** stage 入口检查：任务开始后内容被改过就停止，不再继续生成。 */
  private async assertTaskVersion(
    userId: string,
    projectId: string,
    taskId: string,
  ): Promise<void> {
    const expected = this.taskVersions.get(taskId);
    if (expected === undefined) return;
    const body = await this.store.get(userId, projectId);
    if (isStaleTaskVersion(expected, body.contentVersion)) {
      throw new StaleTaskError(
        `内容已更新到 v${body.contentVersion}，本任务（v${expected}）已停止，结果不会写入`,
      );
    }
  }

  private async execute(
    userId: string,
    projectId: string,
    taskId: string,
    payload: RunPayload,
    claimedRow?: Awaited<ReturnType<WorkshopTaskService['claim']>>,
  ): Promise<void> {
    let claimed = claimedRow;
    if (!claimed) {
      claimed = await this.tasks.claim(taskId);
      if (!claimed) {
        this.logger.warn(`任务 ${taskId} 未取得租约，跳过执行`);
        return;
      }
    }
    const execution: TaskExecution = { taskId, attempt: claimed.attempts };
    this.taskExecutions.set(taskId, execution);
    this.heartbeatErrors.delete(taskId);
    const heartbeat = new ControlledHeartbeat({
      tasks: this.tasks,
      taskId,
      execution,
      intervalMs: 30_000,
      leaseMs: TASK_LEASE_MS,
      deadlineAtMs: Date.now() + 25 * 60_000,
      onLost: (error: Error): void => {
        this.heartbeatErrors.set(taskId, error);
        this.logger.error(
          `任务 ${taskId} 心跳续租失败，停止后续执行：${this.describe(error)}`,
        );
      },
    });
    heartbeat.start();
    const startedAt = now();
    const knownVersion = payload.inputVersion;
    if (typeof knownVersion === 'number' && knownVersion > 0) {
      this.rememberTaskVersion(taskId, knownVersion, knownVersion);
    } else {
      const snapshot = await this.store.get(userId, projectId).catch(() => null);
      this.rememberTaskVersion(taskId, undefined, snapshot?.contentVersion ?? 1);
    }
    try {
      await this.store.update(userId, projectId, (body) => {
        body.status = 'running';
        body.error = null;
        body.phase = KIND_PHASE[payload.kind];
        body.task = {
          id: taskId,
          kind: payload.kind,
          regenerate: payload.regenerate,
          startedAt,
          attempt: execution.attempt,
        };
        body.lastTaskAttempt = execution.attempt;
        body.productionRequest = null;
      });
      await this.tasks.setProgress(
        taskId,
        KIND_PHASE[payload.kind],
        0,
        undefined,
        execution,
      );
      await this.runKind(userId, projectId, taskId, payload);
      const marked = await this.tasks.markDone(taskId, execution);
      if (marked === false) throw new TaskExecutionLostError('任务完成前已失去执行权');
      await this.store.update(userId, projectId, (body) => {
        if (!this.guardWrite(taskId, body, '本次任务')) return;
        body.task = null;
        const run = body.autoRun;
        const isAutoRun =
          payload.kind === 'all' &&
          Boolean(run) &&
          run?.status === 'running' &&
          run?.id === payload.autoRunId;
        if (isAutoRun && run) {
          const finishedAt = now();
          body.status = 'review';
          body.phase = 'review';
          body.review = null;
          body.autoRun = {
            ...run,
            status: 'done',
            step: 'review',
            label: AUTO_LABEL.review,
            updatedAt: finishedAt,
            finishedAt,
            artifact: body.artifact?.url ?? undefined,
          };
          recordEvent(
            body,
            '自动模式已完成全流程，请人工完成医学审核：自动完成不代表医学审核通过',
            'warning',
          );
        } else {
          body.status = this.terminalStatus(body);
          if (body.artifact) body.phase = 'review';
          recordEvent(body, '本次任务已完成');
        }
      });
      await this.notify.taskFinished({
        userId,
        projectId,
        taskId,
        kind: payload.kind,
        ok: true,
      });
    } catch (error) {
      if (error instanceof StaleTaskError) {
        // 内容已经改到新版本：旧任务结果不得写入，也不标记失败（不是用户的错）。
        await this.store
          .update(userId, projectId, (body) => {
            if (body.task && body.task.id !== taskId) return;
            if (typeof body.lastTaskAttempt === 'number' && body.lastTaskAttempt !== execution.attempt) {
              return;
            }
            if (body.task?.id === taskId) {
              body.task = null;
              body.status = 'ready';
              const run = body.autoRun;
              if (run && run.status === 'running') {
                const at = now();
                body.autoRun = {
                  ...run,
                  status: 'stopped',
                  step: 'stopped',
                  label: '已停止',
                  stoppedAt: at,
                  updatedAt: at,
                };
              }
            }
            recordEvent(body, error.message, 'warning');
          })
          .catch(() => undefined);
        await this.tasks.markDone(taskId, execution);
        this.logger.warn(`任务 ${taskId} 因内容版本变化被丢弃：${error.message}`);
        return;
      }
      if (error instanceof TaskExecutionLostError) {
        this.logger.warn(`任务 ${taskId} 已失去执行权，旧执行者停止回写与通知`);
        return;
      }
      if (error instanceof VideoStillGeneratingError) {
        // 供应商还在生成：任务回队列（providerTaskId 仍在 clip.taskId 里），
        // 由 resumeIfStale / 巡检接管继续查询；项目保持进行中，不通知失败。
        await this.tasks.requeue(taskId, 0, execution);
        this.logger.log(`任务 ${taskId} 释放等待视频供应商，稍后自动继续查询`);
        return;
      }
      if (error instanceof ComposeBusyError) {
        // 已经 requeue 并设了冷却期，这里不能再标失败（否则用户看到的是失败而不是等待）。
        this.logger.log(
          `任务 ${taskId} 让路给正在合成的成片，${COMPOSE_BUSY_DELAY_MS / 1000}s 后再试`,
        );
        return;
      }
      if (error instanceof FfmpegUnavailableError) {
        const attempts = await this.tasks.attemptsOf(taskId);
        if (attempts < FFMPEG_RETRY_LIMIT) {
          await this.tasks.requeue(taskId, 0, execution);
          this.logger.warn(
            `任务 ${taskId} 所在实例没有可用的 FFmpeg，已放回队列换实例重试（第 ${attempts} 次）`,
          );
          return;
        }
      }
      if (error instanceof FfmpegTimeoutError) {
        const used = await this.store
          .get(userId, projectId)
          .then((body) => body.composeAttempts ?? 0)
          .catch(() => 0);
        if (used < COMPOSE_RETRY_LIMIT) {
          // 合成是长任务：0.5C 容器单轮跑不完时不判失败，降档后放回队列，
          // 由 bootstrap 巡检 / resumeIfStale 接管继续，用户关掉页面也会跑完。
          await this.store.update(userId, projectId, (body) => {
            body.composeAttempts = used + 1;
          });
          await this.tasks.requeue(taskId, 0, execution);
          this.logger.warn(
            `任务 ${taskId} 合成超时，已降档放回队列续跑（第 ${used + 1} 次）`,
          );
          return;
        }
      }
      await this.failTask(userId, projectId, taskId, payload, error, execution);
    } finally {
      heartbeat.stop();
      this.heartbeatErrors.delete(taskId);
      this.taskExecutions.delete(taskId);
    }
  }

  private async failTask(
    userId: string,
    projectId: string,
    taskId: string,
    payload: RunPayload,
    error: unknown,
    execution?: TaskExecution,
  ): Promise<void> {
    const paused = error instanceof WorkflowPausedError;
    const message = this.describe(error);
    try {
      const updated = paused
        ? await this.tasks.markPaused(taskId, execution)
        : await this.tasks.markFailed(taskId, message, execution);
      if (updated === false) {
        this.logger.warn(`任务 ${taskId} 已失去执行权或已结束，旧执行者跳过失败回写与通知`);
        return;
      }
    } catch (stateError) {
      this.logger.error(`更新任务状态失败：${this.describe(stateError)}`);
    }
    if (!paused) this.logger.error(`任务 ${taskId} 失败：${message}`);
    try {
      await this.store.update(userId, projectId, (body) => {
        if (body.task && body.task.id !== taskId) return;
        if (execution && typeof body.lastTaskAttempt === 'number' && body.lastTaskAttempt !== execution.attempt) {
          return;
        }
        if (
          execution &&
          body.task?.id === taskId &&
          typeof body.task.attempt === 'number' &&
          body.task.attempt !== execution.attempt
        ) {
          return;
        }
        body.task = null;
        body.status = paused ? 'paused' : 'failed';
        body.error = paused ? null : message;
        const run = body.autoRun;
        if (
          payload.autoRunId &&
          run &&
          run.status === 'running' &&
          run.id === payload.autoRunId
        ) {
          const at = now();
          const next: AutoRunState = paused
            ? { ...run, status: 'stopped', stoppedAt: at, updatedAt: at }
            : {
                ...run,
                status: 'failed',
                error: message,
                failedAt: at,
                updatedAt: at,
              };
          body.autoRun = next;
        }
        recordEvent(
          body,
          paused ? '任务已暂停，已完成步骤已保存' : message,
          paused ? 'warning' : 'error',
        );
      });
    } catch (persistError) {
      this.logger.error(`写入失败状态失败：${this.describe(persistError)}`);
    }
    if (!paused) {
      await this.notify.taskFinished({
        userId,
        projectId,
        taskId,
        kind: payload.kind,
        ok: false,
        error: message,
      });
    }
  }

  // ----------------------------------------------------------------- stages

  private async runKind(
    userId: string,
    projectId: string,
    taskId: string,
    payload: RunPayload,
  ): Promise<void> {
    const direction = payload.direction || payload.instruction;
    await this.assertTaskVersion(userId, projectId, taskId);
    switch (payload.kind) {
      case 'strategy':
        await this.runStrategyStage(userId, projectId, taskId, payload.instruction, payload.autoRunId);
        return;
      case 'script':
        await this.runScriptStage(userId, projectId, taskId, direction, payload.style, payload.autoRunId);
        return;
      case 'storyboard':
        await this.runStoryboardStage(userId, projectId, taskId, direction, payload.autoRunId);
        return;
      case 'content':
      case 'chat':
        await this.runContentStage(userId, projectId, taskId, payload.instruction, direction, payload.style, payload.autoRunId);
        return;
      case 'images':
        await this.runImagesStage(userId, projectId, taskId, payload.clipId, payload.regenerate, payload.autoRunId);
        return;
      case 'videos':
        await this.runVideosStage(userId, projectId, taskId, payload.clipId, payload.regenerate, payload.autoRunId);
        return;
      case 'compose':
        await this.runComposeStage(userId, projectId, taskId, payload.autoRunId);
        return;
      case 'all': {
        await this.runContentStage(userId, projectId, taskId, payload.instruction, direction, payload.style, payload.autoRunId);
        await this.runImagesStage(userId, projectId, taskId, null, false, payload.autoRunId);
        const pending = await this.runVideosStage(userId, projectId, taskId, null, false, payload.autoRunId);
        if (pending > 0) {
          await this.store.update(userId, projectId, (body) => {
            recordEvent(
              body,
              `仍有 ${pending} 段视频在供应商队列中，已保留任务 ID，稍后刷新详情继续查询`,
              'warning',
            );
          });
          return;
        }
        await this.runComposeStage(userId, projectId, taskId, payload.autoRunId);
        return;
      }
      default:
        throw new BadRequestException('执行类型无效');
    }
  }

  private async runStrategyStage(
    userId: string,
    projectId: string,
    taskId: string,
    instruction: string,
    autoRunId?: string,
  ): Promise<void> {
    await this.checkpoint(taskId);
    await this.setAutoStep(userId, projectId, autoRunId, 'strategy');
    const body = await this.store.get(userId, projectId);
    const requirement =
      instruction ||
      body.brief ||
      body.materials ||
      `请为患教项目《${body.title}》制定创作策略`;
    await this.agents.runStrategy(userId, projectId, requirement);
    const latest = await this.store.get(userId, projectId);
    this.taskVersions.set(taskId, latest.contentVersion || 1);
    await this.finishStage(userId, projectId, taskId, 'strategy', PHASE_PROGRESS.strategy);
  }

  private async resolveScriptStyle(
    userId: string,
    projectId: string,
    body: WorkshopProjectBody,
    requestedStyle: string | undefined,
  ): Promise<string> {
    if (isConcreteScriptStyle(requestedStyle)) {
      if (body.style !== requestedStyle) {
        await this.store.update(userId, projectId, (current) => {
          current.style = requestedStyle;
        });
      }
      return requestedStyle;
    }
    if (isConcreteScriptStyle(body.style)) return body.style;

    const rawRecommended = body.strategyPlan?.recommendedStyle;
    const recommended = isConcreteScriptStyle(rawRecommended) ? rawRecommended : null;
    const resolved =
      recommended ||
      CONCRETE_SCRIPT_STYLES[Math.floor(Math.random() * CONCRETE_SCRIPT_STYLES.length)];
    const reason = recommended
      ? String(body.strategyPlan?.recommendedStyleReason || '').trim().slice(0, 160)
      : '';

    await this.store.update(userId, projectId, (current) => {
      current.style = resolved;
      recordEvent(
        current,
        recommended
          ? `自动模式已由 AI 选定风格：${resolved}${reason ? `（${reason}）` : ''}`
          : `自动模式随机选定风格：${resolved}`,
        'info',
      );
    });
    return resolved;
  }

  private async runScriptStage(
    userId: string,
    projectId: string,
    taskId: string,
    direction: string,
    style: string | undefined,
    autoRunId?: string,
  ): Promise<void> {
    await this.checkpoint(taskId);
    await this.setAutoStep(userId, projectId, autoRunId, 'script');
    const body = await this.store.get(userId, projectId);
    if (!body.strategyPlan) throw new Error('请先生成患教策略，再撰写剧本');
    const resolvedStyle = await this.resolveScriptStyle(
      userId,
      projectId,
      body,
      style,
    );
    await this.agents.runScript(userId, projectId, {
      style: resolvedStyle,
      direction,
    });
    const latest = await this.store.get(userId, projectId);
    this.taskVersions.set(taskId, latest.contentVersion || 1);
    await this.finishStage(userId, projectId, taskId, 'script', PHASE_PROGRESS.script);
  }

  private async runStoryboardStage(
    userId: string,
    projectId: string,
    taskId: string,
    direction: string,
    autoRunId?: string,
  ): Promise<void> {
    await this.checkpoint(taskId);
    await this.setAutoStep(userId, projectId, autoRunId, 'storyboard');
    const body = await this.store.get(userId, projectId);
    if (!body.scriptPlan) throw new Error('请先生成科普剧本，再拆解分镜');
    await this.agents.runStoryboard(userId, projectId, {
      duration: body.duration,
      direction,
    });
    const latest = await this.store.get(userId, projectId);
    this.taskVersions.set(taskId, latest.contentVersion || 1);
    await this.finishStage(userId, projectId, taskId, 'storyboard', PHASE_PROGRESS.storyboard);
  }

  private async runContentStage(
    userId: string,
    projectId: string,
    taskId: string,
    instruction: string,
    direction: string,
    style: string | undefined,
    autoRunId?: string,
  ): Promise<void> {
    let body = await this.store.get(userId, projectId);
    if (!body.strategyPlan) {
      await this.runStrategyStage(userId, projectId, taskId, instruction, autoRunId);
      body = await this.store.get(userId, projectId);
    }
    if (!body.selectedStrategyId) {
      const pick =
        body.strategyPlan?.recommendedId ||
        body.strategyPlan?.options?.[0]?.id ||
        '';
      if (!pick) throw new Error('策略未返回可选择的方案');
      await this.store.update(userId, projectId, (current) => {
        current.selectedStrategyId = pick;
      });
      body = await this.store.get(userId, projectId);
    }
    if (!body.scriptPlan) {
      const resolvedStyle = await this.resolveScriptStyle(
        userId,
        projectId,
        body,
        style,
      );
      await this.runScriptStage(
        userId,
        projectId,
        taskId,
        direction,
        resolvedStyle,
        autoRunId,
      );
      body = await this.store.get(userId, projectId);
    }
    if (!(body.clips || []).length) {
      await this.runStoryboardStage(userId, projectId, taskId, direction, autoRunId);
      body = await this.store.get(userId, projectId);
    }
    if (!(body.clips || []).length) throw new Error('分镜没有返回任何镜头');
    await this.finishStage(userId, projectId, taskId, 'content', PHASE_PROGRESS.content);
  }

  private async runImagesStage(
    userId: string,
    projectId: string,
    taskId: string,
    clipId: string | null,
    regenerate: boolean,
    autoRunId?: string,
  ): Promise<void> {
    await this.checkpoint(taskId);
    await this.setAutoStep(userId, projectId, autoRunId, 'images');
    await this.store.update(userId, projectId, (body) => {
      body.phase = 'images';
      body.status = 'running';
    });
    const project = await this.ensureCharacterImage(userId, projectId, taskId);
    if (!(project.clips || []).length) throw new Error('请先生成或录入分镜');
    const targets = (project.clips || []).filter((clip) => {
      if (clipId && clip.id !== clipId) return false;
      return regenerate || !clip.image;
    });
    if (!targets.length) {
      await this.finishStage(userId, projectId, taskId, 'images', PHASE_PROGRESS.images);
      return;
    }
    const targetIds = new Set(targets.map((clip) => clip.id));
    await this.store.update(userId, projectId, (current) => {
      for (const clip of current.clips || []) {
        if (!targetIds.has(clip.id)) continue;
        clip.state = 'image_generating';
        clip.error = null;
      }
    });
    const referenceUrl = await this.referenceUrl(projectId, project.characterImage);
    let mocked = false;
    let nextImageStartAt = 0;
    const staggerImageStart = async (): Promise<void> => {
      const nowMs = Date.now();
      const startAt = Math.max(nowMs, nextImageStartAt);
      nextImageStartAt = startAt + IMAGE_STAGGER_MS;
      if (startAt > nowMs) await sleep(startAt - nowMs);
    };
    const failures = await this.runPool<Clip>(
      targets,
      IMAGE_CONCURRENCY,
      async (clip) => {
        await staggerImageStart();
        await this.checkpoint(taskId);
        const promptUsed = this.imagePromptOf(project, clip);
        const generated = await this.providers.image(promptUsed, {
          ratio: project.ratio,
          referenceUrl: referenceUrl ?? undefined,
        });
        if (generated.provider === 'mock') mocked = true;
        const name = `main-image-${newId()}.${generated.ext || 'png'}`;
        await this.media.put(
          userId,
          projectId,
          name,
          generated.buffer,
          generated.mime || 'image/png',
        );
        const url = mediaUrl(projectId, name);
        await this.store.update(userId, projectId, (current) => {
          if (!this.guardWrite(taskId, current, `${clip.title}分镜图`)) return;
          const target = (current.clips || []).find((item) => item.id === clip.id);
          if (!target) return;
          const createdAt = now();
          appendClipVersion(target, 'image', {
            url,
            prompt: promptUsed,
            createdAt,
            source: regenerate ? 'regenerate' : 'initial',
          });
          target.image = url;
          target.state = 'image_ready';
          target.error = null;
          if (regenerate) {
            if (target.video || (target.videoVersions || []).length > 0) {
              deactivateClipVersions(target, 'video', {
                createdAt,
                legacyPrompt: basePromptOfClip(target, 'video'),
              });
            }
            target.video = null;
            target.taskId = null;
          }
          recordEvent(current, `${clip.title}分镜图已保存`);
        });
      },
    );
    await this.checkpoint(taskId);
    for (const failure of failures) {
      await this.store.update(userId, projectId, (current) => {
        if (!this.guardWrite(taskId, current, `${failure.item.title}分镜图`)) return;
        const target = (current.clips || []).find((item) => item.id === failure.item.id);
        if (!target) return;
        target.state = target.image ? 'image_ready' : 'failed';
        target.error = failure.error;
        recordEvent(current, `${failure.item.title}分镜图生成失败`, 'error');
      });
    }
    if (mocked) {
      await this.store.update(userId, projectId, (current) => {
        recordEvent(current, '当前使用模拟图片供应商，未调用付费模型', 'warning');
      });
    }
    if (regenerate) {
      await this.store.update(userId, projectId, (current) => {
        invalidate(current);
        this.taskVersions.set(taskId, current.contentVersion || 1);
      });
    }
    await this.finishStage(userId, projectId, taskId, 'images', PHASE_PROGRESS.images);
    if (failures.length) {
      const detail = failures
        .map((item) => `${item.item.title}：${item.error}`)
        .join('；');
      throw new Error(
        `并行生图完成，${targets.length - failures.length}/${targets.length} 张成功；${detail}`,
      );
    }
  }

  private async runVideosStage(
    userId: string,
    projectId: string,
    taskId: string,
    clipId: string | null,
    regenerate: boolean,
    autoRunId?: string,
  ): Promise<number> {
    await this.checkpoint(taskId);
    await this.setAutoStep(userId, projectId, autoRunId, 'videos');
    await this.store.update(userId, projectId, (body) => {
      body.phase = 'videos';
      body.status = 'running';
      if (regenerate) {
        invalidate(body);
        this.taskVersions.set(taskId, body.contentVersion || 1);
      }
    });
    const project = await this.store.get(userId, projectId);
    const scoped = (project.clips || []).filter(
      (clip) => !clipId || clip.id === clipId,
    );
    if (!scoped.length) throw new Error('请先生成或录入分镜');
    const targets = scoped.filter(
      (clip) => regenerate || !(clip.video && clip.state === 'done'),
    );
    if (!targets.length) {
      await this.finishStage(userId, projectId, taskId, 'videos', PHASE_PROGRESS.videos);
      return 0;
    }
    const missing = targets.filter((clip) => !clip.image && !clip.taskId);
    if (missing.length) {
      throw new Error(`请先生成「${missing[0].title}」分镜图，再生成视频`);
    }
    const uncertain = targets.filter(
      (clip) => clip.state === 'uncertain' && !clip.taskId,
    );
    if (uncertain.length) {
      throw new Error(
        `「${uncertain[0].title}」的视频任务状态不确定，请先人工核实原任务，避免重复扣费`,
      );
    }
    const useMock = !this.providers.capabilities().video;
    if (useMock) {
      await this.store.update(userId, projectId, (current) => {
        recordEvent(current, '当前使用模拟视频供应商，未调用付费模型', 'warning');
      });
    }
    const referenceUrl = await this.referenceUrl(projectId, project.characterImage);
    const waiting: Clip[] = [];
    const pollOrWait = async (
      clip: Clip,
      providerTaskId: string,
      promptUsed: string,
    ): Promise<void> => {
      try {
        await this.pollClip(userId, projectId, taskId, clip, providerTaskId, promptUsed);
      } catch (error) {
        if (error instanceof VideoStillGeneratingError) {
          waiting.push(clip);
          return;
        }
        throw error;
      }
    };
    const failures = await this.runPool<Clip>(
      targets,
      VIDEO_CONCURRENCY,
      async (clip) => {
        await this.checkpoint(taskId);
        const promptUsed = this.videoPromptOf(project, clip);
        if (clip.taskId) {
          await pollOrWait(clip, clip.taskId, promptUsed);
          return;
        }
        if (useMock) {
          const generated = await this.providers.mockVideo(
            clip.duration || project.duration,
            project.ratio,
          );
          const name = `main-video-${newId()}.${generated.ext || 'mp4'}`;
          await this.media.put(
            userId,
            projectId,
            name,
            generated.buffer,
            generated.mime || 'video/mp4',
          );
          const url = mediaUrl(projectId, name);
          await this.store.update(userId, projectId, (current) => {
            if (!this.guardWrite(taskId, current, `${clip.title}视频片段`)) return;
            const target = (current.clips || []).find((item) => item.id === clip.id);
            if (!target) return;
            const createdAt = now();
            const hadVideo = Boolean(target.video || (target.videoVersions || []).length);
            appendClipVersion(target, 'video', {
              url,
              prompt: promptUsed,
              createdAt,
              poster: target.image || undefined,
              duration: target.duration,
              source: hadVideo || regenerate ? 'regenerate' : 'initial',
            });
            target.video = url;
            target.state = 'done';
            target.error = null;
            recordEvent(current, `${clip.title}视频片段已保存`);
          });
          return;
        }
        // 提交前先落库一次，进程中断时可人工核实，避免重复扣费。
        await this.store.update(userId, projectId, (current) => {
          if (!this.guardWrite(taskId, current, `${clip.title}视频提交`)) return;
          const target = (current.clips || []).find((item) => item.id === clip.id);
          if (!target) return;
          target.state = 'submitting';
          target.error = null;
          recordEvent(current, `${clip.title}正在提交视频任务`);
        });
        await this.checkpoint(taskId);
        const submitted = await this.providers.videoSubmit(
          this.videoPromptOf(project, clip),
          {
            duration: clip.duration || project.duration,
            ratio: project.ratio,
            referenceUrl: referenceUrl ?? undefined,
          },
        );
        // 提交后立即持久化 taskId，这是防重复扣费的关键。
        await this.store.update(userId, projectId, (current) => {
          if (!this.guardWrite(taskId, current, `${clip.title}视频任务登记`)) return;
          const target = (current.clips || []).find((item) => item.id === clip.id);
          if (!target) return;
          target.taskId = submitted;
          target.state = 'generating';
          target.error = null;
          recordEvent(current, `${clip.title}视频任务已登记，等待生成`);
        });
        await pollOrWait(clip, submitted, promptUsed);
      },
    );
    await this.checkpoint(taskId);
    for (const failure of failures) {
      await this.store.update(userId, projectId, (current) => {
        if (!this.guardWrite(taskId, current, `${failure.item.title}视频`)) return;
        const target = (current.clips || []).find((item) => item.id === failure.item.id);
        if (!target) return;
        target.state = target.video ? 'done' : 'failed';
        target.error = failure.error;
        recordEvent(current, `${failure.item.title}视频生成失败`, 'error');
      });
    }
    if (waiting.length && !failures.length) {
      throw new VideoStillGeneratingError('视频仍在供应商侧生成');
    }
    await this.finishStage(userId, projectId, taskId, 'videos', PHASE_PROGRESS.videos);
    if (failures.length) {
      const detail = failures
        .map((item) => `${item.item.title}：${item.error}`)
        .join('；');
      throw new Error(
        `并行生成完成，${targets.length - failures.length}/${targets.length} 段成功；${detail}`,
      );
    }
    const latest = await this.store.get(userId, projectId);
    return targets.filter((clip) => {
      const target = (latest.clips || []).find((item) => item.id === clip.id);
      return Boolean(
        target && (target.state === 'generating' || target.state === 'submitting'),
      );
    }).length;
  }

  private async pollClip(
    userId: string,
    projectId: string,
    taskId: string,
    clip: Clip,
    providerTaskId: string,
    promptUsed: string,
  ): Promise<void> {
    for (let round = 0; round < POLL_ROUNDS; round += 1) {
      await this.checkpoint(taskId);
      const result = await this.providers.videoPoll(providerTaskId);
      await this.checkpoint(taskId);
      if (result.status === 'succeeded') {
        if (!result.url) throw new Error('供应商未返回视频地址');
        const buffer = await this.providers.download(result.url);
        const name = `main-video-${newId()}.mp4`;
        await this.media.put(userId, projectId, name, buffer, 'video/mp4');
        const url = mediaUrl(projectId, name);
        await this.store.update(userId, projectId, (current) => {
          if (!this.guardWrite(taskId, current, `${clip.title}视频结果`)) return;
          const target = (current.clips || []).find((item) => item.id === clip.id);
          if (!target) return;
          const createdAt = now();
          const hadVideo = Boolean(target.video || (target.videoVersions || []).length);
          appendClipVersion(target, 'video', {
            url,
            prompt: promptUsed,
            createdAt,
            poster: target.image || undefined,
            duration: target.duration,
            source: hadVideo ? 'regenerate' : 'initial',
          });
          target.video = url;
          target.state = 'done';
          target.error = null;
          recordEvent(current, `${clip.title}视频片段已保存`);
        });
        return;
      }
      if (result.status === 'failed') {
        const reason = result.reason || '视频供应商返回失败';
        await this.store.update(userId, projectId, (current) => {
          if (!this.guardWrite(taskId, current, `${clip.title}视频结果`)) return;
          const target = (current.clips || []).find((item) => item.id === clip.id);
          if (!target) return;
          target.state = target.video ? 'done' : 'failed';
          target.error = reason;
        });
        throw new Error(reason);
      }
      await this.store.update(userId, projectId, (current) => {
        if (!this.guardWrite(taskId, current, `${clip.title}视频轮询`)) return;
        const target = (current.clips || []).find((item) => item.id === clip.id);
        if (!target) return;
        target.state = 'generating';
      });
      if (round < POLL_ROUNDS - 1) await sleep(POLL_INTERVAL_MS);
    }
    // 供应商视频通常需要 2-5 分钟，而单轮只轮询 60 秒：未完成时把任务放回队列，
    // 由 resumeIfStale / 巡检继续接管，避免任务被标记完成后 clip 永远停在 generating。
    const row = await this.tasks.find(taskId);
    if ((row?.attempts ?? 0) >= MAX_VIDEO_WAIT_ROUNDS) {
      const reason = '视频生成等待超时（约 25 分钟），请重新生成本段';
      await this.store.update(userId, projectId, (current) => {
        const target = (current.clips || []).find((item) => item.id === clip.id);
        if (!target) return;
        target.state = target.video ? 'done' : 'failed';
        target.error = reason;
      });
      throw new Error(reason);
    }
    this.logger.log(
      `视频任务 ${providerTaskId} 仍在生成，已释放任务等待下次接管继续查询`,
    );
    throw new VideoStillGeneratingError('视频仍在供应商侧生成');
  }

  private async runComposeStage(
    userId: string,
    projectId: string,
    taskId: string,
    autoRunId?: string,
  ): Promise<void> {
    await this.checkpoint(taskId);
    await this.setAutoStep(userId, projectId, autoRunId, 'compose');
    const body = await this.store.get(userId, projectId);
    if (!(body.clips || []).length) throw new Error('请先生成或录入分镜');
    // 合成全局串行：抢不到锁就回队列让路，避免两个实例在 0.5C 上互相拖到函数超时。
    const acquired = await this.tasks.acquireComposeLock(taskId);
    if (!acquired) {
      await this.tasks.requeue(
        taskId,
        COMPOSE_BUSY_DELAY_MS,
        this.taskExecutions.get(taskId),
      );
      throw new ComposeBusyError('另一台实例正在合成成片');
    }
    try {
      await this.store.update(userId, projectId, (current) => {
        current.phase = 'compose';
        current.status = 'running';
      });
      // 合成超时续跑时按项目自身的计数逐级降档（不能用 attempts：视频等待也会消耗它）。
      const level = Math.min(body.composeAttempts ?? 0, 2);
      await this.edit.compose(
        userId,
        projectId,
        this.composeProgress(taskId),
        level,
        {
          checkpoint: () => this.checkpoint(taskId),
          // 每渲完一片立即落库并续锁：进程下一刻被杀也能从下一片继续。
          onSegment: async (state) => {
            await this.store.update(userId, projectId, (current) => {
              current.composeState = state;
            });
            await this.tasks.refreshComposeLock(taskId);
          },
        },
      );
      const latest = await this.store.get(userId, projectId);
      if (!latest.artifact) throw new Error('成片尚未生成，请稍后重试合成');
      if (latest.composeAttempts) {
        await this.store.update(userId, projectId, (current) => {
          current.composeAttempts = 0;
        });
      }
      await this.finishStage(userId, projectId, taskId, 'compose', PHASE_PROGRESS.compose);
    } finally {
      await this.tasks.releaseComposeLock(taskId).catch(() => undefined);
    }
  }

  // ---------------------------------------------------------------- helpers

  private async checkpoint(taskId: string): Promise<void> {
    const hbErr = this.heartbeatErrors.get(taskId);
    if (hbErr) throw hbErr;
    const execution = this.taskExecutions.get(taskId);
    const renewed = await this.tasks.heartbeat(taskId, undefined, execution);
    if (renewed === false) throw new TaskExecutionLostError('任务租约已失效或被接管');
    if (await this.tasks.isCancelled(taskId, execution)) {
      throw new WorkflowPausedError('任务已暂停');
    }
  }

  /**
   * 合成进度按 1% 粒度落库：ffmpeg 每秒产出几十条进度，逐条写库会打满连接池。
   * task.progress 仍是六阶段整体进度（区间 85–95，与 finishStage 的 PHASE_PROGRESS.compose 接上）；
   * 剪辑台进度条读的是 payload.exportProgress（合成真实比例 0–100）。
   */
  private composeProgress(taskId: string): (ratio: number) => void {
    let last = -1;
    const execution = this.taskExecutions.get(taskId);
    return (ratio: number) => {
      const clamped = Math.min(1, Math.max(0, ratio));
      const exportPercent = Math.round(clamped * 100);
      if (exportPercent <= last) return;
      last = exportPercent;
      void this.tasks
        .setProgress(
          taskId,
          'compose',
          Math.round(85 + clamped * 10),
          exportPercent,
          execution,
        )
        .catch(() => undefined);
    };
  }

  private async finishStage(
    userId: string,
    projectId: string,
    taskId: string,
    phase: string,
    progress: number,
  ): Promise<void> {
    const hbErr = this.heartbeatErrors.get(taskId);
    if (hbErr) throw hbErr;
    const execution = this.taskExecutions.get(taskId);
    const renewed = await this.tasks.heartbeat(taskId, undefined, execution);
    if (renewed === false) throw new TaskExecutionLostError('任务租约已失效或被接管');
    const progressed = await this.tasks.setProgress(
      taskId,
      phase,
      progress,
      undefined,
      execution,
    );
    if (progressed === false) throw new TaskExecutionLostError('任务进度回写失败，已失去执行权');
    await this.store.update(userId, projectId, (body) => {
      if (!this.guardWrite(taskId, body, '阶段进度')) return;
      body.phase = phase;
    });
  }

  private async setAutoStep(
    userId: string,
    projectId: string,
    runId: string | undefined,
    step: string,
  ): Promise<void> {
    if (!runId) return;
    await this.store.update(userId, projectId, (body) => {
      const run = body.autoRun;
      if (!run || run.status !== 'running' || run.id !== runId) return;
      body.autoRun = {
        ...run,
        status: 'running',
        step,
        label: AUTO_LABEL[step] || run.label,
        updatedAt: now(),
      };
    });
  }

  private async ensureCharacterImage(
    userId: string,
    projectId: string,
    taskId?: string,
  ): Promise<WorkshopProjectBody> {
    const body = await this.store.get(userId, projectId);
    if (body.characterImage) return body;
    if (taskId) await this.checkpoint(taskId);
    const generated = await this.providers.image(this.characterPromptOf(body), {
      ratio: body.ratio,
    });
    const name = `characters-v${body.contentVersion || 1}.${generated.ext || 'png'}`;
    await this.media.put(
      userId,
      projectId,
      name,
      generated.buffer,
      generated.mime || 'image/png',
    );
    if (taskId) await this.checkpoint(taskId);
    const { body: updated } = await this.store.update(userId, projectId, (current) => {
      current.characterImage = mediaUrl(projectId, name);
      if (generated.provider === 'mock') {
        recordEvent(current, '当前使用模拟图片供应商，未调用付费模型', 'warning');
      }
    });
    return updated;
  }

  /** 供应商访问不到内部 /media 路径，参考图要转成 data URI。 */
  private async referenceUrl(
    projectId: string,
    mediaPath: string | null,
  ): Promise<string | null> {
    if (!mediaPath) return null;
    const name = mediaPath.split('/').pop() || '';
    if (!name) return null;
    const record = await this.media.find(projectId, name);
    if (!record) return null;
    try {
      const buffer = await this.media.buffer(record);
      const mime = record.mime || 'image/png';
      return `data:${mime};base64,${buffer.toString('base64')}`;
    } catch (error) {
      this.logger.warn(`读取参考图失败：${this.describe(error)}`);
      return null;
    }
  }

  private characterPromptOf(body: WorkshopProjectBody): string {
    const base = (
      body.storyboardPlan?.characterPrompt ||
      body.characterPrompt ||
      ''
    ).trim();
    const style = body.scriptPlan?.style || body.style;
    return [
      `${styleVisualDirective(style)}。`,
      base ? `角色设定参考：${base}。` : '',
      '同一组原创虚构动画角色保持外观与服装一致，非真人，禁止可识别真实人物，不含文字。',
    ]
      .filter(Boolean)
      .join('');
  }

  private imagePromptOf(body: WorkshopProjectBody, clip: Clip): string {
    const base =
      clip.imagePrompt || clip.prompt || clip.visual || clip.title || '分镜画面';
    const style = body.scriptPlan?.style || body.style;
    return [
      styleVisualDirective(style),
      `原创虚构动画角色，非真人，禁止可识别真实人物，${body.ratio || '16:9'} 画幅。`,
      this.storyboardCharacter(body),
      base,
      '参考虚构角色保持外观与服装一致，不含字幕及文字。人物头顶上方保留充足呼吸留白，严禁裁切人物头顶或面部。',
    ]
      .filter(Boolean)
      .join('。');
  }

  private videoPromptOf(body: WorkshopProjectBody, clip: Clip): string {
    const base =
      clip.videoPrompt || clip.prompt || clip.visual || clip.title || '分镜画面';
    const style = body.scriptPlan?.style || body.style;
    return [
      styleVisualDirective(style),
      `原创虚构动画短视频，非真人，禁止可识别真实人物，${body.ratio || '16:9'} 画幅`,
      this.storyboardCharacter(body),
      base,
      clip.dialogue ? `严格按以下先后顺序依次开口说出台词，禁止颠倒说话人顺序：${clip.dialogue}` : '',
      '不含字幕文字',
      '人声对白清晰突出，仅保留轻柔一致的低音量环境音，不加喧宾夺主的强节奏背景音乐',
    ]
      .filter(Boolean)
      .join('。');
  }

  private storyboardCharacter(body: WorkshopProjectBody): string {
    return (
      body.storyboardPlan?.characterPrompt ||
      body.characterPrompt ||
      ''
    ).trim();
  }

  private terminalStatus(body: WorkshopProjectBody): string {
    if (body.artifact) {
      if (body.review?.decision === 'approved') return 'approved';
      if (body.review?.decision === 'changes') return 'changes';
      return 'review';
    }
    return (body.clips || []).length ? 'ready' : 'draft';
  }

  private async runPool<T>(
    items: T[],
    limit: number,
    worker: (item: T) => Promise<void>,
  ): Promise<PoolFailure<T>[]> {
    const failures: PoolFailure<T>[] = [];
    let fatal: { error: unknown } | null = null;
    let cursor = 0;
    const size = Math.max(1, Math.min(limit, items.length));
    const runners: Promise<void>[] = [];
    for (let index = 0; index < size; index += 1) {
      runners.push(
        (async (): Promise<void> => {
          while (cursor < items.length) {
            if (fatal) return;
            const current = cursor;
            cursor += 1;
            const item = items[current];
            try {
              await worker(item);
            } catch (error) {
              if (
                error instanceof WorkflowPausedError ||
                error instanceof TaskExecutionLostError ||
                error instanceof TaskDeadlineExceededError
              ) {
                fatal = fatal || { error };
                return;
              }
              failures.push({ item, error: this.describe(error) });
            }
          }
        })(),
      );
    }
    await Promise.all(runners);
    if (fatal) throw fatal.error;
    return failures;
  }

  private async ownerOf(projectId: string): Promise<string | null> {
    const rows = await this.db
      .select({ owner: sql<string | null>`(owner).user_id` })
      .from(projectTable)
      .where(eq(projectTable.id, projectId))
      .limit(1);
    const owner = rows.length ? rows[0].owner : null;
    return typeof owner === 'string' && owner ? owner : null;
  }

  private payloadOf(raw: unknown, fallbackKind: string): RunPayload {
    const source: Record<string, unknown> =
      raw !== null && typeof raw === 'object'
        ? (raw as Record<string, unknown>)
        : {};
    const rawKind =
      typeof source.kind === 'string' ? source.kind : fallbackKind;
    const kind: RunKind = isRunKind(rawKind) ? rawKind : 'content';
    const clipId =
      typeof source.clipId === 'string' && source.clipId ? source.clipId : null;
    return {
      kind,
      clipId,
      regenerate: source.regenerate === true,
      instruction:
        typeof source.instruction === 'string'
          ? source.instruction.slice(0, MAX_INSTRUCTION)
          : '',
      style: typeof source.style === 'string' ? source.style : undefined,
      direction:
        typeof source.direction === 'string' ? source.direction : undefined,
      autoRunId:
        typeof source.autoRunId === 'string' ? source.autoRunId : undefined,
      inputVersion:
        typeof source.inputVersion === 'number' && source.inputVersion > 0
          ? source.inputVersion
          : undefined,
    };
  }

  private kindOf(value: string | undefined): RunKind {
    const kind = typeof value === 'string' ? value.trim() : '';
    if (!kind) return 'content';
    if (!isRunKind(kind)) throw new BadRequestException('执行类型无效');
    return kind;
  }

  private describe(error: unknown): string {
    const source = error as {
      message?: string;
      response?: { status?: number };
      config?: { method?: string; url?: string };
    };
    const raw = error instanceof Error ? error.message : String(error ?? '');
    const status = source?.response?.status;
    const request = source?.config?.url
      ? `${String(source.config.method ?? 'get').toUpperCase()} ${source.config.url}`
      : '';
    let text = raw;
    // axios 类错误只有英文 message，用户看不出发生了什么，也不说明是哪一步
    if (/^Request timeout after \d+ms$/u.test(raw)) {
      text = `存储服务响应超时${request ? `（${request}）` : ''}，请稍后重试`;
    }
    if (typeof status === 'number' && /^Request failed with status code/u.test(raw)) {
      if (status === 404) {
        text = `存储或接口请求返回 404${request ? `（${request}）` : ''}，文件可能已失效，请重试`;
      } else if (status === 401 || status === 403) {
        text = `请求被拒绝（HTTP ${status}）${request ? `：${request}` : ''}`;
      } else {
        text = `请求${request ? ` ${request}` : ''} 失败（HTTP ${status}），请稍后重试`;
      }
    }
    const cleaned = (text || '任务执行失败')
      .replace(/sk-[A-Za-z0-9]{6,}/g, '[redacted]')
      .replace(/(Bearer\s+)[A-Za-z0-9._-]{8,}/g, '$1[redacted]');
    return cleaned.slice(0, 1500);
  }
}
