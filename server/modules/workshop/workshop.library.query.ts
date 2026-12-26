import { sql, type SQL } from 'drizzle-orm';
import type { LibraryAssetType } from './workshop.types';

export const LIBRARY_PAGE_DEFAULT = 24;
export const LIBRARY_PAGE_MAX = 60;
const MAX_QUERY = 100;

export type LibrarySort = 'newest' | 'oldest';
export type LibraryView = 'all' | 'smart';

export interface LibraryCursor {
  /** 素材 createdAt（ISO 时间） */
  t: string;
  /** 项目 UUID，用于同时间稳定排序 */
  p: string;
  /** 项目内稳定素材键，用于同一项目同时间稳定排序 */
  k: string;
}

export interface LibrarySearchParams {
  userId?: string;
  all?: boolean;
  query?: string;
  cursor?: string;
  limit?: string | number;
  type?: string;
  projectId?: string;
  authorId?: string;
  sort?: string;
  view?: string;
}

export interface NormalizedLibrarySearch {
  needle: string;
  cursor: LibraryCursor | null;
  limit: number;
  type: 'all' | LibraryAssetType;
  projectId: string | null;
  authorId: string | null;
  sort: LibrarySort;
  view: LibraryView;
}

export interface LibraryProjectMetaRow {
  id: string;
  owner_id: string | null;
  owner_name: string | null;
  title: string | null;
  title_manual: boolean | null;
  brief: string | null;
  script_title: string | null;
  strategy_names: Array<{ id?: string | null; name?: string | null }> | null;
  strategy_recommended_id: string | null;
  strategy_selected_id: string | null;
  selected_strategy_id: string | null;
  created_at: string | null;
  updated_at: string | null;
  chat_mode: string | null;
  archive_source_id: string | null;
  ratio: string | null;
  resolution: string | null;
  row_updated_at: string | Date | null;
}

export interface LibrarySearchItemRow {
  project_id: string;
  owner_id: string | null;
  owner_name: string | null;
  chat_mode: string | null;
  archive_source_id: string | null;
  item_key: string;
  type: LibraryAssetType;
  url: string;
  poster: string | null;
  source: string;
  subtype: string | null;
  created_at: string;
  prompt: string | null;
  mime: string | null;
  file_name: string | null;
  duration: number | string | null;
  deletable: boolean;
  name_kind: string;
  index_no: number | null;
  chat_seq: number | null;
  source_name: string | null;
  topic: string | null;
  message_at: string | null;
  collectible: boolean;
}

export interface LibrarySearchSummaryRow {
  items: LibrarySearchItemRow[];
  counts: {
    all: number;
    images: number;
    videos: number;
    references: number;
  };
  smart_total: number;
  finished_total: number;
  conversations: number;
  collection_projects: Array<{ id: string; total: number }>;
  asset_projects: Array<{ id: string }>;
  facet_authors: Array<{ id: string; name: string }>;
}

export function normalizeLibraryQuery(value?: string | null): string {
  return typeof value === 'string' ? value.trim().slice(0, MAX_QUERY).toLowerCase() : '';
}

export function normalizeLibraryLimit(value?: string | number | null): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed)) return LIBRARY_PAGE_DEFAULT;
  return Math.min(LIBRARY_PAGE_MAX, Math.max(1, Math.trunc(parsed)));
}

export function normalizeLibrarySort(value?: string | null): LibrarySort {
  return value === 'oldest' ? 'oldest' : 'newest';
}

export function normalizeLibraryType(value?: string | null): 'all' | LibraryAssetType {
  return value === 'image' || value === 'video' || value === 'reference' ? value : 'all';
}

export function normalizeLibraryView(value?: string | null): LibraryView {
  return value === 'smart' ? 'smart' : 'all';
}

