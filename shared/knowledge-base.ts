/**
 * 产品知识库（ZIP 压缩包）契约与纯函数：分块上传、后台解析、跨工作流复用、
 * 按相关性摘录有出处的片段。前后端共用，不引入 Node / DOM 依赖。
 */

export const PRODUCT_KNOWLEDGE_SOURCE_TYPE = 'PRODUCT_KNOWLEDGE';

export const KB_CHUNK_SIZE = 4 * 1024 * 1024;
/** JSON base64 传输的单块原始字节数：base64 后约 683KB，确保请求体低于平台 1MB 上限。 */
export const KB_JSON_CHUNK_BYTES = 512 * 1024;
/** app_setting.key 为 varchar(64)：分块 key 使用短前缀，1905 块（4 位序号）仍不超过 64 字符。 */
export const KB_CHUNK_KEY_PREFIX = 'workshop:kb:c:';
/** 旧版分块 key 前缀（0~99 块可用，100 起超长），仅用于兼容读取与清理。 */
export const KB_LEGACY_CHUNK_KEY_PREFIX = 'workshop:kb:upload-chunk:';
export function kbChunkStorageKey(uploadId: string, index: number): string {
  return `${KB_CHUNK_KEY_PREFIX}${uploadId}:${index}`;
}

export type KnowledgeBaseUploadTransport = 'json' | 'multipart';
/** 单个压缩包上限 2GB（真实样本约 998MB）。 */
export const KB_MAX_ZIP_BYTES = 2 * 1024 * 1024 * 1024;
/** 解析条目上限：超过时把剩余条目记为跳过并写明原因，不静默截断。 */
export const KB_MAX_ENTRIES = 2000;
/** 单条目解压后上限（超过则跳过并写明原因）。 */
export const KB_MAX_ENTRY_BYTES = 32 * 1024 * 1024;
/** 单条目保留的正文字符上限（超出会标明已截断，不静默）。 */
export const KB_MAX_ENTRY_TEXT_CHARS = 200_000;
/** 整包解压后总量安全上限（压缩炸弹防护）。 */
export const KB_MAX_TOTAL_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024;
/** 整包压缩比安全上限。 */
export const KB_MAX_COMPRESSION_RATIO = 300;

export const KB_SNIPPET_MAX_COUNT = 6;
export const KB_SNIPPET_MAX_CHARS = 700;
export const KB_SNIPPET_MAX_PER_ENTRY = 2;
export const KB_SYSTEM_SNIPPET_MAX_COUNT = 10;
export const KB_SYSTEM_SNIPPET_MAX_CHARS = 700;
export const KB_SYSTEM_SNIPPET_MIN_CHARS = 40;
export const KB_REFERENCE_MAX_CHARS = 9000;

export const KB_ENTRY_EXTENSIONS = [
  '.md',
  '.markdown',
  '.txt',
  '.pdf',
  '.docx',
  '.pptx',
  '.html',
  '.htm',
  '.csv',
  '.json',
] as const;

export const KB_ENTRY_STATUSES = ['indexed', 'skipped', 'failed'] as const;
export type KbEntryStatus = (typeof KB_ENTRY_STATUSES)[number];

export const KB_ENTRY_STATUS_LABELS: Record<KbEntryStatus, string> = {
  indexed: '已读取',
  skipped: '已跳过',
  failed: '解析失败',
};

export const KB_STATUSES = ['queued', 'parsing', 'ready', 'failed'] as const;
export type KnowledgeBaseStatus = (typeof KB_STATUSES)[number];

/** 知识库归属范围：user 按上传人隔离；system 系统预置，全员只读共享。 */
export const KB_SCOPES = ['user', 'system'] as const;
export type KbScope = (typeof KB_SCOPES)[number];
export const KB_SCOPE_LABELS: Record<KbScope, string> = {
  user: '个人上传',
  system: '系统预置',
};
export const kbIsSystem = (kb: { scope?: KbScope }): boolean => kb.scope === 'system';
/** 系统预置知识库索引（app_setting）。 */
export const KB_SYSTEM_INDEX_KEY = 'workshop:kb:system:index';

export const KB_STATUS_LABELS: Record<KnowledgeBaseStatus, string> = {
  queued: '等待解析',
  parsing: '解析中',
  ready: '已解析',
  failed: '解析失败',
};

export const KB_STAGE_LABELS: Record<string, string> = {
  upload: '等待上传',
  assemble: '校验压缩包',
  entries: '读取文件目录',
  extract: '解析文档正文',
  finalize: '整理索引',
  done: '解析完成',
  failed: '解析失败',
};

export interface KnowledgeBaseEntry {
  id: string;
  path: string;
  name: string;
  ext: string;
  size: number;
  textChars: number;
  storedChars: number;
  status: KbEntryStatus;
  reason?: string;
  title: string;
  excerpt?: string;
  /** 预提取 JSON 导入时的资料分类（如指南/说明书）。 */
  category?: string;
  keywords?: string[];
  textTruncated?: boolean;
}

export interface ProductKnowledgeBase {
  id: string;
  productId: string;
  productName: string;
  diseaseArea?: string;
  /** 缺省视为 user（历史 ZIP 上传）；system 为开发者导入的系统预置共享知识库。 */
  scope?: KbScope;
  /** 产品别名（品牌名/通用名等），用于按产品自动匹配。 */
  aliases?: string[];
  /** 预提取 JSON 的来源压缩包名（仅展示与追溯）。 */
  sourceArchive?: string;
  /** 入库方式：zip 上传解析或 json 预提取导入。 */
  importSource?: 'zip' | 'json';
  fileName: string;
  fileSize: number;
  /** 轻量内容指纹（首尾分块 + 文件大小 + 条目数），用于重复上传检测。 */
  fileFingerprint: string;
  status: KnowledgeBaseStatus;
  stage: string;
  progress: number;
  totalEntries: number;
  processedEntries: number;
  indexedCount: number;
  skippedCount: number;
  failedCount: number;
  entries: KnowledgeBaseEntry[];
  /** 超过分析上限、未尝试解析的条目数（在 entries 中记为 skipped）。 */
  overflowCount?: number;
  totalUncompressedBytes?: number;
  totalTextChars?: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  ownerId?: string;
  retryCount?: number;
}

