import { BadRequestException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { FileService } from '@lark-apaas/fullstack-nestjs-core';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { and, asc, desc, eq } from 'drizzle-orm';
import { Readable } from 'node:stream';
import { mediaAssetTable } from '@server/database/schema';
import type { MediaRecord } from './workshop.types';

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.srt': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.zip': 'application/zip',
};

const TRANSFER_TIMEOUT_MS = 180_000;

/**
 * 平台 http 客户端硬编码 5 秒超时；成片几十 MB，上传的 preUpload / callback
 * 会排在 PUT 之后，5 秒不够用（表现为 “Request timeout after 5000ms”）。
 * 平台未公开该配置，这里在调用期间临时放宽，结束后恢复。
 */
function withPlatformTimeout<T>(files: FileService, run: () => Promise<T>): Promise<T> {
  const httpClient: unknown = Reflect.get(files, 'httpClient');
  const client: unknown =
    typeof httpClient === 'object' && httpClient !== null
      ? Reflect.get(httpClient, 'client')
      : undefined;
  const config: unknown =
    typeof client === 'object' && client !== null
      ? Reflect.get(client, 'defaultConfig')
      : undefined;
  const previous: unknown =
    typeof config === 'object' && config !== null ? Reflect.get(config, 'timeout') : undefined;
  if (typeof config !== 'object' || config === null || typeof previous !== 'number') {
    return run();
  }
  Reflect.set(config, 'timeout', TRANSFER_TIMEOUT_MS);
  return run().finally(() => {
    Reflect.set(config, 'timeout', previous);
  });
}

export function mediaMime(name: string, fallback = 'application/octet-stream'): string {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return fallback;
  return MIME_BY_EXT[name.slice(dot).toLowerCase()] || fallback;
}

const SAFE_NAME = /^[a-zA-Z0-9_.-]+$/;

