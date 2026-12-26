export interface DirtyGuardEntry {
  id: string;
  label: string;
  dirty: boolean;
  changedFields: number;
  discard: () => void;
  save: () => Promise<void>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** 统计表单相对基线发生变化的字段数；对象逐字段、数组逐项比较，叶子字段不同计 1。 */
export function countChangedFields(base: unknown, current: unknown): number {
  if (base === current) return 0;
  if (Array.isArray(base) && Array.isArray(current)) {
    const length = Math.max(base.length, current.length);
    let count = 0;
    for (let index = 0; index < length; index += 1) {
      count += countChangedFields(base[index], current[index]);
    }
    return count;
  }
  if (isRecord(base) && isRecord(current)) {
    const keys = new Set([...Object.keys(base), ...Object.keys(current)]);
    let count = 0;
    keys.forEach((key) => {
      count += countChangedFields(base[key], current[key]);
    });
    return count;
  }
  return 1;
}

export function dirtyErrorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "操作未完成，请稍后重试";
}