export interface KnowledgeBaseUploadSessionView {
  uploadId: string;
  fileName: string;
  fileSize: number;
  chunkSize: number;
  totalChunks: number;
  uploadedChunks: number[];
  productId: string;
  productName: string;
  diseaseArea?: string;
  createdAt: string;
  updatedAt: string;
  /** 上传通道：json（Step00 base64 分片）或 multipart（旧通道兼容）。 */
  transport?: KnowledgeBaseUploadTransport;
  resumed?: boolean;
}

export interface KnowledgeBaseListResponse {
  items: ProductKnowledgeBase[];
}

export interface KnowledgeBaseCompleteResponse {
  knowledgeBase: ProductKnowledgeBase;
  duplicate: boolean;
}

const asText = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

export function kbStatusLabel(record: Pick<ProductKnowledgeBase, 'status' | 'stage' | 'processedEntries' | 'totalEntries'>): string {
  if (record.status === 'parsing') {
    const stage = KB_STAGE_LABELS[record.stage] || '解析中';
    if (record.totalEntries > 0) {
      return `${stage} ${record.processedEntries}/${record.totalEntries}`;
    }
    return stage;
  }
  return KB_STATUS_LABELS[record.status] || record.status;
}

export function kbProgressPercent(input: {
  status: KnowledgeBaseStatus;
  processedEntries?: number;
  totalEntries?: number;
  progress?: number;
}): number {
  if (input.status === 'ready') return 100;
  const stored = Number(input.progress);
  if (Number.isFinite(stored) && stored > 0) {
    return Math.max(0, Math.min(99, Math.round(stored)));
  }
  if (input.status === 'failed') return 0;
  const total = input.totalEntries || 0;
  if (total > 0) {
    const ratio = Math.min(1, (input.processedEntries || 0) / total);
    return Math.max(10, Math.min(99, Math.round(10 + ratio * 85)));
  }
  return 5;
}

