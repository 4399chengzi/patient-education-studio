import type {
  GeoDashboardGroupSummary,
  GeoDashboardGroupTrends,
  GeoDashboardHome,
  GeoDashboardMeta,
  GeoDashboardQuery,
  GeoProduct,
  GeoQuestion,
  GeoQuestionChange,
  GeoQuestionQuery,
} from '../../../../shared/geo';
import {
  isGeoGroupProductsPayload,
  parseGeoDashboardMeta,
  parseGeoGroupCategories,
  parseGeoGroupProducts,
  parseGeoGroupQuestionsPayload,
  parseGeoGroupSummary,
  parseGeoGroupTrends,
  parseGeoHomeDashboard,
  type GeoGroupQuestionsPayload,
} from './geo.openapi';
import {
  extractGeoRows,
  geoRecord,
  geoText,
  normalizeGeoCategories,
  normalizeGeoProduct,
  normalizeGeoQuestion,
  normalizeQuestionChange,
  type GeoDataProvider,
  type GeoProviderConnection,
  type GeoProviderTestResult,
  type GeoQuestionPage,
} from './geo.provider';

const DEFAULT_TIMEOUT_MS = 8000;
const GROUP_QUESTION_CACHE_TTL_MS = 30_000;

interface CachedGroupQuestions {
  expiresAt: number;
  data: GeoGroupQuestionsPayload;
}

type GeoApiStyle = 'unknown' | 'legacy' | 'group';

export class HttpGeoDataProvider implements GeoDataProvider {
  private apiStyle: GeoApiStyle = 'unknown';
  private productsCache: GeoProduct[] | null = null;
  private productGroupCache = new Map<string, string>();
  private groupQuestionsCache = new Map<string, CachedGroupQuestions>();

  constructor(private readonly config: GeoProviderConnection) {}

  private timeoutMs(): number {
    return this.config.timeoutMs || DEFAULT_TIMEOUT_MS;
  }

  private baseUrl(): string {
    return this.config.baseUrl.trim().replace(/\/+$/u, '');
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const key = this.config.apiKey.trim();
    if (!key) return headers;
    if (this.config.authType === 'bearer') {
      headers.Authorization = `Bearer ${key}`;
    } else if (this.config.authType === 'header') {
      const name = this.config.authHeader.trim() || 'X-API-Key';
      const scheme = this.config.authScheme.trim();
      headers[name] = scheme ? `${scheme} ${key}` : key;
    }
    return headers;
  }

