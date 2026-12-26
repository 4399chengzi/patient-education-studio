import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import AdmZip from 'adm-zip';
import mammoth from 'mammoth';
import { basename, extname } from 'node:path';
import { PDFParse } from 'pdf-parse';
import { WorkshopMediaService, mediaMime } from './workshop.media.service';
import { WorkshopStore, recordEvent } from './workshop.store';
import {
  emptyReferencePrecheck,
  normalizePreparation,
} from '../../../shared/preparation';
import type {
  IngestionState,
  MaterialFile,
  MaterialSource,
  WorkshopProjectBody,
} from './workshop.types';

export interface UploadedMaterial {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/** 项目主体；`store.create` 会附带 id，`store.get` 不带，因此 id 可选 */
type MaterialBody = WorkshopProjectBody & { id?: string };

interface MaterialDocument {
  name: string;
  text: string;
  chars: number;
}

interface ParsedMaterial {
  files: MaterialFile[];
  documents: MaterialDocument[];
  truncated: boolean;
}

const MAX_UPLOAD_FILES = 10;
const MAX_UPLOAD_BYTES = 120 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 500;
const MAX_ZIP_DOCUMENTS = 60;
const MAX_ENTRY_BYTES = 24 * 1024 * 1024;
const MAX_ENTRY_TEXT = 180_000;
const MAX_TOTAL_TEXT = 2_000_000;
const MAX_SOURCE_RECORDS = 20;
const MAX_MATERIALS_TEXT = 120_000;
const MODEL_CONTEXT = 620_000;
const UNREAD_STATUS = '已索引（未做文字识别）';
const TEXT_EXT = new Set(['.md', '.txt', '.csv', '.json', '.html', '.htm']);
const DOCUMENT_EXT = new Set(['.pdf', '.docx', '.pptx']);
const MEDIA_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.mp4',
  '.mov',
  '.m4v',
  '.mp3',
  '.wav',
  '.m4a',
  '.aac',
]);

const newId = (): string => globalThis.crypto.randomUUID();
const nowIso = (): string => new Date().toISOString();