export function normalizeLibrarySearch(params: LibrarySearchParams): NormalizedLibrarySearch {
  const projectId = String(params.projectId ?? '').trim();
  const authorId = String(params.authorId ?? '').trim();
  return {
    needle: normalizeLibraryQuery(params.query),
    cursor: decodeLibraryCursor(params.cursor),
    limit: normalizeLibraryLimit(params.limit),
    type: normalizeLibraryType(params.type),
    projectId: /^[a-f0-9-]{36}$/iu.test(projectId) ? projectId : null,
    authorId: authorId || null,
    sort: normalizeLibrarySort(params.sort),
    view: normalizeLibraryView(params.view),
  };
}

export function encodeLibraryCursor(cursor: LibraryCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeLibraryCursor(raw?: string | null): LibraryCursor | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8'),
    ) as Partial<LibraryCursor> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const t = typeof parsed.t === 'string' ? parsed.t : '';
    const p = typeof parsed.p === 'string' ? parsed.p : '';
    const k = typeof parsed.k === 'string' ? parsed.k : '';
    if (!t || Number.isNaN(Date.parse(t))) return null;
    if (!/^[a-f0-9-]{36}$/iu.test(p)) return null;
    if (!k || k.length > 120) return null;
    return { t, p, k };
  } catch {
    return null;
  }
}

function ownerFilterSql(userId: string, all: boolean): SQL {
  return all ? sql`TRUE` : sql`(p.owner).user_id = ${userId}`;
}

function ownerNameSql(): SQL {
  return sql`CASE
    WHEN acct.user_id IS NULL THEN NULL
    WHEN acct.display_name IS NULL OR btrim(acct.display_name) = '' OR btrim(acct.display_name) ~ '^[0-9]+$' THEN '系统示例'
    ELSE btrim(acct.display_name)
  END`;
}

/** 轻量项目标题投影：不读取 clips/messages 等大字段，用于派生标题与合集标题。 */
export function buildLibraryProjectsQuery(userId: string, all: boolean): SQL {
  return sql`
    SELECT
      p.id AS id,
      (p.owner).user_id AS owner_id,
      ${ownerNameSql()} AS owner_name,
      p.body->>'title' AS title,
      (p.body->>'titleManual') = 'true' AS title_manual,
      p.body->>'brief' AS brief,
      p.body->'scriptPlan'->>'title' AS script_title,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', o->>'id', 'name', o->>'name'))
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(p.body->'strategyPlan'->'options') = 'array'
            THEN p.body->'strategyPlan'->'options'
            ELSE '[]'::jsonb END
        ) o
      ), '[]'::jsonb) AS strategy_names,
      p.body->'strategyPlan'->>'recommendedId' AS strategy_recommended_id,
      p.body->'strategyPlan'->>'selectedId' AS strategy_selected_id,
      p.body->>'selectedStrategyId' AS selected_strategy_id,
      p.body->>'createdAt' AS created_at,
      p.body->>'updatedAt' AS updated_at,
      COALESCE(NULLIF(p.body->>'chatMode', ''), 'main') AS chat_mode,
      NULLIF(p.body->>'archiveSourceId', '') AS archive_source_id,
      p.body->>'ratio' AS ratio,
      p.body->>'resolution' AS resolution,
      p._updated_at AS row_updated_at
    FROM project p
    LEFT JOIN account acct ON acct.user_id = (p.owner).user_id
    WHERE ${ownerFilterSql(userId, all)}
  `;
}

function safeTs(expr: SQL): SQL {
  return sql`(CASE WHEN (${expr}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' THEN (${expr})::timestamptz END)`;
}

function cleanPrompt(expr: SQL): SQL {
  return sql`NULLIF(left(btrim(regexp_replace(coalesce(${expr}, ''), '[[:space:]]+', ' ', 'g')), 300), '')`;
}

function durationSql(expr: SQL): SQL {
  return sql`(CASE WHEN (${expr}) ~ '^[0-9]+([.][0-9]+)?$' THEN (${expr})::numeric ELSE NULL END)`;
}

function clipsArraySql(): SQL {
  return sql`(CASE WHEN jsonb_typeof(b.body->'clips') = 'array' THEN b.body->'clips' ELSE '[]'::jsonb END)`;
}

