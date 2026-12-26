import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';
import { KB_CHUNK_SIZE } from '../../../shared/knowledge-base';
import type {
  KnowledgeBaseCompleteResponse,
  KnowledgeBaseListResponse,
  KnowledgeBaseUploadSessionView,
  ProductKnowledgeBase,
} from '../../../shared/knowledge-base';
import { WorkshopAccountsService, type Account } from './workshop.accounts.service';
import { WorkshopKnowledgeBaseService } from './workshop.knowledge-base.service';

interface AuthedRequest {
  userContext?: { userId?: string; userName?: string; appId?: string };
}

interface UploadedChunk {
  originalname?: string;
  buffer?: Buffer;
  size?: number;
}

/** 产品知识库（ZIP）分块上传、后台解析、列表与重试：按登录用户隔离，需用户及以上权限。 */
@Controller('api')
@NeedLogin()
export class WorkshopKnowledgeBaseController {
  constructor(
    private readonly accounts: WorkshopAccountsService,
    private readonly knowledgeBase: WorkshopKnowledgeBaseService,
  ) {}

  private async accountOf(req: AuthedRequest): Promise<Account> {
    const userId = req.userContext?.userId;
    if (!userId) throw new ForbiddenException('请先登录后再使用产品知识库');
    const displayName =
      typeof req.userContext?.userName === 'string' ? req.userContext.userName : undefined;
    const account = await this.accounts.resolve(userId, displayName);
    if (!this.accounts.canGenerate(account)) {
      throw new ForbiddenException(
        '当前是访问者角色，只能使用聊天；上传产品知识库需要用户及以上权限',
      );
    }
    return account;
  }

  private async developerOf(req: AuthedRequest): Promise<Account> {
    const account = await this.accountOf(req);
    this.accounts.assertRole(account, 'developer');
    return account;
  }

  // ---------- 开发者：预提取 JSON 知识库导入与管理 ----------

  @Post('admin/knowledge-bases/imports')
  @HttpCode(200)
  async createImportSession(
    @Req() req: AuthedRequest,
    @Body() body: Record<string, unknown>,
  ): Promise<KnowledgeBaseUploadSessionView> {
    const account = await this.developerOf(req);
    return this.knowledgeBase.createUploadSession(account, {
      ...(body || {}),
      kind: 'json-import',
      transport: 'json',
    });
  }

  @Post('admin/knowledge-bases/imports/:uploadId/chunks/:index')
  @HttpCode(200)
  async uploadImportChunk(
    @Req() req: AuthedRequest,
    @Param('uploadId') uploadId: string,
    @Param('index') index: string,
    @Body() body: { data?: string },
  ): Promise<KnowledgeBaseUploadSessionView> {
    const account = await this.developerOf(req);
    return this.knowledgeBase.uploadChunkBase64(account, uploadId, index, body?.data);
  }

  @Post('admin/knowledge-bases/imports/:uploadId/complete')
  @HttpCode(200)
  async completeImport(
    @Req() req: AuthedRequest,
    @Param('uploadId') uploadId: string,
  ): Promise<KnowledgeBaseCompleteResponse> {
    const account = await this.developerOf(req);
    return this.knowledgeBase.completeUpload(account, uploadId);
  }

  @Get('admin/knowledge-bases')
  async listSystem(@Req() req: AuthedRequest): Promise<KnowledgeBaseListResponse> {
    await this.developerOf(req);
    return this.knowledgeBase.listSystemForAdmin();
  }

  @Delete('admin/knowledge-bases/:kbId')
  async removeSystem(
    @Req() req: AuthedRequest,
    @Param('kbId') kbId: string,
  ): Promise<{ deleted: boolean; id: string }> {
    const account = await this.developerOf(req);
    return this.knowledgeBase.removeKb(account, kbId);
  }

  @Post('preparation/knowledge-bases/uploads')
  @HttpCode(200)
  async createUpload(
    @Req() req: AuthedRequest,
    @Body() body: Record<string, unknown>,
  ): Promise<KnowledgeBaseUploadSessionView> {
    const account = await this.accountOf(req);
    return this.knowledgeBase.createUploadSession(account, body || {});
  }

  @Post('preparation/knowledge-bases/uploads/:uploadId/chunks/:index')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('chunk', { limits: { fileSize: KB_CHUNK_SIZE + 1024 * 1024 } }),
  )
  async uploadChunk(
    @Req() req: AuthedRequest,
    @Param('uploadId') uploadId: string,
    @Param('index') index: string,
    @UploadedFile() file: UploadedChunk | undefined,
  ): Promise<KnowledgeBaseUploadSessionView> {
    const account = await this.accountOf(req);
    return this.knowledgeBase.uploadChunk(account, uploadId, index, file?.buffer);
  }

  @Post('preparation/knowledge-bases/uploads/:uploadId/chunks/:index/base64')
  @HttpCode(200)
  async uploadChunkBase64(
    @Req() req: AuthedRequest,
    @Param('uploadId') uploadId: string,
    @Param('index') index: string,
    @Body() body: { data?: string },
  ): Promise<KnowledgeBaseUploadSessionView> {
    const account = await this.accountOf(req);
    return this.knowledgeBase.uploadChunkBase64(account, uploadId, index, body?.data);
  }

  @Post('preparation/knowledge-bases/uploads/:uploadId/complete')
  @HttpCode(200)
  async completeUpload(
    @Req() req: AuthedRequest,
    @Param('uploadId') uploadId: string,
  ): Promise<KnowledgeBaseCompleteResponse> {
    const account = await this.accountOf(req);
    return this.knowledgeBase.completeUpload(account, uploadId);
  }

  @Get('preparation/knowledge-bases')
  async list(@Req() req: AuthedRequest): Promise<KnowledgeBaseListResponse> {
    const account = await this.accountOf(req);
    return this.knowledgeBase.list(account);
  }

  @Get('preparation/knowledge-bases/:kbId')
  async detail(
    @Req() req: AuthedRequest,
    @Param('kbId') kbId: string,
  ): Promise<ProductKnowledgeBase> {
    const account = await this.accountOf(req);
    return this.knowledgeBase.get(account, kbId);
  }
  @Post('preparation/knowledge-bases/:kbId/retry')
  @HttpCode(200)
  async retry(
    @Req() req: AuthedRequest,
    @Param('kbId') kbId: string,
  ): Promise<ProductKnowledgeBase> {
    const account = await this.accountOf(req);
    return this.knowledgeBase.retry(account, kbId);
  }
}
