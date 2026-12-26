import { BadRequestException, Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';
import { WorkshopAccountsService, type Account } from './workshop.accounts.service';
import { WorkshopAccessService } from './workshop.access.service';

interface AuthedRequest {
  userContext?: { userId?: string; userName?: string };
}

@Controller('api')
@NeedLogin()
export class WorkshopAccessController {
  constructor(
    private readonly accounts: WorkshopAccountsService,
    private readonly access: WorkshopAccessService,
  ) {}

  private async accountOf(req: AuthedRequest): Promise<Account> {
    const userId = req.userContext?.userId;
    if (!userId) throw new BadRequestException('请先登录后再操作患教工坊');
    const displayName =
      typeof req.userContext?.userName === 'string' ? req.userContext.userName : undefined;
    return this.accounts.resolve(userId, displayName);
  }

  @Post('access/visit')
  async visit(@Req() req: AuthedRequest, @Body() body: { device?: unknown }) {
    const account = await this.accountOf(req);
    const device = body?.device === 'mobile' ? 'mobile' : body?.device === 'desktop' ? 'desktop' : null;
    if (!device) throw new BadRequestException('设备类型无效');
    await this.access.recordVisit(account.userId, device);
    return { ok: true };
  }

  @Get('admin/access-report')
  async report(@Req() req: AuthedRequest, @Query('days') days?: string) {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    const parsed = Number(days ?? 30);
    return this.access.report(Number.isFinite(parsed) ? parsed : 30);
  }

}
