/**
 * 项目标题与资源命名（前后端共用，纯本地规则，不调用模型）。
 *
 * 原则：只在展示层派生名称，不改写 `body.title`、不改提示词、不改资源存储路径。
 */

/** 建议标题长度上限（按字符计，中文 8～24 字）。 */
export const TITLE_MAX_LENGTH = 24;
/** 入库标题硬上限（沿用原有约束，避免超长文本落库）。 */
export const TITLE_HARD_LIMIT = 100;
/** 项目简称长度上限，用于资源命名前缀。 */
export const SHORT_NAME_MAX = 12;

const PLACEHOLDERS: readonly string[] = [
  '未命名项目',
  '未命名创作准备',
  '新主聊天',
  '新旁聊',
  '新工作流',
  '主聊天记录',
  '旁聊记录',
];

/** 行首 Markdown 标题符号与引用符号。 */
const MARKDOWN_BLOCK = /(?:^|\s)#{1,6}\s+/gu;
/** 行内 Markdown 强调/代码符号。 */
const MARKDOWN_INLINE = /\*\*|__|~~|`/gu;
/** 无意义的附件占位符，如 [图片]、[附件 2]、(图片3)。 */
const ATTACHMENT_PLACEHOLDER =
  /[（(【\[]\s*(?:图片|附件|文件|视频|image|file|attachment)\s*\d*\s*[)）】\]]/giu;
/** 系统自动附加的图片序号，如「… 图片 11」「…（图片11）」「… image 3」。 */
const SYSTEM_IMAGE_SUFFIX = /\s*[（(【\[]?\s*(?:图片|图|image)\s*\d+\s*[)）】\]]?\s*$/giu;
/** 句末标点（用于取首个完整句子）。 */
const SENTENCE_END = /[。！？；;!?\n]/u;
/** 截断时可用的语义边界。 */
const BOUNDARIES: readonly string[] = ['，', ',', '、', ' ', '：', ':', '·'];

/** 清理首尾空格、多余换行、Markdown 符号、附件占位符与系统图片序号。 */
export function cleanTitleText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t]+/gu, ' ')
    .replace(MARKDOWN_BLOCK, ' ')
    .replace(MARKDOWN_INLINE, '')
    .replace(ATTACHMENT_PLACEHOLDER, ' ')
    .replace(SYSTEM_IMAGE_SUFFIX, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

const charLength = (value: string): number => Array.from(value).length;

/** 在语义边界截断到不超过 max 个字符；不追加省略号（由展示层处理）。 */
export function shortenTitle(text: string, max: number = TITLE_MAX_LENGTH): string {
  const value = text.trim();
  if (charLength(value) <= max) return value;
  const head = Array.from(value).slice(0, max).join('');
  let cut = -1;
  for (const mark of BOUNDARIES) {
    const at = head.lastIndexOf(mark);
    if (at > cut) cut = at;
  }
  const sliced = cut >= Math.floor(max / 2) ? head.slice(0, cut) : head;
  return sliced.replace(/[，,、：:·\s]+$/u, '');
}

/** 取首个长度足够的完整句子（保留疑问/感叹语气，去掉句号分号）；没有句末标点时取开头一段。 */
export function firstSentence(raw: unknown, minLength = 4): string {
  const value = cleanTitleText(raw);
  if (!value) return '';
  let rest = value;
  for (let guard = 0; guard < 8; guard += 1) {
    const match = SENTENCE_END.exec(rest);
    const body = (match ? rest.slice(0, match.index) : rest).trim();
    const mark = match ? match[0] : '';
    const candidate = mark === '？' || mark === '！' || mark === '?' || mark === '!' ? `${body}${mark}` : body;
    if (charLength(candidate) >= minLength) return candidate;
    if (!match) break;
    rest = rest.slice(match.index + 1).trim();
    if (!rest) break;
  }
  return value;
}

/** 标题是否像系统自动生成（占位、超长、含图片序号/附件占位、与输入同源）。 */
export function looksAutoTitle(title: unknown, brief?: unknown): boolean {
  const value = typeof title === 'string' ? title.trim() : '';
  if (!value) return true;
  if (PLACEHOLDERS.includes(value)) return true;
  if (charLength(value) > TITLE_MAX_LENGTH) return true;
  const cleaned = cleanTitleText(value);
  if (!cleaned) return true;
  if (cleaned !== value) return true;
  const source = cleanTitleText(brief);
  if (source && source.startsWith(value) && charLength(value) >= 8) return true;
  return false;
}

/** 按 Asia/Shanghai 输出 `YYYYMMDD-HHMM`，用于默认名称与时间戳兜底。 */
export function stampMinute(at?: string | null): string {
  if (!at) return '';
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('year')}${pick('month')}${pick('day')}-${pick('hour')}${pick('minute')}`;
}

