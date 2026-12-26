import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { desc, eq, inArray, like, or } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import { Unzip, UnzipInflate, type FlateError, type UnzipFile } from 'fflate';
import { appSettingTable } from '@server/database/schema';
import {
  KB_CHUNK_KEY_PREFIX,
  KB_CHUNK_SIZE,
  KB_JSON_CHUNK_BYTES,
  KB_LEGACY_CHUNK_KEY_PREFIX,
  KB_MAX_ENTRIES,
  KB_MAX_ENTRY_BYTES,
  KB_MAX_ENTRY_TEXT_CHARS,
  KB_MAX_ZIP_BYTES,
  KB_SYSTEM_INDEX_KEY,
  kbChunkStorageKey,
  KB_STATUSES,
  checkKbArchiveSafety,
  classifyKbEntry,
  kbClipText,
  kbEntryExtension,
  kbEntryKeywords,
  kbEntryTitle,
  kbExcerpt,
  kbIsSystem,
  kbMatchesProduct,
  normalizeKbJsonImport,
  sanitizeKbEntryPath,
  type KbEntryStatus,
  type KnowledgeBaseCompleteResponse,
  type KnowledgeBaseEntry,
  type KnowledgeBaseListResponse,
  type KnowledgeBaseStatus,
  type KnowledgeBaseUploadSessionView,
  type KnowledgeBaseUploadTransport,
  type ProductKnowledgeBase,
} from '../../../shared/knowledge-base';
import type { Account } from './workshop.accounts.service';
import { WorkshopMaterialsService } from './workshop.materials.service';
import { WorkshopMediaService } from './workshop.media.service';

const KEY_PREFIX = 'workshop:kb:';
const UPLOAD_PREFIX = 'workshop:kb:upload:';
const CHUNK_PREFIX = KB_CHUNK_KEY_PREFIX;
const LEGACY_CHUNK_PREFIX = KB_LEGACY_CHUNK_KEY_PREFIX;
const OWNER_PREFIX = 'workshop:kb:owner:';
const SOURCE_PREFIX = 'workshop:kb:source:';

const kbKey = (kbId: string): string => `${KEY_PREFIX}${kbId}`;
const uploadKey = (uploadId: string): string => `${UPLOAD_PREFIX}${uploadId}`;
const chunkKey = (uploadId: string, index: number): string =>
  kbChunkStorageKey(uploadId, index);
const chunkPrefix = (uploadId: string): string => `${CHUNK_PREFIX}${uploadId}:`;
const legacyChunkPrefix = (uploadId: string): string => `${LEGACY_CHUNK_PREFIX}${uploadId}:`;
const ownerKey = (userId: string): string => `${OWNER_PREFIX}${userId}`;
const sourceKey = (kbId: string): string => `${SOURCE_PREFIX}${kbId}`;
const textObjectPath = (kbId: string, entryId: string): string =>
  `workshop-kb/${kbId}/text/${entryId}.txt`;

/** 未完成的上传会话保留 24 小时，同一用户/文件/产品可断点续传。 */
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
/** 解析中超过 45 秒没有更新视为进程已中断，读取时懒恢复。 */
const STALE_PROCESSING_MS = 45_000;
const PERSIST_INTERVAL_MS = 1500;
const OWNER_INDEX_LIMIT = 100;
const LIST_LIMIT = 50;
const UPLOAD_SESSION_SCAN_LIMIT = 100;
const SAFE_KB_ID = /^kb-[A-Za-z0-9-]{6,40}$/u;
const SAFE_UPLOAD_ID = /^[0-9a-fA-F-]{36}$/u;
const SAFE_ENTRY_ID = /^[A-Za-z0-9_-]{1,40}$/u;
const ZIP_NAME = /\.zip$/iu;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/gu;
const MB = 1024 * 1024;

const nowIso = (): string => new Date().toISOString();
const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const sha1Hex = (value: string): string =>
  createHash('sha1').update(value).digest('hex');

const inputText = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

const cleanUploadFileName = (value: unknown): string => {
  if (typeof value !== 'string') return '';
  const base = value
    .replace(CONTROL_CHARS, '')
    .split(/[\\/]/u)
    .pop()
    ?.trim();
  return base ? base.slice(0, 300) : '';
};

interface StoredKbChunk {
  bucketId: string | null;
  filePath: string;
}

interface StoredKbUpload {
  uploadId: string;
  ownerId: string;
  fileName: string;
  fileSize: number;
  chunkSize: number;
  totalChunks: number;
  productId: string;
  productName: string;
  diseaseArea?: string;
  /** 上传通道（旧会话缺省视为 multipart）。 */
  transport?: KnowledgeBaseUploadTransport;
  /** 会话用途：zip 上传解析（缺省）或 json-import 预提取 JSON 导入。 */
  kind?: 'zip' | 'json-import';
  chunks: Record<string, StoredKbChunk>;
  completed: boolean;
  knowledgeBaseId?: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredKbSource {
  uploadId: string;
  chunkSize: number;
  totalChunks: number;
  chunks: Record<string, StoredKbChunk>;
}

interface StoredOwnerIndex {
  ids: string[];
}

/** 单条目在流式解压过程中的缓冲状态。 */
interface KbEntryWork {
  entryId: string;
  path: string;
  name: string;
  ext: string;
  size: number;
  chunks: Buffer[];
  bytes: number;
  tooLarge: boolean;
  discard: boolean;
  error: string | null;
}

interface KbOpenWork {
  work: KbEntryWork;
  settled: boolean;
}

interface KbTextLocation {
  bucketId: string | null;
  filePath: string;
}

/** 服务端存储的条目额外携带正文对象位置，返回前端时会被剔掉。 */
type StoredKnowledgeBaseEntry = KnowledgeBaseEntry & { textFile?: KbTextLocation };

function toChunkMap(raw: unknown): Record<string, StoredKbChunk> {
  const out: Record<string, StoredKbChunk> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const row = value as Record<string, unknown>;
    if (typeof row.filePath !== 'string' || !row.filePath) continue;
    out[key] = {
      bucketId: typeof row.bucketId === 'string' ? row.bucketId : null,
      filePath: row.filePath,
    };
  }
  return out;
}

function toUpload(raw: unknown): StoredKbUpload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.uploadId !== 'string' || !row.uploadId) return null;
  if (typeof row.ownerId !== 'string' || !row.ownerId) return null;
  const fileSize = Number(row.fileSize) || 0;
  const chunkSize = Number(row.chunkSize) || KB_CHUNK_SIZE;
  const totalChunks = Number(row.totalChunks) || Math.max(1, Math.ceil(fileSize / chunkSize));
  return {
    uploadId: row.uploadId,
    ownerId: row.ownerId,
    fileName: typeof row.fileName === 'string' ? row.fileName : '',
    fileSize,
    chunkSize,
    totalChunks,
    productId: typeof row.productId === 'string' ? row.productId : '',
    productName: typeof row.productName === 'string' ? row.productName : '',
    ...(row.transport === 'json' || row.transport === 'multipart'
      ? { transport: row.transport }
      : {}),
    ...(row.kind === 'json-import' ? { kind: 'json-import' as const } : {}),
    ...(typeof row.diseaseArea === 'string' && row.diseaseArea
      ? { diseaseArea: row.diseaseArea }
      : {}),
    chunks: toChunkMap(row.chunks),
    completed: row.completed === true,
    ...(typeof row.knowledgeBaseId === 'string' && row.knowledgeBaseId
      ? { knowledgeBaseId: row.knowledgeBaseId }
      : {}),
    createdAt: typeof row.createdAt === 'string' ? row.createdAt : nowIso(),
    updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : nowIso(),
  };
}

