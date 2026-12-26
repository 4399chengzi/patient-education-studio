export const GEO_CONNECTION_MODES = ['api', 'database'] as const;
export type GeoConnectionMode = (typeof GEO_CONNECTION_MODES)[number];
export const GEO_CONNECTION_MODE_LABELS: Record<GeoConnectionMode, string> = {
  api: 'GEO 只读业务 API',
  database: 'GEO 只读数据库视图',
};
export const isGeoConnectionMode = (value: unknown): value is GeoConnectionMode =>
  typeof value === 'string' && (GEO_CONNECTION_MODES as readonly string[]).includes(value);

export const GEO_AUTH_TYPES = ['none', 'bearer', 'header'] as const;
export type GeoAuthType = (typeof GEO_AUTH_TYPES)[number];
export const GEO_AUTH_TYPE_LABELS: Record<GeoAuthType, string> = {
  none: '无认证',
  bearer: 'Bearer Token',
  header: '自定义 Header',
};
export const isGeoAuthType = (value: unknown): value is GeoAuthType =>
  typeof value === 'string' && (GEO_AUTH_TYPES as readonly string[]).includes(value);

export const GEO_SYNC_MODES = ['realtime', 'manual'] as const;
export type GeoSyncMode = (typeof GEO_SYNC_MODES)[number];
export const GEO_SYNC_MODE_LABELS: Record<GeoSyncMode, string> = {
  realtime: '实时查询（优先使用有效缓存）',
  manual: '手动同步（仅使用已同步缓存）',
};
export const isGeoSyncMode = (value: unknown): value is GeoSyncMode =>
  typeof value === 'string' && (GEO_SYNC_MODES as readonly string[]).includes(value);

export const GEO_CONNECTION_STATES = [
  'unconfigured',
  'connected',
  'syncing',
  'error',
  'expired',
] as const;
export type GeoConnectionState = (typeof GEO_CONNECTION_STATES)[number];
export const GEO_CONNECTION_STATE_LABELS: Record<GeoConnectionState, string> = {
  unconfigured: '未配置',
  connected: '连接正常',
  syncing: '同步中',
  error: '连接异常',
  expired: '数据已过期',
};

export const GEO_QUESTION_CATEGORY_OPTIONS = [
  '疾病认知',
  '症状识别',
  '病因分析',
  '检查诊断',
  '治疗决策',
  '用药问题',
  '安全性问题',
  '生活管理',
  '患者误区',
  '其他',
] as const;

export const GEO_DEFAULT_CACHE_TTL_SECONDS = 600;
export const GEO_CACHE_TTL_MIN_SECONDS = 30;
export const GEO_CACHE_TTL_MAX_SECONDS = 86400;

export interface GeoProduct {
  productId: string;
  productName: string;
  diseaseArea: string;
  enabled: boolean;
  updatedAt: string;
  groupCategory?: string;
  brandName?: string;
  commonName?: string;
  productCategory?: string;
  indication?: string;
  dosage?: string;
  manufacturer?: string;
  features?: string;
  sources?: string;
  activeName?: string;
  dataStart?: string;
  dataEnd?: string;
}

export interface GeoQuestion {
  questionId: string;
  productId: string;
  productName: string;
  questionText: string;
  category: string;
  diseaseArea: string;
  source: string;
  enabled: boolean;
  updatedAt: string;
  count?: number;
  trend?: string;
  covered?: boolean;
  validCount?: number;
}

export interface GeoQuestionQuery {
  keyword?: string;
  category?: string;
  page?: number;
  pageSize?: number;
  enabled?: boolean;
}

export interface GeoQuestionChange {
  questionId: string;
  productId: string;
  changeType: 'upsert' | 'removed';
  questionText?: string;
  category?: string;
  updatedAt: string;
  enabled?: boolean;
  question?: GeoQuestion;
}

export interface GeoConnectionStatus {
  state: GeoConnectionState;
  label: string;
  connected: boolean;
  configured: boolean;
  provider: string;
  message: string;
  updatedAt?: string;
  lastCheckedAt?: string;
  lastError?: string;
  stale?: boolean;
  cacheTtlSeconds: number;
}

export interface GeoCredentialStatus {
  configured: boolean;
  masked: string;
  envVar: string;
  source: 'env' | 'none';
}

export interface GeoProductMapping {
  localProductId: string;
  localProductName: string;
  geoProductId: string;
  geoProductName: string;
}

export interface GeoAdminConfig {
  connectionMode: GeoConnectionMode;
  baseUrl: string;
  authType: GeoAuthType;
  authHeader: string;
  authScheme: string;
  syncMode: GeoSyncMode;
  cacheTtlSeconds: number;
  productMappings: GeoProductMapping[];
}

export interface GeoAdminConfigView extends GeoAdminConfig {
  credential: GeoCredentialStatus;
  databaseCredential: GeoCredentialStatus;
  status: GeoConnectionStatus;
  lastSyncedAt?: string;
  lastTestAt?: string;
  lastSyncError?: string;
  cache: {
    products: number;
    categories: number;
    questions: number;
    updatedAt?: string;
    stale?: boolean;
  };
  env: {
    baseUrl: string;
    apiKey: string;
    databaseUrl: string;
    cacheTtlSeconds: string;
  };
  updatedAt?: string;
  updatedBy?: string;
}

