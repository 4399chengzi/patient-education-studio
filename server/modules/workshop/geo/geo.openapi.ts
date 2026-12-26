import type {
  GeoDashboardGroup,
  GeoDashboardGroupSummary,
  GeoDashboardGroupTrends,
  GeoDashboardHome,
  GeoDashboardHomeProduct,
  GeoDashboardMeta,
  GeoDashboardOpportunity,
  GeoDashboardPlatformMetric,
  GeoDashboardProductMetrics,
  GeoDashboardTrendPoint,
  GeoDashboardTrendSeries,
  GeoDashboardWindow,
  GeoProduct,
  GeoQuestion,
} from '../../../../shared/geo';

export interface GeoGroupQuestionProduct {
  productId: string;
  productName: string;
  coveredCount: number;
  totalCount: number;
  coverageRate: number;
  items: GeoQuestion[];
}

export interface GeoGroupQuestionsPayload {
  category: string;
  window: GeoDashboardWindow;
  products: GeoGroupQuestionProduct[];
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const arrayOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const text = (value: unknown, limit: number): string =>
  String(value ?? '').trim().slice(0, limit);

const num = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const optionalNum = (value: unknown): number | null => {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const rate = (numerator: number, denominator: number): number | null =>
  denominator > 0 ? numerator / denominator : null;

const parseWindow = (raw: unknown): GeoDashboardWindow => {
  const row = record(raw);
  return { start: text(row.start, 40), end: text(row.end, 40) };
};

const parseTrend = (raw: unknown): GeoDashboardTrendPoint[] =>
  arrayOf(raw)
    .map((item: unknown): GeoDashboardTrendPoint | null => {
      const row = record(item);
      const date = text(row.date, 40);
      if (!date) return null;
      const mentionCount = num(row.mentionCount);
      const validCount = num(row.validCount);
      return {
        date,
        mentionCount,
        validCount,
        mentionRate: rate(mentionCount, validCount) ?? 0,
      };
    })
    .filter((item: GeoDashboardTrendPoint | null): item is GeoDashboardTrendPoint => Boolean(item));

export function isGeoGroupProductsPayload(payload: unknown): boolean {
  return Array.isArray(record(payload).groups);
}

export function parseGeoGroupProducts(payload: unknown): GeoProduct[] {
  const root = record(payload);
  const window = parseWindow(root.window);
  const out: GeoProduct[] = [];
  for (const groupRaw of arrayOf(root.groups)) {
    const group = record(groupRaw);
    const category = text(group.category, 80);
    const profile = record(group.profile);
    const brandName = text(profile.brandName, 160);
    const commonName = text(profile.commonName, 160);
    const productCategory = text(profile.productCategory, 120);
    const indication = text(profile.indication, 600);
    const dosage = text(profile.dosage, 800);
    const manufacturer = text(profile.manufacturer, 200);
    const features = text(profile.features, 1200);
    const sources = text(profile.sources, 600);
    for (const productRaw of arrayOf(group.products)) {
      const row = record(productRaw);
      const productId = text(row.productId ?? row.id, 120);
      if (!productId) continue;
      const productName = text(row.productName ?? row.name, 160) || productId;
      const dataStart = text(row.dataStart, 40) || window.start;
      const dataEnd = text(row.dataEnd, 40) || window.end;
      const diseaseArea = productCategory || text(profile.indication, 120);
      out.push({
        productId,
        productName,
        diseaseArea,
        enabled: true,
        updatedAt: dataEnd,
        ...(category ? { groupCategory: category } : {}),
        ...(brandName ? { brandName } : {}),
        ...(commonName ? { commonName } : {}),
        ...(productCategory ? { productCategory } : {}),
        ...(indication ? { indication } : {}),
        ...(dosage ? { dosage } : {}),
        ...(manufacturer ? { manufacturer } : {}),
        ...(features ? { features } : {}),
        ...(sources ? { sources } : {}),
        ...(text(row.activeName, 160) ? { activeName: text(row.activeName, 160) } : {}),
        ...(dataStart ? { dataStart } : {}),
        ...(dataEnd ? { dataEnd } : {}),
      });
    }
  }
  return out;
}

export function parseGeoGroupCategories(payload: unknown): string[] {
  const root = record(payload);
  const names = arrayOf(root.groups)
    .map((item: unknown) => text(record(item).category, 80))
    .filter(Boolean);
  return [...new Set(names)];
}

export function parseGeoDashboardMeta(payload: unknown): GeoDashboardMeta {
  const root = record(payload);
  const groups: GeoDashboardGroup[] = arrayOf(root.groups)
    .map((item: unknown): GeoDashboardGroup | null => {
      const row = record(item);
      const category = text(row.category, 80);
      if (!category) return null;
      const products = arrayOf(row.products)
        .map((productRaw: unknown) => {
          const product = record(productRaw);
          const productId = text(product.productId, 120);
          if (!productId) return null;
          return {
            productId,
            productName: text(product.productName, 160) || productId,
          };
        })
        .filter(
          (product): product is { productId: string; productName: string } => Boolean(product),
        );
      return { category, products };
    })
    .filter((item: GeoDashboardGroup | null): item is GeoDashboardGroup => Boolean(item));
  return {
    window: parseWindow(root.window),
    platforms: arrayOf(root.platforms).map((item: unknown) => text(item, 80)).filter(Boolean),
    groups,
  };
}

export function parseGeoHomeDashboard(payload: unknown): GeoDashboardHome {
  const root = record(payload);
  const platforms = arrayOf(root.allPlatforms ?? root.platforms)
    .map((item: unknown) => text(item, 80))
    .filter(Boolean);
  const products: GeoDashboardHomeProduct[] = arrayOf(root.products)
    .map((item: unknown): GeoDashboardHomeProduct | null => {
      const row = record(item);
      const productId = text(row.productId, 120);
      if (!productId) return null;
      const mentionCount = num(row.mentionCount);
      const validCount = num(row.validCount);
      const recommendedCount = num(row.recommendedCount);
      return {
        productId,
        productName: text(row.productName, 160) || productId,
        category: text(row.category, 80),
        hasSample: row.hasSample === true,
        mentionCount,
        validCount,
        recommendedCount,
        mentionRate: rate(mentionCount, validCount) ?? 0,
        recommendRate: rate(recommendedCount, validCount) ?? 0,
        trend: parseTrend(row.trend),
      };
    })
    .filter((item: GeoDashboardHomeProduct | null): item is GeoDashboardHomeProduct => Boolean(item));
  return {
    window: parseWindow(root.window),
    platforms,
    products,
  };
}

export function parseGeoGroupQuestionsPayload(
  payload: unknown,
  fallbackCategory: string,
): GeoGroupQuestionsPayload {
  const root = record(payload);
  const category = text(root.category, 80) || fallbackCategory;
  const window = parseWindow(root.window);
  const products: GeoGroupQuestionProduct[] = arrayOf(root.products)
    .map((item: unknown): GeoGroupQuestionProduct | null => {
      const row = record(item);
      const productId = text(row.productId, 120);
      if (!productId) return null;
      const productName = text(row.productName, 160) || productId;
      const coveredCount = num(row.coveredCount);
      const totalCount = num(row.totalCount);
      const coverageRate =
        optionalNum(row.coverageRate) ?? rate(coveredCount, totalCount) ?? 0;
      const items: GeoQuestion[] = arrayOf(row.items)
        .map((questionRaw: unknown): GeoQuestion | null => {
          const question = record(questionRaw);
          const questionId = text(
            question.promptId ?? question.questionId ?? question.id,
            120,
          );
          const questionText = text(
            question.promptText ?? question.questionText ?? question.text,
            300,
          );
          if (!questionId || !questionText) return null;
          const mentionCount = num(question.mentionCount ?? question.count);
          const validCount = num(question.validCount);
          const covered =
            typeof question.covered === 'boolean' ? question.covered : undefined;
          return {
            questionId,
            productId,
            productName,
            questionText,
            category: category || '其他',
            diseaseArea: '',
            source: 'GEO',
            enabled: true,
            updatedAt: window.end || '',
            ...(mentionCount > 0 ? { count: Math.floor(mentionCount) } : {}),
            ...(covered !== undefined ? { covered } : {}),
            ...(validCount > 0 ? { validCount: Math.floor(validCount) } : {}),
          };
        })
        .filter((question: GeoQuestion | null): question is GeoQuestion => Boolean(question));
      return {
        productId,
        productName,
        coveredCount,
        totalCount,
        coverageRate,
        items,
      };
    })
    .filter((item: GeoGroupQuestionProduct | null): item is GeoGroupQuestionProduct =>
      Boolean(item),
    );
  return { category, window, products };
}

export function parseGeoGroupSummary(
  payload: unknown,
  fallbackCategory: string,
): GeoDashboardGroupSummary {
  const root = record(payload);
  const window = parseWindow(root.window);
  const category = text(root.category, 80) || fallbackCategory;
  const platforms = arrayOf(root.allPlatforms ?? root.platforms)
    .map((item: unknown) => text(item, 80))
    .filter(Boolean);
  const products = arrayOf(root.products)
    .map((item: unknown) => {
      const row = record(item);
      return {
        productId: text(row.productId, 120),
        productName: text(row.productName, 160),
      };
    })
    .filter((item) => item.productId);
  const mention = record(root.mention);
  const coverage = record(root.coverage);
  const recommend = record(root.recommend);
  const avgRank = record(root.avgRank);
  const top3 = record(root.top3);
  const firstRank = record(root.firstRank);
  const winRate = record(root.winRate);
  const attitude = record(root.attitude);
  const platformsMap = record(root.platforms);
  const shareRows = arrayOf(root.share).map((item: unknown) => record(item));
  const shareTotal = shareRows.reduce(
    (sum: number, row: Record<string, unknown>) => sum + num(row.mentionCount),
    0,
  );
  const metrics: GeoDashboardProductMetrics[] = products.map((product) => {
    const mentionRow = record(mention[product.productId]);
    const mentionCount = num(mentionRow.mentionCount);
    const validCount = num(mentionRow.validCount);
    const coverageRow = record(coverage[product.productId]);
    const coveredCount = num(coverageRow.coveredCount);
    const totalCount = num(coverageRow.totalCount);
    const recommendRow = record(recommend[product.productId]);
    const recommendedCount = num(recommendRow.recommendedCount);
    const recommendedValidCount = num(recommendRow.validCount);
    const rankRow = record(avgRank[product.productId]);
    const top3Row = record(top3[product.productId]);
    const firstRankRow = record(firstRank[product.productId]);
    const winRow = record(winRate[product.productId]);
    const attitudeRow = record(attitude[product.productId]);
    const shareRow = shareRows.find(
      (row: Record<string, unknown>) => text(row.productId, 120) === product.productId,
    );
    const shareCount = num(shareRow?.mentionCount);
    const platformMetrics: GeoDashboardPlatformMetric[] = arrayOf(
      platformsMap[product.productId],
    ).map((item: unknown): GeoDashboardPlatformMetric => {
      const row = record(item);
      const platformMentionCount = num(row.mentionCount);
      const platformValidCount = num(row.validCount);
      return {
        platform: text(row.platform, 80),
        sampled: row.sampled === true,
        mentioned: row.mentioned === true,
        mentionCount: platformMentionCount,
        validCount: platformValidCount,
        mentionRate: rate(platformMentionCount, platformValidCount) ?? 0,
      };
    });
    const rankedCount = num(rankRow.rankedCount);
    return {
      productId: product.productId,
      productName: product.productName || product.productId,
      mentionCount,
      validCount,
      mentionRate: rate(mentionCount, validCount) ?? 0,
      coveredCount,
      totalCount,
      coverageRate: rate(coveredCount, totalCount) ?? 0,
      recommendedCount,
      recommendedValidCount,
      recommendRate: rate(recommendedCount, recommendedValidCount) ?? 0,
      avgRank: rankedCount > 0 ? num(rankRow.rankSum) / rankedCount : null,
      top3Rate: rate(num(top3Row.numerator), num(top3Row.denominator)),
      firstRankRate: rate(num(firstRankRow.numerator), num(firstRankRow.denominator)),
      winRate: rate(num(winRow.winCount), num(winRow.comparableCount)),
      attitudePositive: num(attitudeRow.positive),
      attitudeNeutral: num(attitudeRow.neutral),
      attitudeNegative: num(attitudeRow.negative),
      attitudeMixed: num(attitudeRow.mixed),
      attitudeEvaluable: num(attitudeRow.evaluable),
      attitudeReviewCount: num(attitudeRow.reviewCount),
      negativeRate: rate(num(attitudeRow.negative), num(attitudeRow.evaluable)),
      shareCount,
      shareRate: shareTotal > 0 ? shareCount / shareTotal : null,
      platforms: platformMetrics,
    };
  });
  const opportunities: GeoDashboardOpportunity[] = arrayOf(root.opportunity)
    .map((item: unknown): GeoDashboardOpportunity | null => {
      const row = record(item);
      const promptId = text(row.promptId, 120);
      const promptText = text(row.promptText, 300);
      if (!promptId || !promptText) return null;
      return {
        promptId,
        promptText,
        platforms: arrayOf(row.platforms)
          .map((value: unknown) => text(value, 80))
          .filter(Boolean),
        validAnswerCount: num(row.validAnswerCount),
        competitorNames: arrayOf(row.competitorNames)
          .map((value: unknown) => text(value, 160))
          .filter(Boolean),
        lastDate: text(row.lastDate, 40),
      };
    })
    .filter((item: GeoDashboardOpportunity | null): item is GeoDashboardOpportunity =>
      Boolean(item),
    );
  return { category, window, platforms, metrics, opportunities };
}

export function parseGeoGroupTrends(
  payload: unknown,
  fallbackCategory: string,
): GeoDashboardGroupTrends {
  const root = record(payload);
  const window = parseWindow(root.window);
  const category = text(root.category, 80) || fallbackCategory;
  const nameById = new Map<string, string>();
  for (const productRaw of arrayOf(root.products)) {
    const row = record(productRaw);
    const productId = text(row.productId, 120);
    if (productId) nameById.set(productId, text(row.productName, 160) || productId);
  }
  const mentionTrend = record(root.mentionTrend);
  const series: GeoDashboardTrendSeries[] = Object.entries(mentionTrend)
    .map(([productId, rawPoints]: [string, unknown]): GeoDashboardTrendSeries => ({
      productId,
      productName: nameById.get(productId) || productId,
      points: parseTrend(rawPoints),
    }))
    .filter((item: GeoDashboardTrendSeries) => item.points.length > 0);
  return { category, window, series };
}