function normalize(value: string): string {
  return value.replace(/\u0000/g, '').replace(/\r\n/g, '\n').trim();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// multipart 里的文件名常被按 latin1 解码，中文会变乱码，这里还原成 UTF-8
function decodeName(name: string): string {
  const raw = String(name || '');
  if (!/[\u00c0-\u00ff]/.test(raw)) return raw;
  const fixed = Buffer.from(raw, 'latin1').toString('utf8');
  return fixed.includes('\ufffd') ? raw : fixed;
}

function cleanName(name: string): string {
  const cleaned = basename(decodeName(name || '资料'))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_')
    .slice(0, 180);
  return cleaned || '资料';
}

/** 压缩包内条目优先级：浅层、核心资料、结构化文本优先 */
function entryScore(name: string): number {
  const value = String(name).toLowerCase();
  let points = value.includes('/') ? 0 : 30;
  const keywords = [
    '说明书',
    '产品',
    '知识库',
    '核心',
    '手册',
    '指南',
    '共识',
    '适应症',
    '用法',
    '安全',
    '禁忌',
  ];
  for (const word of keywords) {
    if (value.includes(word)) points += 12;
  }
  if (extname(value) === '.md') points += 35;
  if (extname(value) === '.txt') points += 25;
  if (extname(value) === '.docx') points += 18;
  if (extname(value) === '.pptx') points += 14;
  if (extname(value) === '.pdf') points += 10;
  return points;
}

function readDocumentList(value: unknown): MaterialDocument[] {
  if (!Array.isArray(value)) return [];
  const list: MaterialDocument[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const row = item as Record<string, unknown>;
    if (typeof row.name !== 'string' || typeof row.text !== 'string') continue;
    list.push({
      name: row.name,
      text: row.text,
      chars: typeof row.chars === 'number' ? row.chars : row.text.length,
    });
  }
  return list;
}

@Injectable()
export class WorkshopMaterialsService {
  private readonly logger = new Logger(WorkshopMaterialsService.name);

  constructor(
    private readonly store: WorkshopStore,
    private readonly media: WorkshopMediaService,
  ) {}

  async ingest(
    userId: string,
    projectId: string,
    files: UploadedMaterial[],
    options: { skipPreparationReference?: boolean } = {},
  ): Promise<{ sources: MaterialSource[]; ingestion: IngestionState }> {
    const incoming: UploadedMaterial[] = Array.isArray(files)
      ? files.filter((file) => Boolean(file))
      : [];
    if (!incoming.length) throw new BadRequestException('请选择至少一个资料文件');
    if (incoming.length > MAX_UPLOAD_FILES) {
      throw new BadRequestException(
        `单次最多上传 ${MAX_UPLOAD_FILES} 个资料文件，请分批上传`,
      );
    }
    for (const file of incoming) {
      const size = file.buffer ? file.buffer.length : Number(file.size || 0);
      if (size > MAX_UPLOAD_BYTES) {
        throw new BadRequestException(
          `${cleanName(file.originalname)} 超过 120MB 单文件限制，请压缩或拆分后再上传`,
        );
      }
    }

    const startedAt = nowIso();
    const total = incoming.length;
    await this.store.update(userId, projectId, (body) => {
      body.ingestion = {
        status: 'uploading',
        progress: 5,
        message: '正在接收资料…',
        startedAt,
        fileCount: total,
        parsedCount: 0,
      };
      return null;
    });
    await this.store.update(userId, projectId, (body) => {
      body.ingestion = {
        status: 'parsing',
        progress: 55,
        message: '正在展开压缩包并提取正文…',
        startedAt,
        fileCount: total,
        parsedCount: 0,
      };
      return null;
    });

    const added: MaterialSource[] = [];
    const failures: string[] = [];
    let done = 0;
    let parsedSoFar = 0;

    for (const file of incoming) {
      const name = cleanName(file.originalname);
      const suffix = extname(name).toLowerCase();
      const buffer = file.buffer ?? Buffer.alloc(0);
      const mime = file.mimetype || mediaMime(name);
      const storedAs = `source-${newId()}${suffix}`;
      try {
        await this.media.put(userId, projectId, storedAs, buffer, mime);
      } catch (error) {
        this.logger.error(`资料入对象存储失败 ${name}：${errorMessage(error)}`);
        failures.push(`${name}（存储失败）`);
        done += 1;
        await this.trackParsing(userId, projectId, startedAt, total, done, parsedSoFar);
        continue;
      }

      let parsed: ParsedMaterial;
      try {
        parsed = await this.inspectMaterial(name, suffix, buffer);
      } catch (error) {
        this.logger.warn(`资料解析失败 ${name}：${errorMessage(error)}`);
        failures.push(`${name}（无法解析）`);
        parsed = {
          files: [
            {
              name,
              type: suffix.slice(1) || 'file',
              size: buffer.length,
              status: '解析失败',
            },
          ],
          documents: [],
          truncated: false,
        };
      }

      const sourceId = newId();
      let documentStore: string | undefined;
      if (parsed.documents.length) {
        const textName = `source-text-${sourceId}.json`;
        try {
          await this.media.put(
            userId,
            projectId,
            textName,
            Buffer.from(JSON.stringify(parsed.documents), 'utf8'),
            'application/json; charset=utf-8',
          );
          documentStore = textName;
        } catch (error) {
          this.logger.warn(`资料正文暂存失败 ${name}：${errorMessage(error)}`);
        }
      }

      added.push({
        id: sourceId,
        name,
        storedAs,
        size: buffer.length,
        mime,
        files: parsed.files,
        documentStore,
        documentCount: parsed.documents.length,
        truncated: parsed.truncated,
        addedAt: nowIso(),
      });
      parsedSoFar += parsed.files.filter(
        (item: MaterialFile) => item.status === '已解析',
      ).length;
      done += 1;
      await this.trackParsing(userId, projectId, startedAt, total, done, parsedSoFar);
    }

    if (!added.length) {
      const reason = failures.length
        ? failures.join('、')
        : '没有可用的文件';
      await this.failIngestion(
        userId,
        projectId,
        `资料接收失败：${reason}`,
        startedAt,
        total,
      );
      throw new ServiceUnavailableException(
        '资料存储服务暂时不可用，请稍后重试',
      );
    }

    const { result } = await this.store.update(userId, projectId, (body) => {
      body.sources = [...(body.sources || []), ...added].slice(
        -MAX_SOURCE_RECORDS,
      );
      this.registerMaterials(body, added);
      if (options.skipPreparationReference !== true) {
        this.registerPreparationReferences(body, added);
      }
      const fileCount = body.sources.reduce(
        (sum: number, source: MaterialSource) => sum + (source.files || []).length,
        0,
      );
      const parsedCount = body.sources.reduce(
        (sum: number, source: MaterialSource) =>
          sum +
          (source.files || []).filter((item: MaterialFile) => item.status === '已解析')
            .length,
        0,
      );
      const failed = failures.length > 0;
      const message = failed
        ? `资料解析未全部完成：${failures.join('、')}；已成功的文件已保留`
        : `已识别 ${fileCount} 个文件，提取 ${parsedCount} 份正文`;
      const ingestion: IngestionState = {
        status: failed ? 'failed' : 'ready',
        progress: 100,
        message,
        startedAt,
        fileCount,
        parsedCount,
        completedAt: nowIso(),
      };
      body.ingestion = ingestion;
      recordEvent(
        body,
        failed
          ? `已接收 ${added.length} 个资料，其中 ${failures.length} 个未能解析`
          : `已接收 ${added.length} 个资料，识别 ${fileCount} 个文件、提取 ${parsedCount} 份正文`,
        failed ? 'warning' : 'info',
      );
      return ingestion;
    });

    return { sources: added, ingestion: result };
  }

  /** 上传的每份资料自动成为 STEP 00 的「上传资料」引用；旧项目无 preparation 时不强塞。 */
  private registerPreparationReferences(
    body: WorkshopProjectBody,
    added: MaterialSource[],
  ): void {
    const preparation = body.preparation;
    if (!preparation || body.strategyPlan) return;
    const existing = new Set(
      (preparation.references || [])
        .filter((reference) => reference.sourceId)
        .map((reference) => reference.sourceId),
    );
    const now = nowIso();
    const fresh = added
      .filter((source) => !existing.has(source.id))
      .map((source) => ({
        id: `ref-${source.id}`,
        kind: 'uploaded' as const,
        title: source.name,
        sourceType: 'OTHER' as const,
        sourceId: source.id,
        sourceName: source.name,
        included: true,
        addedAt: now,
        precheck: emptyReferencePrecheck(),
        sourceVerification: {
          status: 'verified' as const,
          checkedAt: now,
          method: 'file' as const,
          message: '已上传原始文件，待合规预审核对正文',
        },
      }));
    if (!fresh.length) return;
    body.preparation = normalizePreparation({
      ...preparation,
      references: [...(preparation.references || []), ...fresh],
      precheck: { checked: 0, passed: 0, warning: 0, blocked: 0 },
      demand: { ...(preparation.demand || {}), confirmed: false },
      updatedAt: now,
    });
  }

  /** 读取单份上传资料已解析的正文，供 STEP 00 资料核验与预审使用。 */
  async textOfSource(
    body: MaterialBody,
    projectId: string,
    sourceId: string,
  ): Promise<string> {
    const source = (body.sources || []).find((item: MaterialSource) => item.id === sourceId);
    if (!source?.documentStore) return '';
    try {
      const record = await this.media.find(projectId, source.documentStore);
      if (!record) return '';
      const raw = await this.media.buffer(record);
      const parsed: unknown = JSON.parse(raw.toString('utf8'));
      if (!Array.isArray(parsed)) return '';
      return readDocumentList(parsed)
        .map((doc: MaterialDocument) => doc.text)
        .filter(Boolean)
        .join('\n\n')
        .slice(0, 120000);
    } catch (error) {
      this.logger.warn(`读取资料正文失败 ${sourceId}：${errorMessage(error)}`);
      return '';
    }
  }

  async buildMaterialContext(body: MaterialBody, projectId?: string): Promise<string> {
    const parts: string[] = [];
    let used = 0;
    const push = (block: string): void => {
      if (!block || used >= MODEL_CONTEXT) return;
      const clipped = block.slice(0, MODEL_CONTEXT - used);
      parts.push(clipped);
      used += clipped.length;
    };

    // 工作流输入框里的主题/正文也是用户明确提供的资料
    const brief = normalize(body.brief || '');
    if (brief) push(`===== 用户输入的主题与正文 =====\n${brief}`);
    const pasted = normalize(body.materials || '');
    if (pasted) push(`\n\n===== 用户补充资料 =====\n${pasted}`);

    const sources: MaterialSource[] = body.sources || [];
    const inventory = sources.flatMap((source: MaterialSource) =>
      (source.files || []).map((file: MaterialFile) => ({
        source: source.name,
        name: file.name,
        type: file.type,
        size: file.size,
        status: file.status,
      })),
    );
    if (inventory.length) {
      push(
        `\n\n===== 用户上传的素材清单 =====\n${JSON.stringify(inventory, null, 2)}`,
      );
    }

    const parsedLines: string[] = [];
    const unreadLines: string[] = [];
    for (const source of sources) {
      for (const file of source.files || []) {
        const line = `${file.name}（${file.type}，${formatSize(file.size)}；来源：${source.name}）`;
        if (file.status === '已解析') parsedLines.push(line);
        else if (this.isUnreadMedia(file)) unreadLines.push(line);
      }
    }
    const parsedBlock = parsedLines.length
      ? parsedLines.map((line: string) => `- ${line}`).join('\n')
      : '无';
    push(`\n\n===== 已解析的文档 =====\n${parsedBlock}`);
    const unreadBlock = unreadLines.length
      ? `${unreadLines
          .map((line: string) => `- ${line}`)
          .join('\n')}\n说明：以上文件只登记了文件清单，未做 OCR 文字识别和语音转写，正文未识别文字，不能当作内容依据，也不要根据文件名推断内容。`
      : '无';
    push(`\n\n===== 仅有文件、未识别文字的图片/音视频 =====\n${unreadBlock}`);

    const documents = await this.loadDocuments(body, projectId);
    if (!documents.length && sources.some((source: MaterialSource) => Boolean(source.documentStore))) {
      this.logger.warn(
        `项目资料正文读取失败，降级为文件清单（共 ${sources.length} 条上传记录）`,
      );
    }
    for (const doc of documents) {
      if (used >= MODEL_CONTEXT) break;
      push(`\n\n===== 资料：${doc.name} =====\n${doc.text}`);
    }

    return parts.join('').slice(0, MODEL_CONTEXT);
  }

  private async trackParsing(
    userId: string,
    projectId: string,
    startedAt: string,
    total: number,
    done: number,
    parsedSoFar: number,
  ): Promise<void> {
    const progress = Math.min(95, 55 + Math.round((done / total) * 40));
    try {
      await this.store.update(userId, projectId, (body) => {
        body.ingestion = {
          status: 'parsing',
          progress,
          message: '正在展开压缩包并提取正文…',
          startedAt,
          fileCount: total,
          parsedCount: parsedSoFar,
        };
        return null;
      });
    } catch (error) {
      this.logger.warn(`解析进度回写失败：${errorMessage(error)}`);
    }
  }

  private async failIngestion(
    userId: string,
    projectId: string,
    message: string,
    startedAt: string,
    fileCount: number,
  ): Promise<void> {
    try {
      await this.store.update(userId, projectId, (body) => {
        body.ingestion = {
          status: 'failed',
          progress: 100,
          message,
          startedAt,
          fileCount,
          parsedCount: 0,
          completedAt: nowIso(),
        };
        recordEvent(body, message, 'error');
        return null;
      });
    } catch (error) {
      this.logger.error(`资料状态回写失败：${errorMessage(error)}`);
    }
  }

  /** 把本次上传的文件登记到 body.materials（原有粘贴资料为空时不追加） */
  private registerMaterials(body: WorkshopProjectBody, added: MaterialSource[]): void {
    if (!added.length) return;
    const existing = (body.materials || '').trimEnd();
    if (!existing.trim()) return;
    const names = added.flatMap((source: MaterialSource) =>
      source.files?.length
        ? source.files.map((file: MaterialFile) => `${file.name}（${file.type}）`)
        : [source.name],
    );
    const block = `\n【上传资料】${names.join('、')}`;
    body.materials = `${existing}${block}`.slice(0, MAX_MATERIALS_TEXT);
  }

  private async inspectMaterial(
    name: string,
    suffix: string,
    buffer: Buffer,
  ): Promise<ParsedMaterial> {
    if (suffix === '.zip') return this.inspectZip(buffer);
    const file: MaterialFile = {
      name,
      type: suffix.slice(1) || 'file',
      size: buffer.length,
      status: this.initialStatus(suffix),
    };
    if (!TEXT_EXT.has(suffix) && !DOCUMENT_EXT.has(suffix)) {
      return { files: [file], documents: [], truncated: false };
    }
    if (buffer.length > MAX_ENTRY_BYTES) {
      file.status = '已跳过（超过单份 24MB 上限）';
      return { files: [file], documents: [], truncated: true };
    }
    const text = await this.extractText(name, suffix, buffer);
    if (!text) {
      file.status = '未提取到正文';
      return { files: [file], documents: [], truncated: false };
    }
    const clipped = text.slice(0, MAX_TOTAL_TEXT);
    file.status = '已解析';
    return {
      files: [file],
      documents: [{ name, text: clipped, chars: clipped.length }],
      truncated: text.length > MAX_TOTAL_TEXT,
    };
  }

  private async inspectZip(buffer: Buffer): Promise<ParsedMaterial> {
    const zip = new AdmZip(buffer);
    const entries = zip
      .getEntries()
      .filter((entry: AdmZip.IZipEntry) => !entry.isDirectory)
      .slice(0, MAX_ZIP_ENTRIES);
    const index: MaterialFile[] = entries.map((entry: AdmZip.IZipEntry) => {
      const suffix = extname(entry.entryName).toLowerCase();
      return {
        name: entry.entryName,
        type: suffix.slice(1) || 'file',
        size: Number(entry.header.size || 0),
        status: this.initialStatus(suffix),
      };
    });
    const candidates = entries
      .filter((entry: AdmZip.IZipEntry) => {
        const suffix = extname(entry.entryName).toLowerCase();
        return (
          (TEXT_EXT.has(suffix) || DOCUMENT_EXT.has(suffix)) &&
          Number(entry.header.size || 0) <= MAX_ENTRY_BYTES
        );
      })
      .sort(
        (a: AdmZip.IZipEntry, b: AdmZip.IZipEntry) =>
          entryScore(b.entryName) - entryScore(a.entryName),
      );

    const documents: MaterialDocument[] = [];
    let total = 0;
    for (const entry of candidates) {
      if (documents.length >= MAX_ZIP_DOCUMENTS || total >= MAX_TOTAL_TEXT) break;
      const row = index.find((item: MaterialFile) => item.name === entry.entryName);
      const suffix = extname(entry.entryName).toLowerCase();
      if (Number(entry.header.size || 0) > MAX_ENTRY_BYTES) {
        if (row) row.status = '已跳过（超过单份 24MB 上限）';
        continue;
      }
      try {
        const text = await this.extractText(entry.entryName, suffix, entry.getData());
        if (!text) {
          if (row) row.status = '未提取到正文';
          continue;
        }
        const clipped = text.slice(
          0,
          Math.min(MAX_ENTRY_TEXT, MAX_TOTAL_TEXT - total),
        );
        if (!clipped) continue;
        documents.push({ name: entry.entryName, text: clipped, chars: clipped.length });
        total += clipped.length;
        if (row) row.status = '已解析';
      } catch (error) {
        this.logger.warn(
          `压缩包条目解析失败 ${entry.entryName}：${errorMessage(error)}`,
        );
        if (row) row.status = '解析失败';
      }
    }
    return {
      files: index,
      documents,
      truncated:
        entries.length >= MAX_ZIP_ENTRIES || candidates.length > documents.length,
    };
  }

  private async extractText(
    name: string,
    suffix: string,
    buffer: Buffer,
  ): Promise<string> {
    if (TEXT_EXT.has(suffix)) return normalize(buffer.toString('utf8'));
    if (suffix === '.docx') {
      const result = await mammoth.extractRawText({ buffer });
      return normalize(result.value || '');
    }
    if (suffix === '.pptx') return this.extractPptxText(name, buffer);
    if (suffix === '.pdf') return this.extractPdfText(name, buffer);
    return '';
  }

  /**
   * 产品知识库条目解析：按扩展名提取正文，不设 24MB 上限（由知识库服务按 KB_MAX_ENTRY_BYTES 控制）。
   */
  async extractEntryText(name: string, buffer: Buffer): Promise<string> {
    const suffix = extname(name).toLowerCase();
    return this.extractText(name, suffix, buffer);
  }

  /** 解析上传文件为可存储正文，供内部患教资料上传使用。 */
  async parseUploadedFile(
    name: string,
    buffer: Buffer,
  ): Promise<{ text: string; fileType: string; status: string }> {
    const suffix = extname(name).toLowerCase();
    if (buffer.length > MAX_ENTRY_BYTES) {
      throw new BadRequestException(`${name} 超过单份 24MB 上限，请压缩或拆分后再上传`);
    }
    const parsed = await this.inspectMaterial(name, suffix, buffer);
    const text = parsed.documents
      .map((doc: MaterialDocument) => doc.text)
      .filter(Boolean)
      .join('\n\n')
      .slice(0, MAX_MATERIALS_TEXT);
    return {
      text,
      fileType: suffix.slice(1) || 'file',
      status: parsed.files[0]?.status || '已索引',
    };
  }

  private async extractPptxText(name: string, buffer: Buffer): Promise<string> {
    const zip = new AdmZip(buffer);
    const slides = zip
      .getEntries()
      .filter((entry: AdmZip.IZipEntry) =>
        /^ppt\/slides\/slide\d+\.xml$/iu.test(entry.entryName),
      )
      .sort((a: AdmZip.IZipEntry, b: AdmZip.IZipEntry) => {
        const left = Number(a.entryName.match(/slide(\d+)\.xml/iu)?.[1] || 0);
        const right = Number(b.entryName.match(/slide(\d+)\.xml/iu)?.[1] || 0);
        return left - right;
      });
    if (!slides.length) {
      throw new BadRequestException(`${name} 无法解析，可能是损坏或不支持的 PPT 文件`);
    }
    const parts: string[] = [];
    for (const entry of slides.slice(0, 120)) {
      try {
        const xml = entry.getData().toString('utf8');
        const texts: string[] = [];
        const regex = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/giu;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(xml)) !== null) {
          const value = normalize(
            match[1]
              .replace(/&lt;/gu, '<')
              .replace(/&gt;/gu, '>')
              .replace(/&amp;/gu, '&')
              .replace(/&quot;/gu, '"')
              .replace(/&apos;/gu, "'"),
          );
          if (value) texts.push(value);
        }
        if (texts.length) parts.push(texts.join('\n'));
      } catch (error) {
        this.logger.warn(`PPTX 幻灯片解析失败 ${entry.entryName}：${errorMessage(error)}`);
      }
    }
    return normalize(parts.join('\n\n'));
  }

  private async extractPdfText(name: string, buffer: Buffer): Promise<string> {
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const result = await parser.getText();
      return normalize(result.text || '');
    } catch (error) {
      this.logger.warn(`PDF 正文提取失败 ${name}：${errorMessage(error)}`);
      throw new BadRequestException(
        `${name} 无法解析，可能是损坏或加密的 PDF 文件`,
      );
    } finally {
      try {
        await parser.destroy();
      } catch (error) {
        this.logger.warn(`PDF 解析资源释放失败 ${name}：${errorMessage(error)}`);
      }
    }
  }

  private initialStatus(suffix: string): string {
    if (TEXT_EXT.has(suffix) || DOCUMENT_EXT.has(suffix)) return '待解析';
    if (MEDIA_EXT.has(suffix)) return UNREAD_STATUS;
    return '已索引';
  }

  private isUnreadMedia(file: MaterialFile): boolean {
    if (file.status === UNREAD_STATUS) return true;
    return MEDIA_EXT.has(extname(file.name).toLowerCase());
  }

  private async loadDocuments(
    body: MaterialBody,
    projectId?: string,
  ): Promise<MaterialDocument[]> {
    const pid = projectId ?? body.id;
    const sources: MaterialSource[] = body.sources || [];
    if (!sources.some((source: MaterialSource) => Boolean(source.documentStore))) {
      return [];
    }
    if (!pid) {
      this.logger.warn('缺少项目标识，无法读回已解析正文，改为只提供资料清单');
      return [];
    }
    const documents: MaterialDocument[] = [];
    for (const source of sources) {
      if (!source.documentStore) continue;
      try {
        const record = await this.media.find(pid, source.documentStore);
        if (!record) {
          this.logger.warn(`资料正文不存在：${source.documentStore}`);
          continue;
        }
        const raw = await this.media.buffer(record);
        const parsed: unknown = JSON.parse(raw.toString('utf8'));
        if (!Array.isArray(parsed)) {
          this.logger.warn(`资料正文格式异常：${source.documentStore}`);
          continue;
        }
        documents.push(...readDocumentList(parsed));
      } catch (error) {
        this.logger.warn(
          `资料正文读取失败 ${source.documentStore}：${errorMessage(error)}`,
        );
      }
    }
    return documents;
  }
}
