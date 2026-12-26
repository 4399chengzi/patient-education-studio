export const POLL_IDLE_MS = 20_000;
export const POLL_ACTIVE_MS = 3_000;
export const POLL_MAX_BACKOFF_MS = 30_000;
export const PROGRESS_POLL_MS = 3_000;
export const PROGRESS_MAX_BACKOFF_MS = 30_000;

export interface PollDelayOptions {
  active: boolean;
  failures: number;
  hidden?: boolean;
}

/** 空闲降频、活跃约 3 秒、页面隐藏暂停；临时失败指数退避并封顶。 */
export function nextPollDelay(options: PollDelayOptions): number | null {
  if (options.hidden) return null;
  const base = options.active ? POLL_ACTIVE_MS : POLL_IDLE_MS;
  if (options.failures <= 0) return base;
  const factor = 2 ** Math.min(options.failures, 4);
  return Math.min(POLL_MAX_BACKOFF_MS, base * factor);
}

/** 活跃任务进度轮询同样支持失败退避，避免服务抖动时形成请求风暴。 */
export function nextProgressDelay(failures: number): number {
  if (failures <= 0) return PROGRESS_POLL_MS;
  const factor = 2 ** Math.min(failures, 4);
  return Math.min(PROGRESS_MAX_BACKOFF_MS, PROGRESS_POLL_MS * factor);
}

export function isPollingActive(input: {
  projectStatuses?: string[];
  mainChatGenerating?: boolean;
  detailStatus?: string | null;
}): boolean {
  if (input.mainChatGenerating) return true;
  if (input.detailStatus === 'running') return true;
  return (input.projectStatuses || []).some((status) => status === 'running');
}

export function progressIndicatesRefresh(input: {
  currentUpdatedAt?: string | null;
  currentStatus?: string | null;
  currentPhase?: string | null;
  progress: {
    updatedAt?: string | null;
    status?: string | null;
    phase?: string | null;
    taskStatus?: string | null;
  };
}): boolean {
  const progress = input.progress;
  if (progress.updatedAt && progress.updatedAt !== input.currentUpdatedAt) return true;
  if (progress.status && progress.status !== input.currentStatus) return true;
  if (progress.phase && progress.phase !== input.currentPhase) return true;
  return progress.taskStatus === 'done' || progress.taskStatus === 'failed';
}
