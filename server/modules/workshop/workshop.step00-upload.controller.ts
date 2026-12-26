import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';
import type { Step00UploadSessionView } from '../../../shared/step00-upload';
import { WorkshopAccountsService, type Account } from './workshop.accounts.service';
import { WorkshopStep00UploadService } from './workshop.step00-upload.service';
import { WorkshopStore } from './workshop.store';

interface AuthedRequest {
  userContext?: { userId?: string; userName?: string; appId?: string };
}

@Controller('api')
@NeedLogin()
export class WorkshopStep00UploadController {
  constructor(
    private readonly accounts: WorkshopAccountsService,
    private readonly store: WorkshopStore,
    private readonly uploads: WorkshopStep00UploadService,
  ) {}

  private async accountOf(req: AuthedRequest): Promise<Account> {
    const userId = req.userContext?.userId;
    if (!userId) throw new ForbiddenException('请先登录后再上传资料');
    const displayName =
      typeof req.userContext?.userName === 'string' ? req.userContext.userName : undefined;
    return this.accounts.resolve(userId, displayName);
  }

  @Post('projects/:id/preparation/uploads')
  @HttpCode(200)
  async createUpload(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ): Promise<Step00UploadSessionView> {
    const account = await this.accountOf(req);
    await this.store.get(account.userId, id);
    if (body?.purpose === 'supplement' && !this.accounts.canGenerate(account)) {
      throw new ForbiddenException(
        '当前是访问者角色，只能使用聊天；补充资料原文需要用户及以上权限',
      );
    }
    return this.uploads.createSession(account, id, body || {});
  }

  @Post('projects/:id/preparation/uploads/:uploadId/chunks/:index')
  @HttpCode(200)
  async uploadChunk(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('uploadId') uploadId: string,
    @Param('index') index: string,
    @Body() body: { data?: string },
  ): Promise<Step00UploadSessionView> {
    const account = await this.accountOf(req);
    await this.store.get(account.userId, id);
    return this.uploads.uploadChunk(account, id, uploadId, index, body?.data);
  }

  @Post('projects/:id/preparation/uploads/:uploadId/complete')
  @HttpCode(200)
  async completeUpload(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('uploadId') uploadId: string,
  ): Promise<{ purpose: string; sources?: unknown[]; ingestion?: unknown }> {
    const account = await this.accountOf(req);
    await this.store.get(account.userId, id);
    const session = await this.uploads.purposeOf(account, id, uploadId);
    if (session === 'supplement' && !this.accounts.canGenerate(account)) {
      throw new ForbiddenException(
        '当前是访问者角色，只能使用聊天；补充资料原文需要用户及以上权限',
      );
    }
    return this.uploads.complete(account, id, uploadId);
  }
}
