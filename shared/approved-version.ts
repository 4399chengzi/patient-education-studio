/**
 * 获批成片版本判定（前后端共用）。
 *
 * 审核结论通过「审核记录版本号 === 成片版本号」与具体成片绑定；
 * 归档成片（`versions`）不能与当前 `contentVersion` 比较，只能用它自带的审核记录判断。
 */

export interface ApprovedReviewLike {
  decision?: string;
  version?: number | string;
  auto?: boolean;
  reviewer?: string | null;
  at?: string | null;
  checks?: Record<string, boolean> | null;
}

export interface ApprovedArtifactLike {
  url?: string;
  subtitle?: string | null;
  version?: number | string;
  review?: ApprovedReviewLike | null;
}

export interface ApprovedBodyLike {
  contentVersion?: number | string;
  artifact?: ApprovedArtifactLike | null;
  review?: ApprovedReviewLike | null;
  versions?: ApprovedArtifactLike[] | null;
}

export interface ApprovedVersionInfo {
  version: number;
  url: string;
  subtitle: string | null;
  reviewer: string | null;
  at: string | null;
  /** 是否为当前内容版本对应的获批成片 */
  current: boolean;
}

const CHECK_KEYS: readonly string[] = ['medical', 'wording', 'audiovisual', 'compliance'];

/** 归一化版本号：非数字或非正数视为无版本。 */
export function toVersion(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** 人工四项核对全通过；自动模式标记不算获批。 */
export function isManualApproval(review: ApprovedReviewLike | null | undefined): boolean {
  if (!review) return false;
  if (review.decision !== 'approved' || review.auto === true) return false;
  const checks = review.checks ?? null;
  if (!checks) return false;
  return CHECK_KEYS.every((key: string) => checks[key] === true);
}

/** 成片与审核记录的版本关联：审核记录必须正好绑定这个成片版本。 */
export function isApprovedArtifact(
  artifact: ApprovedArtifactLike | null | undefined,
  review: ApprovedReviewLike | null | undefined,
): boolean {
  const version = toVersion(artifact?.version);
  if (version === null || !artifact?.url) return false;
  if (toVersion(review?.version) !== version) return false;
  return isManualApproval(review);
}

/** 当前内容版本对应的成片是否已获批（可作为「获批成片」导出）。 */
export function isCurrentApproved(body: ApprovedBodyLike | null | undefined): boolean {
  const artifact = body?.artifact ?? null;
  const review = body?.review ?? null;
  const contentVersion = toVersion(body?.contentVersion);
  if (!artifact || !review || contentVersion === null) return false;
  if (toVersion(artifact.version) !== contentVersion) return false;
  return isApprovedArtifact(artifact, review);
}

/**
 * 当前版本是否已被审核流程绑定（有结论，或已提交待审）。
 * 这类版本重新出片或改内容时必须先创建新版本，不能原地覆盖送审成片。
 */
export function isReviewBound(
  body: ApprovedBodyLike | null | undefined,
  submittedVersion?: number | string | null,
): boolean {
  const contentVersion = toVersion(body?.contentVersion);
  if (contentVersion === null) return false;
  const artifact = body?.artifact ?? null;
  if (!artifact || toVersion(artifact.version) !== contentVersion) return false;
  const review = body?.review ?? null;
  if (review && toVersion(review.version) === contentVersion && Boolean(review.decision)) {
    return true;
  }
  return toVersion(submittedVersion) === contentVersion;
}

/** 全部获批成片版本（当前 + 归档），按版本号倒序，同版本只保留最新一条。 */
export function approvedVersions(body: ApprovedBodyLike | null | undefined): ApprovedVersionInfo[] {
  const contentVersion = toVersion(body?.contentVersion);
  const found: ApprovedVersionInfo[] = [];
  const artifact = body?.artifact ?? null;
  const review = body?.review ?? null;
  if (artifact && isApprovedArtifact(artifact, review)) {
    const version = toVersion(artifact.version) as number;
    found.push({
      version,
      url: artifact.url as string,
      subtitle: artifact.subtitle ?? null,
      reviewer: review?.reviewer ?? null,
      at: review?.at ?? null,
      current: version === contentVersion,
    });
  }
  const archived: ApprovedArtifactLike[] = Array.isArray(body?.versions) ? body.versions : [];
  for (const item of archived) {
    if (!item || !isApprovedArtifact(item, item.review ?? null)) continue;
    const version = toVersion(item.version) as number;
    found.push({
      version,
      url: item.url as string,
      subtitle: item.subtitle ?? null,
      reviewer: item.review?.reviewer ?? null,
      at: item.review?.at ?? null,
      current: false,
    });
  }
  const byVersion = new Map<number, ApprovedVersionInfo>();
  for (const info of found) {
    const existing = byVersion.get(info.version);
    byVersion.set(info.version, existing?.current === true ? existing : info);
  }
  return [...byVersion.values()].sort((a, b) => b.version - a.version);
}

/** 按版本号取获批成片；该版本未获批时返回 null（不得退化为下载当前草稿）。 */
export function findApprovedVersion(
  body: ApprovedBodyLike | null | undefined,
  version: number | string,
): ApprovedVersionInfo | null {
  const target = toVersion(version);
  if (target === null) return null;
  return approvedVersions(body).find((item: ApprovedVersionInfo) => item.version === target) ?? null;
}

/**
 * 异步任务写入校验：任务启动时的内容版本与当前不一致即过期，结果不得写回。
 * 未记录输入版本（历史任务）时不做拦截。
 */
export function isStaleTaskVersion(expected: number | undefined, currentVersion: unknown): boolean {
  if (expected === undefined) return false;
  const current = toVersion(currentVersion);
  if (current === null) return true;
  return current !== expected;
}