function sourcesArraySql(): SQL {
  return sql`(CASE WHEN jsonb_typeof(b.body->'sources') = 'array' THEN b.body->'sources' ELSE '[]'::jsonb END)`;
}

function messagesArraySql(): SQL {
  return sql`(CASE WHEN jsonb_typeof(b.body->'messages') = 'array' THEN b.body->'messages' ELSE '[]'::jsonb END)`;
}

function rawAssetsCte(): SQL {
  const common = sql`
    b.project_id,
    b.owner_id,
    b.owner_name,
    b.chat_mode,
    b.archive_source_id,
    b.project_updated_at
  `;
  const character = sql`
    SELECT
      ${common},
      'character' AS item_key,
      0 AS item_order,
      'image' AS type,
      b.body->>'characterImage' AS url,
      NULL::text AS poster,
      '角色设定' AS source,
      '人物参考图' AS subtype,
      b.project_updated_at AS created_at,
      ${cleanPrompt(sql`b.body->>'characterPrompt'`)} AS prompt,
      'image/png' AS mime,
      NULL::text AS file_name,
      NULL::numeric AS duration,
      TRUE AS deletable,
      'character' AS name_kind,
      1 AS index_no,
      NULL::int AS chat_seq,
      NULL::text AS source_name,
      NULL::text AS topic,
      NULL::timestamptz AS message_at,
      '角色设定' AS item_terms
    FROM base b
    WHERE COALESCE(b.body->>'characterImage', '') <> ''
  `;
  const clipImage = sql`
    SELECT
      ${common},
      'clip:' || c.idx || ':image' AS item_key,
      100 + (c.idx::int * 2) AS item_order,
      'image' AS type,
      c.clip->>'image' AS url,
      NULL::text AS poster,
      '分镜参考图' AS source,
      '分镜参考图' AS subtype,
      b.project_updated_at AS created_at,
      ${cleanPrompt(sql`COALESCE(NULLIF(c.clip->>'imagePrompt', ''), c.clip->>'prompt')`)} AS prompt,
      'image/png' AS mime,
      NULL::text AS file_name,
      NULL::numeric AS duration,
      TRUE AS deletable,
      'shot' AS name_kind,
      c.idx::int AS index_no,
      NULL::int AS chat_seq,
      NULL::text AS source_name,
      NULL::text AS topic,
      NULL::timestamptz AS message_at,
      ('分镜' || lpad(c.idx::text, 2, '0')) AS item_terms
    FROM base b
    CROSS JOIN LATERAL jsonb_array_elements(${clipsArraySql()}) WITH ORDINALITY AS c(clip, idx)
    WHERE COALESCE(c.clip->>'image', '') <> ''
  `;
  const clipVideo = sql`
    SELECT
      ${common},
      'clip:' || c.idx || ':video' AS item_key,
      101 + (c.idx::int * 2) AS item_order,
      'video' AS type,
      c.clip->>'video' AS url,
      c.clip->>'image' AS poster,
      '有声视频' AS source,
      '成片片段' AS subtype,
      b.project_updated_at AS created_at,
      ${cleanPrompt(sql`COALESCE(NULLIF(c.clip->>'videoPrompt', ''), c.clip->>'prompt')`)} AS prompt,
      'video/mp4' AS mime,
      NULL::text AS file_name,
      ${durationSql(sql`c.clip->>'duration'`)} AS duration,
      TRUE AS deletable,
      'clip' AS name_kind,
      c.idx::int AS index_no,
      NULL::int AS chat_seq,
      NULL::text AS source_name,
      NULL::text AS topic,
      NULL::timestamptz AS message_at,
      ('视频' || lpad(c.idx::text, 2, '0')) AS item_terms
    FROM base b
    CROSS JOIN LATERAL jsonb_array_elements(${clipsArraySql()}) WITH ORDINALITY AS c(clip, idx)
    WHERE COALESCE(c.clip->>'video', '') <> ''
  `;
  const film = sql`
    SELECT
      ${common},
      'film' AS item_key,
      100000 AS item_order,
      'video' AS type,
      b.body->'artifact'->>'url' AS url,
      b.body->'clips'->0->>'image' AS poster,
      '合成成片' AS source,
      '合成成片' AS subtype,
      b.project_updated_at AS created_at,
      NULL::text AS prompt,
      'video/mp4' AS mime,
      NULL::text AS file_name,
      ${durationSql(sql`b.body->'artifact'->>'duration'`)} AS duration,
      TRUE AS deletable,
      'film' AS name_kind,
      1 AS index_no,
      NULL::int AS chat_seq,
      NULL::text AS source_name,
      NULL::text AS topic,
      NULL::timestamptz AS message_at,
      '合成成片' AS item_terms
    FROM base b
    WHERE b.chat_mode = 'side'
      AND jsonb_typeof(b.body->'artifact') = 'object'
      AND COALESCE(b.body->'artifact'->>'url', '') <> ''
  `;
  const source = sql`
    SELECT
      ${common},
      'source:' || src.idx AS item_key,
      200000 + src.idx::int AS item_order,
      'reference' AS type,
      '/api/media/' || b.project_id::text || '/' || (src.source->>'storedAs') AS url,
      NULL::text AS poster,
      '参考资料' AS source,
      NULL::text AS subtype,
      COALESCE(
        ${safeTs(sql`src.source->>'addedAt'`)},
        b.body_created_at,
        b.project_updated_at
      ) AS created_at,
      NULL::text AS prompt,
      COALESCE(NULLIF(src.source->>'mime', ''), NULL) AS mime,
      COALESCE(NULLIF(src.source->>'name', ''), src.source->>'storedAs') AS file_name,
      NULL::numeric AS duration,
      FALSE AS deletable,
      'source' AS name_kind,
      src.idx::int AS index_no,
      NULL::int AS chat_seq,
      COALESCE(NULLIF(src.source->>'name', ''), src.source->>'storedAs') AS source_name,
      NULL::text AS topic,
      NULL::timestamptz AS message_at,
      concat_ws(
        ' ',
        src.source->>'name',
        src.source->>'mime',
        '参考资料'
      ) AS item_terms
    FROM base b
    CROSS JOIN LATERAL jsonb_array_elements(${sourcesArraySql()}) WITH ORDINALITY AS src(source, idx)
    WHERE COALESCE(src.source->>'storedAs', '') <> ''
      AND COALESCE(src.source->>'mime', '') NOT LIKE 'audio/%'
  `;
  const messageCreatedAt = sql`COALESCE(${safeTs(sql`m.msg->>'at'`)}, b.project_updated_at)`;
  const chatPromptExpr = sql`COALESCE(
    NULLIF(btrim(m.msg->'generationConfirmation'->>'prompt'), ''),
    (
      SELECT NULLIF(btrim(
        CASE
          WHEN NULLIF(btrim(p.msg->'generationConfirmation'->>'prompt'), '') IS NOT NULL
            THEN p.msg->'generationConfirmation'->>'prompt'
          ELSE p.msg->>'text'
        END
      ), '')
      FROM jsonb_array_elements(${messagesArraySql()}) WITH ORDINALITY AS p(msg, idx)
      WHERE p.idx <= m.idx
        AND p.idx >= GREATEST(1::bigint, m.idx - 6)
        AND (
          p.msg->>'role' = 'user'
          OR NULLIF(btrim(p.msg->'generationConfirmation'->>'prompt'), '') IS NOT NULL
        )
      ORDER BY p.idx DESC
      LIMIT 1
    )
  )`;
  const chat = sql`
    SELECT
      ${common},
      'message:' || m.idx AS item_key,
      300000 + m.idx::int AS item_order,
      (m.msg->'asset'->>'type') AS type,
      m.msg->'asset'->>'url' AS url,
      NULL::text AS poster,
      '主聊天创作' AS source,
      CASE WHEN m.msg->'asset'->>'type' = 'image' THEN '聊天图片' ELSE '聊天视频' END AS subtype,
      ${messageCreatedAt} AS created_at,
      ${cleanPrompt(chatPromptExpr)} AS prompt,
      CASE WHEN m.msg->'asset'->>'type' = 'image' THEN 'image/png' ELSE 'video/mp4' END AS mime,
      NULL::text AS file_name,
      NULL::numeric AS duration,
      TRUE AS deletable,
      'chat' AS name_kind,
      m.idx::int AS index_no,
      row_number() OVER (
        PARTITION BY
          b.project_id,
          (m.msg->'asset'->>'type'),
          date_trunc('minute', ${messageCreatedAt} AT TIME ZONE 'Asia/Shanghai')
        ORDER BY m.idx
      )::int AS chat_seq,
      NULL::text AS source_name,
      ${cleanPrompt(sql`COALESCE(${chatPromptExpr}, m.msg->>'text')`)} AS topic,
      ${messageCreatedAt} AS message_at,
      concat_ws(
        ' ',
        ${cleanPrompt(sql`COALESCE(${chatPromptExpr}, m.msg->>'text')`)},
        CASE WHEN m.msg->'asset'->>'type' = 'image' THEN '图片' ELSE '视频' END,
        to_char(${messageCreatedAt} AT TIME ZONE 'Asia/Shanghai', 'YYYYMMDD-HH24MI')
      ) AS item_terms
    FROM base b
    CROSS JOIN LATERAL jsonb_array_elements(${messagesArraySql()}) WITH ORDINALITY AS m(msg, idx)
    WHERE jsonb_typeof(m.msg->'asset') = 'object'
      AND m.msg->'asset'->>'type' IN ('image', 'video')
      AND COALESCE(m.msg->'asset'->>'url', '') <> ''
  `;
  return sql`
    raw_assets AS (
      ${character}
      UNION ALL
      ${clipImage}
      UNION ALL
      ${clipVideo}
      UNION ALL
      ${film}
      UNION ALL
      ${source}
      UNION ALL
      ${chat}
    )
  `;
}

