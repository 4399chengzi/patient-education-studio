import { Injectable, Logger } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import {
  WECHAT_LIMIT_MESSAGE,
  isWechatHost,
  isWechatLoginPage,
  isWechatVerificationPage,
} from './public-article.wechat';

const MAX_REDIRECTS = 3;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 8000;
const MAX_CONTENT_CHARS = 60000;
const ARTICLE_CACHE_TTL_MS = 10 * 60 * 1000;
const ARTICLE_CACHE_MAX = 100;
const WECHAT_RETRY_DELAY_MS = 600;

export interface PublicArticleInspection {
  url: string;
  ok: boolean;
  status: 'verified' | 'pending';
  message: string;
  method: 'url_fetch' | 'identifier' | 'none';
  title?: string;
  publisher?: string;
  author?: string;
  publishedAt?: string;
  content?: string;
  siteName?: string;
  doi?: string;
  pmid?: string;
  citationReferences: string[];
  needsSupplement?: boolean;
  blockedReason?: string;
}

interface FetchedPage {
  text: string;
  contentType: string;
  finalUrl: string;
}

export interface ParsedArticle {
  title?: string;
  publisher?: string;
  author?: string;
  publishedAt?: string;
  content?: string;
  siteName?: string;
  doi?: string;
  pmid?: string;
  citationReferences: string[];
}

const decodeEntities = (value: string): string =>
  value
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;|&apos;/giu, "'")
    .replace(/&#x([0-9a-f]+);/giu, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/gu, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });

const cleanText = (value: string): string =>
  decodeEntities(value)
    .replace(/\u0000/g, '')
    .replace(/\r\n?/gu, '\n')
    .replace(/[ \t\f\v]+/gu, ' ')
    .replace(/\n[ \t]+/gu, '\n')
    .replace(/[ \t]+\n/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gu;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(tag)) !== null) {
    attrs[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

function metaMap(html: string): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  const regex = /<meta\b[^>]*>/giu;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const attrs = parseAttributes(match[0]);
    const key = (attrs.name || attrs.property || attrs.itemprop || '').toLowerCase().trim();
    const content = (attrs.content || '').trim();
    if (!key || !content) continue;
    const list = map[key] || [];
    list.push(content);
    map[key] = list;
  }
  return map;
}

function firstMeta(meta: Record<string, string[]>, keys: string[]): string {
  for (const key of keys) {
    const value = meta[key.toLowerCase()]?.[0];
    if (value && value.trim()) return cleanText(value).slice(0, 500);
  }
  return '';
}

function findJsonLd(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const regex = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/giu;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const raw = match[1].trim();
    if (!raw) continue;
    try {
      const parsed: unknown = JSON.parse(raw);
      const queue: unknown[] = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length && out.length < 20) {
        const item = queue.shift();
        if (!item || typeof item !== 'object') continue;
        if (Array.isArray(item)) {
          queue.push(...item);
          continue;
        }
        const row = item as Record<string, unknown>;
        out.push(row);
        if (Array.isArray(row['@graph'])) queue.push(...row['@graph']);
      }
    } catch {
      // 忽略非标准 JSON-LD，不据此编造来源信息
    }
  }
  return out;
}

function jsonLdText(value: unknown): string {
  if (typeof value === 'string') return cleanText(value).slice(0, 500);
  if (Array.isArray(value)) {
    return value
      .map((item) => jsonLdText(item))
      .filter(Boolean)
      .join('、')
      .slice(0, 500);
  }
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    return jsonLdText(row.name ?? row.headline ?? row['@value'] ?? row.text ?? '');
  }
  return '';
}

function normalizeDate(value: string): string {
  const text = String(value || '').trim();
  if (!text) return '';
  const match = text.match(/(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/u);
  if (match) {
    return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  }
  const yearMonth = text.match(/(\d{4})[-/年.](\d{1,2})/u);
  if (yearMonth) return `${yearMonth[1]}-${yearMonth[2].padStart(2, '0')}-01`;
  return text.slice(0, 40);
}

function stripBoilerplate(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/giu, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/giu, ' ')
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/giu, ' ')
    .replace(/<header\b[^>]*>[\s\S]*?<\/header>/giu, ' ')
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/giu, ' ')
    .replace(/<aside\b[^>]*>[\s\S]*?<\/aside>/giu, ' ')
    .replace(/<form\b[^>]*>[\s\S]*?<\/form>/giu, ' ');
}

