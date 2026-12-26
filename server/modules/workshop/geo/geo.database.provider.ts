import postgres from 'postgres';
import type {
  GeoProduct,
  GeoQuestion,
  GeoQuestionChange,
  GeoQuestionQuery,
} from '../../../../shared/geo';
import {
  geoBool,
  geoText,
  normalizeGeoProduct,
  normalizeGeoQuestion,
  type GeoDataProvider,
  type GeoProviderConnection,
  type GeoProviderTestResult,
  type GeoQuestionPage,
} from './geo.provider';

const DEFAULT_TIMEOUT_MS = 8000;
const SCHEMA_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/**
 * GEO 只读数据库视图适配器。
 * 约束：连接账号只有只读视图权限；每次查询都在 `BEGIN READ ONLY` 事务内执行，
 * 不向 GEO 数据库写入、修改或删除任何业务数据。
 * 约定只读视图：
 * - geo_products(product_id, product_name, disease_area, enabled, updated_at)
 * - geo_questions(question_id, product_id, product_name, question_text,
 *   category, disease_area, source, enabled, updated_at)
 */
export class DatabaseGeoDataProvider implements GeoDataProvider {
  constructor(private readonly config: GeoProviderConnection) {}

  private timeoutMs(): number {
    return this.config.timeoutMs || DEFAULT_TIMEOUT_MS;
  }

  private async withReadOnly<T>(
    fn: (tx: postgres.TransactionSql) => Promise<T>,
  ): Promise<T> {
    const dsn = this.config.databaseUrl.trim();
    if (!dsn) throw new Error('GEO 只读数据库连接尚未配置');
    const schema = this.config.databaseSchema.trim();
    if (schema && !SCHEMA_PATTERN.test(schema)) {
      throw new Error('GEO 数据库 schema 名称无效');
    }
    const sql = postgres(dsn, {
      max: 1,
      connect_timeout: Math.max(1, Math.ceil(this.timeoutMs() / 1000)),
      idle_timeout: 5,
    });
    try {
      const result = await sql.begin('read only', async (tx) => {
        if (schema) {
          await tx.unsafe(`set local search_path to "${schema}", public`);
        }
        return fn(tx);
      });
      return result as T;
    } finally {
      await sql.end({ timeout: 1 }).catch(() => undefined);
    }
  }

  private mapProduct(row: Record<string, unknown>): GeoProduct | null {
    return normalizeGeoProduct({
      productId: row.product_id ?? row.productId,
      productName: row.product_name ?? row.productName,
      diseaseArea: row.disease_area ?? row.diseaseArea,
      enabled: row.enabled,
      updatedAt:
        row.updated_at instanceof Date
          ? row.updated_at.toISOString()
          : row.updated_at ?? row.updatedAt,
    });
  }

  private mapQuestion(row: Record<string, unknown>, fallbackProductId = ''): GeoQuestion | null {
    return normalizeGeoQuestion(
      {
        questionId: row.question_id ?? row.questionId,
        productId: row.product_id ?? row.productId ?? fallbackProductId,
        productName: row.product_name ?? row.productName,
        questionText: row.question_text ?? row.questionText,
        category: row.category,
        diseaseArea: row.disease_area ?? row.diseaseArea,
        source: row.source ?? 'GEO',
        enabled: row.enabled,
        updatedAt:
          row.updated_at instanceof Date
            ? row.updated_at.toISOString()
            : row.updated_at ?? row.updatedAt,
      },
      fallbackProductId,
    );
  }

  async getProducts(): Promise<GeoProduct[]> {
    return this.withReadOnly(async (tx) => {
      const rows = await tx`
        select product_id, product_name, disease_area, enabled, updated_at
        from geo_products
        order by product_name asc, product_id asc
        limit 500
      `;
      return rows
        .map((row: Record<string, unknown>) => this.mapProduct(row))
        .filter((item: GeoProduct | null): item is GeoProduct => Boolean(item));
    });
  }

  async getProductById(productId: string): Promise<GeoProduct | null> {
    return this.withReadOnly(async (tx) => {
      const rows = await tx`
        select product_id, product_name, disease_area, enabled, updated_at
        from geo_products
        where product_id = ${productId}
        limit 1
      `;
      return rows.length ? this.mapProduct(rows[0] as Record<string, unknown>) : null;
    });
  }

