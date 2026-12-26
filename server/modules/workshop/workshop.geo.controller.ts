import {
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Query,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';
import type {
  GeoCategoryListResult,
  GeoProductListResult,
  GeoQuestionChangesResult,
  GeoQuestionListResult,
} from '../../../shared/geo';
import { WorkshopAccountsService } from './workshop.accounts.service';
import { WorkshopGeoService } from './workshop.geo.service';
import type { Account } from './workshop.accounts.service';

interface AuthedRequest {
  userContext?: { userId?: string; userName?: string; appId?: string };
}

type QueryValue = string | string[] | undefined;

const firstQuery = (value: QueryValue): string => {
  if (Array.isArray(value)) return String(value[0] ?? '').trim();
  return String(value ?? '').trim();
};

const parsePositiveInt = (value: QueryValue): number | undefined => {
  const raw = firstQuery(value);
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) return undefined;
  return Math.floor(parsed);
};

const parseBoolean = (value: QueryValue): boolean | undefined => {
  const raw = firstQuery(value).toLowerCase();
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  return undefined;
};

@Controller('api/internal/geo')
@NeedLogin()
export class WorkshopGeoController {
  constructor(
    private readonly accounts: WorkshopAccountsService,
    private readonly geo: WorkshopGeoService,
  ) {}

  private async accountOf(req: AuthedRequest): Promise<Account> {
    const userId = req.userContext?.userId;
    if (!userId) throw new ForbiddenException('请先登录后再访问 GEO 数据');
    const displayName =
      typeof req.userContext?.userName === 'string' ? req.userContext.userName : undefined;
    const account = await this.accounts.resolve(userId, displayName);
    if (!this.accounts.canGenerate(account)) {
      throw new ForbiddenException(
        '当前是访问者角色，只能使用聊天；查看 GEO 患者问题需要用户及以上权限',
      );
    }
    return account;
  }

  private ensureAvailable(result: {
    status: { state: string };
    items: unknown[];
    stale?: boolean;
    message: string;
  }, fallback: string): void {
    if (result.status.state === 'error' && !result.items.length && result.stale !== true) {
      throw new ServiceUnavailableException(result.message || fallback);
    }
  }

  @Get('products')
  async products(@Req() req: AuthedRequest): Promise<GeoProductListResult> {
    await this.accountOf(req);
    const result = await this.geo.getProducts();
    this.ensureAvailable(result, '暂时无法获取GEO产品清单，请稍后重试');
    return result;
  }

  @Get('products/:productId/questions')
  async questions(
    @Req() req: AuthedRequest,
    @Param('productId') productId: string,
    @Query() query: Record<string, QueryValue>,
  ): Promise<GeoQuestionListResult> {
    await this.accountOf(req);
    const result = await this.geo.getQuestionsByProduct(productId, {
      keyword: firstQuery(query.keyword) || undefined,
      category: firstQuery(query.category) || undefined,
      page: parsePositiveInt(query.page),
      pageSize: parsePositiveInt(query.pageSize),
      enabled: parseBoolean(query.enabled),
    });
    this.ensureAvailable(result, '暂时无法获取GEO问题，请稍后重试');
    return result;
  }

  @Get('question-categories')
  async categories(@Req() req: AuthedRequest): Promise<GeoCategoryListResult> {
    await this.accountOf(req);
    const result = await this.geo.getQuestionCategories();
    this.ensureAvailable(result, '暂时无法获取GEO问题分类，请稍后重试');
    return result;
  }

  @Get('questions/changes')
  async changes(
    @Req() req: AuthedRequest,
    @Query('since') since?: QueryValue,
  ): Promise<GeoQuestionChangesResult> {
    await this.accountOf(req);
    const result = await this.geo.getQuestionChanges(firstQuery(since) || undefined);
    this.ensureAvailable(result, '暂时无法获取GEO问题，请稍后重试');
    return result;
  }

  @Get('questions/:questionId')
  async question(
    @Req() req: AuthedRequest,
    @Param('questionId') questionId: string,
  ) {
    await this.accountOf(req);
    const result = await this.geo.getQuestionById(questionId);
    if (result.item) return result;
    if (result.status.state === 'unconfigured') return result;
    if (result.status.state === 'error') {
      throw new ServiceUnavailableException(result.message || '暂时无法获取GEO问题，请稍后重试');
    }
    throw new NotFoundException(result.message || '未找到该 GEO 患者问题');
  }
}