function htmlToText(html: string): string {
  return cleanText(
    stripBoilerplate(html)
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/<\/(?:p|div|section|article|main|li|h[1-6]|tr|blockquote)>/giu, '\n')
      .replace(/<[^>]+>/gu, ' '),
  );
}

function extractBalancedDivById(html: string, id: string): string {
  const openRegex = new RegExp(
    `<div\\b[^>]*\\bid=["']${id}["'][^>]*>`,
    'iu',
  );
  const open = openRegex.exec(html);
  if (!open) return '';
  const start = open.index + open[0].length;
  const tagRegex = /<\/?div\b[^>]*>/giu;
  tagRegex.lastIndex = start;
  let depth = 1;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(html)) !== null) {
    if (match[0].startsWith('</')) depth -= 1;
    else if (!match[0].endsWith('/>')) depth += 1;
    if (depth === 0) return html.slice(start, match.index);
  }
  return html.slice(start);
}

function wechatNickname(html: string): string {
  const decoded = html.match(/var\s+nickname\s*=\s*htmlDecode\("((?:\\.|[^"\\])*)"\)/u)?.[1];
  if (decoded) return cleanText(decoded).slice(0, 200);
  const node = html.match(/id=["']js_name["'][^>]*>([\s\S]*?)<\/[^>]+>/iu)?.[1];
  return node ? htmlToText(node).slice(0, 200) : '';
}



const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function wechatPublishedAt(html: string): string {
  const createTime = html.match(/var\s+createTime\s*=\s*['"]([^'"]+)['"]/u)?.[1];
  if (createTime) return normalizeDate(createTime);
  const timestamp = html.match(/var\s+ct\s*=\s*["'](\d{10})["']/u)?.[1];
  if (!timestamp) return '';
  const date = new Date(Number(timestamp) * 1000);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

export function extractMainContent(html: string): string {
  const cleaned = stripBoilerplate(html);
  const candidates: string[] = [];
  const wechatContent = htmlToText(extractBalancedDivById(cleaned, 'js_content'));
  if (wechatContent.length >= 80) candidates.push(wechatContent);
  for (const tag of ['article', 'main']) {
    const regex = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'giu');
    let match: RegExpExecArray | null;
    while ((match = regex.exec(cleaned)) !== null) {
      const text = htmlToText(match[1]);
      if (text.length >= 80) candidates.push(text);
    }
  }
  if (candidates.length) {
    return candidates.sort((a, b) => b.length - a.length)[0];
  }
  const bodyMatch = cleaned.match(/<body\b[^>]*>([\s\S]*?)<\/body>/iu);
  return htmlToText(bodyMatch?.[1] || cleaned);
}

export function parseArticleHtml(html: string): ParsedArticle {
  const meta = metaMap(html);
  const jsonLd = findJsonLd(html);
  const articleLd = jsonLd.find((item) => {
    const type = item['@type'];
    const types = Array.isArray(type) ? type.map(String) : [String(type || '')];
    return types.some((name) =>
      /Article|MedicalWebPage|ScholarlyArticle|NewsArticle|WebPage/iu.test(name),
    );
  });
  const titleTag = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/iu)?.[1] || '';
  const activityTitle =
    html.match(/id=["']activity-name["'][^>]*>([\s\S]*?)<\/h1>/iu)?.[1] || '';
  const scriptTitle = html.match(/var\s+msg_title\s*=\s*'((?:\\.|[^'\\])*)'/u)?.[1] || '';
  const wechatAccount = wechatNickname(html);
  const title =
    firstMeta(meta, ['og:title', 'twitter:title', 'citation_title', 'dc.title']) ||
    jsonLdText(articleLd?.headline ?? articleLd?.name) ||
    htmlToText(activityTitle).slice(0, 300) ||
    cleanText(scriptTitle).slice(0, 300) ||
    cleanText(titleTag).slice(0, 300);
  const siteName =
    firstMeta(meta, ['og:site_name', 'application-name']) ||
    jsonLdText(articleLd?.publisher) ||
    '';
  const publisher =
    wechatAccount ||
    firstMeta(meta, [
      'citation_publisher',
      'publisher',
      'dc.publisher',
      'og:site_name',
      'application-name',
    ]) ||
    jsonLdText(articleLd?.publisher);
  const author =
    firstMeta(meta, [
      'author',
      'citation_author',
      'article:author',
      'dc.creator',
      'dcterms.creator',
    ]) ||
    jsonLdText(articleLd?.author) ||
    wechatAccount;
  const rawDate =
    wechatPublishedAt(html) ||
    firstMeta(meta, [
      'article:published_time',
      'citation_publication_date',
      'citation_date',
      'citation_online_date',
      'date',
      'dc.date',
      'dcterms.issued',
    ]) ||
    jsonLdText(articleLd?.datePublished);
  const publishedAt = normalizeDate(rawDate);
  const citationReferences = [
    ...(meta['citation_reference'] || []),
    ...(meta['citation_reference_doi'] || []),
  ]
    .map((item) => cleanText(item).slice(0, 400))
    .filter(Boolean);
  const citationSet = new Set<string>();
  const citations: string[] = [];
  for (const item of citationReferences) {
    if (citationSet.has(item)) continue;
    citationSet.add(item);
    citations.push(item);
    if (citations.length >= 20) break;
  }
  const doiMeta = firstMeta(meta, ['citation_doi', 'dc.identifier', 'prism.doi']);
  const doiMatch = `${doiMeta} ${html}`.match(/10\.\d{4,9}\/[-._;()/:A-Z0-9]+/iu);
  const doi = doiMatch ? doiMatch[0].replace(/[.,;)]+$/u, '') : '';
  const pmidMeta = firstMeta(meta, ['citation_pmid']);
  const pmidMatch = `${pmidMeta} ${html}`.match(/PMID[:\s]*(\d{5,9})/iu);
  const pmid = pmidMatch ? pmidMatch[1] : '';
  const content = extractMainContent(html).slice(0, MAX_CONTENT_CHARS);
  return {
    ...(title ? { title } : {}),
    ...(publisher ? { publisher } : {}),
    ...(author ? { author } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(content ? { content } : {}),
    ...(siteName ? { siteName } : {}),
    ...(doi ? { doi } : {}),
    ...(pmid ? { pmid } : {}),
    citationReferences: citations,
  };
}

function isPrivateIpv4(address: string): boolean {
  const parts = address.split('.').map((item) => Number(item));
  if (parts.length !== 4 || parts.some((item) => !Number.isInteger(item))) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpv6(address: string): boolean {
  const value = address.toLowerCase().split('%')[0];
  if (value === '::' || value === '::1') return true;
  if (value.startsWith('::ffff:')) return isPrivateIpv4(value.slice(7));
  const first = Number.parseInt(value.split(':')[0] || '0', 16);
  if (Number.isNaN(first)) return true;
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xffc0) === 0xfe80) return true;
  if ((first & 0xff00) === 0xff00) return true;
  if (value.startsWith('2001:db8:')) return true;
  return false;
}

export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPrivateIpv4(address);
  if (family === 6) return isPrivateIpv6(address);
  return true;
}

