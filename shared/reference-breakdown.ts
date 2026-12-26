/**
 * 单份资料的依据分层：把「已提取信息 / 文献题录 / 已核实依据 / 待核实信息」分开，
 * 不把「识别到内容」当成「已经核实」。纯函数，前端展示与回归脚本共用。
 */

import type { PreparationReference, PreparationState } from './preparation';
import type { MaterialComplianceEvidence, MaterialEvidenceStatus } from './material-compliance';
import { MATERIAL_EVIDENCE_STATUS_LABELS } from './material-compliance';
import { detectAudienceUseRestriction } from './reference-governance';

export { detectAudienceUseRestriction };

export interface ReferenceEvidenceCard {
  id: string;
  evidenceId: string;
  claim: string;
  quote: string;
  status: MaterialEvidenceStatus;
  statusLabel: string;
  source: 'rule' | 'ai' | 'fallback';
  locationLabel: string;
  sourceTitle: string;
  publisher?: string;
  url?: string;
  quoteLocated: boolean;
  verified: boolean;
  note?: string;
  relatedMessages: string[];
}

export interface ReferenceExtractedInfo {
  id: string;
  text: string;
  kind: 'claim' | 'excerpt';
  locationLabel: string;
  note?: string;
}

export interface ReferenceCitation {
  id: string;
  label: string;
  authors?: string;
  year?: string;
  title?: string;
  source: 'metadata' | 'content';
  locator: string;
  verified: boolean;
  note?: string;
}

export interface ReferenceBreakdown {
  extracted: ReferenceExtractedInfo[];
  citations: ReferenceCitation[];
  verified: ReferenceEvidenceCard[];
  pending: ReferenceEvidenceCard[];
  counts: { extracted: number; citations: number; verified: number; pending: number };
  sourceStatusNote?: string;
  hasContent: boolean;
}