@Injectable()
export class WorkshopMediaService {
  private readonly logger = new Logger(WorkshopMediaService.name);

  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly files: FileService,
  ) {}

  assertName(name: string): string {
    if (!SAFE_NAME.test(name || '')) throw new BadRequestException('素材路径无效');
    return name;
  }

  async put(
    userId: string,
    projectId: string,
    name: string,
    buffer: Buffer,
    mime?: string,
  ): Promise<MediaRecord> {
    this.assertName(name);
    const contentType = mime || mediaMime(name);
    const meta = await withPlatformTimeout(this.files, () =>
      this.files.upload(buffer, {
        fileName: `workshop/${projectId}/${name}`,
        contentType,
        upsert: true,
      }),
    );
    const record: MediaRecord = {
      projectId,
      name,
      mime: contentType,
      size: buffer.length,
      bucketId: meta.bucketID,
      filePath: meta.filePath,
      downloadUrl: meta.downloadURL,
    };
    await this.db
      .insert(mediaAssetTable)
      .values({
        projectId,
        name,
        mime: contentType,
        size: buffer.length,
        bucketId: meta.bucketID,
        filePath: meta.filePath,
        downloadUrl: meta.downloadURL,
        owner: userId,
      })
      .onConflictDoUpdate({
        target: [mediaAssetTable.projectId, mediaAssetTable.name],
        set: {
          mime: contentType,
          size: buffer.length,
          bucketId: meta.bucketID,
          filePath: meta.filePath,
          downloadUrl: meta.downloadURL,
          updatedAt: new Date(),
        },
      });
    return record;
  }

  async find(projectId: string, name: string): Promise<MediaRecord | null> {
    const rows = await this.db
      .select()
      .from(mediaAssetTable)
      .where(and(eq(mediaAssetTable.projectId, projectId), eq(mediaAssetTable.name, name)))
      .limit(1);
    if (!rows.length) return null;
    const row = rows[0];
    return {
      projectId: row.projectId,
      name: row.name,
      mime: row.mime,
      size: row.size,
      bucketId: row.bucketId,
      filePath: row.filePath,
      downloadUrl: row.downloadUrl,
    };
  }

  async listByProject(projectId: string): Promise<MediaRecord[]> {
    const rows = await this.db
      .select()
      .from(mediaAssetTable)
      .where(eq(mediaAssetTable.projectId, projectId))
      .orderBy(asc(mediaAssetTable.createdAt))
      .limit(500);
    return rows.map((row) => ({
      projectId: row.projectId,
      name: row.name,
      mime: row.mime,
      size: row.size,
      bucketId: row.bucketId,
      filePath: row.filePath,
      downloadUrl: row.downloadUrl,
    }));
  }

  async signedUrl(record: MediaRecord, expiresIn = 3600): Promise<string> {
    try {
      if (record.bucketId) {
        return await this.files.from(record.bucketId).createSignedUrl(record.filePath, expiresIn);
      }
      const signed = await this.files.createSignedUrl(record.filePath, expiresIn);
      if (signed) return signed;
    } catch (error) {
      this.logger.warn(`签名失败 ${record.name}: ${(error as Error).message}`);
    }
    if (record.downloadUrl) return record.downloadUrl;
    throw new NotFoundException('素材不存在');
  }

  async putObject(
    objectPath: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<{ bucketId: string | null; filePath: string }> {
    const meta = await withPlatformTimeout(this.files, () =>
      this.files.upload(buffer, { fileName: objectPath, contentType, upsert: true }),
    );
    return { bucketId: meta.bucketID ?? null, filePath: meta.filePath };
  }

  async removeObject(objectPath: string): Promise<void> {
    try {
      await this.files.remove([objectPath]);
    } catch (error) {
      this.logger.warn(`对象存储删除失败 ${objectPath}: ${(error as Error).message}`);
    }
  }

  async stream(record: MediaRecord): Promise<Readable> {
    return this.streamKey(record.bucketId, record.filePath);
  }

  async streamKey(bucketId: string | null, filePath: string): Promise<Readable> {
    const downloader = bucketId
      ? this.files.from(bucketId).download(filePath)
      : this.files.download(filePath);
    const result = (await downloader.asStream()) as unknown as {
      content?: unknown;
    } | Readable;
    const source = (result as { content?: unknown }).content ?? result;
    const asStream = source as { pipe?: unknown; getReader?: unknown };
    if (typeof asStream.pipe === 'function') return source as Readable;
    if (typeof asStream.getReader === 'function') {
      return Readable.fromWeb(source as never) as Readable;
    }
    if (typeof (source as AsyncIterable<Uint8Array>)[Symbol.asyncIterator] === 'function') {
      return Readable.from(source as AsyncIterable<Uint8Array>);
    }
    throw new ServiceUnavailableException('对象存储返回了无法识别的数据流');
  }

  async buffer(record: MediaRecord): Promise<Buffer> {
    return this.bufferKey(record.bucketId, record.filePath);
  }

  async bufferKey(bucketId: string | null, filePath: string): Promise<Buffer> {
    return withPlatformTimeout(this.files, async () => {
      const stream = await this.streamKey(bucketId, filePath);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
      return Buffer.concat(chunks);
    });
  }

  async remove(projectId: string, name: string): Promise<void> {
    const record = await this.find(projectId, name);
    if (record) {
      try {
        await this.files.remove([record.filePath]);
      } catch (error) {
        this.logger.warn(`对象存储删除失败 ${record.name}: ${(error as Error).message}`);
      }
    }
    await this.db
      .delete(mediaAssetTable)
      .where(and(eq(mediaAssetTable.projectId, projectId), eq(mediaAssetTable.name, name)));
  }

  async latestByPrefix(projectId: string, prefix: string): Promise<MediaRecord | null> {
    const rows = await this.db
      .select()
      .from(mediaAssetTable)
      .where(eq(mediaAssetTable.projectId, projectId))
      .orderBy(desc(mediaAssetTable.createdAt))
      .limit(200);
    const hit = rows.find((row) => row.name.startsWith(prefix));
    if (!hit) return null;
    return {
      projectId: hit.projectId,
      name: hit.name,
      mime: hit.mime,
      size: hit.size,
      bucketId: hit.bucketId,
      filePath: hit.filePath,
      downloadUrl: hit.downloadUrl,
    };
  }
}

export function mediaUrl(projectId: string, name: string): string {
  return `/api/media/${projectId}/${name}`;
}
