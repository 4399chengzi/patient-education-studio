import {
  type GeoAuthType,
  type GeoConnectionMode,
  type GeoDashboardGroupSummary,
  type GeoDashboardGroupTrends,
  type GeoDashboardHome,
  type GeoDashboardMeta,
  type GeoDashboardQuery,
  type GeoProduct,
  type GeoQuestion,
  type GeoQuestionChange,
  type GeoQuestionQuery,
} from '../../../../shared/geo';

export interface GeoProviderConnection {
  connectionMode: GeoConnectionMode;
  baseUrl: string;
  authType: GeoAuthType;
  authHeader: string;
  authScheme: string;
  apiKey: string;
  databaseUrl: string;
  databaseSchema: string;
  timeoutMs?: number;
}

export interface GeoQuestionPage {
  items: GeoQuestion[];
  total?: number;
  page?: number;
  pageSize?: number;
}

export interface GeoProviderTestResult {
  ok: boolean;
  message: string;
  latencyMs?: number;
}

export interface GeoDataProvider {
  getProducts(): Promise<GeoProduct[]>;
  getProductById(productId: string): Promise<GeoProduct | null>;
  getQuestionsByProduct(
    productId: string,
    query?: GeoQuestionQuery,
  ): Promise<GeoQuestionPage>;
  getQuestionCategories(): Promise<string[]>;
  getQuestionById(questionId: string): Promise<GeoQuestion | null>;
  getQuestionChanges(since?: string): Promise<GeoQuestionChange[]>;
  testConnection(): Promise<GeoProviderTestResult>;
  getDashboardMeta?(): Promise<GeoDashboardMeta>;
  getHomeDashboard?(query?: GeoDashboardQuery): Promise<GeoDashboardHome>;
  getGroupSummary?(
    category: string,
    query?: GeoDashboardQuery,
  ): Promise<GeoDashboardGroupSummary>;
  getGroupTrends?(
    category: string,
    query?: GeoDashboardQuery,
  ): Promise<GeoDashboardGroupTrends>;
}

export const geoText = (value: unknown, limit: number): string =>
  String(value ?? '').trim().slice(0, limit);

export function geoRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function geoBool(value: unknown, fallback = true): boolean {
  if (value === false || value === 0) return false;
  if (value === true || value === 1) return true;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'false' || lower === '0' || lower === 'no') return false;
    if (lower === 'true' || lower === '1' || lower === 'yes') return true;
  }
  return fallback;
}

export function extractGeoRows(payload: unknown, keys: string[]): unknown[] {
  if (Array.isArray(payload)) return payload;
  const record = geoRecord(payload);
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const nested = geoRecord(value);
      for (const inner of keys) {
        if (Array.isArray(nested[inner])) return nested[inner] as unknown[];
      }
    }
  }
  return [];
}

const pick = (row: Record<string, unknown>, keys: string[]): unknown => {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && row[key] !== '') return row[key];
  }
  return undefined;
};

export function normalizeGeoProduct(raw: unknown): GeoProduct | null {
  const row = geoRecord(raw);
  const productId = geoText(
    pick(row, ['productId', 'product_id', 'id', 'productCode', 'product_code', 'code']),
    120,
  );
  if (!productId) return null;
  const productName =
    geoText(pick(row, ['productName', 'product_name', 'name', 'title', 'label']), 160) ||
    productId;
  const diseaseArea = geoText(
    pick(row, [
      'diseaseArea',
      'disease_area',
      'indication',
      'therapeuticArea',
      'therapeutic_area',
      'disease',
      'area',
    ]),
    120,
  );
  const updatedAt = geoText(
    pick(row, ['updatedAt', 'updated_at', 'updateTime', 'update_time', 'modifiedAt', 'modified_at']),
    60,
  );
  return {
    productId,
    productName,
    diseaseArea,
    enabled: geoBool(pick(row, ['enabled', 'isEnabled', 'is_enabled', 'active']), true),
    updatedAt,
  };
}