const compact = (value: string): string =>
  String(value || '')
    .toLowerCase()
    .replace(/[\s\u3000]+/gu, '')
    .replace(/[，。、；：？！“”‘’"'（）()【】\[\]《》<>.,;:!?\-—_/\\|]/gu, '');

const clip = (value: string, max: number): string => {
  const text = String(value || '').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

/** 引文是否能在原文中逐字定位（忽略空白与常见标点差异）。 */
export function quoteLocatedInText(quote: string, text: string): boolean {
  const target = compact(quote);
  if (!target || target.length < 4) return false;
  return compact(text).includes(target);
}

function evidenceLocation(item: MaterialComplianceEvidence): string {
  if (item.positionLabel) return item.positionLabel;
  if (item.section) return item.section;
  if (item.paragraphNumber) return `第 ${item.paragraphNumber} 段`;
  if (item.pageNumber) return `第 ${item.pageNumber} 页`;
  return '原文';
}

function toCard(
  item: MaterialComplianceEvidence,
  reference: PreparationReference,
  content: string,
  sourceVerified: boolean,
): ReferenceEvidenceCard {
  const quote = String(item.originalQuote || '').trim();
  const located = quote ? quoteLocatedInText(quote, content) : false;
  const status = item.status || 'UNVERIFIED';
  const supported = status === 'SUPPORTED' || status === 'PARTIAL';
  const verified = Boolean(located && supported && sourceVerified);
  let note: string | undefined;
  if (!verified) {
    if (!quote) note = '尚未提取到原文摘录，暂列为待核实';
    else if (!located) note = '引文未能在正文中逐字定位，暂列为待核实';
    else if (!supported) note = `原文摘录尚未支持该结论（${MATERIAL_EVIDENCE_STATUS_LABELS[status] || status}）`;
    else if (!sourceVerified) note = '正文已读取，但来源尚未核实，暂列为待核实';
    else note = '待核实';
  }
  return {
    id: item.evidenceId,
    evidenceId: item.evidenceId,
    claim: clip(item.claim || '', 300),
    quote: clip(quote, 600),
    status,
    statusLabel: MATERIAL_EVIDENCE_STATUS_LABELS[status] || status,
    source: item.source === 'ai' ? 'ai' : 'rule',
    locationLabel: evidenceLocation(item),
    sourceTitle: item.sourceTitle || reference.title || '',
    ...(item.publisher || reference.publisher ? { publisher: item.publisher || reference.publisher } : {}),
    ...(item.url || reference.url ? { url: item.url || reference.url } : {}),
    quoteLocated: located,
    verified,
    ...(note ? { note } : {}),
    relatedMessages: Array.isArray(item.relatedMessageIds) ? item.relatedMessageIds : [],
  };
}

const YEAR_PATTERN = /\b(19[5-9]\d|20[0-3]\d)\b/u;
const CITATION_MAX_LENGTH = 420;
const CITATION_HINT =
  /(?:et\s+al|等人?|等[，,]|研究|study|trial|journal|期刊|指南|共识|NHLBI|WHO|CDC|FDA|doi|PMID|https?:\/\/)/iu;
const CITATION_STRUCTURE =
  /(?:et\s+al|等人?|\.\s*(?:19|20)\d{2}\b|(?:19|20)\d{2}\s*[;.,，。]|journal|期刊|doi|PMID|https?:\/\/)/iu;
const DECLARATION_CUT = /(?:^|[\s。；;])(?:[^\s。；;]{0,24})?声\s*明\s*[:：][\s\S]*$/u;

function stripDeclarationTail(text: string): string {
  const value = String(text || '');
  const match = DECLARATION_CUT.exec(value);
  if (match && match.index >= 0) {
    return value.slice(0, match.index).trim();
  }
  return value.replace(/\s+/gu, ' ').trim();
}

function parseCitationLabel(label: string): Pick<ReferenceCitation, 'authors' | 'year' | 'title'> {
  const text = label
    .replace(/^\s*\[\d{1,2}\]\s*/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  const yearMatch = YEAR_PATTERN.exec(text);
  const year = yearMatch ? yearMatch[1] : undefined;
  let authors: string | undefined;
  let title: string | undefined;
  if (yearMatch) {
    const beforeRaw = text
      .slice(0, yearMatch.index)
      .replace(/[\s.,;:(\-–—]+$/u, '')
      .trim();
    const afterRaw = text
      .slice(yearMatch.index + yearMatch[0].length)
      .replace(/^[\s.,;:()\-–—]+/u, '')
      .trim();
    const parts = beforeRaw
      .split(/\.\s+/u)
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      if (parts[0].length <= 160) authors = parts[0];
      const titleCand =
        parts.length >= 3 ? parts.slice(1, -1).join('. ') : parts[1];
      if (titleCand) title = clip(titleCand, 280);
    } else {
      if (beforeRaw && beforeRaw.length <= 160) authors = beforeRaw;
      if (afterRaw) title = clip(afterRaw, 240);
    }
  }
  return {
    ...(authors ? { authors } : {}),
    ...(year ? { year } : {}),
    ...(title ? { title } : {}),
  };
}

function isCitationLineStart(value: string, index: number): boolean {
  const lineStart = value.lastIndexOf('\n', index - 1) + 1;
  return /^\s*$/u.test(value.slice(lineStart, index));
}

function isConcatenatedCitationLine(value: string, index: number): boolean {
  const lineStart = value.lastIndexOf('\n', index - 1) + 1;
  const rawLineEnd = value.indexOf('\n', index);
  const lineEnd = rawLineEnd === -1 ? value.length : rawLineEnd;
  const line = value.slice(lineStart, lineEnd);
  if (!/^\s*\[1\]/u.test(line)) return false;
  const numbers: number[] = [];
  const pattern = /\[(\d{1,2})\]/gu;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line)) !== null) {
    numbers.push(Number(match[1]));
    if (numbers.length >= 20) break;
  }
  return numbers.length > 1 && numbers.every((num, position) => num === position + 1);
}

function normalizeCitationSegment(raw: string): string {
  return stripDeclarationTail(raw)
    .replace(/\s+/gu, ' ')
    .replace(/^[\s，。、；：,.;:]+/u, '')
    .trim();
}

function isValidNumberedCitation(raw: string, segment: string): boolean {
  if (!segment) return false;
  if (segment.length < 10 || segment.length > CITATION_MAX_LENGTH) return false;
  if (/\n\s*\n/u.test(raw.trim())) return false;
  if (!YEAR_PATTERN.test(segment)) return false;
  if (!/[.。]/u.test(segment)) return false;
  return true;
}

function numberedCitationSegments(content: string): string[] {
  const value = String(content || '');
  const markers: Array<{ num: number; start: number; end: number }> = [];
  const pattern = /\[(\d{1,2})\]/gu;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value)) !== null) {
    markers.push({
      num: Number(match[1]),
      start: match.index,
      end: match.index + match[0].length,
    });
    if (markers.length >= 20) break;
  }
  if (!markers.length) return [];
  const segments = markers.map((marker, index) => {
    const nextStart = index + 1 < markers.length ? markers[index + 1].start : value.length;
    const raw = value.slice(marker.end, nextStart);
    return { raw, text: normalizeCitationSegment(raw) };
  });
  const out: string[] = [];
  let previous: { marker: { num: number; start: number; end: number }; valid: boolean } | null = null;
  for (let index = 0; index < markers.length; index += 1) {
    const marker = markers[index];
    const segment = segments[index];
    const lineStart = isCitationLineStart(value, marker.start);
    let sameLineSequence = false;
    if (!lineStart && previous?.valid) {
      const between = value.slice(previous.marker.end, marker.start);
      const before = marker.start > 0 ? value[marker.start - 1] : '';
      const after = marker.end < value.length ? value[marker.end] : '';
      sameLineSequence =
        !between.includes('\n') &&
        /\s/u.test(before) &&
        (after === '' || /\s/u.test(after) || !/[，。、；：,.;:!?！？]/u.test(after));
    }
    const allowed = lineStart || sameLineSequence || isConcatenatedCitationLine(value, marker.start);
    const valid = allowed && isValidNumberedCitation(segment.raw, segment.text);
    if (!valid) {
      previous = null;
      continue;
    }
    out.push(`[${marker.num}] ${segment.text}`);
    previous = { marker, valid: true };
  }
  return out;
}

