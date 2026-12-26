/**
 * STEP 00 选中产品的身份快照：把品牌名、通用名、活性成分名与别名一起传给
 * 预审 / 策略，避免把同一产品的不同叫法当成产品冲突；同时保留真实药品冲突判断。
 */

export interface PreparationProductIdentity {
  id: string;
  name: string;
  displayName?: string;
  brandName?: string;
  commonName?: string;
  activeName?: string;
  aliases: string[];
  source: string;
  sourceLabel?: string;
  geoProductId?: string;
  diseaseArea?: string;
  manufacturer?: string;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const textOf = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

const listOf = (value: unknown, maxItems: number, maxLen: number): string[] => {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const text = textOf(item, maxLen);
    if (text && !out.includes(text)) out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
};

const PRODUCT_NAME_SPLIT = /[·・•｜|/、]+/u;
const PRODUCT_PREFIX = /^(?:西药|中药|中成药|生物制品|化学药|化学药品|药品|产品|处方药|非处方药)\s*/u;

/** 把产品名、品牌名、通用名、活性成分名拆成去重后的别名列表（含去掉剂型前缀的写法）。 */
export function productAliasList(input: {
  name?: string;
  displayName?: string;
  brandName?: string;
  commonName?: string;
  activeName?: string;
  identifier?: string;
  aliases?: string[];
}): string[] {
  const out: string[] = [];
  const push = (raw: string | undefined): void => {
    const value = String(raw || '').trim().slice(0, 80);
    if (!value) return;
    if (value.length >= 2 && !out.includes(value)) out.push(value);
  };
  const addWithVariants = (raw: string | undefined): void => {
    const value = String(raw || '').trim();
    if (!value) return;
    push(value);
    const segments = value.split(PRODUCT_NAME_SPLIT).map((item) => item.trim());
    if (segments.length > 1) {
      for (const segment of segments) push(segment);
    }
    for (const segment of segments.length > 1 ? segments : [value]) {
      const stripped = segment.replace(PRODUCT_PREFIX, '').trim();
      if (stripped && stripped !== segment) push(stripped);
    }
  };
  addWithVariants(input.name);
  addWithVariants(input.displayName);
  push(input.brandName);
  push(input.commonName);
  push(input.activeName);
  push(input.identifier);
  for (const alias of input.aliases || []) addWithVariants(alias);
  return out;
}

export function buildProductIdentity(input: {
  id: string;
  name: string;
  displayName?: string;
  brandName?: string;
  commonName?: string;
  activeName?: string;
  identifier?: string;
  aliases?: string[];
  source?: string;
  sourceLabel?: string;
  geoProductId?: string;
  diseaseArea?: string;
  manufacturer?: string;
}): PreparationProductIdentity {
  const name = String(input.name || '').trim().slice(0, 160);
  const aliases = productAliasList({
    name,
    brandName: input.brandName,
    commonName: input.commonName,
    activeName: input.activeName,
    identifier: input.identifier,
    aliases: input.aliases,
  });
  return {
    id: String(input.id || '').trim().slice(0, 120),
    name,
    ...(input.displayName ? { displayName: String(input.displayName).trim().slice(0, 200) } : {}),
    ...(input.brandName ? { brandName: String(input.brandName).trim().slice(0, 120) } : {}),
    ...(input.commonName ? { commonName: String(input.commonName).trim().slice(0, 120) } : {}),
    ...(input.activeName ? { activeName: String(input.activeName).trim().slice(0, 120) } : {}),
    aliases,
    source: String(input.source || 'manual').slice(0, 40),
    ...(input.sourceLabel ? { sourceLabel: String(input.sourceLabel).slice(0, 80) } : {}),
    ...(input.geoProductId ? { geoProductId: String(input.geoProductId).slice(0, 120) } : {}),
    ...(input.diseaseArea ? { diseaseArea: String(input.diseaseArea).slice(0, 120) } : {}),
    ...(input.manufacturer ? { manufacturer: String(input.manufacturer).slice(0, 160) } : {}),
  };
}

export function normalizeProductIdentity(value: unknown): PreparationProductIdentity | undefined {
  const row = asRecord(value);
  const id = textOf(row.id, 120);
  const name = textOf(row.name, 160);
  if (!id && !name) return undefined;
  const aliases = listOf(row.aliases, 20, 80);
  return buildProductIdentity({
    id,
    name: name || aliases[0] || '',
    displayName: textOf(row.displayName, 200) || undefined,
    brandName: textOf(row.brandName, 120) || undefined,
    commonName: textOf(row.commonName, 120) || undefined,
    activeName: textOf(row.activeName, 120) || undefined,
    aliases,
    source: textOf(row.source, 40) || 'manual',
    sourceLabel: textOf(row.sourceLabel, 80) || undefined,
    geoProductId: textOf(row.geoProductId, 120) || undefined,
    diseaseArea: textOf(row.diseaseArea, 120) || undefined,
    manufacturer: textOf(row.manufacturer, 160) || undefined,
  });
}

export function identityAliases(identity: PreparationProductIdentity | undefined): string[] {
  if (!identity) return [];
  const aliases = [...(identity.aliases || [])];
  for (const value of [identity.name, identity.displayName, identity.brandName, identity.commonName, identity.activeName]) {
    const text = String(value || '').trim();
    if (text && !aliases.includes(text)) aliases.push(text);
  }
  return aliases;
}

/** 文本是否提到当前选中产品（任意别名命中即算，不是只认完整产品名）。 */
export function textMentionsProduct(text: string, identity: PreparationProductIdentity | undefined): boolean {
  const content = String(text || '');
  if (!content.trim()) return false;
  return identityAliases(identity).some((alias) => alias.length >= 2 && content.includes(alias));
}

const CONFLICT_MARKER = /(?:冲突|矛盾|不一致|不同品牌|品牌不同|不是同一(?:个)?(?:产品|药|品牌)|品牌不一致|混淆)/u;
const OTHER_DRUG_MARKER = /(?:其他|其它|另外|别的|另一(?:种|个|款)?(?:药|药品|产品|品牌)|竞品|不同(?:药品|产品|成分|适应症)|不是同一(?:种)?药品)/u;

/**
 * 判断某段「冲突」提醒是否只是在说当前选中产品自己的两个别名（品牌名 / 通用名）不一样。
 * 仅当文本只提到该产品的别名、带冲突措辞、且没有指向其它药品时才为 true。
 */
export function isAliasOnlyProductConflict(
  text: string,
  identity: PreparationProductIdentity | undefined,
): boolean {
  const value = String(text || '');
  if (!value.trim() || !identity) return false;
  if (!CONFLICT_MARKER.test(value)) return false;
  if (OTHER_DRUG_MARKER.test(value)) return false;
  const aliases = identityAliases(identity).filter((alias) => alias.length >= 2);
  const distinct = aliases.filter((alias) => value.includes(alias));
  // 完整产品名包含全部别名时只算一个叫法：只保留最短的、互不包含的别名
  const trimmed = distinct.filter(
    (alias) => !distinct.some((other) => other !== alias && alias.includes(other)),
  );
  return trimmed.length >= 2;
}

/** 模块标题用的产品短名：优先产品身份里的产品名（如 GEO 的「示例成分」），否则取产品名末段。 */
export function productShortName(
  identity: PreparationProductIdentity | undefined,
  fallbackProductName: string | undefined,
): string {
  const identityName = String(identity?.name || '').trim();
  if (identityName) return identityName.slice(0, 40);
  const fallback = String(fallbackProductName || '').trim();
  if (!fallback) return '';
  const segments = fallback.split(PRODUCT_NAME_SPLIT).map((item) => item.trim()).filter(Boolean);
  return (segments[segments.length - 1] || fallback).slice(0, 40);
}

/** 供合规预审/策略提示词使用的产品身份摘要（含别名与来源）。 */
export function productIdentityPromptContext(
  identity: PreparationProductIdentity | undefined,
): Record<string, unknown> | undefined {
  if (!identity) return undefined;
  return {
    productId: identity.id,
    productName: identity.name,
    displayName: identity.displayName || identity.name,
    brandName: identity.brandName || '',
    commonName: identity.commonName || '',
    activeName: identity.activeName || '',
    aliases: identityAliases(identity),
    source: identity.source,
    sourceLabel: identity.sourceLabel || '',
    geoProductId: identity.geoProductId || '',
    diseaseArea: identity.diseaseArea || '',
    note: '以上名称与别名均指同一个当前选中产品；同一产品的品牌名、通用名、活性成分名与别名不应判为品牌/产品冲突。',
  };
}