export interface TitleSource {
  title?: string | null;
  /** 用户手动改名后由服务端写入；历史数据没有该字段时按 looksAutoTitle 判定。 */
  titleManual?: boolean | null;
  brief?: string | null;
  preparation?: {
    references?: Array<{
      title?: string | null;
      kind?: string | null;
      sourceType?: string | null;
      included?: boolean | null;
    }> | null;
  } | null;
  scriptPlan?: { title?: string | null } | null;
  strategyPlan?: {
    options?: Array<{ id?: string | null; name?: string | null }> | null;
    recommendedId?: string | null;
    selectedId?: string | null;
  } | null;
  selectedStrategyId?: string | null;
  createdAt?: string | null;
}

function strategyTopic(body: TitleSource): string {
  const plan = body.strategyPlan;
  const options = Array.isArray(plan?.options) ? plan.options : [];
  if (!options.length) return '';
  const wanted = body.selectedStrategyId || plan?.selectedId || plan?.recommendedId || '';
  const picked = options.find((option) => option.id === wanted) ?? options[0];
  return cleanTitleText(picked?.name);
}

function isProductKnowledgeReference(reference: {
  kind?: string | null;
  sourceType?: string | null;
}): boolean {
  const kind = (reference.kind || '').trim().toLowerCase();
  const sourceType = (reference.sourceType || '').trim().toUpperCase();
  return (
    kind === 'knowledge-base' ||
    kind === 'product_kb' ||
    kind === 'product-kb' ||
    sourceType === 'PRODUCT_KNOWLEDGE' ||
    sourceType === 'PRODUCT_KB'
  );
}

function isArticleReference(reference: {
  kind?: string | null;
  sourceType?: string | null;
}): boolean {
  const kind = (reference.kind || '').trim().toLowerCase();
  const sourceType = (reference.sourceType || '').trim().toUpperCase();
  return (
    kind === 'public' ||
    sourceType === 'PUBLIC_ARTICLE' ||
    sourceType === 'ACADEMIC_PAPER' ||
    sourceType === 'GUIDELINE' ||
    sourceType === 'OFFICIAL_DOCUMENT'
  );
}

function preparationArticleTitle(body: TitleSource): string {
  const references = Array.isArray(body.preparation?.references)
    ? body.preparation?.references ?? []
    : [];
  const candidates = references
    .filter(
      (reference) =>
        reference &&
        reference.included !== false &&
        !isProductKnowledgeReference(reference) &&
        Boolean(cleanTitleText(reference.title)),
    )
    .map((reference) => ({
      title: shortenTitle(cleanTitleText(reference.title)),
      reference,
    }));
  if (!candidates.length) return '';
  const picked = candidates.find((item) => isArticleReference(item.reference)) ?? candidates[0];
  return picked.title;
}

/**
 * 展示用项目标题（优先级）：
 * 手动名称 → 已有正式标题 → 剧本标题 → 策略主题 → 科普文章标题 → 输入首个完整句子 → 清洗截断文本 → 默认名+创建时间。
 */
export function deriveProjectTitle(body: TitleSource | null | undefined): string {
  if (!body) return '未命名项目';
  const stored = typeof body.title === 'string' ? body.title.trim() : '';
  if (body.titleManual === true && stored) {
    return cleanTitleText(stored) || stored;
  }
  if (stored && !looksAutoTitle(stored, body.brief)) {
    return cleanTitleText(stored) || stored;
  }
  const script = cleanTitleText(body.scriptPlan?.title);
  if (script) return shortenTitle(script);
  const strategy = strategyTopic(body);
  if (strategy) return shortenTitle(strategy);
  const article = preparationArticleTitle(body);
  if (article) return article;
  const sentence = firstSentence(body.brief);
  if (sentence) return shortenTitle(sentence);
  if (stored) return shortenTitle(cleanTitleText(stored)) || stored;
  const stamp = stampMinute(body.createdAt);
  return stamp ? `未命名项目 · ${stamp}` : '未命名项目';
}

/** 对话/工作流标题相关字段（摘要、详情与审核出口共用，字段都可缺省）。 */
export interface ConversationTitleFields extends TitleSource {
  /** 服务端已派生的展示标题；有值时直接采用，保证前后端展示一致。 */
  displayTitle?: string | null;
  /** 摘要场景下由 SQL 预投影的剧本标题（完整 body 里有 scriptPlan 时不需要）。 */
  scriptTitle?: string | null;
  /** 摘要场景下由 SQL 预投影的策略主题列表。 */
  strategyNames?: Array<{ id?: string | null; name?: string | null }> | null;
  strategyRecommendedId?: string | null;
}