export function validatePublicHttpUrl(raw: string): URL {
  const text = String(raw || '').trim();
  if (!text) throw new Error('请填写公开文章链接');
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error('链接格式无效，请填写完整的 http/https 地址');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('仅支持访问公开的 HTTP/HTTPS 地址');
  }
  if (url.username || url.password) {
    throw new Error('链接不能包含账号或密码信息');
  }
  if (url.port && url.port !== '80' && url.port !== '443') {
    throw new Error('仅支持访问标准 HTTP/HTTPS 端口的公开资源');
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/gu, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('不允许访问本机、内网或内部元数据地址');
  }
  if (isIP(host) && isPrivateAddress(host)) {
    throw new Error('不允许访问内网、回环、链路本地或保留地址');
  }
  return url;
}

async function assertPublicHost(url: URL): Promise<void> {
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/gu, '');
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new Error('不允许访问内网或保留地址');
    return;
  }
  let addresses: Array<{ address: string }> = [];
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error('无法解析目标网站地址，来源待核验');
  }
  if (!addresses.length) throw new Error('无法解析目标网站地址，来源待核验');
  if (addresses.some((item) => isPrivateAddress(item.address))) {
    throw new Error('目标域名解析到内网或保留地址，已拒绝访问');
  }
}

async function readLimitedBody(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error('页面内容超过读取大小限制，请上传原始文件');
  }
  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      throw new Error('页面内容超过读取大小限制，请上传原始文件');
    }
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error('页面内容超过读取大小限制，请上传原始文件');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