  async getQuestionsByProduct(
    productId: string,
    query?: GeoQuestionQuery,
  ): Promise<GeoQuestionPage> {
    const page = Math.max(1, Math.floor(query?.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(query?.pageSize ?? 20)));
    const keyword = query?.keyword?.trim().slice(0, 100) || '';
    const category = query?.category?.trim().slice(0, 80) || '';
    const enabled = query?.enabled;
    return this.withReadOnly(async (tx) => {
      const productFilter = tx`product_id = ${productId}`;
      const enabledFilter =
        typeof enabled === 'boolean' ? tx` and enabled = ${enabled}` : tx``;
      const categoryFilter = category ? tx` and category = ${category}` : tx``;
      const keywordFilter = keyword
        ? tx` and (question_text ilike ${`%${keyword}%`} or category ilike ${`%${keyword}%`})`
        : tx``;
      const countRows = await tx`
        select count(*)::int as total
        from geo_questions
        where ${productFilter}${enabledFilter}${categoryFilter}${keywordFilter}
      `;
      const rows = await tx`
        select question_id, product_id, product_name, question_text, category,
               disease_area, source, enabled, updated_at
        from geo_questions
        where ${productFilter}${enabledFilter}${categoryFilter}${keywordFilter}
        order by updated_at desc nulls last, question_id asc
        limit ${pageSize} offset ${(page - 1) * pageSize}
      `;
      const items = rows
        .map((row: Record<string, unknown>) => this.mapQuestion(row, productId))
        .filter((item: GeoQuestion | null): item is GeoQuestion => Boolean(item));
      const total = Number((countRows[0] as Record<string, unknown> | undefined)?.total);
      return {
        items,
        total: Number.isFinite(total) ? total : items.length,
        page,
        pageSize,
      };
    });
  }

  async getQuestionCategories(): Promise<string[]> {
    return this.withReadOnly(async (tx) => {
      const rows = await tx`
        select distinct category
        from geo_questions
        where category is not null and category <> ''
        order by category asc
        limit 100
      `;
      return rows
        .map((row: Record<string, unknown>) => geoText(row.category, 80))
        .filter(Boolean);
    });
  }

  async getQuestionById(questionId: string): Promise<GeoQuestion | null> {
    return this.withReadOnly(async (tx) => {
      const rows = await tx`
        select question_id, product_id, product_name, question_text, category,
               disease_area, source, enabled, updated_at
        from geo_questions
        where question_id = ${questionId}
        limit 1
      `;
      return rows.length ? this.mapQuestion(rows[0] as Record<string, unknown>) : null;
    });
  }

  async getQuestionChanges(since?: string): Promise<GeoQuestionChange[]> {
    const sinceDate = since ? new Date(since) : null;
    const validSince = sinceDate && !Number.isNaN(sinceDate.getTime()) ? sinceDate : null;
    return this.withReadOnly(async (tx) => {
      const rows = validSince
        ? await tx`
            select question_id, product_id, product_name, question_text, category,
                   disease_area, source, enabled, updated_at
            from geo_questions
            where updated_at > ${validSince}
            order by updated_at asc
            limit 500
          `
        : await tx`
            select question_id, product_id, product_name, question_text, category,
                   disease_area, source, enabled, updated_at
            from geo_questions
            order by updated_at asc
            limit 500
          `;
      return rows
        .map((row: Record<string, unknown>) => {
          const question = this.mapQuestion(row);
          if (!question) return null;
          return {
            questionId: question.questionId,
            productId: question.productId,
            changeType: 'upsert' as const,
            question,
            questionText: question.questionText,
            category: question.category,
            enabled: question.enabled,
            updatedAt: question.updatedAt,
          };
        })
        .filter((item: GeoQuestionChange | null): item is GeoQuestionChange => Boolean(item));
    });
  }

  async testConnection(): Promise<GeoProviderTestResult> {
    const started = Date.now();
    try {
      await this.withReadOnly(async (tx) => {
        await tx`select 1 as ok`;
      });
      const products = await this.getProducts();
      return {
        ok: true,
        message: `只读数据库连接成功，读取到 ${products.length} 个 GEO 产品`,
        latencyMs: Date.now() - started,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'GEO 数据库连接测试失败';
      return {
        ok: false,
        message: message.slice(0, 300),
        latencyMs: Date.now() - started,
      };
    }
  }
}