function sectionCitations(content: string): string[] {
  const match = /(?:^|\n)\s*(?:参考文献|引用文献|参考资料|references|bibliography)\s*[:：]?\s*([\s\S]{10,12000})/iu.exec(
    content,
  );
  if (!match) return [];
  const body = stripDeclarationTail(match[1]);
  const numbered = numberedCitationSegments(body);
  if (numbered.length) return numbered;
  return body
    .split(/\n+/u)
    .map((line) => line.replace(/^\s*(?:\[\d+\]|\d+[.、)])\s*/u, '').trim())
    .filter(
      (line) =>
        line.length >= 10 &&
        line.length <= CITATION_MAX_LENGTH &&
        !/\[\d{1,2}\]/u.test(line),
    )
    .slice(0, 16);
}

function inlineCitations(content: string): string[] {
  const numbered = numberedCitationSegments(content);
  if (numbered.length) return numbered;
  const out: string[] = [];
  for (const raw of content.split(/\n+/u)) {
    const line = stripDeclarationTail(raw.replace(/\s+/gu, ' ').trim());
    if (line.length < 12 || line.length > CITATION_MAX_LENGTH) continue;
    if (/\[\d{1,2}\]/u.test(line)) continue;
    if (!YEAR_PATTERN.test(line)) continue;
    if (!CITATION_HINT.test(line) || !CITATION_STRUCTURE.test(line)) continue;
    out.push(line);
    if (out.length >= 12) break;
  }
  return out;
}