export interface GeoAdminConfigUpdate {
  connectionMode?: GeoConnectionMode;
  baseUrl?: string;
  authType?: GeoAuthType;
  authHeader?: string;
  authScheme?: string;
  syncMode?: GeoSyncMode;
  cacheTtlSeconds?: number;
  productMappings?: GeoProductMapping[];
}

export interface GeoTestResult {
  ok: boolean;
  state: GeoConnectionState;
  label: string;
  message: string;
  latencyMs?: number;
  checkedAt: string;
}

export interface GeoAdminSyncResult {
  ok: boolean;
  state: GeoConnectionState;
  label: string;
  message: string;
  syncedAt?: string;
  products: number;
  categories: number;
  questions: number;
  failures: string[];
}

export interface GeoProductListResult {
  status: GeoConnectionStatus;
  connected: boolean;
  message: string;
  updatedAt?: string;
  stale?: boolean;
  items: GeoProduct[];
}

export interface GeoQuestionListResult {
  status: GeoConnectionStatus;
  connected: boolean;
  message: string;
  updatedAt?: string;
  stale?: boolean;
  page: number;
  pageSize: number;
  total: number;
  items: GeoQuestion[];
}

export interface GeoCategoryListResult {
  status: GeoConnectionStatus;
  connected: boolean;
  message: string;
  updatedAt?: string;
  stale?: boolean;
  items: string[];
}

export interface GeoQuestionDetailResult {
  status: GeoConnectionStatus;
  connected: boolean;
  message: string;
  updatedAt?: string;
  stale?: boolean;
  item: GeoQuestion | null;
}

export interface GeoQuestionChangesResult {
  status: GeoConnectionStatus;
  connected: boolean;
  message: string;
  updatedAt?: string;
  stale?: boolean;
  items: GeoQuestionChange[];
}

export interface GeoDashboardWindow {
  start: string;
  end: string;
}

export interface GeoDashboardGroupProduct {
  productId: string;
  productName: string;
}

export interface GeoDashboardGroup {
  category: string;
  products: GeoDashboardGroupProduct[];
}

export interface GeoDashboardMeta {
  window: GeoDashboardWindow;
  platforms: string[];
  groups: GeoDashboardGroup[];
}

export interface GeoDashboardTrendPoint {
  date: string;
  mentionCount: number;
  validCount: number;
  mentionRate: number;
}

export interface GeoDashboardHomeProduct {
  productId: string;
  productName: string;
  category: string;
  hasSample: boolean;
  mentionCount: number;
  validCount: number;
  recommendedCount: number;
  mentionRate: number;
  recommendRate: number;
  trend: GeoDashboardTrendPoint[];
}

export interface GeoDashboardHome {
  window: GeoDashboardWindow;
  platforms: string[];
  products: GeoDashboardHomeProduct[];
}

export interface GeoDashboardPlatformMetric {
  platform: string;
  sampled: boolean;
  mentioned: boolean;
  mentionCount: number;
  validCount: number;
  mentionRate: number;
}

export interface GeoDashboardProductMetrics {
  productId: string;
  productName: string;
  mentionCount: number;
  validCount: number;
  mentionRate: number;
  coveredCount: number;
  totalCount: number;
  coverageRate: number;
  recommendedCount: number;
  recommendedValidCount: number;
  recommendRate: number;
  avgRank: number | null;
  top3Rate: number | null;
  firstRankRate: number | null;
  winRate: number | null;
  attitudePositive: number;
  attitudeNeutral: number;
  attitudeNegative: number;
  attitudeMixed: number;
  attitudeEvaluable: number;
  attitudeReviewCount: number;
  negativeRate: number | null;
  shareCount: number;
  shareRate: number | null;
  platforms: GeoDashboardPlatformMetric[];
}

export interface GeoDashboardOpportunity {
  promptId: string;
  promptText: string;
  platforms: string[];
  validAnswerCount: number;
  competitorNames: string[];
  lastDate: string;
}

export interface GeoDashboardGroupSummary {
  category: string;
  window: GeoDashboardWindow;
  platforms: string[];
  metrics: GeoDashboardProductMetrics[];
  opportunities: GeoDashboardOpportunity[];
}

export interface GeoDashboardTrendSeries {
  productId: string;
  productName: string;
  points: GeoDashboardTrendPoint[];
}

export interface GeoDashboardGroupTrends {
  category: string;
  window: GeoDashboardWindow;
  series: GeoDashboardTrendSeries[];
}

export interface GeoDashboardQuery {
  category?: string;
  productId?: string;
  start?: string;
  end?: string;
  platform?: string;
}

export interface GeoDashboardOverview {
  status: GeoConnectionStatus;
  connected: boolean;
  configured: boolean;
  message: string;
  window?: GeoDashboardWindow;
  platforms: string[];
  groups: GeoDashboardGroup[];
  home?: GeoDashboardHome;
  selectedCategory?: string;
  summary?: GeoDashboardGroupSummary;
  trends?: GeoDashboardGroupTrends;
}

export type { PatientInsightResult as GeoQuestionRecommendationResult } from './patient-insight';

export interface GeoQuestionReconfirm {
  removed: Array<{
    id: string;
    text: string;
    geoQuestionId?: string;
    productId?: string;
    source: 'geo' | 'manual' | 'ai' | 'system';
  }>;
  message: string;
}