function toUploadView(
  session: StoredKbUpload,
  chunks: Record<string, StoredKbChunk>,
  resumed: boolean,
): KnowledgeBaseUploadSessionView {
  const uploadedChunks = Object.keys(chunks)
    .map((key) => Number(key))
    .filter((index) => Number.isInteger(index) && index >= 0 && index < session.totalChunks)
    .sort((a, b) => a - b);
  return {
    uploadId: session.uploadId,
    fileName: session.fileName,
    fileSize: session.fileSize,
    chunkSize: session.chunkSize,
    totalChunks: session.totalChunks,
    uploadedChunks,
    productId: session.productId,
    productName: session.productName,
    ...(session.diseaseArea ? { diseaseArea: session.diseaseArea } : {}),
    transport: session.transport || 'multipart',
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    ...(resumed ? { resumed: true } : {}),
  };
}

function toRecord(raw: unknown): ProductKnowledgeBase | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.id !== 'string' || !row.id) return null;
  const status: KnowledgeBaseStatus = (KB_STATUSES as readonly string[]).includes(
    String(row.status),
  )
    ? (row.status as KnowledgeBaseStatus)
    : 'queued';
  const entries: KnowledgeBaseEntry[] = Array.isArray(row.entries)
    ? (row.entries as StoredKnowledgeBaseEntry[]).filter(
        (entry: StoredKnowledgeBaseEntry) => Boolean(entry) && typeof entry.id === 'string',
      )
    : [];
  const overflow = Number(row.overflowCount);
  const totalBytes = Number(row.totalUncompressedBytes);
  const totalChars = Number(row.totalTextChars);
  return {
    id: row.id,
    productId: typeof row.productId === 'string' ? row.productId : '',
    productName: typeof row.productName === 'string' ? row.productName : '',
    ...(typeof row.diseaseArea === 'string' && row.diseaseArea
      ? { diseaseArea: row.diseaseArea }
      : {}),
    ...(row.scope === 'system' ? { scope: 'system' as const } : {}),
    ...(Array.isArray(row.aliases)
      ? {
          aliases: (row.aliases as unknown[])
            .filter((item: unknown): item is string => typeof item === 'string' && Boolean(item))
            .slice(0, 20),
        }
      : {}),
    ...(typeof row.sourceArchive === 'string' && row.sourceArchive
      ? { sourceArchive: row.sourceArchive }
      : {}),
    ...(row.importSource === 'json' || row.importSource === 'zip'
      ? { importSource: row.importSource }
      : {}),
    fileName: typeof row.fileName === 'string' ? row.fileName : '',
    fileSize: Number(row.fileSize) || 0,
    fileFingerprint: typeof row.fileFingerprint === 'string' ? row.fileFingerprint : '',
    status,
    stage: typeof row.stage === 'string' ? row.stage : 'queue',
    progress: Number(row.progress) || 0,
    totalEntries: Number(row.totalEntries) || entries.length,
    processedEntries: Number(row.processedEntries) || 0,
    indexedCount: Number(row.indexedCount) || 0,
    skippedCount: Number(row.skippedCount) || 0,
    failedCount: Number(row.failedCount) || 0,
    entries,
    ...(Number.isFinite(overflow) && overflow > 0 ? { overflowCount: overflow } : {}),
    ...(Number.isFinite(totalBytes) && totalBytes > 0 ? { totalUncompressedBytes: totalBytes } : {}),
    ...(Number.isFinite(totalChars) && totalChars > 0 ? { totalTextChars: totalChars } : {}),
    ...(typeof row.error === 'string' && row.error ? { error: row.error } : {}),
    createdAt: typeof row.createdAt === 'string' ? row.createdAt : nowIso(),
    updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : nowIso(),
    ...(typeof row.createdBy === 'string' && row.createdBy ? { createdBy: row.createdBy } : {}),
    ...(typeof row.ownerId === 'string' && row.ownerId ? { ownerId: row.ownerId } : {}),
    retryCount: Number(row.retryCount) || 0,
  };
}

/**
 * 产品知识库（ZIP 压缩包）服务：分块上传会话、后台流式解压解析、条目正文存储与摘录读取。
 * 元数据存 app_setting（workshop:kb:*），压缩包分块与条目正文存平台对象存储。
 */