/** 识别原文中的受众/用途限制声明（如仅供医疗卫生专业人士参阅、非广告用途），用于非阻断提醒。 */

/**
 * 文献题录：优先使用页面元数据里的 citationReferences，其次解析正文的参考文献段落与行内题录。
 * 识别不等于核实：只有来源已核验且题录能对应到 DOI/PMID 时才标记为已核实。
 */
export function extractReferenceCitations(reference: PreparationReference): ReferenceCitation[] {
  const content = String(reference.content || '');
  const meta = reference.sourceVerification?.citationReferences || [];
  const fromMeta = meta.map((label) => String(label || '').trim()).filter(Boolean);
  const fromContent = sectionCitations(content);
  if (!fromContent.length) fromContent.push(...inlineCitations(content));
  const out: ReferenceCitation[] = [];
  const seen = new Set<string>();
  const push = (label: string, source: 'metadata' | 'content', locator: string): void => {
    const clean = clip(label.replace(/\s+/gu, ' '), 500);
    const key = compact(clean.replace(/^\s*\[\d{1,2}\]\s*/u, ''));
    if (!key || seen.has(key)) return;
    seen.add(key);
    const parsed = parseCitationLabel(clean);
    const identifier = reference.sourceVerification?.doi || reference.sourceVerification?.pmid || '';
    const verified = Boolean(
      identifier &&
        clean.includes(identifier) &&
        reference.sourceVerification?.status === 'verified',
    );
    out.push({
      id: `cite-${out.length + 1}`,
      label: clean,
      ...parsed,
      source,
      locator,
      verified,
      ...(verified
        ? {}
        : { note: source === 'metadata' ? '来自页面题录，尚未核实原文' : '正文中识别到的题录，尚未核实原文' }),
    });
  };
  for (const label of fromMeta) push(label, 'metadata', '页面题录');
  for (const label of fromContent) push(label, 'content', '正文参考文献');
  return out.slice(0, 20);
}

