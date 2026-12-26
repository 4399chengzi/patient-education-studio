export interface TaskExecution {
  taskId: string;
  /** claim() 时递增的 attempts，用于区分同一任务的旧/新执行者。 */
  attempt: number;
}

export interface TaskTiming {
  startedAt?: string;
  deadlineAt?: string;
}

export class TaskDeadlineExceededError extends Error {
  constructor(message = '任务已达到最大执行期限') {
    super(message);
    this.name = 'TaskDeadlineExceededError';
  }
}

export class TaskExecutionLostError extends Error {
  constructor(message = '任务租约已失效或被其他执行者接管') {
    super(message);
    this.name = 'TaskExecutionLostError';
  }
}

export class ProviderSubmissionUnknownError extends Error {
  constructor(message = '供应商请求状态未知，可能已受理并产生费用') {
    super(message);
    this.name = 'ProviderSubmissionUnknownError';
  }
}

export function ensureTaskTiming<T extends TaskTiming>(
  payload: T,
  nowMs: number,
  timeoutMs: number,
): { payload: T; initialized: boolean } {
  const existingStart = typeof payload.startedAt === 'string' ? Date.parse(payload.startedAt) : Number.NaN;
  const existingDeadline = typeof payload.deadlineAt === 'string' ? Date.parse(payload.deadlineAt) : Number.NaN;
  if (
    Number.isFinite(existingStart) &&
    Number.isFinite(existingDeadline) &&
    existingDeadline > existingStart
  ) {
    return { payload, initialized: false };
  }
  const startedAt = new Date(nowMs).toISOString();
  const deadlineAt = new Date(nowMs + Math.max(1, timeoutMs)).toISOString();
  return {
    payload: { ...payload, startedAt, deadlineAt },
    initialized: true,
  };
}

export function remainingTaskMs(
  deadlineAt: string | undefined,
  nowMs: number,
): number {
  if (!deadlineAt) return Number.POSITIVE_INFINITY;
  const parsed = Date.parse(deadlineAt);
  if (!Number.isFinite(parsed)) return Number.POSITIVE_INFINITY;
  return parsed - nowMs;
}

/** 租约只延长不缩短：已有更晚到期时间保持不变。 */
export function nextLeaseUntil(
  currentLeaseUntil: Date | null | undefined,
  nowMs: number,
  leaseMs: number,
): Date {
  const current = currentLeaseUntil ? currentLeaseUntil.getTime() : 0;
  return new Date(Math.max(current, nowMs + Math.max(1, leaseMs)));
}

export interface HeartbeatTaskPort {
  heartbeat(taskId: string, timeoutMs: number, execution?: TaskExecution): Promise<boolean>;
}

export interface ControlledHeartbeatOptions {
  tasks: HeartbeatTaskPort;
  taskId: string;
  execution: TaskExecution;
  deadlineAtMs: number;
  intervalMs: number;
  leaseMs: number;
  onLost: (error: Error) => void;
  now?: () => number;
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
}

/**
 * 受控心跳：只在任务仍持有有效执行权且未超过最大执行期限时续租；
 * 任务完成/失败/取消/失权/到达截止时间后立即停止，避免永久占用任务。
 */
export class ControlledHeartbeat {
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private ticking = false;
  private readonly now: () => number;
  private readonly setIntervalFn: typeof setInterval;
  private readonly clearIntervalFn: typeof clearInterval;

  constructor(private readonly options: ControlledHeartbeatOptions) {
    this.now = options.now ?? (() => Date.now());
    this.setIntervalFn = options.setIntervalFn ?? setInterval;
    this.clearIntervalFn = options.clearIntervalFn ?? clearInterval;
  }

  start(): void {
    if (this.stopped || this.timer) return;
    if (this.now() >= this.options.deadlineAtMs) {
      this.fail(new TaskDeadlineExceededError('任务已达到最大执行期限，停止心跳'));
      return;
    }
    this.timer = this.setIntervalFn(() => {
      void this.tick();
    }, this.options.intervalMs);
    const timer = this.timer as unknown as { unref?: () => void };
    if (typeof timer.unref === 'function') timer.unref();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      this.clearIntervalFn(this.timer as unknown as Parameters<typeof clearInterval>[0]);
      this.timer = null;
    }
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  async tick(): Promise<boolean> {
    if (this.stopped) return false;
    if (this.now() >= this.options.deadlineAtMs) {
      this.fail(new TaskDeadlineExceededError('任务已达到最大执行期限，停止心跳'));
      return false;
    }
    if (this.ticking) return true;
    this.ticking = true;
    try {
      const ok = await this.options.tasks.heartbeat(
        this.options.taskId,
        this.options.leaseMs,
        this.options.execution,
      );
      if (ok === false) {
        this.fail(new TaskExecutionLostError('任务租约已失效或被其他执行者接管，停止心跳'));
        return false;
      }
      return !this.stopped;
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)));
      return false;
    } finally {
      this.ticking = false;
    }
  }

  private fail(error: Error): void {
    if (this.stopped) return;
    this.stop();
    this.options.onLost(error);
  }
}