export function buildLibrarySearchQuery(params: {
  userId: string;
  all: boolean;
  normalized: NormalizedLibrarySearch;
  projectMatchIds: string[];
}): SQL {
  const { userId, all, normalized } = params;
  const {
    needle,
    cursor,
    limit,
    type,
    projectId,
    authorId,
    sort,
    view,
  } = normalized;

  const ownerFilter = ownerFilterSql(userId, all);
  const matchJson = JSON.stringify(params.projectMatchIds);
  const projectMatchCondition = sql`
    a.project_id IN (
      SELECT jsonb_array_elements_text(${matchJson}::jsonb)::uuid
    )
  `;
  const qCondition = needle
    ? sql`(
        position(${needle} in lower(concat_ws(' ', a.item_terms, a.prompt, a.source, a.owner_name))) > 0
        OR ${projectMatchCondition}
      )`
    : sql`TRUE`;
  const projectCondition = projectId ? sql`a.project_id = ${projectId}::uuid` : sql`TRUE`;
  const authorCondition = authorId
    ? authorId === '__unassigned__'
      ? sql`a.owner_id IS NULL`
      : sql`a.owner_id = ${authorId}`
    : sql`TRUE`;
  const typeCondition = view === 'smart' || type === 'all'
    ? sql`TRUE`
    : sql`a.type = ${type}`;
  const cursorCondition = cursor
    ? sort === 'newest'
      ? sql`(a.created_at, a.project_id, a.item_key) < (${cursor.t}::timestamptz, ${cursor.p}::uuid, ${cursor.k})`
      : sql`(a.created_at, a.project_id, a.item_key) > (${cursor.t}::timestamptz, ${cursor.p}::uuid, ${cursor.k})`
    : sql`TRUE`;
  const orderBy = sort === 'newest'
    ? sql`a.created_at DESC, a.project_id DESC, a.item_key DESC`
    : sql`a.created_at ASC, a.project_id ASC, a.item_key ASC`;
  const pageSource = view === 'smart' ? sql`filtered_smart` : sql`filtered_base`;
  const collectionProjects = view === 'smart'
    ? sql`(
        SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.project_id, 'total', c.total)), '[]'::jsonb)
        FROM (
          SELECT project_id, count(*)::int AS total
          FROM filtered_smart
          WHERE source <> '合成成片'
            AND chat_mode = 'side'
            AND archive_source_id IS NULL
          GROUP BY project_id
        ) c
      )`
    : sql`'[]'::jsonb`;

  return sql`
    WITH
    scoped AS MATERIALIZED (
      SELECT
        p.id AS project_id,
        (p.owner).user_id AS owner_id,
        p.body,
        p._updated_at,
        p._created_at,
        ${ownerNameSql()} AS owner_name
      FROM project p
      LEFT JOIN account acct ON acct.user_id = (p.owner).user_id
      WHERE ${ownerFilter}
    ),
    base AS MATERIALIZED (
      SELECT
        s.project_id,
        s.owner_id,
        s.owner_name,
        s.body,
        s._updated_at,
        s._created_at,
        COALESCE(NULLIF(s.body->>'chatMode', ''), 'main') AS chat_mode,
        NULLIF(s.body->>'archiveSourceId', '') AS archive_source_id,
        COALESCE(
          ${safeTs(sql`s.body->>'updatedAt'`)},
          ${safeTs(sql`s.body->>'createdAt'`)},
          s._updated_at
        ) AS project_updated_at,
        ${safeTs(sql`s.body->>'createdAt'`)} AS body_created_at
      FROM scoped s
    ),
    ${rawAssetsCte()},
    assets AS MATERIALIZED (
      SELECT DISTINCT ON (url)
        r.*,
        (
          r.chat_mode = 'side'
          AND (r.source = '合成成片' OR r.archive_source_id IS NULL)
        ) AS collectible,
        concat_ws(' ', r.item_terms, r.prompt, r.source, r.owner_name) AS search_text
      FROM raw_assets r
      WHERE COALESCE(r.url, '') <> ''
      ORDER BY r.url, r.project_updated_at DESC, r.project_id DESC, r.item_order ASC
    ),
    filtered_base AS MATERIALIZED (
      SELECT a.*
      FROM assets a
      WHERE ${projectCondition}
        AND ${authorCondition}
        AND ${qCondition}
    ),
    filtered_smart AS MATERIALIZED (
      SELECT a.*
      FROM filtered_base a
      WHERE a.collectible
    ),
    page_rows AS (
      SELECT a.*
      FROM ${pageSource} a
      WHERE ${typeCondition}
        AND ${cursorCondition}
      ORDER BY ${orderBy}
      LIMIT ${limit + 1}
    )
    SELECT
      COALESCE((SELECT jsonb_agg(to_jsonb(p)) FROM page_rows p), '[]'::jsonb) AS items,
      (
        SELECT jsonb_build_object(
          'all', count(*)::int,
          'images', count(*) FILTER (WHERE type = 'image')::int,
          'videos', count(*) FILTER (WHERE type = 'video')::int,
          'references', count(*) FILTER (WHERE type = 'reference')::int
        )
        FROM filtered_base
      ) AS counts,
      (SELECT count(*)::int FROM filtered_smart) AS smart_total,
      (SELECT count(*)::int FROM filtered_smart WHERE source = '合成成片') AS finished_total,
      (
        SELECT count(*)::int
        FROM (
          SELECT DISTINCT project_id
          FROM filtered_smart
          WHERE source <> '合成成片'
            AND chat_mode = 'side'
            AND archive_source_id IS NULL
        ) c
      ) AS conversations,
      ${collectionProjects} AS collection_projects,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', x.project_id))
        FROM (SELECT DISTINCT project_id FROM assets) x
      ), '[]'::jsonb) AS asset_projects,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', x.author_id, 'name', x.author_name))
        FROM (
          SELECT DISTINCT
            COALESCE(owner_id, '__unassigned__') AS author_id,
            COALESCE(owner_name, '未分配归属') AS author_name
          FROM assets
        ) x
      ), '[]'::jsonb) AS facet_authors
  `;
}
