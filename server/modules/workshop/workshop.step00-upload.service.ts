import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { desc, eq, like } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { appSettingTable } from '@server/database/schema';
import {
  STEP00_UPLOAD_CHUNK_BYTES,
  step00UploadFileLimitLabel,
  step00UploadMaxBytes,
  type Step00UploadPurpose,
  type Step00UploadSessionView,
} from '../../../shared/step00-upload';
import type { Account } from './workshop.accounts.service';
import { WorkshopMaterialsService } from './workshop.materials.service';
import { WorkshopMediaService } from './workshop.media.service';
import { WorkshopPreparationService } from './workshop.preparation.service';

const UPLOAD_PREFIX = 'workshop:s0up:';
const CHUNK_PREFIX = 'workshop:s0up-chunk:';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SAFE_UPLOAD_ID = /^[0-9a-fA-F-]{36}$/u;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/gu;
const MB = 1024 * 1024;

const uploadKey = (uploadId: string): string => `${UPLOAD_PREFIX}${uploadId}`;
const chunkKey = (uploadId: string, index: number): string =>
  `${CHUNK_PREFIX}${uploadId}:${index}`;
const chunkPrefix = (uploadId: string): string => `${CHUNK_PREFIX}${uploadId}:`;
const nowIso = (): string => new Date().toISOString();

interface StoredStep00Upload {
  uploadId: string;
  ownerId: string;
  projectId: string;
  purpose: Step00UploadPurpose;
  referenceId?: string;
  fileName: string;
  mimeType?: string;
  fileSize: number;
  chunkSize: number;
  totalChunks: number;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

interface StoredStep00Chunk {
  bucketId: string | null;
  filePath: string;
}

function toChunk(raw: unknown): StoredStep00Chunk | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.filePath !== 'string' || !row.filePath) return null;
  return {
    bucketId: typeof row.bucketId === 'string' ? row.bucketId : null,
    filePath: row.filePath,
  };
}

function toSession(raw: unknown): StoredStep00Upload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.uploadId !== 'string' || !row.uploadId) return null;
  if (typeof row.ownerId !== 'string' || !row.ownerId) return null;
  if (typeof row.projectId !== 'string' || !row.projectId) return null;
  const purpose: Step00UploadPurpose = row.purpose === 'supplement' ? 'supplement' : 'reference';
  const fileSize = Number(row.fileSize) || 0;
  const chunkSize = Number(row.chunkSize) || STEP00_UPLOAD_CHUNK_BYTES;
  const totalChunks = Number(row.totalChunks) || Math.max(1, Math.ceil(fileSize / chunkSize));
  return {
    uploadId: row.uploadId,
    ownerId: row.ownerId,
    projectId: row.projectId,
    purpose,
    ...(typeof row.referenceId === 'string' && row.referenceId
      ? { referenceId: row.referenceId }
      : {}),
    fileName: typeof row.fileName === 'string' ? row.fileName : '',
    ...(typeof row.mimeType === 'string' && row.mimeType ? { mimeType: row.mimeType } : {}),
    fileSize,
    chunkSize,
    totalChunks,
    completed: row.completed === true,
    createdAt: typeof row.createdAt === 'string' ? row.createdAt : nowIso(),
    updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : nowIso(),
  };
}

function toView(
  session: StoredStep00Upload,
  uploadedChunks: number[],
  resumed = false,
): Step00UploadSessionView {
  return {
    uploadId: session.uploadId,
    fileName: session.fileName,
    fileSize: session.fileSize,
    chunkSize: session.chunkSize,
    totalChunks: session.totalChunks,
    uploadedChunks,
    purpose: session.purpose,
    ...(session.referenceId ? { referenceId: session.referenceId } : {}),
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    ...(resumed ? { resumed: true } : {}),
  };
}

const cleanFileName = (value: unknown): string =>
  typeof value === 'string'
    ? value
        .replace(CONTROL_CHARS, '')
        .split(/[\\/]/u)
        .pop()
        ?.trim()
        .slice(0, 200) || ''
    : '';

/**
 * STEP 00 资料准备的 JSON base64 分片上传：替代 multipart，支持大文件分块、
 * 断点续传与独立分块存储（并发上传不互相覆盖），不把整包读入内存。
 */