export interface KbPathCheck {
  safe: boolean;
  path: string;
  reason?: string;
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/u;

/** 压缩包条目路径安全校验：拒绝绝对路径、盘符、上级目录与控制字符（防止路径穿越）。 */
export function sanitizeKbEntryPath(raw: string): KbPathCheck {
  const original = String(raw || '');
  if (!original.trim()) {
    return { safe: false, path: '', reason: '压缩包条目缺少路径' };
  }
  if (CONTROL_CHARS.test(original)) {
    return { safe: false, path: '', reason: '压缩包路径包含非法控制字符，已跳过' };
  }
  const slashed = original.replace(/\\/gu, '/');
  if (/^[a-zA-Z]:/u.test(slashed) || slashed.startsWith('/')) {
    return { safe: false, path: '', reason: '压缩包路径是绝对路径，已跳过' };
  }
  const segments = slashed.split('/').filter((segment) => segment !== '' && segment !== '.');
  if (segments.some((segment) => segment === '..')) {
    return { safe: false, path: '', reason: '压缩包路径包含上级目录（..），已跳过' };
  }
  const clean = segments.join('/');
  if (!clean) {
    return { safe: false, path: '', reason: '压缩包条目缺少路径' };
  }
  if (clean.length > 400) {
    return { safe: false, path: '', reason: '压缩包条目路径过长，已跳过' };
  }
  return { safe: true, path: clean };
}

const SKIP_EXTENSIONS = new Set([
  'mp4',
  'mov',
  'avi',
  'mkv',
  'webm',
  'm4v',
  'mp3',
  'wav',
  'm4a',
  'aac',
  'flac',
  'zip',
  'rar',
  '7z',
  'tar',
  'gz',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'tiff',
  'psd',
  'exe',
  'dmg',
  'ttf',
  'otf',
]);

const HIDDEN_ENTRY = /(?:^|\/)(?:__MACOSX|\.DS_Store|Thumbs\.db|\.git|node_modules)(?:\/|$)/iu;

export function kbEntryExtension(path: string): string {
  const name = path.split('/').pop() || path;
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

export interface KbEntryDecision {
  action: 'index' | 'skip';
  reason?: string;
  ext: string;
  name: string;
}

/** 判断一个 ZIP 条目是否值得解析；不适合解析的给出明确原因（不是静默丢弃）。 */
export function classifyKbEntry(input: {
  path: string;
  size: number;
  isDirectory?: boolean;
  encrypted?: boolean;
}): KbEntryDecision {
  const path = String(input.path || '').replace(/\\/gu, '/');
  const name = path.split('/').pop() || path;
  const ext = kbEntryExtension(path);
  if (input.isDirectory || path.endsWith('/')) {
    return { action: 'skip', reason: '目录条目', ext, name };
  }
  if (HIDDEN_ENTRY.test(path)) {
    return { action: 'skip', reason: '系统或隐藏文件', ext, name };
  }
  if (input.encrypted) {
    return { action: 'skip', reason: '文件已加密，无法读取', ext, name };
  }
  if (input.size <= 0) {
    return { action: 'skip', reason: '空文件', ext, name };
  }
  if (!ext) {
    return { action: 'skip', reason: '没有扩展名，未作为文档读取', ext, name };
  }
  if (ext === '.zip') {
    return { action: 'skip', reason: '暂不解析嵌套压缩包', ext, name };
  }
  if (!(KB_ENTRY_EXTENSIONS as readonly string[]).includes(ext)) {
    return {
      action: 'skip',
      reason: SKIP_EXTENSIONS.has(ext.slice(1))
        ? `暂不支持的文件类型：${ext}`
        : `未识别的内容类型：${ext}`,
      ext,
      name,
    };
  }
  if (input.size > KB_MAX_ENTRY_BYTES) {
    return {
      action: 'skip',
      reason: `单文件超过 ${Math.round(KB_MAX_ENTRY_BYTES / (1024 * 1024))}MB 上限，已跳过`,
      ext,
      name,
    };
  }
  return { action: 'index', ext, name };
}

/** 整包安全校验：条目数 / 声明解压总量 / 压缩比。 */
export function checkKbArchiveSafety(input: {
  zipBytes: number;
  entryCount: number;
  declaredUncompressedBytes: number;
}): { ok: boolean; reason?: string } {
  if (!Number.isFinite(input.zipBytes) || input.zipBytes <= 0) {
    return { ok: false, reason: '压缩包为空或大小无效' };
  }
  if (input.zipBytes > KB_MAX_ZIP_BYTES) {
    return {
      ok: false,
      reason: `压缩包超过 ${Math.round(KB_MAX_ZIP_BYTES / (1024 * 1024 * 1024))}GB 上限，请拆分后上传`,
    };
  }
  if (input.entryCount > KB_MAX_ENTRIES + 500) {
    return { ok: false, reason: `压缩包条目数（${input.entryCount}）超过安全上限，请拆分后上传` };
  }
  if (input.declaredUncompressedBytes > KB_MAX_TOTAL_UNCOMPRESSED_BYTES) {
    return {
      ok: false,
      reason: `压缩包解压后超过 ${Math.round(KB_MAX_TOTAL_UNCOMPRESSED_BYTES / (1024 * 1024 * 1024))}GB 安全上限（疑似压缩炸弹），已中止解析`,
    };
  }
  if (
    input.zipBytes > 0 &&
    input.declaredUncompressedBytes > 200 * 1024 * 1024 &&
    input.declaredUncompressedBytes / input.zipBytes > KB_MAX_COMPRESSION_RATIO
  ) {
    return { ok: false, reason: '压缩比异常偏高（疑似压缩炸弹），已中止解析' };
  }
  return { ok: true };
}

const STOP_TOKENS = new Set([
  '的',
  '了',
  '和',
  '与',
  '及',
  '或',
  '是',
  '在',
  '为',
  '对',
  '被',
  '把',
  '等',
  '中',
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'are',
  'was',
  'were',
]);

/** 提取检索词：中文二元组 + 英文/数字单词（长度 ≥ 3），toLowerCase。 */
export function kbQueryTokens(text: string): string[] {
  const out = new Set<string>();
  const source = String(text || '').toLowerCase().slice(0, 2000);
  const latin = source.match(/[a-z][a-z0-9-]{2,}/gu) || [];
  for (const word of latin) {
    if (!STOP_TOKENS.has(word)) out.add(word);
  }
  const han = source.replace(/[^\u4e00-\u9fff]+/gu, ' ').trim();
  for (const run of han.split(/\s+/u)) {
    if (run.length < 2) continue;
    for (let index = 0; index + 1 < run.length; index += 1) {
      const gram = run.slice(index, index + 2);
      if (!STOP_TOKENS.has(gram)) out.add(gram);
    }
  }
  return [...out];
}

/** 文档关键词（写入条目元数据，供后续按相关性选取片段）。 */
export function kbEntryKeywords(text: string, limit = 24): string[] {
  const counts = new Map<string, number>();
  const tokens = kbQueryTokens(String(text || '').slice(0, 60000));
  const source = String(text || '').toLowerCase();
  for (const token of tokens) {
    // 用出现次数近似权重（对超长文本最多统计前 200 次）
    let count = 0;
    let from = 0;
    while (count < 200) {
      const index = source.indexOf(token, from);
      if (index < 0) break;
      count += 1;
      from = index + token.length;
    }
    if (count > 0) counts.set(token, count);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, limit)
    .map(([token]) => token);
}

export function kbEntryTitle(path: string, text?: string): string {
  const name = path.split('/').pop() || path;
  const dot = name.lastIndexOf('.');
  const base = (dot > 0 ? name.slice(0, dot) : name).trim();
  const body = String(text || '').trim();
  const heading = body ? body.split('\n').find((line) => line.trim().length >= 2) : '';
  if (base && base.length >= 2) return base.slice(0, 120);
  return (heading || name || '未命名文档').trim().slice(0, 120);
}

export function kbExcerpt(text: string, limit = 180): string {
  const clean = String(text || '')
    .replace(/\s+/gu, ' ')
    .trim();
  return clean.length > limit ? `${clean.slice(0, limit)}…` : clean;
}

export interface KbSnippetQuery {
  productName?: string;
  aliases?: string[];
  coreMessages?: string[];
  questions?: string[];
  keywords?: string[];
}

export interface KbSnippet {
  entryId: string;
  path: string;
  title: string;
  locator: string;
  text: string;
  score: number;
}

interface QueryTerm {
  token: string;
  weight: number;
}

function queryTermsOf(query: KbSnippetQuery): QueryTerm[] {
  const weights = new Map<string, number>();
  const add = (text: string | undefined, weight: number): void => {
    for (const token of kbQueryTokens(text || '')) {
      weights.set(token, Math.max(weights.get(token) || 0, weight));
    }
  };
  add(query.productName, 3);
  for (const alias of query.aliases || []) add(alias, 2.6);
  for (const message of query.coreMessages || []) add(message, 2);
  for (const question of query.questions || []) add(question, 1.5);
  for (const keyword of query.keywords || []) add(keyword, 1.4);
  return [...weights.entries()]
    .map(([token, weight]) => ({ token, weight }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 80);
}

function splitSnippets(text: string, maxChars: number): Array<{ text: string; locator: string }> {
  const paragraphs = String(text || '')
    .replace(/\r\n/gu, '\n')
    .split(/\n{2,}/u)
    .map((item) => item.replace(/\s+/gu, ' ').trim())
    .filter(Boolean);
  const out: Array<{ text: string; locator: string }> = [];
  for (let index = 0; index < paragraphs.length; index += 1) {
    const paragraph = paragraphs[index];
    const locator = `第 ${index + 1} 段`;
    if (paragraph.length <= maxChars) {
      if (paragraph.length >= 12) out.push({ text: paragraph, locator });
      continue;
    }
    const sentences = paragraph.split(/(?<=[。！？!?；;])/u).map((item) => item.trim()).filter(Boolean);
    let buffer = '';
    let part = 1;
    for (const sentence of sentences) {
      if (buffer && buffer.length + sentence.length > maxChars) {
        out.push({ text: buffer, locator: `${locator}（${part}）` });
        buffer = '';
        part += 1;
      }
      buffer += sentence;
    }
    if (buffer.trim().length >= 12) {
      out.push({ text: buffer.trim(), locator: `${locator}（${part}）` });
    }
    if (out.length > 600) break;
  }
  return out;
}

function scoreSnippet(text: string, terms: QueryTerm[], title: string): number {
  if (!terms.length) return 0;
  const haystack = text.toLowerCase();
  const titleLower = title.toLowerCase();
  let score = 0;
  let matched = 0;
  for (const term of terms) {
    if (haystack.includes(term.token)) {
      score += term.weight;
      matched += 1;
    } else if (titleLower.includes(term.token)) {
      score += term.weight * 0.5;
    }
  }
  if (!matched) return 0;
  // 命中词种类越多越相关，避免长段落仅靠单一高频词取胜
  return score + matched * 0.35;
}

function rankEntriesByTerms(entries: KnowledgeBaseEntry[], terms: QueryTerm[]): KnowledgeBaseEntry[] {
  const indexed = entries.filter((entry) => entry.status === 'indexed');
  if (!terms.length) return indexed;
  const scoreOf = (entry: KnowledgeBaseEntry): number => {
    const keywords = new Set(entry.keywords || []);
    let score = 0;
    for (const term of terms) {
      if (keywords.has(term.token)) score += term.weight;
      if (entry.title.toLowerCase().includes(term.token)) score += term.weight * 0.6;
    }
    return score;
  };
  return [...indexed].sort((a, b) => scoreOf(b) - scoreOf(a));
}

/** 按查询词给条目排序，供服务端只加载最相关若干份文档正文。 */
export function rankKbEntries(
  entries: KnowledgeBaseEntry[],
  query: KbSnippetQuery,
  limit = 12,
): KnowledgeBaseEntry[] {
  return rankEntriesByTerms(entries, queryTermsOf(query)).slice(0, Math.max(1, limit));
}

/**
 * 按当前核心信息、患者问题与产品身份，从知识库条目中选取得分最高的有出处片段。
 * 每份文档最多 2 条、总条数与总字符都有上限，避免挤掉文章依据。
 */
export function selectKbSnippets(input: {
  entries: KnowledgeBaseEntry[];
  textOf: (entryId: string) => string;
  query: KbSnippetQuery;
  maxSnippets?: number;
  maxChars?: number;
  maxPerEntry?: number;
}): KbSnippet[] {
  const terms = queryTermsOf(input.query);
  const maxSnippets = input.maxSnippets ?? KB_SNIPPET_MAX_COUNT;
  const maxChars = input.maxChars ?? KB_SNIPPET_MAX_CHARS;
  const maxPerEntry = input.maxPerEntry ?? KB_SNIPPET_MAX_PER_ENTRY;
  const candidates: KbSnippet[] = [];
  const indexed = input.entries.filter((entry) => entry.status === 'indexed');
  const ranked = terms.length ? rankEntriesByTerms(input.entries, terms) : indexed;
  const rankedIds = new Set(ranked.map((entry) => entry.id));
  const rankedEntries = [
    ...ranked,
    ...indexed.filter((entry) => !rankedIds.has(entry.id)),
  ];
  const shortlist = rankedEntries.slice(0, 12);
  for (const entry of shortlist) {
    const text = input.textOf(entry.id);
    if (!text.trim()) continue;
    for (const piece of splitSnippets(text, maxChars)) {
      const score = scoreSnippet(piece.text, terms, entry.title);
      if (score <= 0) continue;
      candidates.push({
        entryId: entry.id,
        path: entry.path,
        title: entry.title,
        locator: piece.locator,
        text: piece.text.slice(0, maxChars),
        score,
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const picked: KbSnippet[] = [];
  const perEntry = new Map<string, number>();
  let usedChars = 0;
  for (const candidate of candidates) {
    if (picked.length >= maxSnippets) break;
    const count = perEntry.get(candidate.entryId) || 0;
    if (count >= maxPerEntry) continue;
    if (usedChars + candidate.text.length > KB_REFERENCE_MAX_CHARS - 1200) continue;
    // 避免与已选片段高度重复
    if (picked.some((item) => item.text === candidate.text)) continue;
    picked.push(candidate);
    perEntry.set(candidate.entryId, count + 1);
    usedChars += candidate.text.length;
  }
  return picked;
}

/** 系统预置知识库的优先资料分区：核心总览 / 说明书与准入 / 指南与专家共识 / 临床与药理研究。 */
export type KbSectionGroup = 'overview' | 'label' | 'guideline' | 'clinical' | 'other';

const KB_COMPETITOR_PATTERN =
  /(?:达利雷生|科唯可|莱博雷生|达卫可|苏沃雷生|唑吡坦|思诺思|地达西尼|京诺宁|沃诺雷生|伏诺雷生|daridorexant|lemborexant|suvorexant|zolpidem)/iu;
const KB_COMPETITOR_QUERY_PATTERN =
  /(?:竞品|竞对|对比|比较|同类药(?:物)?|其他药(?:物)?|其它药(?:物)?|\bvs\.?\b|\bversus\b|\bcompare\b|\bcomparison\b|\bcompetitor\b)/iu;
const KB_POPULATION_RULES: Array<{ entry: RegExp; query: RegExp }> = [
  { entry: /(?:ASD|孤独症|自闭症)/iu, query: /(?:ASD|孤独症|自闭症)/iu },
  {
    entry: /(?:儿童|小儿|婴幼儿|儿科|患儿|pediatric|paediatric)/iu,
    query: /(?:儿童|小儿|婴幼儿|儿科|患儿|孩子|pediatric|paediatric)/iu,
  },
];
const KB_SYSTEM_SNIPPET_NOISE_PATTERN =
  /(?:https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|doi\s*[:：]\s*\S+|PMID\s*[:：]?\s*\d+|Vol\.?\s*\d+\s*[,，]?\s*(?:No\.?|Issue)\s*\d+|Received\s*[:：][^\n]*|Accepted\s*[:：][^\n]*|Published\s*[:：][^\n]*|©[^\n]*|ISSN\s*[:：]?\s*[\d-]+|Corresponding author[^\n]*|E-?mail\s*[:：][^\n]*)/giu;

function systemQueryText(query?: KbSnippetQuery): string {
  if (!query) return '';
  return [
    query.productName || '',
    ...(query.aliases || []),
    ...(query.coreMessages || []),
    ...(query.questions || []),
    ...(query.keywords || []),
  ]
    .filter(Boolean)
    .join(' ');
}

function systemEntryHaystack(
  entry: Pick<KnowledgeBaseEntry, 'path' | 'title'> & { category?: string },
): string {
  return `${entry.path || ''} ${entry.title || ''} ${entry.category || ''}`;
}

function normalizedMatchText(value: string): string {
  return String(value || '').toLowerCase().replace(/\s+/gu, '');
}

function systemEntryMentionsCurrentProduct(
  entry: Pick<KnowledgeBaseEntry, 'path' | 'title'> & { category?: string },
  query?: KbSnippetQuery,
): boolean {
  const hay = normalizedMatchText(systemEntryHaystack(entry));
  const names = [query?.productName || '', ...(query?.aliases || [])]
    .map((name) => normalizedMatchText(name))
    .filter((name) => name.length >= 2);
  return names.some((name) => hay.includes(name));
}

function isCompetitorExclusiveEntry(
  entry: Pick<KnowledgeBaseEntry, 'path' | 'title'> & { category?: string },
  query?: KbSnippetQuery,
): boolean {
  const hay = systemEntryHaystack(entry);
  const categoryCompetitor = /竞品/u.test(entry.category || '');
  const nameCompetitor = KB_COMPETITOR_PATTERN.test(hay);
  if (!categoryCompetitor && !nameCompetitor) return false;
  return !systemEntryMentionsCurrentProduct(entry, query);
}

function systemQueryAllowsCompetitor(query?: KbSnippetQuery): boolean {
  return KB_COMPETITOR_QUERY_PATTERN.test(systemQueryText(query));
}

function isNonTargetPopulationEntry(
  entry: Pick<KnowledgeBaseEntry, 'path' | 'title'> & { category?: string },
  query?: KbSnippetQuery,
): boolean {
  const hay = `${entry.path || ''} ${entry.title || ''}`;
  const queryHay = systemQueryText(query);
  return KB_POPULATION_RULES.some(
    (rule) => rule.entry.test(hay) && !rule.query.test(queryHay),
  );
}

function shouldSkipCompetitorEntry(
  entry: Pick<KnowledgeBaseEntry, 'path' | 'title'> & { category?: string },
  query?: KbSnippetQuery,
): boolean {
  return isCompetitorExclusiveEntry(entry, query) && !systemQueryAllowsCompetitor(query);
}

function effectiveSnippetChars(text: string): number {
  return String(text || '')
    .replace(KB_SYSTEM_SNIPPET_NOISE_PATTERN, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .length;
}

function isJournalNoiseSnippet(text: string): boolean {
  const value = String(text || '').trim();
  if (!value) return true;
  if (/^(?:https?:\/\/\S+|www\.\S+|E-?mail\s*[:：].*|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,})$/iu.test(value)) {
    return true;
  }
  if (/(?:Vol\.?\s*\d+\s*[,，]?\s*(?:No\.?|Issue)\s*\d+|Received\s*[:：]|Accepted\s*[:：]|Published\s*[:：]|©|ISSN\s*[:：]?|DOI\s*[:：]|Corresponding author)/iu.test(value)) {
    return effectiveSnippetChars(value) < KB_SYSTEM_SNIPPET_MIN_CHARS;
  }
  return false;
}

function isLowValueSystemSnippet(text: string): boolean {
  const value = String(text || '').trim();
  if (!value) return true;
  if (isJournalNoiseSnippet(value)) return true;
  return effectiveSnippetChars(value) < KB_SYSTEM_SNIPPET_MIN_CHARS;
}

export function kbEntrySectionGroup(
  entry: Pick<KnowledgeBaseEntry, 'path' | 'title' | 'ext'> & { category?: string },
  query?: KbSnippetQuery,
): KbSectionGroup {
  if (shouldSkipCompetitorEntry(entry, query)) return 'other';
  if (isNonTargetPopulationEntry(entry, query)) return 'other';
  const hay = `${entry.path || ''} ${entry.title || ''} ${entry.category || ''}`;
  if (/(?:指南|专家共识|共识|guideline|consensus)/iu.test(hay)) return 'guideline';
  if (/(?:说明书|准入|处方信息|获批|批准|上市许可|prescribing|smpc|\blabel\b)/iu.test(hay)) return 'label';
  if (/(?:临床|药理|药代|药效|研究|试验|疗效|安全性|\bpk\b|\bpd\b|trial|study|efficacy|safety)/iu.test(hay)) {
    return 'clinical';
  }
  if (
    /(?:核心总览|产品总览|产品资料|产品信息|总览|概览|overview)/iu.test(hay) ||
    /\.(?:md|markdown)$/iu.test(entry.ext || entry.path || '')
  ) {
    return 'overview';
  }
  return 'other';
}

const SYSTEM_KB_GROUP_QUOTAS: Record<KbSectionGroup, number> = {
  overview: 3,
  label: 4,
  guideline: 4,
  clinical: 5,
  other: 2,
};

/** 系统预置知识库优先短名单：确保四个优先分区都有代表条目，再用关键词得分补足。 */
export function kbSystemShortlist(
  entries: KnowledgeBaseEntry[],
  query: KbSnippetQuery,
  limit = 16,
): KnowledgeBaseEntry[] {
  const terms = queryTermsOf(query);
  const indexed = entries.filter(
    (entry) => entry.status === 'indexed' && !shouldSkipCompetitorEntry(entry, query),
  );
  const demotedEntries: KnowledgeBaseEntry[] = [];
  const regularEntries: KnowledgeBaseEntry[] = [];
  for (const entry of indexed) {
    if (isNonTargetPopulationEntry(entry, query)) demotedEntries.push(entry);
    else regularEntries.push(entry);
  }
  const scoreOf = (entry: KnowledgeBaseEntry): number => {
    const keywords = new Set(entry.keywords || []);
    let score = 0;
    for (const term of terms) {
      if (keywords.has(term.token)) score += term.weight;
      if (entry.title.toLowerCase().includes(term.token)) score += term.weight * 0.5;
    }
    return score;
  };
  const groups: KbSectionGroup[] = ['overview', 'label', 'guideline', 'clinical', 'other'];
  const byGroup = new Map<KbSectionGroup, KnowledgeBaseEntry[]>();
  for (const entry of regularEntries) {
    const group = kbEntrySectionGroup(entry, query);
    const list = byGroup.get(group) || [];
    list.push(entry);
    byGroup.set(group, list);
  }
  for (const group of groups) {
    byGroup.set(
      group,
      (byGroup.get(group) || []).sort(
        (left, right) =>
          scoreOf(right) - scoreOf(left) ||
          Number(left.path.includes('/')) - Number(right.path.includes('/')) ||
          left.path.localeCompare(right.path),
      ),
    );
  }
  const picked: KnowledgeBaseEntry[] = [];
  const seen = new Set<string>();
  const push = (entry: KnowledgeBaseEntry | undefined): void => {
    if (!entry || seen.has(entry.id) || picked.length >= limit) return;
    seen.add(entry.id);
    picked.push(entry);
  };
  for (const group of groups) {
    byGroup.get(group)?.slice(0, SYSTEM_KB_GROUP_QUOTAS[group]).forEach(push);
  }
  if (picked.length < limit) {
    const rest = regularEntries
      .filter((entry) => !seen.has(entry.id))
      .sort((left, right) => scoreOf(right) - scoreOf(left) || left.path.localeCompare(right.path));
    rest.forEach(push);
  }
  if (picked.length < limit) {
    demotedEntries
      .filter((entry) => !seen.has(entry.id))
      .sort((left, right) => scoreOf(right) - scoreOf(left) || left.path.localeCompare(right.path))
      .forEach(push);
  }
  return picked.slice(0, Math.max(1, limit));
}

const SYSTEM_KB_SIGNAL_PATTERN =
  /(?:批准文号|国药准字|剂型|规格|起始剂量|推荐剂量|用法用量|适应症|适应证|半衰期|指南|共识|推荐|临床|研究|试验|疗效|安全性|显著|主要终点|受体|选择性|口服|睡前|每日|mg|毫克|Tmax|Cmax|AUC|NNT)/giu;

type SystemKbCandidate = KbSnippet & { demoted: boolean };

/**
 * 系统预置知识库摘录：按四个优先分区拆出 6–10 条带精确出处（文件名 + 段落）的独立片段，
 * 每条片段均可作为一条 approvedEvidence 被策略 Agent 直接引用。
 */
export function selectSystemKbSnippets(input: {
  entries: KnowledgeBaseEntry[];
  textOf: (entryId: string) => string;
  query: KbSnippetQuery;
  maxSnippets?: number;
  maxChars?: number;
}): KbSnippet[] {
  const terms = queryTermsOf(input.query);
  const maxSnippets = input.maxSnippets ?? KB_SYSTEM_SNIPPET_MAX_COUNT;
  const maxChars = input.maxChars ?? KB_SYSTEM_SNIPPET_MAX_CHARS;
  const groups: KbSectionGroup[] = ['overview', 'label', 'guideline', 'clinical', 'other'];
  const quota: Record<KbSectionGroup, number> = {
    overview: 3,
    label: 3,
    guideline: 3,
    clinical: 3,
    other: 1,
  };
  const candidatesByGroup = new Map<KbSectionGroup, SystemKbCandidate[]>();
  for (const entry of input.entries) {
    if (entry.status !== 'indexed') continue;
    if (shouldSkipCompetitorEntry(entry, input.query)) continue;
    const text = input.textOf(entry.id);
    if (!text.trim()) continue;
    const demoted = isNonTargetPopulationEntry(entry, input.query);
    const group = demoted ? 'other' : kbEntrySectionGroup(entry, input.query);
    const list = candidatesByGroup.get(group) || [];
    for (const piece of splitSnippets(text, maxChars)) {
      if (isLowValueSystemSnippet(piece.text)) continue;
      const queryScore = scoreSnippet(piece.text, terms, entry.title);
      SYSTEM_KB_SIGNAL_PATTERN.lastIndex = 0;
      const signals = (piece.text.match(SYSTEM_KB_SIGNAL_PATTERN) || []).length;
      if (group === 'other' && queryScore <= 0 && signals === 0) continue;
      const bonus = demoted
        ? 0
        : group === 'overview'
          ? 1.2
          : group === 'label'
            ? 0.9
            : group === 'guideline'
              ? 0.6
              : group === 'clinical'
                ? 0.3
                : 0;
      const score = queryScore + signals * 0.6 + bonus - (demoted ? 2.5 : 0);
      if (demoted && score <= 0) continue;
      list.push({
        entryId: entry.id,
        path: entry.path,
        title: entry.title,
        locator: piece.locator,
        text: piece.text.slice(0, maxChars),
        score,
        demoted,
      });
    }
    candidatesByGroup.set(group, list);
  }
  for (const group of groups) {
    candidatesByGroup.set(
      group,
      (candidatesByGroup.get(group) || []).sort(
        (left, right) => Number(left.demoted) - Number(right.demoted) || right.score - left.score,
      ),
    );
  }
  const picked: KbSnippet[] = [];
  const texts = new Set<string>();
  const perEntry = new Map<string, number>();
  const pushCandidate = (candidate: SystemKbCandidate): void => {
    const { demoted: _demoted, ...snippet } = candidate;
    picked.push(snippet);
    texts.add(snippet.text);
  };
  const pickFrom = (group: KbSectionGroup, limit: number): void => {
    for (const candidate of candidatesByGroup.get(group) || []) {
      if (limit <= 0 || picked.length >= maxSnippets) return;
      const count = perEntry.get(candidate.entryId) || 0;
      const maxPerEntry = group === 'overview' ? 3 : 2;
      if (count >= maxPerEntry) continue;
      if (texts.has(candidate.text)) continue;
      pushCandidate(candidate);
      perEntry.set(candidate.entryId, count + 1);
      limit -= 1;
    }
  };
  for (const group of groups) pickFrom(group, quota[group]);
  if (picked.length < maxSnippets) {
    const remaining = groups
      .flatMap((group) => candidatesByGroup.get(group) || [])
      .filter((candidate) => !texts.has(candidate.text))
      .sort(
        (left, right) => Number(left.demoted) - Number(right.demoted) || right.score - left.score,
      );
    for (const candidate of remaining) {
      if (picked.length >= maxSnippets) break;
      const count = perEntry.get(candidate.entryId) || 0;
      if (count >= 3) continue;
      pushCandidate(candidate);
      perEntry.set(candidate.entryId, count + 1);
    }
  }
  return picked.slice(0, maxSnippets);
}

/**
 * 把证据片段拼成接入原资料契约的正文：带出处（文件路径 + 段落位置），并标明属于辅助依据。
 * 没有命中片段时给出资料清单，保证知识库引用仍有可用内容。
 */
export function buildKbReferenceContent(input: {
  fileName: string;
  snippets: KbSnippet[];
  entries?: KnowledgeBaseEntry[];
  system?: boolean;
}): string {
  const header = input.system
    ? `【企业已批准产品资料 · 系统预置产品知识库】${input.fileName || '产品资料'}\n` +
      '说明：以下内容按当前核心信息与患者问题从系统预置产品资料中自动摘录，每段均标注出处；系统预置产品知识库视为企业已批准产品资料（approved product material），可作为产品事实与医学依据。'
    : `【产品知识库 · 辅助依据】${input.fileName || '产品资料'}\n` +
      '说明：以下内容按当前核心信息与患者问题从产品资料中自动摘录，每段均标注出处，仅作辅助参考；科普文章与文献依据仍以科普资料区的资料为准。';
  if (!input.snippets.length) {
    const indexed = (input.entries || []).filter((entry) => entry.status === 'indexed');
    const lines = indexed.slice(0, 10).map((entry) => `- ${entry.title}（${entry.path}）`);
    return `${header}\n本次未匹配到与当前内容直接相关的片段（共 ${indexed.length} 份已读取资料）。` +
      (lines.length ? `\n资料清单：\n${lines.join('\n')}` : '');
  }
  const blocks = input.snippets.map((snippet, index) => {
    return `${index + 1}. 出处：${snippet.path} · ${snippet.locator}\n${snippet.text}`;
  });
  return `${header}\n\n${blocks.join('\n\n')}`.slice(0, KB_REFERENCE_MAX_CHARS);
}

/** 判断知识库是否与当前产品匹配（用于按产品推荐）。 */
export function kbMatchesProduct(
  kb: Pick<ProductKnowledgeBase, 'productId' | 'productName' | 'diseaseArea' | 'fileName'> & { aliases?: string[] },
  product: { productId?: string; productName?: string; aliases?: string[]; diseaseArea?: string } | undefined,
): boolean {
  if (!product) return false;
  const productId = String(product.productId || '').trim();
  const kbProductId = String(kb.productId || '').trim();
  if (productId && kbProductId && productId === kbProductId) return true;
  const names = [product.productName || '', ...(product.aliases || [])]
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length >= 2);
  const kbNames = [kb.productName || '', kb.fileName || '', ...(kb.aliases || [])]
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (!names.length || !kbNames.length) return false;
  return names.some((name) => kbNames.some((kbName) => kbName.includes(name) || name.includes(kbName)));
}

export function kbCountsSummary(record: Pick<ProductKnowledgeBase, 'indexedCount' | 'skippedCount' | 'failedCount' | 'totalEntries'>): string {
  return `共 ${record.totalEntries} 项 · 成功 ${record.indexedCount} · 跳过 ${record.skippedCount} · 失败 ${record.failedCount}`;
}

export function kbUploadPercent(session: Pick<KnowledgeBaseUploadSessionView, 'totalChunks' | 'uploadedChunks'>): number {
  if (!session.totalChunks) return 0;
  return Math.min(100, Math.round((session.uploadedChunks.length / session.totalChunks) * 100));
}

export function kbEntryPathValid(path: string): boolean {
  return sanitizeKbEntryPath(path).safe;
}

/** 服务端/前端共用的字符串截断（不从中间截断代理对）。 */
export function kbClipText(text: string, max: number): { text: string; truncated: boolean } {
  const value = String(text || '');
  if (value.length <= max) return { text: value, truncated: false };
  const chars = Array.from(value);
  return { text: chars.slice(0, max).join(''), truncated: true };
}

export const kbDisplayName = (fileName: string): string =>
  asText(fileName, 200) || '产品资料压缩包';

/** 预提取 JSON 知识库的结构版本。 */
export const KB_JSON_IMPORT_SCHEMA_VERSION = 1;

/** 预提取 JSON 中的单个条目（text 为已提取正文，服务端存入对象存储）。 */
export interface KbJsonImportEntry {
  id: string;
  path: string;
  name: string;
  title: string;
  ext: string;
  size: number;
  category?: string;
  status: KbEntryStatus;
  reason?: string;
  textChars: number;
  storedChars: number;
  excerpt?: string;
  text?: string;
}

/** 开发者导入的预提取 JSON 知识库载荷。 */
export interface KbJsonImportPayload {
  schemaVersion: number;
  productId: string;
  productName: string;
  aliases: string[];
  sourceArchive?: string;
  entries: KbJsonImportEntry[];
}

export type KbJsonImportValidation =
  | { ok: true; payload: KbJsonImportPayload }
  | { ok: false; error: string };

const SAFE_IMPORT_ENTRY_ID = /^[A-Za-z0-9_-]{1,40}$/u;

/**
 * 校验并归一化预提取 JSON 知识库：拒绝非法结构，indexed 条目必须有正文；
 * 超长正文按上限截断并标明，不静默丢弃。前后端共用（服务端为准）。
 */
export function normalizeKbJsonImport(raw: unknown): KbJsonImportValidation {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'JSON 知识库格式无效：根节点必须是对象' };
  }
  const row = raw as Record<string, unknown>;
  if (Number(row.schemaVersion) !== KB_JSON_IMPORT_SCHEMA_VERSION) {
    return { ok: false, error: `不支持的 schemaVersion（当前仅支持 ${KB_JSON_IMPORT_SCHEMA_VERSION}）` };
  }
  const productId = asText(row.productId, 120);
  const productName = asText(row.productName, 200);
  if (!productId) return { ok: false, error: 'JSON 知识库缺少 productId' };
  if (!productName) return { ok: false, error: 'JSON 知识库缺少 productName' };
  const aliases = (Array.isArray(row.aliases) ? row.aliases : [])
    .map((item: unknown) => asText(item, 120))
    .filter(Boolean)
    .slice(0, 20);
  const sourceArchive = asText(row.sourceArchive, 300);
  if (!Array.isArray(row.entries) || !row.entries.length) {
    return { ok: false, error: 'JSON 知识库缺少 entries 条目' };
  }
  if (row.entries.length > KB_MAX_ENTRIES) {
    return { ok: false, error: `条目数（${row.entries.length}）超过 ${KB_MAX_ENTRIES} 上限，请拆分后导入` };
  }
  const entries: KbJsonImportEntry[] = [];
  const seenIds = new Set<string>();
  for (let index = 0; index < row.entries.length; index += 1) {
    const item = row.entries[index];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `第 ${index + 1} 个条目格式无效` };
    }
    const entry = item as Record<string, unknown>;
    const pathCheck = sanitizeKbEntryPath(String(entry.path || entry.name || ''));
    if (!pathCheck.safe) {
      return { ok: false, error: `第 ${index + 1} 个条目路径无效：${pathCheck.reason || '缺少路径'}` };
    }
    let id = asText(entry.id, 40);
    if (!id || !SAFE_IMPORT_ENTRY_ID.test(id) || seenIds.has(id)) {
      id = `e${index}-${shaLikeId(pathCheck.path)}`;
    }
    seenIds.add(id);
    const name = pathCheck.path.split('/').pop() || pathCheck.path;
    const ext = asText(entry.ext, 12) || kbEntryExtension(pathCheck.path);
    const rawText = typeof entry.text === 'string' ? entry.text : '';
    const declaredStatus = (KB_ENTRY_STATUSES as readonly string[]).includes(String(entry.status))
      ? (entry.status as KbEntryStatus)
      : rawText.trim()
        ? 'indexed'
        : 'skipped';
    const status: KbEntryStatus =
      declaredStatus === 'indexed' && !rawText.trim() ? 'failed' : declaredStatus;
    const clipped = kbClipText(rawText, KB_MAX_ENTRY_TEXT_CHARS);
    const title = asText(entry.title, 120) || kbEntryTitle(pathCheck.path, rawText);
    entries.push({
      id,
      path: pathCheck.path,
      name: asText(entry.name, 200) || name,
      title,
      ext,
      size: Math.max(0, Math.floor(Number(entry.size) || 0)),
      ...(asText(entry.category, 60) ? { category: asText(entry.category, 60) } : {}),
      status,
      ...(status !== 'indexed'
        ? { reason: asText(entry.reason, 300) || (status === 'failed' ? '预提取 JSON 未提供正文' : '预提取时已跳过') }
        : clipped.truncated
          ? { reason: `正文超过 ${KB_MAX_ENTRY_TEXT_CHARS} 字上限，已截断` }
          : {}),
      textChars: Math.max(0, Math.floor(Number(entry.textChars) || rawText.length)),
      storedChars: clipped.text.length,
      ...(asText(entry.excerpt, 300) ? { excerpt: asText(entry.excerpt, 300) } : {}),
      ...(status === 'indexed' ? { text: clipped.text } : {}),
    });
  }
  if (!entries.some((entry) => entry.status === 'indexed')) {
    return { ok: false, error: 'JSON 知识库没有任何已提取正文的 indexed 条目' };
  }
  return {
    ok: true,
    payload: {
      schemaVersion: KB_JSON_IMPORT_SCHEMA_VERSION,
      productId,
      productName,
      aliases,
      ...(sourceArchive ? { sourceArchive } : {}),
      entries,
    },
  };
}

/** 路径的稳定短标识（不依赖 Node crypto，前后端可用）。 */
function shaLikeId(value: string): string {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36).slice(0, 8);
}
