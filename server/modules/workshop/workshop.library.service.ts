import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { and, desc, eq, sql } from 'drizzle-orm';
import { projectTable } from '@server/database/schema';
import { WorkshopAccountsService } from './workshop.accounts.service';
import { mediaUrl, WorkshopMediaService } from './workshop.media.service';
import {
  WorkshopStore,
  invalidate,
  isFilm,
  projectDataVersion,
  recordEvent,
  touchProjectDataRevision,
} from './workshop.store';
import { isCurrentApproved } from '../../../shared/approved-version';
import {
  isUnverifiedUserTextReference,
  normalizePreparation,
} from '../../../shared/preparation';
import type {
  EducationMaterialItem,
  InternalMaterialReviewStatus,
} from '../../../shared/reference-governance';
import {
  appendClipVersion,
  basePromptOfClip,
  deactivateClipVersions,
} from '../../../shared/clip-versions';
import {
  buildLibraryProjectsQuery,
  buildLibrarySearchQuery,
  encodeLibraryCursor,
  normalizeLibrarySearch,
  type LibraryProjectMetaRow,
  type LibrarySearchItemRow,
  type LibrarySearchParams,
  type LibrarySearchSummaryRow,
} from './workshop.library.query';
import {
  chatAssetName,
  deriveProjectTitle,
  projectShortName,
  resourceName,
  stampMinute,
} from '../../../shared/project-title';
import type {
  Artifact,
  ChatMessage,
  Clip,
  LibraryAssetType,
  LibraryCatalog,
  LibraryCollection,
  LibraryFacets,
  LibraryItem,
  LibraryReuseResult,
  LibraryReuseSlot,
  LibraryReuseTarget,
  MediaRecord,
  ReviewRecord,
  WorkshopProjectBody,
} from './workshop.types';

interface OwnedProject {
  id: string;
  ownerId: string | null;
  body: WorkshopProjectBody;
}

interface MediaEntry {
  type: LibraryAssetType;
  url: string;
  poster?: string | null;
  title?: string;
  source: string;
  subtype?: string;
  createdAt?: string;
  duration?: number | null;
  prompt?: string | null;
  mime?: string | null;
  fileName?: string | null;
  deletable?: boolean;
}