function toTitleSource(conversation: ConversationTitleFields): TitleSource {
  return {
    ...conversation,
    scriptPlan:
      conversation.scriptPlan ??
      (conversation.scriptTitle ? { title: conversation.scriptTitle } : null),
    strategyPlan:
      conversation.strategyPlan ??
      (conversation.strategyNames
        ? {
            options: conversation.strategyNames,
            recommendedId: conversation.strategyRecommendedId ?? null,
          }
        : null),
  };
}

/** 统一的展示标题：优先服务端派生值，缺失时按同一规则现算；所有展示入口都用它。 */
export function getConversationDisplayTitle(
  conversation: ConversationTitleFields | null | undefined,
): string {
  if (!conversation) return '未命名项目';
  const provided =
    typeof conversation.displayTitle === 'string' ? conversation.displayTitle.trim() : '';
  if (provided) return provided;
  return deriveProjectTitle(toTitleSource(conversation));
}

function strategyTopicNames(conversation: ConversationTitleFields): string[] {
  const options = [
    ...(Array.isArray(conversation.strategyPlan?.options)
      ? conversation.strategyPlan?.options ?? []
      : []),
    ...(Array.isArray(conversation.strategyNames) ? conversation.strategyNames : []),
  ];
  return options
    .map((option) => (typeof option?.name === 'string' ? option.name.trim() : ''))
    .filter((name) => Boolean(name));
}

/**
 * 统一的搜索文本：当前展示标题 + 手动/原始标题 + 剧本标题 + 全部策略主题 + 输入摘要。
 * 已去重、过滤 null/undefined 与空值并转小写，调用方直接 includes 归一化后的关键词。
 */
export function getConversationSearchText(
  conversation: ConversationTitleFields | null | undefined,
): string {
  if (!conversation) return '';
  const parts: string[] = [];
  const push = (value: unknown): void => {
    if (typeof value !== 'string') return;
    const text = value.trim();
    if (text) parts.push(text);
  };
  push(getConversationDisplayTitle(conversation));
  push(conversation.title);
  push(conversation.scriptPlan?.title);
  push(conversation.scriptTitle);
  for (const name of strategyTopicNames(conversation)) push(name);
  push(conversation.brief);
  return [...new Set(parts)].join(' ').toLowerCase();
}

/** 关键词匹配：忽略首尾空格、英文不区分大小写；空关键词命中全部。 */
export function matchesConversationSearch(
  conversation: ConversationTitleFields | null | undefined,
  query: string | null | undefined,
): boolean {
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!needle) return true;
  return getConversationSearchText(conversation).includes(needle);
}

/** 项目简称：用于资源命名前缀，优先取分隔符（·｜—与冒号）前的首段。 */
export function projectShortName(title: string): string {
  const cleaned = cleanTitleText(title);
  const byMark = cleaned.split(/\s*[·｜|—–-]\s*/u).find((part) => charLength(part.trim()) >= 2);
  const head = (byMark ?? cleaned).trim();
  if (charLength(head) <= SHORT_NAME_MAX) {
    return head.replace(/[，,、：:·。！？；;!?]+$/u, '') || '未命名项目';
  }
  const byColon = head.split(/\s*[：:]\s*/u)[0]?.trim() ?? '';
  const picked = charLength(byColon) >= 4 ? byColon : head;
  const value = shortenTitle(picked, SHORT_NAME_MAX);
  return value.replace(/[，,、：:·。！？；;!?]+$/u, '') || '未命名项目';
}

const pad2 = (value: number): string => String(value).padStart(2, '0');

export type ResourceKind = 'character' | 'shot' | 'clip' | 'film';

/** 工作流资源命名：项目简称 + 资源类型 + 镜头序号或用途。 */
export function resourceName(shortName: string, kind: ResourceKind, index = 0): string {
  const prefix = projectShortName(shortName);
  if (kind === 'character') return `${prefix} · 角色设定`;
  if (kind === 'film') return `${prefix} · 合成成片`;
  if (kind === 'shot') return `${prefix} · 分镜${pad2(Math.max(1, index))}`;
  return `${prefix} · 视频${pad2(Math.max(1, index))}`;
}

/** 独立聊天资源的素材名：优先输入主题，其次时间戳；seq>1 时追加稳定序号。 */
export function chatAssetName(
  topic: unknown,
  type: 'image' | 'video',
  at?: string | null,
  seq = 1,
): string {
  const label = type === 'image' ? '图片' : '视频';
  const clean = shortenTitle(firstSentence(topic, 2), SHORT_NAME_MAX).replace(
    /[，,、：:·。！？；;!?]+$/u,
    '',
  );
  if (clean && charLength(clean) >= 2) return `${clean} · ${label}`;
  const stamp = stampMinute(at);
  const base = stamp ? `${label} · ${stamp}` : `${label} · 未记录时间`;
  return seq > 1 ? `${base}-${pad2(seq)}` : base;
}