@Injectable()
export class WorkshopStep00UploadService {
  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly media: WorkshopMediaService,
    private readonly materials: WorkshopMaterialsService,
    private readonly preparation: WorkshopPreparationService,
  ) {}

  private async readJson<T>(key: string): Promise<T | null> {
    const rows = await this.db
      .select({ value: appSettingTable.value })
      .from(appSettingTable)
      .where(eq(appSettingTable.key, key))
      .limit(1);
    if (!rows.length) return null;
    const value = rows[0].value;
    return value && typeof value === 'object' ? (value as T) : null;
  }

  private async writeJson(key: string, value: unknown): Promise<void> {
    await this.db
      .insert(appSettingTable)
      .values({ key, value: value as never })
      .onConflictDoUpdate({
        target: appSettingTable.key,
        set: { value: value as never, updatedAt: new Date() },
      });
  }

  private async listChunkRecords(
    uploadId: string,
  ): Promise<Record<string, StoredStep00Chunk>> {
    const rows = await this.db
      .select({ key: appSettingTable.key, value: appSettingTable.value })
      .from(appSettingTable)
      .where(like(appSettingTable.key, `${chunkPrefix(uploadId)}%`))
      .limit(1000);
    const out: Record<string, StoredStep00Chunk> = {};
    for (const row of rows) {
      const index = row.key.slice(chunkPrefix(uploadId).length);
      if (!/^\d+$/u.test(index)) continue;
      const chunk = toChunk(row.value);
      if (chunk) out[index] = chunk;
    }
    return out;
  }

  private async clearChunkRecords(uploadId: string): Promise<void> {
    await this.db
      .delete(appSettingTable)
      .where(like(appSettingTable.key, `${chunkPrefix(uploadId)}%`));
  }

  private async listSessions(): Promise<StoredStep00Upload[]> {
    const rows = await this.db
      .select({ value: appSettingTable.value })
      .from(appSettingTable)
      .where(like(appSettingTable.key, `${UPLOAD_PREFIX}%`))
      .orderBy(desc(appSettingTable.updatedAt))
      .limit(100);
    const sessions: StoredStep00Upload[] = [];
    for (const row of rows) {
      const session = toSession(row.value);
      if (session) sessions.push(session);
    }
    return sessions;
  }

  private async loadOwnedSession(
    actor: Account,
    projectId: string,
    uploadId: string,
  ): Promise<StoredStep00Upload> {
    const id = String(uploadId || '').trim();
    if (!SAFE_UPLOAD_ID.test(id)) {
      throw new NotFoundException('上传会话不存在或已过期，请重新选择文件上传');
    }
    const session = toSession(await this.readJson<unknown>(uploadKey(id)));
    if (!session) {
      throw new NotFoundException('上传会话不存在或已过期，请重新选择文件上传');
    }
    if (session.ownerId !== actor.userId) {
      throw new ForbiddenException('只能操作自己的上传会话');
    }
    if (session.projectId !== projectId) {
      throw new ForbiddenException('只能向当前创作草稿上传资料');
    }
    return session;
  }

  async createSession(
    actor: Account,
    projectId: string,
    input: Record<string, unknown>,
  ): Promise<Step00UploadSessionView> {
    const fileName = cleanFileName(input.fileName);
    if (!fileName) throw new BadRequestException('请提供文件名');
    const purpose: Step00UploadPurpose = input.purpose === 'supplement' ? 'supplement' : 'reference';
    const referenceId = typeof input.referenceId === 'string' ? input.referenceId.trim() : '';
    if (purpose === 'supplement' && !referenceId) {
      throw new BadRequestException('缺少要补充原文的参考资料');
    }
    const fileSize = Math.floor(Number(input.fileSize));
    if (!Number.isFinite(fileSize) || fileSize < 1) {
      throw new BadRequestException('文件大小无效，请重新选择文件');
    }
    const maxBytes = step00UploadMaxBytes(purpose);
    if (fileSize > maxBytes) {
      throw new BadRequestException(
        `文件超过 ${step00UploadFileLimitLabel(purpose)} 上限，请压缩或拆分后再上传`,
      );
    }
    const mimeType =
      typeof input.mimeType === 'string' ? input.mimeType.trim().slice(0, 120) : '';
    const now = nowIso();
    const nowMs = Date.parse(now);
    const sessions = await this.listSessions();
    const existing = sessions.find((session): boolean => {
      if (session.completed || session.ownerId !== actor.userId) return false;
      if (session.projectId !== projectId || session.purpose !== purpose) return false;
      if ((session.referenceId || '') !== referenceId) return false;
      if (session.fileName !== fileName || session.fileSize !== fileSize) return false;
      if (session.chunkSize !== STEP00_UPLOAD_CHUNK_BYTES) return false;
      const touched = Date.parse(session.updatedAt || session.createdAt || '');
      return Number.isFinite(touched) && nowMs - touched <= SESSION_TTL_MS;
    });
    if (existing) {
      const chunks = await this.listChunkRecords(existing.uploadId);
      const uploaded = Object.keys(chunks).map(Number).sort((a, b) => a - b);
      return toView({ ...existing, updatedAt: now }, uploaded, true);
    }
    const session: StoredStep00Upload = {
      uploadId: randomUUID(),
      ownerId: actor.userId,
      projectId,
      purpose,
      ...(referenceId ? { referenceId } : {}),
      fileName,
      ...(mimeType ? { mimeType } : {}),
      fileSize,
      chunkSize: STEP00_UPLOAD_CHUNK_BYTES,
      totalChunks: Math.max(1, Math.ceil(fileSize / STEP00_UPLOAD_CHUNK_BYTES)),
      completed: false,
      createdAt: now,
      updatedAt: now,
    };
    await this.writeJson(uploadKey(session.uploadId), session);
    return toView(session, []);
  }

  async uploadChunk(
    actor: Account,
    projectId: string,
    uploadId: string,
    indexRaw: string,
    dataRaw: unknown,
  ): Promise<Step00UploadSessionView> {
    const session = await this.loadOwnedSession(actor, projectId, uploadId);
    if (session.completed) {
      throw new BadRequestException('该上传已完成，无需继续上传分块');
    }
    const rawIndex = String(indexRaw ?? '').trim();
    if (!/^\d+$/u.test(rawIndex)) {
      throw new BadRequestException('上传分块序号无效');
    }
    const index = Number(rawIndex);
    if (!Number.isInteger(index) || index < 0 || index >= session.totalChunks) {
      throw new BadRequestException('上传分块序号不在有效范围内');
    }
    const data = typeof dataRaw === 'string' ? dataRaw.trim() : '';
    if (!data) {
      throw new BadRequestException('分块内容为空，请重试上传');
    }
    if (data.length > Math.ceil((session.chunkSize * 4) / 3) + 64) {
      throw new BadRequestException('分块超过单块大小上限，请重新上传');
    }
    if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(data)) {
      throw new BadRequestException('分块内容格式错误，请重试上传');
    }
    const buffer = Buffer.from(data, 'base64');
    if (!buffer.length) {
      throw new BadRequestException('分块内容格式错误，请重试上传');
    }
    if (buffer.length > session.chunkSize) {
      throw new BadRequestException('分块超过单块大小上限，请重新上传');
    }
    const expectedSize =
      index === session.totalChunks - 1
        ? session.fileSize - index * session.chunkSize
        : session.chunkSize;
    if (buffer.length !== expectedSize) {
      throw new BadRequestException('分块大小与文件信息不一致，请重新上传该分块');
    }
    const objectPath = `workshop-s0/uploads/${session.uploadId}/${index}`;
    const stored = await this.media.putObject(objectPath, buffer, 'application/octet-stream');
    await this.writeJson(chunkKey(session.uploadId, index), {
      bucketId: stored.bucketId,
      filePath: stored.filePath,
    });
    const chunks = await this.listChunkRecords(session.uploadId);
    const uploaded = Object.keys(chunks).map(Number).sort((a, b) => a - b);
    return toView({ ...session, updatedAt: nowIso() }, uploaded);
  }

  async purposeOf(
    actor: Account,
    projectId: string,
    uploadId: string,
  ): Promise<Step00UploadPurpose> {
    const session = await this.loadOwnedSession(actor, projectId, uploadId);
    return session.purpose;
  }

  async complete(
    actor: Account,
    projectId: string,
    uploadId: string,
  ): Promise<{ purpose: Step00UploadPurpose; sources?: unknown[]; ingestion?: unknown }> {
    const session = await this.loadOwnedSession(actor, projectId, uploadId);
    if (session.completed) {
      throw new BadRequestException('该上传已完成，请刷新页面查看结果');
    }
    const chunks = await this.listChunkRecords(session.uploadId);
    const missing: number[] = [];
    for (let index = 0; index < session.totalChunks; index += 1) {
      if (!chunks[String(index)]?.filePath) missing.push(index);
    }
    if (missing.length) {
      throw new BadRequestException(
        `还有 ${missing.length} 个分块尚未上传，请等待上传完成后再提交`,
      );
    }
    const parts: Buffer[] = [];
    for (let index = 0; index < session.totalChunks; index += 1) {
      const ref = chunks[String(index)];
      parts.push(await this.media.bufferKey(ref.bucketId, ref.filePath));
    }
    const buffer = Buffer.concat(parts);
    if (buffer.length !== session.fileSize) {
      throw new BadRequestException('上传的文件大小与所选文件不一致，请重新上传');
    }
    let result: { purpose: Step00UploadPurpose; sources?: unknown[]; ingestion?: unknown };
    if (session.purpose === 'supplement') {
      await this.preparation.supplementReferenceFile(
        actor,
        projectId,
        session.referenceId || '',
        { originalname: session.fileName, buffer },
      );
      result = { purpose: 'supplement' };
    } else {
      const ingest = await this.materials.ingest(actor.userId, projectId, [
        {
          originalname: session.fileName,
          mimetype: session.mimeType || 'application/octet-stream',
          size: buffer.length,
          buffer,
        },
      ]);
      result = { purpose: 'reference', ...ingest };
    }
    for (const ref of Object.values(chunks)) {
      await this.media.removeObject(ref.filePath);
    }
    await this.clearChunkRecords(session.uploadId);
    await this.writeJson(uploadKey(session.uploadId), {
      ...session,
      completed: true,
      updatedAt: nowIso(),
    });
    return result;
  }
}