export function normalizeGeoQuestion(
  raw: unknown,
  fallbackProductId = '',
): GeoQuestion | null {
  const row = geoRecord(raw);
  const questionId = geoText(
    pick(row, ['questionId', 'question_id', 'id', 'qid', 'code']),
    120,
  );
  if (!questionId) return null;
  const questionText = geoText(
    pick(row, ['questionText', 'question_text', 'question', 'text', 'title', 'content']),
    300,
  );
  if (!questionText) return null;
  const productId =
    geoText(pick(row, ['productId', 'product_id', 'productCode', 'product_code']), 120) ||
    geoText(fallbackProductId, 120);
  const productName = geoText(pick(row, ['productName', 'product_name', 'product']), 160);
  const category =
    geoText(pick(row, ['category', 'categoryName', 'category_name', 'topic', 'tag']), 80) ||
    '其他';
  const diseaseArea = geoText(pick(row, ['diseaseArea', 'disease_area', 'disease']), 120);
  const source = geoText(pick(row, ['source', 'dataSource', 'data_source']), 60) || 'GEO';
  const updatedAt = geoText(
    pick(row, ['updatedAt', 'updated_at', 'updateTime', 'update_time', 'modifiedAt', 'modified_at']),
    60,
  );
  const countValue = Number(pick(row, ['count', 'frequency', 'mentions', 'heat', 'viewCount']));
  const trend = geoText(pick(row, ['trend', 'change']), 80);
  // 安全边界：GEO 平台中的 AI 回答不进入问题数据结构，也不作为医学事实依据。
  return {
    questionId,
    productId,
    productName,
    questionText,
    category,
    diseaseArea,
    source,
    enabled: geoBool(pick(row, ['enabled', 'isEnabled', 'is_enabled', 'active']), true),
    updatedAt,
    ...(Number.isFinite(countValue) && countValue > 0
      ? { count: Math.floor(countValue) }
      : {}),
    ...(trend ? { trend } : {}),
  };
}

export function normalizeQuestionChange(raw: unknown): GeoQuestionChange | null {
  const row = geoRecord(raw);
  const nested = row.question ? normalizeGeoQuestion(row.question) : null;
  const question = nested || normalizeGeoQuestion(row);
  const questionId =
    question?.questionId ||
    geoText(pick(row, ['questionId', 'question_id', 'id']), 120);
  if (!questionId) return null;
  const action = geoText(pick(row, ['changeType', 'change_type', 'action', 'type']), 40).toLowerCase();
  const changeType: 'upsert' | 'removed' =
    action.includes('delete') || action.includes('remove') ? 'removed' : 'upsert';
  const productId =
    question?.productId ||
    geoText(pick(row, ['productId', 'product_id']), 120);
  const updatedAt =
    question?.updatedAt ||
    geoText(pick(row, ['updatedAt', 'updated_at', 'updateTime', 'update_time']), 60);
  return {
    questionId,
    productId,
    changeType,
    ...(question ? { question } : {}),
    ...(question?.questionText ||
    geoText(pick(row, ['questionText', 'question_text', 'question', 'text']), 300)
      ? {
          questionText:
            question?.questionText ||
            geoText(pick(row, ['questionText', 'question_text', 'question', 'text']), 300),
        }
      : {}),
    ...(question?.category ||
    geoText(pick(row, ['category', 'categoryName', 'category_name']), 80)
      ? {
          category:
            question?.category ||
            geoText(pick(row, ['category', 'categoryName', 'category_name']), 80),
        }
      : {}),
    ...(question?.enabled !== undefined ? { enabled: question.enabled } : {}),
    updatedAt,
  };
}

export function normalizeGeoCategories(payload: unknown): string[] {
  const rows = extractGeoRows(payload, ['items', 'categories', 'list', 'data']);
  const names = rows
    .map((item: unknown) => {
      if (typeof item === 'string') return geoText(item, 80);
      const row = geoRecord(item);
      return geoText(
        pick(row, ['category', 'name', 'label', 'title', 'categoryName', 'category_name']),
        80,
      );
    })
    .filter(Boolean);
  return [...new Set(names)].slice(0, 100);
}