function stripCitationsForExcerpt(content: string): string {
  let value = String(content || '');
  const heading = /(?:^|\n)\s*(?:参考文献|引用文献|参考资料|references|bibliography)\s*[:：]?/iu.exec(
    value,
  );
  if (heading && heading.index > 0) value = value.slice(0, heading.index);
  const marker = /\[\d{1,2}\]\s*[^[]*?\b(?:19|20)\d{2}\b/u.exec(value);
  if (marker) value = value.slice(0, marker.index);
  return stripDeclarationTail(value);
}

function fallbackExcerpts(content: string): ReferenceExtractedInfo[] {
  const paragraphs = stripCitationsForExcerpt(content)
    .split(/\n{2,}/u)
    .map((item) => item.replace(/\s+/gu, ' ').trim())
    .filter((item) => item.length >= 24);
  const out: ReferenceExtractedInfo[] = [];
  for (let index = 0; index < paragraphs.length && out.length < 3; index += 1) {
    const paragraph = paragraphs[index];
    if (!/\d/u.test(paragraph) && !/(?:研究|实验|患者|睡眠|治疗|剂量|mg|小时|分钟|指南|共识|结论)/u.test(paragraph)) {
      continue;
    }
    out.push({
      id: `excerpt-${out.length + 1}`,
      text: clip(paragraph, 220),
      kind: 'excerpt',
      locationLabel: `第 ${index + 1} 段`,
      note: '正文摘录，尚未与核心信息点匹配',
    });
  }
  return out;
}

function citationQuoteMatches(
  quote: string,
  citations: ReferenceCitation[],
): boolean {
  const target = compact(quote);
  if (!target) return false;
  if (/^\[\d+\]/u.test(quote.trim()) && YEAR_PATTERN.test(quote)) return true;
  return citations.some((citation) => {
    const label = compact(citation.label);
    if (label && (label.includes(target) || target.includes(label))) return true;
    const title = compact(citation.title || '');
    return Boolean(title && title.length >= 8 && target.includes(title));
  });
}

function citationRestatement(claim: string, citations: ReferenceCitation[]): boolean {
  const value = String(claim || '').trim();
  if (!value || !citations.length) return false;
  if (!/(参考文献|文献条目|文献题录|参考来源|科普来源|文献来源|题录|引用(?:了|的)?(?:文献|来源)|列出[^。]{0,24}(?:文献|参考|来源))/u.test(value)) {
    return false;
  }
  const text = compact(value);
  const tokens = new Set<string>();
  for (const citation of citations) {
    const author = String(citation.authors || '')
      .split(/[,，\s]/u)
      .map((item) => item.trim())
      .find((item) => item.length >= 3);
    if (author) tokens.add(compact(author));
    if (citation.year) tokens.add(citation.year);
    const titleWord = String(citation.title || '')
      .split(/\s+/u)
      .map((item) => item.trim())
      .find((item) => item.length >= 5);
    if (titleWord) tokens.add(compact(titleWord));
  }
  return [...tokens].some((token) => token && text.includes(token));
}

export function buildReferenceBreakdown(
  reference: PreparationReference,
  prep?: PreparationState,
): ReferenceBreakdown {
  const content = String(reference.content || '').trim();
  const sourceVerified =
    reference.sourceVerification?.status === 'verified' ||
    reference.sourceVerification?.status === 'not_required';
  const citations = extractReferenceCitations(reference);
  const evidenceItems = (prep?.materialCompliance?.evidence || []).filter(
    (item) =>
      item.materialId === reference.id &&
      !citationQuoteMatches(String(item.originalQuote || ''), citations),
  );
  const cards = evidenceItems.map((item) => toCard(item, reference, content, sourceVerified));
  const verified = cards.filter((card) => card.verified);
  const pending = cards.filter((card) => !card.verified);

  const extracted: ReferenceExtractedInfo[] = [];
  const seenClaims = new Set<string>();
  for (const card of cards) {
    if (citationRestatement(card.claim, citations)) continue;
    const key = compact(card.claim || card.quote);
    if (!key || seenClaims.has(key)) continue;
    seenClaims.add(key);
    extracted.push({
      id: `claim-${extracted.length + 1}`,
      text: clip(card.claim || card.quote, 240),
      kind: 'claim',
      locationLabel: card.locationLabel,
      note: card.verified ? '已定位原文摘录' : '已从资料提取，待核实',
    });
  }
  for (const flag of reference.medicalClaimFlags || []) {
    if (citationQuoteMatches(flag.excerpt || '', citations)) continue;
    const key = compact(flag.excerpt || '');
    if (!key || seenClaims.has(key)) continue;
    seenClaims.add(key);
    extracted.push({
      id: `flag-${extracted.length + 1}`,
      text: clip(flag.excerpt, 240),
      kind: 'claim',
      locationLabel: flag.label || '正文摘录',
      note: `${flag.label || '医学声明'}（识别，尚未核实）`,
    });
  }
  if (!extracted.length && content) {
    extracted.push(...fallbackExcerpts(content));
  }

  const sourceStatusNote = !content
    ? '尚未读取到正文，暂时无法提取信息与依据。'
    : !sourceVerified
      ? '正文已读取；来源尚未核实，因此以下提取与题录均按待核实处理，不作为已核实依据。'
      : undefined;

  return {
    extracted: extracted.slice(0, 12),
    citations,
    verified,
    pending,
    counts: {
      extracted: extracted.length,
      citations: citations.length,
      verified: verified.length,
      pending: pending.length,
    },
    ...(sourceStatusNote ? { sourceStatusNote } : {}),
    hasContent: Boolean(content),
  };
}

export const REFERENCE_BREAKDOWN_LABELS = {
  extracted: '已提取信息',
  citations: '文献题录',
  verified: '已核实依据',
  pending: '待核实信息',
} as const;

export type ReferenceBreakdownBucket = keyof typeof REFERENCE_BREAKDOWN_LABELS;