@Injectable()
export class PublicArticleService {
  private readonly logger = new Logger(PublicArticleService.name);
  private readonly articleCache = new Map<
    string,
    { expiresAt: number; value: PublicArticleInspection }
  >();

  private cacheKey(rawUrl: string, doi: string, pmid: string): string {
    return `${rawUrl}\u0000${doi}\u0000${pmid}`;
  }

  private readCache(key: string): PublicArticleInspection | null {
    const entry = this.articleCache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.articleCache.delete(key);
      return null;
    }
    this.articleCache.delete(key);
    this.articleCache.set(key, entry);
    return {
      ...entry.value,
      citationReferences: [...entry.value.citationReferences],
    };
  }

  private writeCache(key: string, value: PublicArticleInspection): void {
    if (!value.ok || value.status !== 'verified') return;
    if (this.articleCache.size >= ARTICLE_CACHE_MAX) {
      const now = Date.now();
      for (const [entryKey, entry] of this.articleCache) {
        if (entry.expiresAt <= now) this.articleCache.delete(entryKey);
      }
      if (this.articleCache.size >= ARTICLE_CACHE_MAX) {
        const oldest = this.articleCache.keys().next().value;
        if (oldest !== undefined) this.articleCache.delete(oldest);
      }
    }
    this.articleCache.set(key, {
      expiresAt: Date.now() + ARTICLE_CACHE_TTL_MS,
      value: {
        ...value,
        citationReferences: [...value.citationReferences],
      },
    });
  }

  async inspect(input: { url?: string; doi?: string; pmid?: string }): Promise<PublicArticleInspection> {
    const rawUrl = String(input.url || '').trim();
    const doi = String(input.doi || '').trim();
    const pmid = String(input.pmid || '').trim();
    const key = this.cacheKey(rawUrl, doi, pmid);
    const cached = this.readCache(key);
    if (cached) return cached;
    const errors: string[] = [];
    if (rawUrl) {
      try {
        let fetched = await this.fetchPage(rawUrl, 'text/html,application/xhtml+xml,text/plain');
        let parsed = parseArticleHtml(fetched.text);
        const wechatSource = isWechatHost(fetched.finalUrl) || isWechatHost(rawUrl);
        const captchaRedirect = /wappoc_appmsgcaptcha|appmsgcaptcha|secitptpage\/verify/iu.test(
          fetched.finalUrl,
        );
        const verificationNow =
          wechatSource &&
          (captchaRedirect || isWechatVerificationPage(fetched.text)) &&
          (parsed.content || '').trim().length < 120;
        const loginNow =
          wechatSource &&
          isWechatLoginPage(fetched.text) &&
          (parsed.content || '').trim().length < 120;
        if (wechatSource && !captchaRedirect && !verificationNow && !loginNow && (parsed.content || '').trim().length < 120) {
          await sleep(WECHAT_RETRY_DELAY_MS);
          try {
            const retry = await this.fetchPage(
              rawUrl,
              'text/html,application/xhtml+xml,text/plain',
            );
            const retryParsed = parseArticleHtml(retry.text);
            const currentLength = (parsed.content || '').trim().length;
            const retryLength = (retryParsed.content || '').trim().length;
            const retryBlocked =
              /wappoc_appmsgcaptcha|appmsgcaptcha|secitptpage\/verify/iu.test(retry.finalUrl) ||
              isWechatVerificationPage(retry.text) ||
              isWechatLoginPage(retry.text);
            if (
              !retryBlocked &&
              (retryLength >= 120 || retryLength >= currentLength)
            ) {
              fetched = retry;
              parsed = retryParsed;
            }
          } catch (retryError) {
            this.logger.warn(
              `微信公众号页面重试读取失败：${retryError instanceof Error ? retryError.message : String(retryError)}`,
            );
          }
        }
        const finalCaptcha =
          wechatSource &&
          /wappoc_appmsgcaptcha|appmsgcaptcha|secitptpage\/verify/iu.test(fetched.finalUrl);
        const verificationBlocked =
          wechatSource &&
          (finalCaptcha || isWechatVerificationPage(fetched.text)) &&
          (parsed.content || '').trim().length < 120;
        const loginBlocked =
          wechatSource &&
          isWechatLoginPage(fetched.text) &&
          (parsed.content || '').trim().length < 120;
        if (verificationBlocked || loginBlocked) {
          parsed = {
            ...parsed,
            content: undefined,
            title: undefined,
            publisher: undefined,
            author: undefined,
            publishedAt: undefined,
          };
        }
        if ((parsed.content || '').trim().length >= 120) {
          const result: PublicArticleInspection = {
            url: fetched.finalUrl,
            ok: true,
            status: 'verified',
            method: 'url_fetch',
            message: '已从公开网页自动提取正文与元数据，请核对后使用',
            ...parsed,
            citationReferences: parsed.citationReferences,
          };
          this.writeCache(key, result);
          return result;
        }
        const wechatBlockedMessage = WECHAT_LIMIT_MESSAGE;
        errors.push(
          verificationBlocked || loginBlocked
            ? wechatBlockedMessage
            : '未能从页面提取到足够正文，请粘贴文章正文或上传原文文件后继续整理',
        );
        const identifierResult = await this.tryIdentifier(doi, pmid);
        if (identifierResult) return { ...identifierResult, url: fetched.finalUrl };
        return {
          url: verificationBlocked || loginBlocked ? rawUrl : fetched.finalUrl,
          ok: false,
          status: 'pending',
          method: 'url_fetch',
          message: errors.join('；'),
          ...parsed,
          content: parsed.content || '',
          citationReferences: parsed.citationReferences,
          needsSupplement: true,
          blockedReason: verificationBlocked
            ? 'wechat_verification'
            : loginBlocked
              ? 'wechat_login'
              : 'empty_content',
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(message);
        this.logger.warn(`公开文章读取失败：${message}`);
      }
    }
    const identifierResult = await this.tryIdentifier(doi, pmid);
    if (identifierResult) return identifierResult;
    if (!rawUrl && !doi && !pmid) {
      return {
        url: '',
        ok: false,
        status: 'pending',
        method: 'none',
        message: '请填写公开文章链接，或提供 DOI / PMID 等正式标识',
        citationReferences: [],
      };
    }
    if ((doi && !this.validDoi(doi)) || (pmid && !/^\d{5,9}$/u.test(pmid))) {
      errors.push('DOI 或 PMID 格式无效，来源待核验');
    }
    return {
      url: rawUrl,
      ok: false,
      status: 'pending',
      method: rawUrl ? 'url_fetch' : 'none',
      message: errors.join('；') || '暂时无法核验来源，请补充原文链接、上传原始文件或申请人工核验',
      ...(doi ? { doi } : {}),
      ...(pmid ? { pmid } : {}),
      citationReferences: [],
    };
  }

  private validDoi(value: string): boolean {
    return /^10\.\d{4,9}\/\S+$/u.test(value.trim());
  }

  private async tryIdentifier(doi: string, pmid: string): Promise<PublicArticleInspection | null> {
    if (doi && this.validDoi(doi)) {
      try {
        const fetched = await this.fetchPage(
          `https://api.crossref.org/works/${encodeURIComponent(doi)}`,
          'application/json',
        );
        const parsed: unknown = JSON.parse(fetched.text);
        const root =
          parsed && typeof parsed === 'object' && 'message' in parsed
            ? (parsed as { message?: Record<string, unknown> }).message
            : undefined;
        if (root) {
          const title = Array.isArray(root.title)
            ? String(root.title[0] || '')
            : String(root.title || '');
          const authors = Array.isArray(root.author)
            ? root.author
                .map((item: unknown) => {
                  if (!item || typeof item !== 'object') return '';
                  const row = item as Record<string, unknown>;
                  return [row.given, row.family].filter(Boolean).join(' ').trim();
                })
                .filter(Boolean)
                .join('、')
            : '';
          const dateParts = root.published && typeof root.published === 'object'
            ? (root.published as Record<string, unknown>)['date-parts']
            : undefined;
          const publishedAt =
            Array.isArray(dateParts) && Array.isArray(dateParts[0])
              ? (dateParts[0] as unknown[]).map((item) => String(item)).join('-')
              : '';
          return {
            url: fetched.finalUrl,
            ok: true,
            status: 'verified',
            method: 'identifier',
            message: '已通过 DOI 元数据核验，请核对后使用',
            ...(title ? { title: cleanText(title).slice(0, 300) } : {}),
            ...(root.publisher ? { publisher: cleanText(String(root.publisher)).slice(0, 200) } : {}),
            ...(authors ? { author: authors.slice(0, 200) } : {}),
            ...(publishedAt ? { publishedAt: normalizeDate(publishedAt) } : {}),
            doi,
            citationReferences: [],
          };
        }
      } catch (error) {
        this.logger.warn(`DOI 核验失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (pmid && /^\d{5,9}$/u.test(pmid)) {
      try {
        const fetched = await this.fetchPage(
          `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${pmid}&retmode=json`,
          'application/json',
        );
        const parsed = JSON.parse(fetched.text) as {
          result?: Record<string, unknown>;
        };
        const item = parsed.result?.[pmid] as Record<string, unknown> | undefined;
        if (item) {
          const authors = Array.isArray(item.authors)
            ? item.authors
                .map((entry: unknown) =>
                  entry && typeof entry === 'object'
                    ? String((entry as Record<string, unknown>).name || '')
                    : '',
                )
                .filter(Boolean)
                .join('、')
            : '';
          return {
            url: fetched.finalUrl,
            ok: true,
            status: 'verified',
            method: 'identifier',
            message: '已通过 PMID 元数据核验，请核对后使用',
            ...(item.title ? { title: cleanText(String(item.title)).slice(0, 300) } : {}),
            ...(item.source ? { publisher: cleanText(String(item.source)).slice(0, 200) } : {}),
            ...(authors ? { author: authors.slice(0, 200) } : {}),
            ...(item.pubdate ? { publishedAt: normalizeDate(String(item.pubdate)) } : {}),
            pmid,
            citationReferences: [],
          };
        }
      } catch (error) {
        this.logger.warn(`PMID 核验失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return null;
  }

  private async fetchPage(rawUrl: string, accept: string): Promise<FetchedPage> {
    let currentUrl = validatePublicHttpUrl(rawUrl);
    for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
      await assertPublicHost(currentUrl);
      let response: Response;
      try {
        response = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          headers: {
            Accept: accept,
            'User-Agent': 'Mozilla/5.0 (compatible; PatientEducationSourceVerifier/1.0)',
          },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(
          /abort|timeout/iu.test(message) ? '读取超时，来源待核验' : `无法访问目标地址：${message}`,
        );
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => undefined);
        if (!location) throw new Error('目标页面返回无效重定向');
        if (redirect === MAX_REDIRECTS) throw new Error('重定向次数过多，来源待核验');
        let next: URL;
        try {
          next = new URL(location, currentUrl);
        } catch {
          throw new Error('目标页面重定向地址无效');
        }
        currentUrl = validatePublicHttpUrl(next.toString());
        continue;
      }
      if (response.status === 401 || response.status === 403 || response.status === 451) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error('目标页面需要登录、授权或受访问限制，未绕过访问限制，来源待核验');
      }
      if (response.status === 404 || response.status === 410) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error('目标页面不存在或已下线，来源待核验');
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`目标页面返回 HTTP ${response.status}，来源待核验`);
      }
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      const allowed =
        contentType.includes('text/html') ||
        contentType.includes('application/xhtml+xml') ||
        contentType.includes('text/plain') ||
        contentType.includes('application/json');
      if (!allowed) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error('该链接不是可解析的网页或文本，请上传原始文件');
      }
      const bytes = await readLimitedBody(response, MAX_RESPONSE_BYTES);
      const text = new TextDecoder('utf-8').decode(bytes);
      return { text, contentType, finalUrl: currentUrl.toString() };
    }
    throw new Error('重定向次数过多，来源待核验');
  }
}