  private url(
    path: string,
    query?: Record<string, string | number | boolean | undefined>,
  ): string {
    const base = this.baseUrl();
    if (!base) throw new Error('GEO 服务地址未配置');
    const url = new URL(`${base}${path.startsWith('/') ? path : `/${path}`}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === '') continue;
        url.searchParams.set(key, String(value));
      }
    }
    return url.toString();
  }

  private async request(
    path: string,
    query?: Record<string, string | number | boolean | undefined>,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(this.url(path, query), {
        method: 'GET',
        headers: this.headers(),
        signal: AbortSignal.timeout(this.timeoutMs()),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new Error(`GEO 接口请求超时（${this.timeoutMs()}ms）`);
      }
      throw new Error('无法连接 GEO 服务');
    }
    const raw = await response.text().catch(() => '');
    let payload: unknown = null;
    if (raw) {
      try {
        payload = JSON.parse(raw) as unknown;
      } catch {
        payload = null;
      }
    }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new Error(`GEO 接口认证失败（HTTP ${response.status}）`);
      }
      if (response.status === 404) {
        throw new Error('GEO 接口返回 404');
      }
      const record = geoRecord(payload);
      const detail = geoText(
        record.error ?? record.message ?? record.error_msg,
        160,
      );
      throw new Error(`GEO 接口返回 HTTP ${response.status}${detail ? `：${detail}` : ''}`);
    }
    return payload;
  }

  private async requestAny(
    paths: string[],
    query?: Record<string, string | number | boolean | undefined>,
  ): Promise<unknown> {
    let lastError: unknown;
    for (const path of paths) {
      try {
        return await this.request(path, query);
      } catch (error) {
        lastError = error;
        if (error instanceof Error && error.message.includes('HTTP 404')) continue;
        throw error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('GEO 接口不存在');
  }

  private rememberGroups(products: GeoProduct[]): void {
    for (const product of products) {
      if (product.groupCategory) {
        this.productGroupCache.set(product.productId, product.groupCategory);
      }
    }
  }

  async getProducts(): Promise<GeoProduct[]> {
    if (this.productsCache) return this.productsCache;
    const payload = await this.requestAny(['/products/', '/products']);
    if (isGeoGroupProductsPayload(payload)) {
      this.apiStyle = 'group';
      const products = parseGeoGroupProducts(payload);
      this.rememberGroups(products);
      this.productsCache = products;
      return products;
    }
    this.apiStyle = 'legacy';
    const rows = extractGeoRows(payload, ['items', 'products', 'list', 'data', 'catalog']);
    const out: GeoProduct[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const product = normalizeGeoProduct(row);
      if (!product || seen.has(product.productId)) continue;
      seen.add(product.productId);
      out.push(product);
    }
    this.productsCache = out;
    return out;
  }

  async getProductById(productId: string): Promise<GeoProduct | null> {
    if (this.apiStyle === 'unknown') {
      await this.getProducts();
    }
    if (this.apiStyle === 'group') {
      const items = await this.getProducts();
      return items.find((item: GeoProduct) => item.productId === productId) || null;
    }
    try {
      const payload = await this.request(`/products/${encodeURIComponent(productId)}`);
      if (isGeoGroupProductsPayload(payload)) {
        const items = await this.getProducts();
        return items.find((item: GeoProduct) => item.productId === productId) || null;
      }
      const record = geoRecord(payload);
      const candidate = record.product ?? record.item ?? record.data ?? payload;
      return normalizeGeoProduct(candidate);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('HTTP 404')) throw error;
      const items = await this.getProducts();
      return items.find((item: GeoProduct) => item.productId === productId) || null;
    }
  }

  private async loadGroupQuestions(category: string): Promise<GeoGroupQuestionsPayload> {
    const cached = this.groupQuestionsCache.get(category);
    if (cached && cached.expiresAt > Date.now()) return cached.data;
    const payload = await this.request('/questions/', { category });
    const data = parseGeoGroupQuestionsPayload(payload, category);
    this.groupQuestionsCache.set(category, {
      expiresAt: Date.now() + GROUP_QUESTION_CACHE_TTL_MS,
      data,
    });
    return data;
  }

  private async getGroupQuestionsByProduct(
    productId: string,
    query?: GeoQuestionQuery,
  ): Promise<GeoQuestionPage> {
    const page = Math.max(1, Math.floor(query?.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(query?.pageSize ?? 20)));
    if (!this.productGroupCache.has(productId)) {
      await this.getProducts();
    }
    const category = this.productGroupCache.get(productId) || '';
    if (!category) {
      return { items: [], page, pageSize, total: 0 };
    }
    const payload = await this.loadGroupQuestions(category);
    const bucket = payload.products.find(
      (item: { productId: string }) => item.productId === productId,
    );
    const keyword = query?.keyword?.trim().toLowerCase() || '';
    const categoryFilter = query?.category?.trim() || '';
    const filtered = (bucket?.items || []).filter((item: GeoQuestion) => {
      if (typeof query?.enabled === 'boolean' && item.enabled !== query.enabled) return false;
      if (categoryFilter && item.category !== categoryFilter) return false;
      if (
        keyword &&
        !`${item.questionText} ${item.category} ${item.diseaseArea} ${item.productName}`
          .toLowerCase()
          .includes(keyword)
      ) {
        return false;
      }
      return true;
    });
    return {
      items: filtered.slice((page - 1) * pageSize, page * pageSize),
      page,
      pageSize,
      total: filtered.length,
    };
  }

  async getQuestionsByProduct(
    productId: string,
    query?: GeoQuestionQuery,
  ): Promise<GeoQuestionPage> {
    if (this.apiStyle === 'unknown') {
      await this.getProducts();
    }
    if (this.apiStyle === 'group') {
      return this.getGroupQuestionsByProduct(productId, query);
    }
    const page = Math.max(1, Math.floor(query?.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(query?.pageSize ?? 20)));
    const payload = await this.request(`/products/${encodeURIComponent(productId)}/questions`, {
      keyword: query?.keyword?.trim().slice(0, 100),
      category: query?.category?.trim().slice(0, 80),
      page,
      pageSize,
      enabled: query?.enabled,
    });
    const rows = extractGeoRows(payload, ['items', 'questions', 'list', 'data']);
    const items = rows
      .map((row: unknown) => normalizeGeoQuestion(row, productId))
      .filter((item: GeoQuestion | null): item is GeoQuestion => Boolean(item));
    const record = geoRecord(payload);
    const rawTotal = Number(record.total ?? record.totalCount ?? record.total_count);
    return {
      items,
      page,
      pageSize,
      total:
        Number.isFinite(rawTotal) && rawTotal >= 0 ? Math.floor(rawTotal) : items.length,
    };
  }

  async getQuestionCategories(): Promise<string[]> {
    const payload = await this.requestAny(['/dashboard/meta/', '/question-categories']);
    if (Array.isArray(geoRecord(payload).groups)) {
      this.apiStyle = 'group';
      return parseGeoGroupCategories(payload);
    }
    return normalizeGeoCategories(payload);
  }

  async getQuestionById(questionId: string): Promise<GeoQuestion | null> {
    if (this.apiStyle === 'unknown') {
      await this.getProducts();
    }
    if (this.apiStyle === 'group') {
      const products = await this.getProducts();
      const categories = [
        ...new Set(
          products
            .map((product: GeoProduct) => product.groupCategory || '')
            .filter(Boolean),
        ),
      ];
      for (const category of categories) {
        const data = await this.loadGroupQuestions(category);
        for (const product of data.products) {
          const found = product.items.find(
            (item: GeoQuestion) => item.questionId === questionId,
          );
          if (found) return found;
        }
      }
      return null;
    }
    try {
      const payload = await this.request(`/questions/${encodeURIComponent(questionId)}`);
      const record = geoRecord(payload);
      return normalizeGeoQuestion(record.item ?? record.question ?? record.data ?? payload);
    } catch (error) {
      if (error instanceof Error && error.message.includes('HTTP 404')) return null;
      throw error;
    }
  }

  async getQuestionChanges(since?: string): Promise<GeoQuestionChange[]> {
    if (this.apiStyle === 'unknown') {
      await this.getProducts();
    }
    if (this.apiStyle === 'group') return [];
    try {
      const payload = await this.request('/questions/changes', {
        since: since?.trim().slice(0, 60),
      });
      const rows = extractGeoRows(payload, ['items', 'changes', 'questions', 'list', 'data']);
      return rows
        .map((row: unknown) => normalizeQuestionChange(row))
        .filter((item: GeoQuestionChange | null): item is GeoQuestionChange => Boolean(item));
    } catch (error) {
      if (error instanceof Error && error.message.includes('HTTP 404')) return [];
      throw error;
    }
  }

  async getDashboardMeta(): Promise<GeoDashboardMeta> {
    const payload = await this.request('/dashboard/meta/');
    const meta = parseGeoDashboardMeta(payload);
    if (!meta.groups.length && !meta.platforms.length) {
      throw new Error('GEO 看板接口返回结构无法识别');
    }
    this.apiStyle = 'group';
    return meta;
  }

  async getHomeDashboard(query?: GeoDashboardQuery): Promise<GeoDashboardHome> {
    const payload = await this.request('/dashboard/home/', {
      start: query?.start?.trim().slice(0, 40),
      end: query?.end?.trim().slice(0, 40),
      platform: query?.platform?.trim().slice(0, 80),
    });
    return parseGeoHomeDashboard(payload);
  }

  async getGroupSummary(
    category: string,
    query?: GeoDashboardQuery,
  ): Promise<GeoDashboardGroupSummary> {
    const payload = await this.request('/dashboard/group/summary/', {
      category: category.trim().slice(0, 80),
      productId: query?.productId?.trim().slice(0, 120),
      start: query?.start?.trim().slice(0, 40),
      end: query?.end?.trim().slice(0, 40),
      platform: query?.platform?.trim().slice(0, 80),
    });
    return parseGeoGroupSummary(payload, category);
  }

  async getGroupTrends(
    category: string,
    query?: GeoDashboardQuery,
  ): Promise<GeoDashboardGroupTrends> {
    const payload = await this.request('/dashboard/group/trends/', {
      category: category.trim().slice(0, 80),
      start: query?.start?.trim().slice(0, 40),
      end: query?.end?.trim().slice(0, 40),
      platform: query?.platform?.trim().slice(0, 80),
    });
    return parseGeoGroupTrends(payload, category);
  }

  async testConnection(): Promise<GeoProviderTestResult> {
    const started = Date.now();
    try {
      const items = await this.getProducts();
      let message = `连接成功，读取到 ${items.length} 个 GEO 产品`;
      if (this.apiStyle === 'group') {
        const groups = new Set(
          items
            .map((item: GeoProduct) => item.groupCategory || '')
            .filter(Boolean),
        ).size;
        message = `连接成功，读取到 ${groups} 个业务组、${items.length} 个 GEO 产品`;
      }
      return {
        ok: true,
        message,
        latencyMs: Date.now() - started,
      };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'GEO 连接测试失败',
        latencyMs: Date.now() - started,
      };
    }
  }
}