@Injectable()
export class WorkshopKnowledgeBaseService {
  private readonly logger = new Logger(WorkshopKnowledgeBaseService.name);
  /** 进程内单飞：同一知识库同时只跑一个解析任务。 */
  private readonly running = new Map<string, Promise<void>>();

  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly media: WorkshopMediaService,
    private readonly materials: WorkshopMaterialsService,
  ) {}

  // ---------- app_setting 读写 ----------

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

  private async persistRecord(record: ProductKnowledgeBase): Promise<void> {
    await this.writeJson(kbKey(record.id), record);
  }

  private async loadRecord(kbId: string): Promise<ProductKnowledgeBase | null> {
    if (!SAFE_KB_ID.test(kbId)) return null;
    return toRecord(await this.readJson<unknown>(kbKey(kbId)));
  }

  private async loadOwnedRecords(
    userId: string,
    limit: number = OWNER_INDEX_LIMIT,
  ): Promise<ProductKnowledgeBase[]> {
    const index = await this.readJson<StoredOwnerIndex>(ownerKey(userId));
    const rawIds = Array.isArray(index?.ids) ? index.ids : [];
    const ids = rawIds
      .filter((id): id is string => typeof id === 'string' && SAFE_KB_ID.test(id))
      .slice(0, Math.max(1, limit));
    if (!ids.length) return [];
    const rows = await this.db
      .select({ value: appSettingTable.value })
      .from(appSettingTable)
      .where(inArray(appSettingTable.key, ids.map(kbKey)));
    const records: ProductKnowledgeBase[] = [];
    for (const row of rows) {
      const record = toRecord(row.value);
      if (record && record.ownerId === userId) records.push(record);
    }
    return records.sort(
      (a, b) => Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || ''),
    );
  }

  private async addToOwnerIndex(userId: string, kbId: string): Promise<void> {
    const index = await this.readJson<StoredOwnerIndex>(ownerKey(userId));
    const existing = (Array.isArray(index?.ids) ? index.ids : []).filter(
      (id): id is string => typeof id === 'string' && Boolean(id),
    );
    const ids = [kbId, ...existing.filter((id) => id !== kbId)].slice(0, OWNER_INDEX_LIMIT);
    await this.writeJson(ownerKey(userId), { ids } satisfies StoredOwnerIndex);
  }

  private async listUploadSessions(): Promise<StoredKbUpload[]> {
    const rows = await this.db
      .select({ value: appSettingTable.value })
      .from(appSettingTable)
      .where(like(appSettingTable.key, `${UPLOAD_PREFIX}%`))
      .orderBy(desc(appSettingTable.updatedAt))
      .limit(UPLOAD_SESSION_SCAN_LIMIT);
    const sessions: StoredKbUpload[] = [];
    for (const row of rows) {
      const session = toUpload(row.value);
      if (session) sessions.push(session);
    }
    return sessions;
  }

  // ---------- 分块上传 ----------

  private async listStoredChunkRecords(
    uploadId: string,
  ): Promise<Record<string, StoredKbChunk>> {
    const rows = await this.db
      .select({ key: appSettingTable.key, value: appSettingTable.value })
      .from(appSettingTable)
      .where(
        or(
          like(appSettingTable.key, `${chunkPrefix(uploadId)}%`),
          like(appSettingTable.key, `${legacyChunkPrefix(uploadId)}%`),
        ),
      )
      .limit(5000);
    const out: Record<string, StoredKbChunk> = {};
    for (const row of rows) {
      const match = /:(\d+)$/u.exec(row.key);
      const index = match ? match[1] : '';
      if (!index) continue;
      const chunk = toChunkMap({ [index]: row.value })[index];
      if (chunk) out[index] = chunk;
    }
    return out;
  }

  /** 合并旧版会话内嵌分块与独立分块记录，兼容历史上传会话。 */
  private async sessionChunks(session: StoredKbUpload): Promise<Record<string, StoredKbChunk>> {
    const stored = await this.listStoredChunkRecords(session.uploadId);
    const merged: Record<string, StoredKbChunk> = {};
    for (const [index, chunk] of Object.entries(session.chunks || {})) {
      if (chunk?.filePath) merged[index] = chunk;
    }
    for (const [index, chunk] of Object.entries(stored)) {
      if (chunk?.filePath) merged[index] = chunk;
    }
    return merged;
  }

  private async clearStoredChunkRecords(uploadId: string): Promise<void> {
    await this.db
      .delete(appSettingTable)
      .where(
        or(
          like(appSettingTable.key, `${chunkPrefix(uploadId)}%`),
          like(appSettingTable.key, `${legacyChunkPrefix(uploadId)}%`),
        ),
      );
  }

  private async writeStoredChunk(
    uploadId: string,
    index: number,
    stored: { bucketId: string | null; filePath: string },
  ): Promise<void> {
    await this.writeJson(chunkKey(uploadId, index), {
      bucketId: stored.bucketId,
      filePath: stored.filePath,
    });
  }

  private async assertUploadSessionReady(
    actor: Account,
    uploadId: string,
    indexRaw: string,
    buffer: Buffer | undefined,
  ): Promise<{ session: StoredKbUpload; index: number }> {
    const session = await this.loadOwnedSession(actor, uploadId);
    if (session.completed) {
      throw new BadRequestException('该上传会话已完成，无法继续上传分块');
    }
    const rawIndex = String(indexRaw ?? '').trim();
    if (!/^\d+$/u.test(rawIndex)) {
      throw new BadRequestException('上传分块序号无效');
    }
    const index = Number(rawIndex);
    if (!Number.isInteger(index) || index < 0 || index >= session.totalChunks) {
      throw new BadRequestException('上传分块序号不在有效范围内');
    }
    if (!buffer || !buffer.length) {
      throw new BadRequestException('上传的分块内容为空');
    }
    if (buffer.length > session.chunkSize) {
      throw new BadRequestException('上传分块超过单块大小上限');
    }
    return { session, index };
  }

  private async saveSessionChunk(
    session: StoredKbUpload,
    index: number,
    buffer: Buffer,
  ): Promise<KnowledgeBaseUploadSessionView> {
    const objectPath = `workshop-kb/uploads/${session.uploadId}/${index}`;
    const stored = await this.media.putObject(objectPath, buffer, 'application/octet-stream');
    await this.writeStoredChunk(session.uploadId, index, stored);
    const chunks = Object.keys(session.chunks || {}).reduce<Record<string, StoredKbChunk>>(
      (acc, key) => {
        const legacy = session.chunks[key];
        if (legacy?.filePath) acc[key] = legacy;
        return acc;
      },
      { [String(index)]: { bucketId: stored.bucketId, filePath: stored.filePath } },
    );
    return toUploadView({ ...session, updatedAt: nowIso() }, chunks, false);
  }

  async createUploadSession(
    actor: Account,
    input: Record<string, unknown>,
  ): Promise<KnowledgeBaseUploadSessionView> {
    const kind: 'zip' | 'json-import' = input.kind === 'json-import' ? 'json-import' : 'zip';
    const fileName = cleanUploadFileName(input.fileName);
    if (!fileName) {
      throw new BadRequestException(
        kind === 'json-import' ? '请提供预提取 JSON 文件名' : '请提供压缩包文件名',
      );
    }
    if (kind === 'zip' && !ZIP_NAME.test(fileName)) {
      throw new BadRequestException('只支持上传 .zip 格式的产品知识库压缩包');
    }
    if (kind === 'json-import' && !/\.json$/iu.test(fileName)) {
      throw new BadRequestException('只支持导入 .json 格式的预提取知识库文件');
    }
    const fileSize = Math.floor(Number(input.fileSize));
    if (!Number.isFinite(fileSize) || fileSize < 1) {
      throw new BadRequestException('压缩包大小无效，请重新选择文件');
    }
    if (fileSize > KB_MAX_ZIP_BYTES) {
      const limitGb = Math.round(KB_MAX_ZIP_BYTES / (1024 * MB));
      throw new BadRequestException(`压缩包超过 ${limitGb}GB 上限，请拆分后上传`);
    }
    const productId = inputText(input.productId, 120);
    const productName = inputText(input.productName, 200);
    const diseaseArea = inputText(input.diseaseArea, 120);
    if (!productId && !productName) {
      throw new BadRequestException('请先选择或填写关联产品');
    }

    const transport: KnowledgeBaseUploadTransport =
      kind === 'json-import' || input.transport === 'json' ? 'json' : 'multipart';
    const chunkSize = transport === 'json' ? KB_JSON_CHUNK_BYTES : KB_CHUNK_SIZE;
    const now = nowIso();
    const nowMs = Date.parse(now);
    const sessions = await this.listUploadSessions();
    const existing = sessions.find((session: StoredKbUpload): boolean => {
      if (session.ownerId !== actor.userId || session.completed) return false;
      if (session.fileName !== fileName || session.fileSize !== fileSize) return false;
      if (session.chunkSize !== chunkSize) return false;
      if ((session.transport || 'multipart') !== transport) return false;
      if ((session.kind || 'zip') !== kind) return false;
      const sameProduct = productId
        ? session.productId === productId
        : session.productName === productName;
      if (!sameProduct) return false;
      const touched = Date.parse(session.updatedAt || session.createdAt || '');
      return Number.isFinite(touched) && nowMs - touched <= SESSION_TTL_MS;
    });
    if (existing) {
      const resumed: StoredKbUpload = {
        ...existing,
        ...(productName ? { productName } : {}),
        ...(diseaseArea ? { diseaseArea } : {}),
        updatedAt: now,
      };
      await this.writeJson(uploadKey(resumed.uploadId), resumed);
      const chunks = await this.sessionChunks(resumed);
      return toUploadView(resumed, chunks, true);
    }

    const session: StoredKbUpload = {
      uploadId: randomUUID(),
      ownerId: actor.userId,
      fileName,
      fileSize,
      chunkSize,
      totalChunks: Math.max(1, Math.ceil(fileSize / chunkSize)),
      productId,
      productName,
      ...(diseaseArea ? { diseaseArea } : {}),
      transport,
      kind,
      chunks: {},
      completed: false,
      createdAt: now,
      updatedAt: now,
    };
    await this.writeJson(uploadKey(session.uploadId), session);
    return toUploadView(session, {}, false);
  }

  private async loadOwnedSession(
    actor: Account,
    uploadId: string,
  ): Promise<StoredKbUpload> {
    const id = String(uploadId || '').trim();
    if (!SAFE_UPLOAD_ID.test(id)) {
      throw new NotFoundException('上传会话不存在或已过期，请重新开始上传');
    }
    const session = toUpload(await this.readJson<unknown>(uploadKey(id)));
    if (!session) {
      throw new NotFoundException('上传会话不存在或已过期，请重新开始上传');
    }
    if (session.ownerId !== actor.userId) {
      throw new ForbiddenException('只能操作自己的上传会话');
    }
    return session;
  }

  async uploadChunk(
    actor: Account,
    uploadId: string,
    indexRaw: string,
    buffer: Buffer | undefined,
  ): Promise<KnowledgeBaseUploadSessionView> {
    const { session, index } = await this.assertUploadSessionReady(
      actor,
      uploadId,
      indexRaw,
      buffer,
    );
    return this.saveSessionChunk(session, index, buffer as Buffer);
  }

  /** JSON base64 分块上传：避开不支持 multipart 的预览网关，分块写入独立记录避免并发覆盖。 */
  async uploadChunkBase64(
    actor: Account,
    uploadId: string,
    indexRaw: string,
    dataRaw: unknown,
  ): Promise<KnowledgeBaseUploadSessionView> {
    const data = typeof dataRaw === 'string' ? dataRaw.trim() : '';
    if (!data) {
      throw new BadRequestException('分块内容为空，请重试上传');
    }
    if (data.length > Math.ceil((KB_JSON_CHUNK_BYTES * 4) / 3) + 64) {
      throw new BadRequestException('分块超过单块大小上限，请重新上传');
    }
    if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(data)) {
      throw new BadRequestException('分块内容格式错误，请重试上传');
    }
    const buffer = Buffer.from(data, 'base64');
    if (!buffer.length) {
      throw new BadRequestException('分块内容格式错误，请重试上传');
    }
    const { session, index } = await this.assertUploadSessionReady(
      actor,
      uploadId,
      indexRaw,
      buffer,
    );
    return this.saveSessionChunk(session, index, buffer);
  }

  async completeUpload(
    actor: Account,
    uploadId: string,
  ): Promise<KnowledgeBaseCompleteResponse> {
    const session = await this.loadOwnedSession(actor, uploadId);
    if (session.completed && session.knowledgeBaseId) {
      const existing = await this.loadRecord(session.knowledgeBaseId);
      if (existing) return { knowledgeBase: this.publicRecord(existing), duplicate: false };
    }

    const chunks = await this.sessionChunks(session);
    const missing: number[] = [];
    for (let index = 0; index < session.totalChunks; index += 1) {
      const ref = chunks[String(index)];
      if (!ref?.filePath) missing.push(index);
    }
    if (missing.length) {
      throw new BadRequestException(
        `还有 ${missing.length} 个分块尚未上传，请等待上传完成后再提交`,
      );
    }

    if (session.kind === 'json-import') {
      const buffers: Buffer[] = [];
      for (let index = 0; index < session.totalChunks; index += 1) {
        const ref = chunks[String(index)];
        if (!ref?.filePath) {
          throw new BadRequestException('分块记录缺失，请重新上传后再提交');
        }
        buffers.push(await this.media.bufferKey(ref.bucketId, ref.filePath));
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(Buffer.concat(buffers).toString('utf8'));
      } catch {
        throw new BadRequestException('JSON 知识库解析失败，请确认文件是合法 JSON');
      }
      const record = await this.importJsonPayload(actor, parsed);
      for (const ref of Object.values(chunks)) {
        await this.media.removeObject(ref.filePath);
      }
      await this.clearStoredChunkRecords(session.uploadId);
      await this.writeJson(uploadKey(session.uploadId), {
        ...session,
        completed: true,
        knowledgeBaseId: record.id,
        updatedAt: nowIso(),
      });
      return { knowledgeBase: record, duplicate: false };
    }

    const firstRef = chunks['0'];
    const lastRef = chunks[String(session.totalChunks - 1)];
    const firstBuffer = await this.media.bufferKey(firstRef.bucketId, firstRef.filePath);
    const lastBuffer =
      lastRef.filePath === firstRef.filePath
        ? firstBuffer
        : await this.media.bufferKey(lastRef.bucketId, lastRef.filePath);
    const hash = createHash('sha256');
    hash.update(`${session.fileSize}|${session.totalChunks}|`);
    hash.update(firstBuffer);
    hash.update(lastBuffer);
    const fileFingerprint = hash.digest('hex');

    const now = nowIso();
    const owned = await this.loadOwnedRecords(actor.userId);
    const duplicate = owned.find((item: ProductKnowledgeBase): boolean => {
      if (item.status !== 'ready' || !item.fileFingerprint) return false;
      if (item.fileFingerprint !== fileFingerprint) return false;
      return session.productId
        ? item.productId === session.productId
        : item.productName === session.productName;
    });

    if (duplicate) {
      for (const ref of Object.values(chunks)) {
        await this.media.removeObject(ref.filePath);
      }
      await this.clearStoredChunkRecords(session.uploadId);
      const doneSession: StoredKbUpload = {
        ...session,
        completed: true,
        knowledgeBaseId: duplicate.id,
        updatedAt: now,
      };
      await this.writeJson(uploadKey(doneSession.uploadId), doneSession);
      return { knowledgeBase: this.publicRecord(duplicate), duplicate: true };
    }

    const kbId = `kb-${randomUUID().slice(0, 12)}`;
    const record: ProductKnowledgeBase = {
      id: kbId,
      productId: session.productId,
      productName: session.productName,
      ...(session.diseaseArea ? { diseaseArea: session.diseaseArea } : {}),
      fileName: session.fileName,
      fileSize: session.fileSize,
      fileFingerprint,
      status: 'queued',
      stage: 'queue',
      progress: 0,
      totalEntries: 0,
      processedEntries: 0,
      indexedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      entries: [],
      createdAt: now,
      updatedAt: now,
      createdBy: actor.userId,
      ownerId: actor.userId,
      retryCount: 0,
    };
    const source: StoredKbSource = {
      uploadId: session.uploadId,
      chunkSize: session.chunkSize,
      totalChunks: session.totalChunks,
      chunks,
    };
    await this.persistRecord(record);
    await this.writeJson(sourceKey(kbId), source);
    await this.addToOwnerIndex(actor.userId, kbId);
    await this.clearStoredChunkRecords(session.uploadId);
    const doneSession: StoredKbUpload = {
      ...session,
      completed: true,
      knowledgeBaseId: kbId,
      updatedAt: now,
    };
    await this.writeJson(uploadKey(doneSession.uploadId), doneSession);
    void this.startProcessing(kbId);
    return { knowledgeBase: this.publicRecord(record), duplicate: false };
  }

  // ---------- 查询与重试 ----------

  async list(actor: Account): Promise<KnowledgeBaseListResponse> {
    const owned = await this.loadOwnedRecords(actor.userId, LIST_LIMIT);
    const system = await this.listSystemRecords();
    const merged = new Map<string, ProductKnowledgeBase>();
    for (const item of [...system, ...owned]) merged.set(item.id, item);
    const items = [...merged.values()]
      .sort((a, b) => Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || ''))
      .slice(0, LIST_LIMIT);
    for (const item of items) this.reviveIfStale(item);
    return { items: items.map((item: ProductKnowledgeBase) => this.publicRecord(item)) };
  }

  async get(actor: Account, kbId: string): Promise<ProductKnowledgeBase> {
    return this.publicRecord(await this.getAccessible(actor.userId, kbId));
  }

  /** 读取当前用户本人的知识库；不存在或属于他人统一返回 404，不泄漏他人数据。 */
  async getOwned(userId: string, kbId: string): Promise<ProductKnowledgeBase> {
    return this.requireOwned(userId, kbId, true);
  }

  /** 系统预置知识库全员可读；个人知识库仍按归属隔离。 */
  async getAccessible(userId: string, kbId: string): Promise<ProductKnowledgeBase> {
    const record = await this.loadRecord(String(kbId || '').trim());
    if (!record || (!kbIsSystem(record) && record.ownerId !== userId)) {
      throw new NotFoundException('找不到该产品知识库，或知识库已被删除');
    }
    this.reviveIfStale(record);
    return record;
  }

  private async requireOwned(
    userId: string,
    kbId: string,
    revive: boolean,
  ): Promise<ProductKnowledgeBase> {
    const record = await this.loadRecord(String(kbId || '').trim());
    if (!record || record.ownerId !== userId) {
      throw new NotFoundException('找不到该产品知识库，或知识库已被删除');
    }
    if (revive) this.reviveIfStale(record);
    return record;
  }

  async retry(actor: Account, kbId: string): Promise<ProductKnowledgeBase> {
    const record = await this.loadRecord(String(kbId || '').trim());
    if (!record) {
      throw new NotFoundException('找不到该产品知识库，或知识库已被删除');
    }
    if (kbIsSystem(record)) {
      if (actor.role !== 'developer') {
        throw new ForbiddenException('系统预置知识库只能由开发者维护');
      }
    } else if (record.ownerId !== actor.userId) {
      throw new NotFoundException('找不到该产品知识库，或知识库已被删除');
    }
    if (record.importSource === 'json') {
      throw new BadRequestException('预提取 JSON 知识库无需重新解析，请重新导入新版本');
    }
    if (record.status === 'parsing') {
      throw new ConflictException('知识库正在解析中，请稍后再试');
    }
    const next: ProductKnowledgeBase = {
      ...record,
      status: 'queued',
      stage: 'queue',
      progress: 0,
      processedEntries: 0,
      retryCount: (record.retryCount || 0) + 1,
      updatedAt: nowIso(),
    };
    delete next.error;
    await this.persistRecord(next);
    void this.startProcessing(next.id);
    return this.publicRecord(next);
  }

  // ---------- 系统预置共享知识库 ----------

  private async readSystemIndex(): Promise<string[]> {
    const index = await this.readJson<StoredOwnerIndex>(KB_SYSTEM_INDEX_KEY);
    return (Array.isArray(index?.ids) ? index.ids : []).filter(
      (id): id is string => typeof id === 'string' && SAFE_KB_ID.test(id),
    );
  }

  private async writeSystemIndex(ids: string[]): Promise<void> {
    await this.writeJson(KB_SYSTEM_INDEX_KEY, { ids } satisfies StoredOwnerIndex);
  }

  private async addToSystemIndex(kbId: string): Promise<void> {
    const ids = await this.readSystemIndex();
    await this.writeSystemIndex(
      [kbId, ...ids.filter((id) => id !== kbId)].slice(0, OWNER_INDEX_LIMIT),
    );
  }

  private async removeFromSystemIndex(kbId: string): Promise<void> {
    const ids = await this.readSystemIndex();
    if (!ids.includes(kbId)) return;
    await this.writeSystemIndex(ids.filter((id) => id !== kbId));
  }

  private async removeFromOwnerIndex(userId: string, kbId: string): Promise<void> {
    if (!userId) return;
    const index = await this.readJson<StoredOwnerIndex>(ownerKey(userId));
    const ids = (Array.isArray(index?.ids) ? index.ids : []).filter(
      (id): id is string => typeof id === 'string' && Boolean(id),
    );
    if (!ids.includes(kbId)) return;
    await this.writeJson(ownerKey(userId), { ids: ids.filter((id) => id !== kbId) });
  }

  private async listSystemRecords(): Promise<ProductKnowledgeBase[]> {
    const ids = await this.readSystemIndex();
    if (!ids.length) return [];
    const rows = await this.db
      .select({ value: appSettingTable.value })
      .from(appSettingTable)
      .where(inArray(appSettingTable.key, ids.map(kbKey)));
    const records: ProductKnowledgeBase[] = [];
    for (const row of rows) {
      const record = toRecord(row.value);
      if (record && kbIsSystem(record)) records.push(record);
    }
    return records.sort(
      (a, b) => Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || ''),
    );
  }

  /** 按产品匹配可用的系统预置知识库（ready 且有已读取资料），取最近更新的一份。 */
  async findSystemForProduct(product: {
    productId?: string;
    productName?: string;
    aliases?: string[];
  }): Promise<ProductKnowledgeBase | null> {
    const records = await this.listSystemRecords();
    const matched = records.filter(
      (record) =>
        record.status === 'ready' &&
        (record.indexedCount || 0) > 0 &&
        kbMatchesProduct(record, product),
    );
    return matched[0] || null;
  }

  /** 开发者导入预提取 JSON 知识库：正文存对象存储，索引元数据落库，覆盖同产品旧版本。 */
  async importJsonPayload(actor: Account, raw: unknown): Promise<ProductKnowledgeBase> {
    const validation = normalizeKbJsonImport(raw);
    if (validation.ok === false) {
      throw new BadRequestException(validation.error);
    }
    const payload = validation.payload;
    const previous = (await this.listSystemRecords()).filter(
      (record) => record.productId === payload.productId,
    );
    for (const old of previous) {
      await this.deleteKbInternal(old);
    }
    const kbId = `kb-${randomUUID().slice(0, 12)}`;
    const now = nowIso();
    const entries: StoredKnowledgeBaseEntry[] = [];
    let indexedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    let totalTextChars = 0;
    let totalBytes = 0;
    for (const item of payload.entries) {
      totalBytes += item.size;
      if (item.status === 'indexed' && item.text) {
        const stored = await this.media.putObject(
          textObjectPath(kbId, item.id),
          Buffer.from(item.text, 'utf8'),
          'text/plain; charset=utf-8',
        );
        entries.push({
          id: item.id,
          path: item.path,
          name: item.name,
          ext: item.ext,
          size: item.size,
          textChars: item.textChars,
          storedChars: item.storedChars,
          status: 'indexed',
          title: item.title,
          excerpt: item.excerpt || kbExcerpt(item.text),
          keywords: kbEntryKeywords(item.text),
          ...(item.reason ? { reason: item.reason } : {}),
          textFile: { bucketId: stored.bucketId, filePath: stored.filePath },
        });
        indexedCount += 1;
        totalTextChars += item.storedChars;
      } else {
        entries.push({
          id: item.id,
          path: item.path,
          name: item.name,
          ext: item.ext,
          size: item.size,
          textChars: item.textChars,
          storedChars: 0,
          status: item.status,
          title: item.title,
          ...(item.reason ? { reason: item.reason } : {}),
          ...(item.excerpt ? { excerpt: item.excerpt } : {}),
        });
        if (item.status === 'failed') failedCount += 1;
        else skippedCount += 1;
      }
    }
    const record: ProductKnowledgeBase = {
      id: kbId,
      productId: payload.productId,
      productName: payload.productName,
      scope: 'system',
      aliases: payload.aliases,
      ...(payload.sourceArchive ? { sourceArchive: payload.sourceArchive } : {}),
      importSource: 'json',
      fileName: payload.sourceArchive || `${payload.productName}预提取知识库.json`,
      fileSize: totalBytes,
      fileFingerprint: createHash('sha256')
        .update(`${payload.productId}|${payload.entries.length}|${totalTextChars}`)
        .digest('hex'),
      status: 'ready',
      stage: 'done',
      progress: 100,
      totalEntries: entries.length,
      processedEntries: entries.length,
      indexedCount,
      skippedCount,
      failedCount,
      entries,
      totalTextChars,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.userId,
      ownerId: actor.userId,
      retryCount: 0,
    };
    await this.persistRecord(record);
    await this.addToSystemIndex(kbId);
    this.logger.log(
      `系统产品知识库已导入 ${kbId}：${payload.productName}（${indexedCount} 份正文，替换 ${previous.length} 份旧版本）`,
    );
    return this.publicRecord(record);
  }

  /** 开发者删除知识库：仅限系统预置或失败的旧记录；清理正文对象与索引。 */
  async removeKb(actor: Account, kbId: string): Promise<{ deleted: boolean; id: string }> {
    const record = await this.loadRecord(String(kbId || '').trim());
    if (!record) {
      throw new NotFoundException('找不到该产品知识库，或知识库已被删除');
    }
    if (!kbIsSystem(record) && record.status !== 'failed') {
      throw new BadRequestException('只能删除系统预置知识库或解析失败的旧知识库');
    }
    await this.deleteKbInternal(record);
    this.logger.log(`知识库已删除 ${record.id}（操作人 ${actor.userId}）`);
    return { deleted: true, id: record.id };
  }

  private async deleteKbInternal(record: ProductKnowledgeBase): Promise<void> {
    for (const entry of (record.entries || []) as StoredKnowledgeBaseEntry[]) {
      const location = entry.textFile;
      const path = location?.filePath || textObjectPath(record.id, entry.id);
      if (entry.status !== 'indexed' && !location) continue;
      try {
        await this.media.removeObject(path);
      } catch (error) {
        this.logger.warn(
          `知识库正文对象清理失败 ${record.id}/${entry.id}：${errorText(error)}`,
        );
      }
    }
    await this.db.delete(appSettingTable).where(eq(appSettingTable.key, kbKey(record.id)));
    await this.db.delete(appSettingTable).where(eq(appSettingTable.key, sourceKey(record.id)));
    await this.removeFromSystemIndex(record.id);
    await this.removeFromOwnerIndex(record.ownerId || '', record.id);
  }

  /** 开发者管理列表：全部系统预置知识库（含失败记录）。 */
  async listSystemForAdmin(): Promise<KnowledgeBaseListResponse> {
    const items = await this.listSystemRecords();
    return { items: items.map((item: ProductKnowledgeBase) => this.publicRecord(item)) };
  }

  /** 读取若干条目的正文文本（对象存储 workshop-kb/<kbId>/text/<entryId>.txt）。 */
  async readEntryTexts(kbId: string, entryIds: string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    if (!SAFE_KB_ID.test(kbId)) return out;
    const unique = [
      ...new Set(
        entryIds.filter((id) => typeof id === 'string' && SAFE_ENTRY_ID.test(id)),
      ),
    ].slice(0, 24);
    if (!unique.length) return out;
    const raw = await this.readJson<{ entries?: StoredKnowledgeBaseEntry[] }>(kbKey(kbId));
    const locations = new Map<string, KbTextLocation>();
    for (const entry of raw?.entries || []) {
      if (entry?.id && entry.textFile?.filePath) locations.set(entry.id, entry.textFile);
    }
    const results = await Promise.all(
      unique.map(async (entryId): Promise<{ entryId: string; text: string }> => {
        try {
          const location = locations.get(entryId);
          const buffer = location
            ? await this.media.bufferKey(location.bucketId, location.filePath)
            : await this.media.bufferKey(null, textObjectPath(kbId, entryId));
          return { entryId, text: buffer.toString('utf8') };
        } catch (error) {
          this.logger.warn(
            `知识库条目正文读取失败 ${kbId}/${entryId}：${errorText(error)}`,
          );
          return { entryId, text: '' };
        }
      }),
    );
    for (const item of results) out[item.entryId] = item.text;
    return out;
  }

  private reviveIfStale(record: ProductKnowledgeBase): void {
    if (record.status !== 'queued' && record.status !== 'parsing') return;
    const updated = Date.parse(record.updatedAt || record.createdAt || '');
    if (!Number.isFinite(updated)) return;
    if (Date.now() - updated < STALE_PROCESSING_MS) return;
    void this.startProcessing(record.id);
  }

  // ---------- 后台解析 ----------

  /** 启动（或复用）后台解析：同一知识库进程内单飞，任何异常都落库为 failed，不向调用方抛错。 */
  startProcessing(kbId: string): Promise<void> {
    const existing = this.running.get(kbId);
    if (existing) return existing;
    const task: Promise<void> = this.processKnowledgeBase(kbId)
      .catch(async (error: unknown): Promise<void> => {
        await this.markFailed(kbId, error);
      })
      .finally((): void => {
        this.running.delete(kbId);
      });
    this.running.set(kbId, task);
    return task;
  }

  private publicRecord(record: ProductKnowledgeBase): ProductKnowledgeBase {
    return {
      ...record,
      entries: (record.entries as StoredKnowledgeBaseEntry[]).map(
        (entry: StoredKnowledgeBaseEntry): KnowledgeBaseEntry => {
          const { textFile: _textFile, ...rest } = entry;
          return rest;
        },
      ),
    };
  }

  private async markFailed(kbId: string, error: unknown): Promise<void> {
    const message = errorText(error);
    this.logger.error(
      `产品知识库解析异常（${kbId}）：${message}`,
      error instanceof Error ? error.stack : undefined,
    );
    try {
      const record = await this.loadRecord(kbId);
      if (!record || record.status === 'ready') return;
      await this.persistRecord({
        ...record,
        status: 'failed',
        stage: 'failed',
        error: `解析失败：${message.slice(0, 200)}`,
        updatedAt: nowIso(),
      });
    } catch (persistError) {
      this.logger.error(
        `产品知识库失败状态写入失败（${kbId}）：${errorText(persistError)}`,
      );
    }
  }

  private async processKnowledgeBase(kbId: string): Promise<void> {
    const record = await this.loadRecord(kbId);
    if (!record || record.status === 'ready') return;
    const source = await this.readJson<StoredKbSource>(sourceKey(kbId));
    const chunkCount = Number(source?.totalChunks) || 0;
    if (!source || chunkCount < 1) {
      await this.persistRecord({
        ...record,
        status: 'failed',
        stage: 'failed',
        progress: 0,
        error: '上传分块记录缺失，请重新上传产品资料压缩包',
        updatedAt: nowIso(),
      });
      return;
    }

    const fileSize = Math.max(1, Number(record.fileSize) || 0);
    let current: ProductKnowledgeBase = {
      ...record,
      status: 'parsing',
      stage: 'assemble',
      progress: Math.max(10, Math.min(95, Number(record.progress) || 10)),
      processedEntries: 0,
      updatedAt: nowIso(),
    };
    delete current.error;
    await this.persistRecord(current);

    const entryMap = new Map<string, KnowledgeBaseEntry>();
    const order: string[] = [];
    for (const entry of record.entries || []) {
      if (!entry?.id || entryMap.has(entry.id)) continue;
      entryMap.set(entry.id, entry);
      order.push(entry.id);
    }
    const setEntry = (entry: KnowledgeBaseEntry): void => {
      if (!entryMap.has(entry.id)) order.push(entry.id);
      entryMap.set(entry.id, entry);
    };
    const snapshotEntries = (): KnowledgeBaseEntry[] => {
      const list: KnowledgeBaseEntry[] = [];
      for (const id of order) {
        const hit = entryMap.get(id);
        if (hit) list.push(hit);
      }
      return list;
    };

    let consumedBytes = 0;
    let declaredBytes = 0;
    let actualBytes = 0;
    let seenEntries = 0;
    let resolvedCount = 0;
    let aborted = false;
    let abortReason = '';
    let lastPersistAt = Date.now();
    let currentStage = 'entries';
    const ready: KbEntryWork[] = [];
    const openRef: { current: KbOpenWork | null } = { current: null };

    const checkSafety = (): void => {
      if (aborted) return;
      const declared = Math.max(declaredBytes, actualBytes);
      const safety = checkKbArchiveSafety({
        zipBytes: fileSize,
        entryCount: seenEntries,
        declaredUncompressedBytes: declared,
      });
      if (!safety.ok) {
        aborted = true;
        abortReason = safety.reason || '压缩包安全检查未通过，已中止解析';
      }
    };

    const persistProgress = async (stage: string, force: boolean): Promise<void> => {
      const now = Date.now();
      if (!force && now - lastPersistAt < PERSIST_INTERVAL_MS) return;
      lastPersistAt = now;
      const ratio = fileSize > 0 ? Math.min(1, consumedBytes / fileSize) : 0;
      const mapped = Math.max(10, Math.min(95, Math.round(10 + ratio * 85)));
      current = {
        ...current,
        stage,
        progress: Math.max(Number(current.progress) || 0, mapped),
        totalEntries: Math.max(seenEntries, order.length),
        processedEntries: resolvedCount,
        entries: snapshotEntries(),
        updatedAt: new Date(now).toISOString(),
      };
      try {
        await this.persistRecord(current);
      } catch (error) {
        this.logger.warn(`产品知识库进度写入失败（${kbId}）：${errorText(error)}`);
      }
    };

    const drainReady = async (): Promise<void> => {
      while (ready.length && !aborted) {
        const work = ready.shift();
        if (!work) break;
        currentStage = 'extract';
        try {
          setEntry(await this.buildEntry(kbId, work));
        } catch (error) {
          this.logger.warn(
            `产品知识库条目解析异常 ${work.path}：${errorText(error)}`,
          );
          setEntry({
            id: work.entryId,
            path: work.path,
            name: work.name,
            ext: work.ext,
            size: work.size,
            textChars: 0,
            storedChars: 0,
            status: 'failed',
            reason: `解析失败：${errorText(error).slice(0, 60)}`,
            title: kbEntryTitle(work.path),
          });
        }
        resolvedCount += 1;
        await persistProgress('extract', false);
      }
    };

    const unzip = new Unzip();
    unzip.register(UnzipInflate);
    unzip.onfile = (file: UnzipFile): void => {
      seenEntries += 1;
      const rawPath = String(file.name || '');
      const declaredSize = Number(file.originalSize);
      const size =
        Number.isFinite(declaredSize) && declaredSize > 0 ? Math.round(declaredSize) : 0;
      declaredBytes += size;
      checkSafety();

      const pathCheck = sanitizeKbEntryPath(rawPath);
      const fallbackPath = rawPath.replace(CONTROL_CHARS, '').slice(0, 400);
      const path = pathCheck.safe ? pathCheck.path : fallbackPath;
      const idSource = pathCheck.safe ? pathCheck.path : rawPath;
      const entryId = `d-${sha1Hex(idSource).slice(0, 12)}`;
      const name = path.split('/').pop() || path || '未命名条目';
      const ext = kbEntryExtension(path);
      const existing = entryMap.get(entryId);
      const alreadySettled = Boolean(
        existing && (existing.status === 'indexed' || existing.status === 'skipped'),
      );

      const consumeOnly = (): void => {
        file.ondata = (): void => undefined;
        try {
          file.start();
        } catch {
          // 已跳过/已处理条目只需消费压缩包数据，解码失败不影响整体
        }
      };
      const recordSkip = (reason: string, status: KbEntryStatus = 'skipped'): void => {
        if (!alreadySettled) {
          setEntry({
            id: entryId,
            path,
            name,
            ext,
            size,
            textChars: 0,
            storedChars: 0,
            status,
            reason,
            title: kbEntryTitle(path),
          });
        }
        resolvedCount += 1;
        consumeOnly();
      };

      if (seenEntries > KB_MAX_ENTRIES) {
        recordSkip(`超过解析上限 ${KB_MAX_ENTRIES} 项，已跳过`);
        return;
      }
      if (!pathCheck.safe) {
        recordSkip(pathCheck.reason || '压缩包条目路径不安全，已跳过');
        return;
      }
      const decision = classifyKbEntry({
        path,
        size,
        isDirectory: rawPath.endsWith('/'),
      });
      if (decision.action === 'skip') {
        recordSkip(decision.reason || '该条目未纳入解析');
        return;
      }
      if (alreadySettled) {
        resolvedCount += 1;
        consumeOnly();
        return;
      }

      const work: KbEntryWork = {
        entryId,
        path,
        name: decision.name || name,
        ext: decision.ext || ext,
        size,
        chunks: [],
        bytes: 0,
        tooLarge: false,
        discard: false,
        error: null,
      };
      const holder: KbOpenWork = { work, settled: false };
      openRef.current = holder;
      const settle = (): void => {
        if (holder.settled) return;
        holder.settled = true;
        ready.push(work);
      };
      file.ondata = (err: FlateError | null, chunk: Uint8Array, final: boolean): void => {
        if (err) {
          if (!work.error) work.error = err.message || '解压出错';
          work.discard = true;
          work.chunks = [];
          settle();
          return;
        }
        if (chunk && chunk.length) {
          actualBytes += chunk.length;
          if (!work.discard && !aborted) {
            work.bytes += chunk.length;
            if (work.bytes > KB_MAX_ENTRY_BYTES) {
              work.tooLarge = true;
              work.discard = true;
              work.chunks = [];
            } else {
              work.chunks.push(Buffer.from(chunk));
            }
          }
          checkSafety();
        }
        if (final) settle();
      };
      try {
        file.start();
      } catch {
        work.error = '不支持的压缩方式或文件已损坏';
        settle();
      }
    };

    try {
      for (let index = 0; index < chunkCount && !aborted; index += 1) {
        const ref = source.chunks[String(index)];
        if (!ref?.filePath) {
          aborted = true;
          abortReason = `第 ${index + 1} 个分块缺失，无法继续解析`;
          break;
        }
        const stream: AsyncIterable<Uint8Array> = await this.media.streamKey(
          ref.bucketId,
          ref.filePath,
        );
        for await (const raw of stream) {
          if (aborted) break;
          const buffer: Buffer = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
          consumedBytes += buffer.length;
          try {
            unzip.push(buffer, false);
          } catch (error) {
            aborted = true;
            abortReason = `解析失败：${errorText(error).slice(0, 80)}`;
            break;
          }
          await drainReady();
          if (aborted) break;
          await persistProgress(currentStage, false);
        }
        if (!aborted) await drainReady();
      }
      if (!aborted) {
        try {
          unzip.push(new Uint8Array(0), true);
        } catch (error) {
          aborted = true;
          abortReason = `解析失败：${errorText(error).slice(0, 80)}`;
        }
      }
    } catch (error) {
      aborted = true;
      abortReason = `解析失败：${errorText(error).slice(0, 80)}`;
    }

    const dangling = openRef.current;
    if (dangling && !dangling.settled) {
      dangling.settled = true;
      if (!dangling.work.error) dangling.work.error = '压缩包数据不完整，未能完整读取该条目';
      ready.push(dangling.work);
    }
    if (!aborted) await drainReady();

    if (aborted) {
      const failed: ProductKnowledgeBase = {
        ...current,
        entries: snapshotEntries(),
        totalEntries: Math.max(seenEntries, order.length),
        processedEntries: resolvedCount,
        status: 'failed',
        stage: 'failed',
        error: abortReason || '解析失败',
        updatedAt: nowIso(),
      };
      await this.persistRecord(failed);
      return;
    }

    currentStage = 'finalize';
    await persistProgress('finalize', true);

    const finalEntries = snapshotEntries();
    let indexedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    let totalTextChars = 0;
    let overflowCount = 0;
    for (const entry of finalEntries) {
      if (entry.status === 'indexed') indexedCount += 1;
      else if (entry.status === 'skipped') skippedCount += 1;
      else failedCount += 1;
      totalTextChars += Number(entry.textChars) || 0;
      if (entry.status === 'skipped' && (entry.reason || '').includes('超过解析上限')) {
        overflowCount += 1;
      }
    }
    const done: ProductKnowledgeBase = {
      ...current,
      entries: finalEntries,
      totalEntries: finalEntries.length,
      processedEntries: finalEntries.length,
      indexedCount,
      skippedCount,
      failedCount,
      ...(overflowCount > 0 ? { overflowCount } : {}),
      totalUncompressedBytes: Math.max(declaredBytes, actualBytes),
      totalTextChars,
      status: 'ready',
      stage: 'done',
      progress: 100,
      updatedAt: nowIso(),
    };
    delete done.error;
    await this.persistRecord(done);
  }

  /** 把单个条目的缓冲转成可入库的索引条目：提取正文、截断并写正文对象。 */
  private async buildEntry(kbId: string, work: KbEntryWork): Promise<StoredKnowledgeBaseEntry> {
    const base: KnowledgeBaseEntry = {
      id: work.entryId,
      path: work.path,
      name: work.name,
      ext: work.ext,
      size: work.size,
      textChars: 0,
      storedChars: 0,
      status: 'failed',
      title: kbEntryTitle(work.path),
    };
    if (work.error) {
      return { ...base, status: 'failed', reason: `解析失败：${work.error}` };
    }
    if (work.tooLarge) {
      const limitMb = Math.round(KB_MAX_ENTRY_BYTES / MB);
      return { ...base, status: 'skipped', reason: `单文件超过 ${limitMb}MB 上限，已跳过` };
    }
    const buffer = work.chunks.length ? Buffer.concat(work.chunks) : Buffer.alloc(0);
    work.chunks = [];
    if (!buffer.length) {
      return { ...base, status: 'skipped', reason: '空文件' };
    }
    let rawText = '';
    try {
      rawText = await this.materials.extractEntryText(work.path, buffer);
    } catch (error) {
      return {
        ...base,
        status: 'failed',
        reason: `解析失败：${errorText(error).slice(0, 80)}`,
      };
    }
    const clean = String(rawText || '').trim();
    if (!clean) {
      return { ...base, status: 'skipped', reason: '未提取到正文' };
    }
    const clipped = kbClipText(clean, KB_MAX_ENTRY_TEXT_CHARS);
    let textFile: KbTextLocation;
    try {
      const stored = await this.media.putObject(
        textObjectPath(kbId, work.entryId),
        Buffer.from(clipped.text, 'utf8'),
        'text/plain; charset=utf-8',
      );
      textFile = { bucketId: stored.bucketId, filePath: stored.filePath };
    } catch (error) {
      return {
        ...base,
        status: 'failed',
        reason: `解析失败：正文存储失败（${errorText(error).slice(0, 60)}）`,
      };
    }
    return {
      ...base,
      textChars: clean.length,
      storedChars: clipped.text.length,
      status: 'indexed',
      title: kbEntryTitle(work.path, clean),
      excerpt: kbExcerpt(clean),
      keywords: kbEntryKeywords(clean),
      ...(clipped.truncated ? { textTruncated: true } : {}),
      textFile,
    };
  }
}
