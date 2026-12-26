import {
  confirmableComplianceReferences,
  isComplianceConfirmationValid,
  referenceExplicitlyDeniedForPatientEducation,
  referenceRequiresExplicitComplianceConfirmation,
  type PreparationReference,
  type PreparationState,
} from './preparation';

export interface Step00ReferenceAccessState {
  restricted: boolean;
  denied: boolean;
  confirmed: boolean;
  needsConfirmation: boolean;
}

export function pendingReferenceAccessReferences(
  prep: PreparationState,
): PreparationReference[] {
  return confirmableComplianceReferences(prep);
}

export function referenceAccessState(
  reference: PreparationReference,
  prep: PreparationState,
): Step00ReferenceAccessState {
  if (reference.included === false) {
    return { restricted: false, denied: false, confirmed: true, needsConfirmation: false };
  }
  const restricted = referenceRequiresExplicitComplianceConfirmation(reference);
  if (!restricted) {
    return { restricted: false, denied: false, confirmed: true, needsConfirmation: false };
  }
  const denied = referenceExplicitlyDeniedForPatientEducation(reference, prep);
  const confirmed = !denied && isComplianceConfirmationValid(prep);
  return {
    restricted: true,
    denied,
    confirmed,
    needsConfirmation: !denied && !confirmed,
  };
}

const DEFAULT_STEP00_ERROR = '噜噜暂时没能完成，请稍后重试。';

export function friendlyStep00Error(
  error: unknown,
  fallbackMessage = DEFAULT_STEP00_ERROR,
): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const text = raw.trim();
  if (!text) return fallbackMessage;
  if (/(failed to fetch|networkerror|load failed|network request|timeout|timed out|econn|enotfound|abort|网络|超时)/iu.test(text)) {
    return '网络有点不稳定，噜噜没能完成，请稍后重试。';
  }
  if (/\b(500|502|503|504)\b|bad gateway|service unavailable|internal server error/iu.test(text)) {
    return '服务暂时有点忙，请稍后重新尝试。';
  }
  if (/\b(401|403)\b|forbidden|unauthorized|没有权限|无权限|未登录/iu.test(text)) {
    return '当前账号暂时无法完成这个操作，请确认登录状态后重试。';
  }
  const cleaned = text
    .replace(/^(?:请求失败|Request failed)[:：]?\s*/iu, '')
    .replace(/\/api\/[^\s，。；;]+/giu, '')
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/giu, '')
    .replace(/\b(?:evidence|issue|assessment|task|版本|v)\s*[-_#:]?\s*[a-z0-9-]*\d[a-z0-9-]*/giu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (
    !cleaned ||
    cleaned.length > 100 ||
    /(TypeError|ReferenceError|SyntaxError|stack trace|ECONN|ENOENT|SQLSTATE|Internal Server Error|Cannot read|JSON)/iu.test(cleaned)
  ) {
    return fallbackMessage;
  }
  return cleaned;
}