const MEDIA_URL = /(?:^|\/)api\/media\/([a-f0-9-]{36})\/([^/?#]+)$/u;

interface ParsedMediaUrl {
  projectId: string;
  rawName: string;
  fileName: string;
  canonical: string;
}

/** 兼容 /api/media/...、带应用前缀 /app/<appId>/api/media/... 与同路径完整 URL。 */
function parseMediaUrl(value: string): ParsedMediaUrl | null {
  const match = MEDIA_URL.exec(String(value || '').trim());
  if (!match) return null;
  return {
    projectId: match[1],
    rawName: match[2],
    fileName: decodeURIComponent(match[2]),
    canonical: `/api/media/${match[1]}/${match[2]}`,
  };
}
const MAX_PROMPT = 300;

function cleanPrompt(value?: string | null): string | null {
  const text = typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
  return text ? text.slice(0, MAX_PROMPT) : null;
}

/** 主聊天生成的素材：取最近一条生成确认的提示词，否则回退到上一条用户消息。 */
function chatPromptAt(messages: ChatMessage[], index: number): string | null {
  for (let cursor = index; cursor >= 0 && index - cursor <= 6; cursor -= 1) {
    const candidate = messages[cursor];
    const prompt = cleanPrompt(candidate.generationConfirmation?.prompt);
    if (prompt) return prompt;
    if (candidate.role === 'user') return cleanPrompt(candidate.text);
  }
  return null;
}

const DEFAULT_TITLES: Record<LibraryAssetType, string> = {
  image: '生成图片',
  video: '生成视频',
  reference: '参考资料',
};

function referenceSubtype(name: string, mime?: string | null): string {
  const lower = `${mime || ''} ${name || ''}`.toLowerCase();
  if (lower.includes('pdf')) return 'PDF 资料';
  if (/docx?|word/.test(lower)) return '文档资料';
  if (/xlsx?|excel|csv/.test(lower)) return '表格资料';
  if (/image|png|jpe?g|webp|gif/.test(lower)) return '图片资料';
  if (/zip|rar|7z/.test(lower)) return '压缩资料';
  return '参考资料';
}

const projectMedia = (project: OwnedProject): LibraryItem[] => {
  const items: LibraryItem[] = [];
  const projectTitle = deriveProjectTitle(project.body);
  const shortName = projectShortName(projectTitle);
  const ratio = project.body.ratio || null;
  const resolution = project.body.resolution || null;
  // 同一分钟生成的同类聊天资源按出现顺序编号，避免重名。
  const chatSeq = new Map<string, number>();
  const add = (entry: MediaEntry): void => {
    if (!entry.url) return;
    items.push({
      id: `${project.id}:${entry.type}:${items.length}`,
      type: entry.type,
      url: entry.url,
      stableUrl: entry.url,
      poster: entry.poster || null,
      title: entry.title || DEFAULT_TITLES[entry.type],
      projectId: project.id,
      projectTitle,
      ownerId: project.ownerId,
      ownerName: null,
      source: entry.source,
      subtype: entry.subtype || entry.source,
      createdAt: entry.createdAt || project.body.updatedAt || project.body.createdAt,
      duration: entry.duration ?? null,
      prompt: entry.prompt ?? null,
      mime: entry.mime ?? null,
      fileName: entry.fileName ?? null,
      ratio,
      resolution,
      deletable: entry.deletable !== false,
    });
  };

  const clips: Clip[] = project.body.clips || [];
  if (project.body.characterImage) {
    add({
      type: 'image',
      url: project.body.characterImage,
      title: resourceName(shortName, 'character'),
      source: '角色设定',
      subtype: '人物参考图',
      prompt: cleanPrompt(project.body.characterPrompt),
      mime: 'image/png',
      fileName: `${resourceName(shortName, 'character')}.png`,
    });
  }
  clips.forEach((clip: Clip, index: number) => {
    if (clip.image) {
      add({
        type: 'image',
        url: clip.image,
        title: resourceName(shortName, 'shot', index + 1),
        source: '分镜参考图',
        subtype: '分镜参考图',
        prompt: cleanPrompt(clip.imagePrompt || clip.prompt),
        mime: 'image/png',
        fileName: `${resourceName(shortName, 'shot', index + 1)}.png`,
      });
    }
    if (clip.video) {
      add({
        type: 'video',
        url: clip.video,
        poster: clip.image,
        title: resourceName(shortName, 'clip', index + 1),
        source: '有声视频',
        subtype: '成片片段',
        duration: clip.duration,
        prompt: cleanPrompt(clip.videoPrompt || clip.prompt),
        mime: 'video/mp4',
        fileName: `${resourceName(shortName, 'clip', index + 1)}.mp4`,
      });
    }
  });
  const film = project.body.artifact;
  if (film && isFilm(project.body)) {
    add({
      type: 'video',
      url: film.url,
      poster: clips[0]?.image,
      title: resourceName(shortName, 'film'),
      source: '合成成片',
      subtype: '合成成片',
      duration: typeof film.duration === 'number' ? film.duration : null,
      mime: 'video/mp4',
      fileName: `${resourceName(shortName, 'film')}.mp4`,
    });
  }
  for (const source of project.body.sources || []) {
    if (!source?.storedAs) continue;
    const mime = String(source.mime || '');
    if (mime.startsWith('audio/')) continue;
    add({
      type: 'reference',
      url: mediaUrl(project.id, source.storedAs),
      title: source.name || '参考资料',
      source: '参考资料',
      subtype: referenceSubtype(source.name, mime),
      createdAt: source.addedAt || project.body.createdAt,
      mime: mime || null,
      fileName: source.name || source.storedAs,
      deletable: false,
    });
  }
  const messages = project.body.messages || [];
  messages.forEach((message, index) => {
    const asset = message.asset;
    if (!asset || (asset.type !== 'image' && asset.type !== 'video')) return;
    const topic = chatPromptAt(messages, index) ?? message.text ?? '';
    const stamp = stampMinute(message.at);
    const key = `${asset.type}:${stamp}`;
    const seq = (chatSeq.get(key) ?? 0) + 1;
    chatSeq.set(key, seq);
    add({
      type: asset.type,
      url: asset.url,
      title: chatAssetName(topic, asset.type, message.at, seq),
      source: '主聊天创作',
      subtype: asset.type === 'image' ? '聊天图片' : '聊天视频',
      createdAt: message.at,
      prompt: cleanPrompt(topic),
      mime: asset.type === 'image' ? 'image/png' : 'video/mp4',
    });
  });
  return items;
};

const byCreatedAtDesc = (left: LibraryItem, right: LibraryItem): number =>
  new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime();

const MAX_QUERY = 100;

function normalizeQuery(value?: string | null): string {
  return typeof value === 'string' ? value.trim().slice(0, MAX_QUERY).toLowerCase() : '';
}

function hits(needle: string, ...fields: (string | null | undefined)[]): boolean {
  return fields.some((field) => typeof field === 'string' && field.toLowerCase().includes(needle));
}

/** 素材命中：素材名称、所属项目、生成提示词、创建者、素材标签。 */
function matchesItem(item: LibraryItem, needle: string): boolean {
  return hits(needle, item.title, item.projectTitle, item.prompt, item.ownerName, item.source);
}

/** 合集自身命中（标题或归属人）时保留整组素材，否则只保留命中的素材。 */
function matchesCollection(collection: LibraryCollection, needle: string): LibraryCollection {
  if (hits(needle, collection.title, collection.ownerName)) return collection;
  return { ...collection, items: collection.items.filter((item) => matchesItem(item, needle)) };
}

const CATALOG_CACHE_TTL_MS = 5_000;
const CATALOG_CACHE_MAX = 120;

interface CatalogCacheEntry {
  at: number;
  version: number;
  data: LibraryCatalog;
}

function cloneItems(items: LibraryItem[]): LibraryItem[] {
  return items.map((item) => ({ ...item }));
}

function filterCatalog(base: LibraryCatalog, query?: string | null): LibraryCatalog {
  const needle = normalizeQuery(query);
  const matchedItems = needle
    ? base.items.filter((item) => matchesItem(item, needle)).map((item) => ({ ...item }))
    : cloneItems(base.items);
  const matchedCollections = needle
    ? base.collections
        .map((collection) => matchesCollection(collection, needle))
        .filter((collection) => collection.items.length > 0)
        .map((collection) => ({ ...collection, items: cloneItems(collection.items) }))
    : base.collections.map((collection) => ({
        ...collection,
        items: cloneItems(collection.items),
      }));
  return {
    items: matchedItems,
    collections: matchedCollections,
    facets: {
      projects: base.facets.projects.map((project) => ({ ...project })),
      authors: base.facets.authors.map((author) => ({ ...author })),
    },
    counts: {
      all: matchedItems.length,
      images: matchedItems.filter((item) => item.type === 'image').length,
      videos: matchedItems.filter((item) => item.type === 'video').length,
      references: matchedItems.filter((item) => item.type === 'reference').length,
      conversations: matchedCollections.filter((collection) => collection.kind !== 'finished').length,
      finishedFilms: matchedCollections
        .filter((collection) => collection.kind === 'finished')
        .reduce((total, collection) => total + collection.items.length, 0),
    },
  };
}

export interface LibraryProjectMeta {
  id: string;
  ownerId: string | null;
  ownerName: string | null;
  displayTitle: string;
  shortName: string;
  chatMode: string;
  archiveSourceId: string | null;
  ratio: string | null;
  resolution: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MappedLibraryItem {
  item: LibraryItem;
  itemKey: string;
}

function toIsoString(value: unknown, fallback?: string | null): string {
  const raw = typeof value === 'string'
    ? value
    : value instanceof Date
      ? value.toISOString()
      : '';
  if (raw) {
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }
  if (fallback) {
    const parsed = Date.parse(fallback);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }
  return raw || fallback || '';
}

export function mapLibraryProjectMeta(row: LibraryProjectMetaRow): LibraryProjectMeta {
  const createdAt = toIsoString(row.created_at, toIsoString(row.row_updated_at));
  const updatedAt = toIsoString(row.updated_at, createdAt || toIsoString(row.row_updated_at));
  const displayTitle = deriveProjectTitle({
    title: row.title ?? '',
    titleManual: row.title_manual === true,
    brief: row.brief ?? '',
    scriptPlan: row.script_title ? { title: row.script_title } : null,
    strategyPlan: {
      options: Array.isArray(row.strategy_names) ? row.strategy_names : [],
      recommendedId: row.strategy_recommended_id ?? null,
      selectedId: row.strategy_selected_id ?? null,
    },
    selectedStrategyId: row.selected_strategy_id ?? null,
    createdAt,
  });
  return {
    id: row.id,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    displayTitle,
    shortName: projectShortName(displayTitle),
    chatMode: row.chat_mode || 'main',
    archiveSourceId: row.archive_source_id,
    ratio: row.ratio,
    resolution: row.resolution,
    createdAt,
    updatedAt,
  };
}

export function mapLibrarySearchItem(
  row: LibrarySearchItemRow,
  meta: LibraryProjectMeta,
): MappedLibraryItem {
  const type: LibraryAssetType = row.type;
  let title = '';
  if (row.name_kind === 'character') title = resourceName(meta.shortName, 'character');
  else if (row.name_kind === 'shot') title = resourceName(meta.shortName, 'shot', Number(row.index_no) || 1);
  else if (row.name_kind === 'clip') title = resourceName(meta.shortName, 'clip', Number(row.index_no) || 1);
  else if (row.name_kind === 'film') title = resourceName(meta.shortName, 'film');
  else if (row.name_kind === 'source') title = row.source_name || row.file_name || '参考资料';
  else if (row.name_kind === 'chat') {
    title = chatAssetName(
      row.topic || '',
      type === 'video' ? 'video' : 'image',
      row.message_at || row.created_at,
      Number(row.chat_seq) || 1,
    );
  } else {
    title = row.source_name || row.source || DEFAULT_TITLES[type] || '资源';
  }
  const subtype = row.name_kind === 'source'
    ? referenceSubtype(row.source_name || row.file_name || '', row.mime)
    : row.subtype || row.source;
  const fileName = row.name_kind === 'source'
    ? row.file_name || row.source_name || null
    : row.name_kind === 'character' || row.name_kind === 'shot'
      ? `${title}.png`
      : row.name_kind === 'clip' || row.name_kind === 'film'
        ? `${title}.mp4`
        : null;
  const durationValue = row.duration === null || row.duration === undefined
    ? null
    : Number(row.duration);
  const item: LibraryItem = {
    id: `${row.project_id}:${row.item_key}`,
    type,
    url: row.url,
    stableUrl: row.url,
    poster: row.poster || null,
    title,
    projectId: row.project_id,
    projectTitle: meta.displayTitle,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    source: row.source,
    subtype,
    createdAt: toIsoString(row.created_at, meta.updatedAt || meta.createdAt),
    duration: Number.isFinite(durationValue) ? durationValue : null,
    prompt: row.prompt || null,
    mime: row.mime || null,
    fileName,
    ratio: meta.ratio,
    resolution: meta.resolution,
    deletable: row.deletable !== false,
  };
  return { item, itemKey: row.item_key };
}

@Injectable()
export class WorkshopLibraryService {
  private readonly logger = new Logger(WorkshopLibraryService.name);
  private readonly catalogCache = new Map<string, CatalogCacheEntry>();

  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly store: WorkshopStore,
    private readonly media: WorkshopMediaService,
    private readonly accounts: WorkshopAccountsService,
  ) {}

  async educationReferences(userId: string, all = false): Promise<EducationMaterialItem[]> {
    const rows = await this.loadProjects(userId, all, 'education');
    const ownerIds = [...new Set(rows.map((row) => row.ownerId).filter((id): id is string => Boolean(id)))];
    const names = await this.accounts.displayNames(ownerIds);
    const items: EducationMaterialItem[] = [];
    for (const row of rows) {
      const prep = normalizePreparation(row.body.preparation);
      const projectTitle = deriveProjectTitle(row.body);
      for (const ref of prep.references) {
        if (ref.kind === 'internal') continue;
        const checked = Boolean(ref.precheck.checkedAt);
        const reviewStatus: InternalMaterialReviewStatus =
          isUnverifiedUserTextReference(ref)
            ? 'draft'
            : checked && (ref.precheck.status === 'passed' || ref.precheck.status === 'warning')
              ? 'approved'
              : checked && ref.precheck.status === 'blocked'
                ? 'rejected'
                : 'pending_review';
        items.push({
          id: `${row.id}:${ref.id}`,
          sourceKind: 'project_reference',
          title: ref.title,
          referenceId: ref.id,
          projectId: row.id,
          projectTitle,
          sourceType: ref.sourceType,
          kind: ref.kind,
          version: ref.materialVersion || 1,
          reviewStatus,
          precheckStatus: ref.precheck.status || 'unchecked',
          verificationStatus: ref.sourceVerification.status,
          usageScope: 'patient_education',
          productIds: ref.productId ? [ref.productId] : [],
          productNames: [],
          diseaseAreas: [],
          allowedChannels: [...(ref.allowedChannels || [])],
          targetAudiences: [...(ref.targetAudiences || [])],
          ...(ref.allowAIProcessing !== undefined ? { allowAIProcessing: ref.allowAIProcessing } : {}),
          ...(ref.allowExternalModel !== undefined ? { allowExternalModel: ref.allowExternalModel } : {}),
          ...(ref.allowPatientEducation !== undefined ? { allowPatientEducation: ref.allowPatientEducation } : {}),
          ...(row.ownerId ? { ownerId: row.ownerId } : {}),
          ...(row.ownerId && names.get(row.ownerId) ? { ownerName: names.get(row.ownerId) } : {}),
          contentPreview: String(ref.content || '').slice(0, 180),
          ...(ref.content ? { content: ref.content } : {}),
          ...(ref.url ? { url: ref.url } : {}),
          ...(ref.publisher ? { publisher: ref.publisher } : {}),
          ...(ref.author ? { author: ref.author } : {}),
          ...(ref.publishedAt ? { publishedAt: ref.publishedAt } : {}),
          ...(ref.sourceId ? { fileId: ref.sourceId } : {}),
          ...(ref.sourceName || ref.attachmentName
            ? { fileName: ref.attachmentName || ref.sourceName }
            : {}),
          contentHash: ref.precheck.contentHash || ref.contentHash || '',
          createdAt: ref.addedAt,
          updatedAt: row.body.updatedAt || row.body.createdAt || ref.addedAt,
        });
      }
    }
    return items.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }

  /**
   * all=true 时汇总全部项目的资源（医学审核 / 开发者），否则只汇总归属人自己的。
   * query 非空时在可见范围内做关键词过滤（名称 / 项目 / 提示词 / 创建者 / 标签），
   * 不改变可见范围，也不会返回无权查看的素材。
   */
  async catalog(
    userId: string,
    options: { all?: boolean; query?: string } = {},
  ): Promise<LibraryCatalog> {
    const all = options.all === true;
    const key = `${userId}:${all ? 'all' : 'own'}`;
    const version = projectDataVersion();
    const now = Date.now();
    const cached = this.catalogCache.get(key);
    if (cached && cached.version === version && now - cached.at < CATALOG_CACHE_TTL_MS) {
      return filterCatalog(cached.data, options.query);
    }
    const data = await this.buildCatalogBase(userId, all);
    if (this.catalogCache.size >= CATALOG_CACHE_MAX) {
      let oldestKey: string | null = null;
      let oldestAt = Number.POSITIVE_INFINITY;
      for (const [cacheKey, entry] of this.catalogCache) {
        if (entry.at < oldestAt) {
          oldestAt = entry.at;
          oldestKey = cacheKey;
        }
      }
      if (oldestKey) this.catalogCache.delete(oldestKey);
    }
    this.catalogCache.set(key, { at: now, version, data });
    return filterCatalog(data, options.query);
  }

  /**
   * 资源库分页检索：先按账号可见范围限定项目，再在数据库侧投影素材并做游标分页。
   * 只返回当前页字段，签名由 presentCatalog 按当前页素材完成。
   */
  async search(
    userId: string,
    options: LibrarySearchParams & { all?: boolean } = {},
  ): Promise<LibraryCatalog> {
    const all = options.all === true;
    const normalized = normalizeLibrarySearch(options);
    const metaRows = (await this.db.execute(
      buildLibraryProjectsQuery(userId, all),
    )) as unknown as LibraryProjectMetaRow[];
    const metaList = (Array.isArray(metaRows) ? metaRows : []).map(mapLibraryProjectMeta);
    const metaMap = new Map(metaList.map((meta) => [meta.id, meta]));
    const projectMatchIds = normalized.needle
      ? metaList
          .filter((meta) => meta.displayTitle.toLowerCase().includes(normalized.needle))
          .map((meta) => meta.id)
      : [];
    const resultRows = (await this.db.execute(buildLibrarySearchQuery({
      userId,
      all,
      normalized,
      projectMatchIds,
    }))) as unknown as LibrarySearchSummaryRow[];
    const raw = resultRows[0] ?? {
      items: [],
      counts: { all: 0, images: 0, videos: 0, references: 0 },
      smart_total: 0,
      finished_total: 0,
      conversations: 0,
      collection_projects: [],
      asset_projects: [],
      facet_authors: [],
    };
    const rawItems = Array.isArray(raw.items) ? raw.items : [];
    const hasMore = rawItems.length > normalized.limit;
    const pageRows = rawItems.slice(0, normalized.limit);
    const mapped: MappedLibraryItem[] = [];
    for (const row of pageRows) {
      const meta = metaMap.get(row.project_id);
      if (!meta) continue;
      mapped.push(mapLibrarySearchItem(row, meta));
    }
    const countsRaw = raw.counts || { all: 0, images: 0, videos: 0, references: 0 };
    const counts = {
      all: Number(countsRaw.all) || 0,
      images: Number(countsRaw.images) || 0,
      videos: Number(countsRaw.videos) || 0,
      references: Number(countsRaw.references) || 0,
      conversations: Number(raw.conversations) || 0,
      finishedFilms: Number(raw.finished_total) || 0,
    };
    const total = normalized.view === 'smart'
      ? Number(raw.smart_total) || 0
      : normalized.type === 'image'
        ? counts.images
        : normalized.type === 'video'
          ? counts.videos
          : normalized.type === 'reference'
            ? counts.references
            : counts.all;
    const items = mapped.map((entry) => entry.item);
    let collections: LibraryCollection[] = [];
    if (normalized.view === 'smart') {
      const totals = new Map<string, number>();
      for (const entry of raw.collection_projects || []) {
        totals.set(entry.id, Number(entry.total) || 0);
      }
      const grouped = new Map<string, LibraryItem[]>();
      for (const entry of mapped) {
        const cid = entry.item.source === '合成成片'
          ? 'finished-films'
          : entry.item.projectId;
        if (!cid) continue;
        const list = grouped.get(cid) ?? [];
        list.push(entry.item);
        grouped.set(cid, list);
      }
      for (const [cid, groupItems] of grouped) {
        if (cid === 'finished-films') {
          collections.push({
            id: cid,
            title: '成片',
            kind: 'finished',
            ownerId: null,
            ownerName: null,
            createdAt: groupItems[0]?.createdAt,
            total: Number(raw.finished_total) || groupItems.length,
            items: groupItems,
          });
          continue;
        }
        const meta = metaMap.get(cid);
        if (!meta) continue;
        collections.push({
          id: cid,
          title: meta.displayTitle,
          ownerId: meta.ownerId,
          ownerName: meta.ownerName,
          createdAt: meta.updatedAt || meta.createdAt,
          total: totals.get(cid) ?? groupItems.length,
          items: groupItems,
        });
      }
      collections = collections.sort((left, right) => {
        if (left.kind === 'finished' && right.kind !== 'finished') return -1;
        if (left.kind !== 'finished' && right.kind === 'finished') return 1;
        return new Date(String(right.createdAt || '')).getTime() -
          new Date(String(left.createdAt || '')).getTime();
      });
    }
    const projectSeen = new Set<string>();
    const projectFacets = (raw.asset_projects || []).flatMap((entry) => {
      if (projectSeen.has(entry.id)) return [];
      const meta = metaMap.get(entry.id);
      if (!meta) return [];
      projectSeen.add(entry.id);
      return [{ id: entry.id, title: meta.displayTitle }];
    }).sort((left, right) => left.title.localeCompare(right.title, 'zh-CN'));
    const authorSeen = new Set<string>();
    const authorFacets = (raw.facet_authors || []).flatMap((entry) => {
      if (authorSeen.has(entry.id)) return [];
      authorSeen.add(entry.id);
      return [{ id: entry.id, name: entry.name || '未分配归属' }];
    }).sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
    const last = mapped[mapped.length - 1];
    const nextCursor = hasMore && last
      ? encodeLibraryCursor({
          t: last.item.createdAt,
          p: last.item.projectId,
          k: last.itemKey,
        })
      : null;
    return {
      items,
      collections,
      counts,
      facets: { projects: projectFacets, authors: authorFacets },
      pageInfo: {
        limit: normalized.limit,
        nextCursor,
        hasMore,
        total,
      },
    };
  }

  private async buildCatalogBase(userId: string, all: boolean): Promise<LibraryCatalog> {
    const projects = await this.loadProjects(userId, all, true);
    const byProject = projects.map((project) => ({ project, items: projectMedia(project) }));

    const unique = new Map<string, LibraryItem>();
    for (const entry of byProject) {
      for (const item of entry.items) {
        if (!unique.has(item.url)) unique.set(item.url, item);
      }
    }
    const items: LibraryItem[] = [...unique.values()].sort(byCreatedAtDesc);

    const workflows = byProject.filter(
      ({ project }) => project.body.chatMode === 'side' && !project.body.archiveSourceId,
    );
    const finishedFilms: LibraryItem[] = workflows
      .flatMap((entry) => entry.items.filter((item) => item.source === '合成成片'))
      .sort(byCreatedAtDesc);
    const workflowCollections: LibraryCollection[] = workflows
      .map(({ project, items: projectItems }) => ({
        id: project.id,
        title: deriveProjectTitle(project.body),
        ownerId: project.ownerId,
        ownerName: null,
        createdAt: project.body.updatedAt || project.body.createdAt,
        items: projectItems.filter((item) => item.source !== '合成成片'),
      }))
      .filter((collection) => collection.items.length > 0)
      .sort(
        (left, right) =>
          new Date(String(right.createdAt)).getTime() -
          new Date(String(left.createdAt)).getTime(),
      );

    const collections: LibraryCollection[] = [
      ...(finishedFilms.length
        ? [
            {
              id: 'finished-films',
              title: '成片',
              kind: 'finished',
              createdAt: finishedFilms[0].createdAt,
              items: finishedFilms,
            },
          ]
        : []),
      ...workflowCollections,
    ];

    const names = await this.accounts.displayNames(projects.map((project) => project.ownerId));
    const nameOf = (ownerId: string | null | undefined): string | null =>
      ownerId ? names.get(ownerId) ?? null : null;
    for (const item of items) item.ownerName = nameOf(item.ownerId);
    for (const collection of collections) {
      collection.ownerName = nameOf(collection.ownerId);
      for (const item of collection.items) item.ownerName = nameOf(item.ownerId);
    }

    const facets: LibraryFacets = { projects: [], authors: [] };
    const projectFacetMap = new Map<string, string>();
    const authorFacetMap = new Map<string, string>();
    for (const item of items) {
      if (item.projectId && !projectFacetMap.has(item.projectId)) {
        projectFacetMap.set(item.projectId, item.projectTitle);
      }
      const authorKey = item.ownerId || '__unassigned__';
      if (!authorFacetMap.has(authorKey)) {
        authorFacetMap.set(authorKey, item.ownerName || '未分配归属');
      }
    }
    facets.projects = [...projectFacetMap.entries()]
      .map(([id, title]) => ({ id, title }))
      .sort((left, right) => left.title.localeCompare(right.title, 'zh-CN'));
    facets.authors = [...authorFacetMap.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
    return {
      items,
      collections,
      facets,
      counts: {
        all: items.length,
        images: items.filter((item) => item.type === 'image').length,
        videos: items.filter((item) => item.type === 'video').length,
        references: items.filter((item) => item.type === 'reference').length,
        conversations: collections.filter((collection) => collection.kind !== 'finished').length,
        finishedFilms: collections
          .filter((collection) => collection.kind === 'finished')
          .reduce((total, collection) => total + collection.items.length, 0),
      },
    };
  }

  /** 下载资源库原文件：按当前可见范围校验；成片仍须当前版本已通过人工审核。 */
  async download(
    userId: string,
    url: string,
    options: { all?: boolean } = {},
  ): Promise<{ record: MediaRecord; fileName: string; film: boolean }> {
    const value = String(url || '');
    const parsed = parseMediaUrl(value);
    if (!parsed) throw new BadRequestException('资源地址无效');
    const { projectId, fileName: storedName, canonical } = parsed;
    const target = await this.loadProject(userId, projectId, options.all === true);
    if (!target) throw new NotFoundException('找不到这个资源');
    const item = projectMedia(target).find((entry) => entry.url === canonical);
    if (!item) throw new NotFoundException('找不到这个资源');
    const isFilmFile = storedName.startsWith('film-');
    if (isFilmFile) {
      if (!isCurrentApproved(target.body) || target.body.artifact?.url !== canonical) {
        throw new BadRequestException('该成片尚未通过医学审核，暂不可下载');
      }
    }
    const record = await this.media.find(projectId, storedName);
    if (!record) throw new NotFoundException('原文件不存在');
    const rawName = item.fileName || item.title || storedName;
    const clean = Array.from(
      String(rawName)
        .replace(/[\\/:*?"<>|'\u0000-\u001f]/gu, '')
        .replace(/\s+/gu, ' ')
        .trim(),
    )
      .slice(0, 80)
      .join('')
      .replace(/[. ]+$/u, '');
    const extMatch = storedName.match(/\.[a-zA-Z0-9]{1,8}$/u);
    const ext = extMatch ? extMatch[0] : '';
    const withExt = clean && /\.[a-zA-Z0-9]{1,8}$/u.test(clean) ? clean : `${clean || 'asset'}${ext}`;
    return { record, fileName: withExt, film: isFilmFile };
  }

  /** 可引用素材的未完成工作流及槽位（仅本人、未归档、未通过审核、非运行中）。 */
  async reuseTargets(userId: string): Promise<LibraryReuseTarget[]> {
    const projects = await this.loadProjects(userId, false, true);
    return projects
      .filter(({ body }) =>
        body.chatMode === 'side' &&
        !body.archived &&
        !body.archiveSourceId &&
        body.status !== 'running' &&
        body.status !== 'approved' &&
        !isCurrentApproved(body),
      )
      .map(({ id, body }) => {
        const title = deriveProjectTitle(body);
        const clips = body.clips || [];
        const slots: LibraryReuseSlot[] = [
          {
            key: 'character',
            kind: 'character',
            label: '人物参考图',
            hint: body.characterImage ? '已有图片，引用后替换' : '尚未设置',
          },
          ...clips.map((clip, index) => ({
            key: `shot:${clip.id}`,
            kind: 'shot' as const,
            clipId: clip.id,
            label: `分镜 ${String(index + 1).padStart(2, '0')} · ${clip.title || `镜头 ${index + 1}`}`,
            hint: clip.image ? '已有参考图，引用后替换' : '待生成参考图',
          })),
        ];
        return {
          projectId: id,
          title,
          displayTitle: title,
          updatedAt: body.updatedAt || body.createdAt,
          slots,
        };
      })
      .sort(
        (left, right) =>
          new Date(String(right.updatedAt || 0)).getTime() -
          new Date(String(left.updatedAt || 0)).getTime(),
      );
  }

  /** 把资源库图片复制到目标工作流并写入人物参考位或指定分镜参考位。 */
  async reuse(
    userId: string,
    input: { url?: string; targetProjectId?: string; slot?: string; clipId?: string | null },
    options: { all?: boolean } = {},
  ): Promise<LibraryReuseResult> {
    const sourceUrl = String(input.url || '');
    const parsed = parseMediaUrl(sourceUrl);
    if (!parsed) throw new BadRequestException('资源地址无效');
    const { projectId: sourceProjectId, fileName: sourceName, canonical: sourceCanonical } = parsed;
    const sourceProject = await this.loadProject(userId, sourceProjectId, options.all === true);
    if (!sourceProject) throw new NotFoundException('找不到这个资源');
    const sourceItem = projectMedia(sourceProject).find((item) => item.url === sourceCanonical);
    if (!sourceItem) throw new NotFoundException('找不到这个资源');
    const isImageAsset =
      sourceItem.type === 'image' ||
      (sourceItem.type === 'reference' && String(sourceItem.mime || '').startsWith('image/'));
    if (!isImageAsset) {
      throw new BadRequestException('仅图片资产可引用为人物参考图或分镜参考图');
    }
    const targetProjectId = String(input.targetProjectId || '');
    if (!targetProjectId) throw new BadRequestException('请选择目标工作流');
    const target = await this.loadProject(userId, targetProjectId, false);
    if (!target) throw new NotFoundException('找不到目标工作流');
    if (target.body.chatMode !== 'side') {
      throw new BadRequestException('只能引用到患教工作流');
    }
    if (target.body.archived || target.body.archiveSourceId) {
      throw new BadRequestException('目标工作流已归档，无法引用素材');
    }
    if (target.body.status === 'running') {
      throw new BadRequestException('目标工作流正在生成中，请等待当前任务结束后再引用');
    }
    if (target.body.status === 'approved' || isCurrentApproved(target.body)) {
      throw new BadRequestException('目标工作流已通过审核，请先创建新版本再引用参考素材');
    }
    const slotKind = input.slot === 'character' ? 'character' : input.slot === 'shot' ? 'shot' : '';
    if (!slotKind) throw new BadRequestException('请选择引用位置');
    const clipId = String(input.clipId || '');
    if (slotKind === 'shot' && !(target.body.clips || []).some((clip) => clip.id === clipId)) {
      throw new NotFoundException('找不到要引用的分镜');
    }

    const sourceRecord = await this.media.find(sourceProjectId, sourceName);
    if (!sourceRecord) throw new NotFoundException('原素材不存在');
    const extMatch = sourceName.match(/\.[a-zA-Z0-9]{1,8}$/u);
    const ext = extMatch ? extMatch[0] : '.png';
    const copiedName = `library-ref-${globalThis.crypto.randomUUID()}${ext}`;
    const buffer = await this.media.buffer(sourceRecord);
    await this.media.put(userId, targetProjectId, copiedName, buffer, sourceRecord.mime || 'image/png');
    const copiedUrl = mediaUrl(targetProjectId, copiedName);
    let slotLabel = '人物参考图';
    let targetTitle = deriveProjectTitle(target.body);
    try {
      const { body } = await this.store.update(userId, targetProjectId, (current) => {
        if (current.chatMode !== 'side') throw new BadRequestException('只能引用到患教工作流');
        if (current.status === 'running') {
          throw new BadRequestException('目标工作流正在生成中，请等待当前任务结束后再引用');
        }
        if (current.status === 'approved' || isCurrentApproved(current)) {
          throw new BadRequestException('目标工作流已通过审核，请先创建新版本再引用参考素材');
        }
        if (slotKind === 'character') {
          current.characterImage = copiedUrl;
          if (!String(current.characterPrompt || '').trim() && sourceItem.prompt) {
            current.characterPrompt = sourceItem.prompt.slice(0, 4000);
          }
          slotLabel = '人物参考图';
        } else {
          const clips = current.clips || [];
          const index = clips.findIndex((clip) => clip.id === clipId);
          if (index < 0) throw new NotFoundException('找不到要引用的分镜');
          const clip = clips[index];
          const createdAt = new Date().toISOString();
          if (clip.video || (clip.videoVersions || []).length > 0) {
            deactivateClipVersions(clip, 'video', {
              createdAt,
              legacyPrompt: basePromptOfClip(clip, 'video'),
            });
          }
          appendClipVersion(clip, 'image', {
            url: copiedUrl,
            prompt:
              sourceItem.prompt ||
              clip.imagePrompt ||
              clip.prompt ||
              clip.visual ||
              clip.title ||
              '',
            createdAt,
            source: 'manual',
          });
          clip.image = copiedUrl;
          clip.video = null;
          clip.taskId = null;
          clip.state = 'image_ready';
          clip.error = null;
          slotLabel = `分镜 ${String(index + 1).padStart(2, '0')} · ${clip.title || `镜头 ${index + 1}`}`;
        }
        invalidate(current);
        current.status = 'ready';
        recordEvent(current, `已从资源库引用「${sourceItem.title}」作为${slotLabel}`, 'success');
        targetTitle = deriveProjectTitle(current);
        return null;
      });
      targetTitle = deriveProjectTitle(body);
    } catch (error) {
      await this.media.remove(targetProjectId, copiedName).catch(() => undefined);
      throw error;
    }
    return {
      ok: true,
      targetProjectId,
      targetTitle,
      slotLabel,
      url: copiedUrl,
      message: `已引用到「${targetTitle}」· ${slotLabel}`,
    };
  }

  async remove(userId: string, url: string): Promise<{ deleted: true; url: string }> {
    const value = String(url || '');
    const parsed = parseMediaUrl(value);
    if (!parsed) throw new BadRequestException('资源地址无效');
    const { projectId, fileName, canonical } = parsed;

    const target = await this.loadProject(userId, projectId);
    if (!target) throw new NotFoundException('找不到这个项目');
    if ((target.body.sources || []).some((source) => source.storedAs && mediaUrl(projectId, source.storedAs) === canonical)) {
      throw new BadRequestException('参考资料请在项目资料中管理');
    }

    if (referencesMedia(target.body, canonical)) {
      await this.store.update(userId, projectId, (body) => {
        this.detachMedia(body, canonical);
        return null;
      });
    }

    await this.media.remove(projectId, fileName);
    touchProjectDataRevision();
    this.logger.log(`用户 ${userId} 删除资源 ${canonical}`);
    return { deleted: true, url: canonical };
  }

  private async loadProject(
    userId: string,
    projectId: string,
    all = false,
  ): Promise<OwnedProject | null> {
    const rows = await this.db
      .select({ id: projectTable.id, owner: projectTable.owner, body: projectTable.body })
      .from(projectTable)
      .where(
        and(
          eq(projectTable.id, projectId),
          all ? undefined : eq(projectTable.owner, userId),
        ),
      )
      .limit(1);
    if (!rows.length) return null;
    return {
      id: rows[0].id,
      ownerId: rows[0].owner ?? null,
      body: rows[0].body as WorkshopProjectBody,
    };
  }

  private async loadProjects(
    userId: string,
    all = false,
    compact: boolean | 'education' = false,
  ): Promise<OwnedProject[]> {
    const bodyColumn =
      compact === 'education'
        ? sql<WorkshopProjectBody>`(${projectTable.body} - 'raw' - 'materials' - 'versions' - 'editPlan' - 'messages' - 'events' - 'clips' - 'sources' - 'chatStops' - 'reviewAnnotations' - 'reviews')`
        : compact
          ? sql<WorkshopProjectBody>`(${projectTable.body} - 'versions' - 'materials' - 'raw' - 'preparation' - 'reviews' - 'reviewAnnotations' - 'events' - 'editPlan' - 'storyboardPlan' - 'chatStops')`
          : projectTable.body;
    const rows = await this.db
      .select({ id: projectTable.id, owner: projectTable.owner, body: bodyColumn })
      .from(projectTable)
      .where(all ? undefined : eq(projectTable.owner, userId))
      .orderBy(desc(projectTable.updatedAt))
      .limit(200);
    return rows.map((row) => ({
      id: row.id,
      ownerId: row.owner ?? null,
      body: row.body as WorkshopProjectBody,
    }));
  }

  private detachMedia(body: WorkshopProjectBody, url: string): void {
    let changed = false;
    // 成片由 clips[].video 合成；删掉其中一段，当前成片就无法复现，
    // 审核结论也不再对应可复现的素材，必须作废并要求重新合成后再审核。
    let sourceRemoved = false;

    if (body.characterImage === url) {
      body.characterImage = null;
      changed = true;
    }
    for (const clip of body.clips || []) {
      if (clip.image === url) {
        clip.image = null;
        changed = true;
      }
      if (clip.video === url) {
        clip.video = null;
        clip.taskId = null;
        clip.state = clip.image ? 'image_ready' : 'planned';
        changed = true;
        sourceRemoved = true;
      }
    }
    if (body.artifact?.url === url) {
      body.artifact = null;
      body.review = null;
      changed = true;
    }
    body.messages = (body.messages || []).map((message: ChatMessage) => {
      const asset = message.asset;
      if (!asset || asset.url !== url) return message;
      changed = true;
      const next: ChatMessage = {
        ...message,
        deletedAsset: {
          type: asset.type || 'file',
          name: asset.name,
          deletedAt: new Date().toISOString(),
        },
      };
      delete next.asset;
      return next;
    });

    if (!changed) return;

    if (sourceRemoved && body.artifact) {
      // 保留成片文件便于回看，但版本号推进、审核清空，导出闸门随之关闭。
      const archived: Artifact & { review?: ReviewRecord } = {
        ...body.artifact,
        review: body.review ?? undefined,
      };
      body.versions = [...(body.versions ?? []), archived].slice(-20);
      body.contentVersion = (body.contentVersion || 1) + 1;
      body.review = null;
      body.status = 'ready';
      body.phase = 'videos';
      recordEvent(
        body,
        '分段视频已从资源库删除，原成片与审核结论失效；补齐该段后需重新合成再审核',
        'warning',
      );
      return;
    }
    recordEvent(body, '资源已从资源库删除');
  }
}

const referencesMedia = (body: WorkshopProjectBody, url: string): boolean => {
  if (body.characterImage === url) return true;
  if (body.artifact?.url === url) return true;
  if ((body.clips || []).some((clip: Clip) => clip.image === url || clip.video === url)) {
    return true;
  }
  return (body.messages || []).some(
    (message: ChatMessage) => message.asset?.url === url,
  );
};
