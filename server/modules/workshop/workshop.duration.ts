import type { Artifact, EditItem } from './workshop.types';

/**
 * 送审成片时长（秒）：优先 `artifact.duration`，其次按 `editPlan.items` 各段时长累加。
 * 返回值用于校验审核时间点，无法确认时返回 null（调用方必须拒绝非空时间点，不能当 0 秒）。
 */
export function filmDuration(artifact: Artifact | null | undefined): number | null {
  if (!artifact) return null;
  const exact = Number(artifact.duration);
  if (Number.isFinite(exact) && exact > 0) return exact;
  const items: EditItem[] = Array.isArray(artifact.editPlan?.items) ? artifact.editPlan.items : [];
  if (!items.length) return null;
  const seconds = items.reduce((sum: number, item: EditItem) => {
    const span = Number(item.trimEnd) - Number(item.trimStart);
    const speed = Number(item.speed) || 1;
    return sum + Math.max(0, span) / speed;
  }, 0);
  return seconds > 0 ? seconds : null;
}

/** 出口注入：把推算出的时长补进 artifact（不改变落库内容），前端据此展示与校验。 */
export function withFilmDuration(artifact: Artifact | null | undefined): Artifact | null {
  if (!artifact) return null;
  if (typeof artifact.duration === 'number' && artifact.duration > 0) return artifact;
  return { ...artifact, duration: filmDuration(artifact) };
}
