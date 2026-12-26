import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { and, desc, eq, inArray, like, sql } from 'drizzle-orm';
import { appSettingTable } from '@server/database/schema';
import { createHash } from 'node:crypto';
import {
  INTERNAL_MATERIAL_CATEGORIES,
  PREPARATION_LICENSE_STATUSES,
  evaluateInternalMaterialUsage,
  type InternalMaterial,
  type InternalMaterialVersion,
  type PreparationLicenseStatus,
} from '../../../shared/preparation';
import {
  isInternalMaterialReviewStatus,
  isInternalMaterialUsageScope,
  isReferenceSourceType,
  type InternalMaterialReviewStatus,
  type InternalMaterialUsageScope,
  type ReferenceSourceType,
} from '../../../shared/reference-governance';
import { WorkshopAccountsService, type Account } from './workshop.accounts.service';
import { WorkshopAdminConfigService } from './workshop.admin-config.service';

const KEY_PREFIX = 'workshop:internal-material:';
const keyOf = (id: string): string => `${KEY_PREFIX}${id}`;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/u;

interface StoredInternalMaterial {
  id: string;
  title: string;
  materialName?: string;
  category: string;
  department?: string;
  departmentId?: string;
  summary?: string;
  content: string;
  licenseStatus: PreparationLicenseStatus;
  licenseScope?: string;
  licenseExpiresAt?: string;
  licenseNote?: string;
  productId?: string;
  productName?: string;
  diseaseArea?: string;
  productIds?: string[];
  diseaseAreas?: string[];
  documentCode?: string;
  version?: number;
  sourceType?: ReferenceSourceType;
  reviewStatus?: InternalMaterialReviewStatus;
  usageScope?: InternalMaterialUsageScope;
  allowedChannels?: string[];
  targetAudiences?: string[];
  effectiveDate?: string;
  expirationDate?: string;
  allowAIProcessing?: boolean;
  allowExternalModel?: boolean;
  allowPatientEducation?: boolean;
  fileId?: string;
  fileName?: string;
  contentHash?: string;
  archived?: boolean;
  reviewNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  ownerId: string;
  ownerName?: string;
  createdAt: string;
  updatedAt: string;
  versions?: InternalMaterialVersion[];
}

export interface InternalMaterialFilters {
  q?: string;
  productId?: string;
  diseaseArea?: string;
  departmentId?: string;
  usageScope?: string;
  reviewStatus?: string;
  expiry?: string;
  sourceType?: string;
}

const text = (value: unknown, limit: number): string => String(value ?? '').trim().slice(0, limit);
const nowIso = (): string => new Date().toISOString();
const hashContent = (content: string): string =>
  createHash('sha256').update(String(content || '')).digest('hex');

const isLicenseStatus = (value: unknown): value is PreparationLicenseStatus =>
  typeof value === 'string' &&
  (PREPARATION_LICENSE_STATUSES as readonly string[]).includes(value);

function stringList(value: unknown, limit: number, max: number): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => text(item, limit))
      .filter(Boolean)
      .filter((item, index, list) => list.indexOf(item) === index)
      .slice(0, max);
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(/[,，、\n]/u)
      .map((item) => text(item, limit))
      .filter(Boolean)
      .filter((item, index, list) => list.indexOf(item) === index)
      .slice(0, max);
  }
  return [];
}

function dateOnly(value: unknown, label: string): string {
  const raw = text(value, 10);
  if (!raw) return '';
  if (!DATE_ONLY.test(raw)) throw new BadRequestException(`${label}格式应为 YYYY-MM-DD`);
  return raw;
}

function normalizeStored(
  doc: StoredInternalMaterial,
  options: { includeVersions?: boolean } = {},
): StoredInternalMaterial {
  const includeVersions = options.includeVersions !== false;
  const now = doc.createdAt || nowIso();
  const productIds = stringList(
    doc.productIds ?? (doc.productId ? [doc.productId] : []),
    120,
    20,
  );
  const diseaseAreas = stringList(
    doc.diseaseAreas ?? (doc.diseaseArea ? [doc.diseaseArea] : []),
    120,
    20,
  );
  const sourceType: ReferenceSourceType = isReferenceSourceType(doc.sourceType)
    ? doc.sourceType
    : 'INTERNAL_EDUCATION';
  const reviewStatus: InternalMaterialReviewStatus = isInternalMaterialReviewStatus(doc.reviewStatus)
    ? doc.reviewStatus
    : doc.archived
      ? 'archived'
      : doc.licenseStatus === 'authorized'
        ? 'approved'
        : 'pending_review';
  const usageScope: InternalMaterialUsageScope = isInternalMaterialUsageScope(doc.usageScope)
    ? doc.usageScope
    : doc.licenseStatus === 'authorized'
      ? 'patient_education'
      : 'restricted';
  const content = String(doc.content || '');
  const version = Math.max(1, Math.round(Number(doc.version) || 1));
  const normalized: StoredInternalMaterial = {
    ...doc,
    id: doc.id,
    versions: includeVersions ? doc.versions : [],
    title: text(doc.materialName ?? doc.title, 200),
    materialName: text(doc.materialName ?? doc.title, 200),
    category: text(doc.category, 40) || INTERNAL_MATERIAL_CATEGORIES[0],
    department: text(doc.department, 120),
    departmentId: text(doc.departmentId ?? doc.department, 120),
    summary: text(doc.summary, 500),
    content,
    licenseStatus: isLicenseStatus(doc.licenseStatus) ? doc.licenseStatus : 'pending',
    licenseScope: text(doc.licenseScope, 500),
    licenseExpiresAt: text(doc.licenseExpiresAt, 10),
    licenseNote: text(doc.licenseNote, 500),
    productId: text(doc.productId ?? productIds[0], 80),
    productName: text(doc.productName, 120),
    diseaseArea: text(doc.diseaseArea ?? diseaseAreas[0], 120),
    productIds,
    diseaseAreas,
    documentCode: text(doc.documentCode, 120) || `MAT-${doc.id.slice(0, 8).toUpperCase()}`,
    version,
    sourceType,
    reviewStatus,
    usageScope,
    allowedChannels: stringList(doc.allowedChannels, 80, 20),
    targetAudiences: stringList(doc.targetAudiences, 80, 20),
    effectiveDate: text(doc.effectiveDate, 10),
    expirationDate: text(doc.expirationDate ?? doc.licenseExpiresAt, 10),
    allowAIProcessing: doc.allowAIProcessing !== false,
    allowExternalModel: doc.allowExternalModel !== false,
    allowPatientEducation: doc.allowPatientEducation !== false,
    fileId: text(doc.fileId, 160),
    fileName: text(doc.fileName, 200),
    contentHash: text(doc.contentHash, 80) || hashContent(content),
    archived: doc.archived === true || reviewStatus === 'archived',
    ownerId: doc.ownerId,
    ownerName: doc.ownerName,
    createdAt: now,
    updatedAt: doc.updatedAt || now,
  };
  if (includeVersions && !normalized.versions?.length) {
    normalized.versions = [snapshotOf(normalized, normalized.ownerId, '初始版本')];
  }
  return normalized;
}

function snapshotOf(
  doc: StoredInternalMaterial,
  createdBy: string,
  changeNote?: string,
): InternalMaterialVersion {
  return {
    version: doc.version || 1,
    materialName: doc.materialName || doc.title,
    documentCode: doc.documentCode || '',
    content: doc.content,
    ...(doc.summary ? { summary: doc.summary } : {}),
    productIds: [...(doc.productIds || [])],
    diseaseAreas: [...(doc.diseaseAreas || [])],
    departmentId: doc.departmentId || doc.department || '',
    sourceType: doc.sourceType || 'INTERNAL_EDUCATION',
    reviewStatus: doc.reviewStatus || 'pending_review',
    usageScope: doc.usageScope || 'patient_education',
    allowedChannels: [...(doc.allowedChannels || [])],
    targetAudiences: [...(doc.targetAudiences || [])],
    ...(doc.effectiveDate ? { effectiveDate: doc.effectiveDate } : {}),
    ...(doc.expirationDate ? { expirationDate: doc.expirationDate } : {}),
    allowAIProcessing: doc.allowAIProcessing !== false,
    allowExternalModel: doc.allowExternalModel !== false,
    allowPatientEducation: doc.allowPatientEducation !== false,
    ...(doc.fileId ? { fileId: doc.fileId } : {}),
    ...(doc.fileName ? { fileName: doc.fileName } : {}),
    contentHash: doc.contentHash || hashContent(doc.content),
    createdAt: doc.updatedAt || doc.createdAt || nowIso(),
    ...(createdBy ? { createdBy } : {}),
    ...(changeNote ? { changeNote } : {}),
  };
}

function normalizeInput(
  input: Record<string, unknown>,
  existing?: StoredInternalMaterial,
): {
  title: string;
  category: string;
  department: string;
  departmentId: string;
  summary: string;
  content: string;
  licenseStatus: PreparationLicenseStatus;
  licenseScope: string;
  licenseExpiresAt: string;
  licenseNote: string;
  productId: string;
  productName: string;
  diseaseArea: string;
  productIds: string[];
  diseaseAreas: string[];
  documentCode: string;
  sourceType: ReferenceSourceType;
  usageScope: InternalMaterialUsageScope;
  allowedChannels: string[];
  targetAudiences: string[];
  effectiveDate: string;
  expirationDate: string;
  allowAIProcessing: boolean;
  allowExternalModel: boolean;
  allowPatientEducation: boolean;
  fileId: string;
  fileName: string;
} {
  const title = text(input.title ?? input.materialName ?? existing?.title, 200);
  const content = text(input.content ?? existing?.content, 120000);
  if (!title) throw new BadRequestException('请填写资料名称');
  if (!content) throw new BadRequestException('请填写资料正文，便于统一引用与合规预审');
  const category = text(input.category ?? existing?.category, 40) || INTERNAL_MATERIAL_CATEGORIES[0];
  const licenseStatus = isLicenseStatus(input.licenseStatus)
    ? input.licenseStatus
    : existing?.licenseStatus || 'pending';
  const licenseExpiresAt = dateOnly(
    input.licenseExpiresAt ?? existing?.licenseExpiresAt,
    '授权到期日期',
  );
  const effectiveDate = dateOnly(input.effectiveDate ?? existing?.effectiveDate, '生效日期');
  const expirationDate = dateOnly(
    input.expirationDate ?? existing?.expirationDate ?? licenseExpiresAt,
    '有效期限',
  );
  if (effectiveDate && expirationDate && expirationDate < effectiveDate) {
    throw new BadRequestException('有效期限不能早于生效日期');
  }
  const productIds = stringList(
    input.productIds ?? (input.productId !== undefined ? [input.productId] : existing?.productIds),
    120,
    20,
  );
  const diseaseAreas = stringList(
    input.diseaseAreas ??
      (input.diseaseArea !== undefined ? [input.diseaseArea] : existing?.diseaseAreas),
    120,
    20,
  );
  const sourceType = isReferenceSourceType(input.sourceType)
    ? input.sourceType
    : existing?.sourceType || 'INTERNAL_EDUCATION';
  const usageScope = isInternalMaterialUsageScope(input.usageScope)
    ? input.usageScope
    : existing?.usageScope || 'patient_education';
  const documentCode =
    text(input.documentCode, 120) || existing?.documentCode || '';
  const boolValue = (value: unknown, fallback: boolean): boolean => {
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return fallback;
  };
  return {
    title,
    category,
    department: text(input.department ?? existing?.department, 120),
    departmentId: text(input.departmentId ?? input.department ?? existing?.departmentId, 120),
    summary: text(input.summary ?? existing?.summary, 500),
    content,
    licenseStatus,
    licenseScope: text(input.licenseScope ?? existing?.licenseScope, 500),
    licenseExpiresAt,
    licenseNote: text(input.licenseNote ?? existing?.licenseNote, 500),
    productId: text(input.productId ?? productIds[0] ?? existing?.productId, 80),
    productName: text(input.productName ?? existing?.productName, 120),
    diseaseArea: text(input.diseaseArea ?? diseaseAreas[0] ?? existing?.diseaseArea, 120),
    productIds,
    diseaseAreas,
    documentCode,
    sourceType,
    usageScope,
    allowedChannels: stringList(
      input.allowedChannels ?? existing?.allowedChannels,
      80,
      20,
    ),
    targetAudiences: stringList(
      input.targetAudiences ?? existing?.targetAudiences,
      80,
      20,
    ),
    effectiveDate,
    expirationDate,
    allowAIProcessing: boolValue(input.allowAIProcessing, existing?.allowAIProcessing !== false),
    allowExternalModel: boolValue(input.allowExternalModel, existing?.allowExternalModel !== false),
    allowPatientEducation: boolValue(
      input.allowPatientEducation,
      existing?.allowPatientEducation !== false,
    ),
    fileId: text(input.fileId ?? existing?.fileId, 160),
    fileName: text(input.fileName ?? existing?.fileName, 200),
  };
}

@Injectable()
export class WorkshopInternalMaterialsService {
  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly accounts: WorkshopAccountsService,
    private readonly adminConfig: WorkshopAdminConfigService,
  ) {}

  private async applyUsagePolicy(input: ReturnType<typeof normalizeInput>) {
    const policy = await this.adminConfig.materialUsagePolicy();
    if (policy.categories.length && !policy.categories.includes(input.category)) {
      throw new BadRequestException(
        `内部资料分类「${input.category}」不在企业允许的资料分类范围内`,
      );
    }
    if (policy.authorizedDepartments.length) {
      const department = input.departmentId || input.department;
      if (!department || !policy.authorizedDepartments.includes(department)) {
        throw new BadRequestException(
          `授权部门「${department || '未填写'}」不在企业允许的内部资料授权部门范围内`,
        );
      }
    }
    if (
      policy.allowedChannels.length &&
      input.allowedChannels.some((channel) => !policy.allowedChannels.includes(channel))
    ) {
      throw new BadRequestException('内部资料允许渠道超出企业资料使用范围配置');
    }
    const restricted = policy.restrictedScopes.includes(input.usageScope);
    return {
      ...input,
      allowAIProcessing: policy.allowAIProcessing && !restricted && input.allowAIProcessing,
      allowExternalModel: policy.allowExternalModel && !restricted && input.allowExternalModel,
      allowPatientEducation: policy.allowPatientEducation && !restricted && input.allowPatientEducation,
    };
  }

  private canView(actor: Account, doc: StoredInternalMaterial): boolean {
    if (actor.role === 'developer' || actor.role === 'reviewer') return true;
    if (doc.ownerId === actor.userId) return true;
    return (
      doc.reviewStatus === 'approved' &&
      (doc.usageScope === 'public' || doc.usageScope === 'patient_education')
    );
  }

  private assertCanView(actor: Account, doc: StoredInternalMaterial): void {
    if (!this.canView(actor, doc)) {
      throw new ForbiddenException('无权查看该内部资料');
    }
  }

  private toModel(
    doc: StoredInternalMaterial,
    viewer: Account,
    options: { includeVersions?: boolean } = {},
  ): InternalMaterial {
    const normalized = normalizeStored(doc, options);
    const effectiveUsage = evaluateInternalMaterialUsage(
      {
        reviewStatus: normalized.reviewStatus,
        usageScope: normalized.usageScope,
        licenseStatus: normalized.licenseStatus,
        effectiveDate: normalized.effectiveDate,
        expirationDate: normalized.expirationDate,
        licenseExpiresAt: normalized.licenseExpiresAt,
        allowAIProcessing: normalized.allowAIProcessing,
        allowExternalModel: normalized.allowExternalModel,
        allowPatientEducation: normalized.allowPatientEducation,
        allowedChannels: normalized.allowedChannels,
        targetAudiences: normalized.targetAudiences,
        archived: normalized.archived,
      },
      { requirePatientEducation: true, requireExternalModel: true },
    );
    return {
      id: normalized.id,
      materialId: normalized.id,
      title: normalized.title,
      materialName: normalized.materialName || normalized.title,
      category: normalized.category,
      department: normalized.department,
      departmentId: normalized.departmentId,
      summary: normalized.summary,
      content: normalized.content,
      licenseStatus: normalized.licenseStatus,
      licenseScope: normalized.licenseScope,
      licenseExpiresAt: normalized.licenseExpiresAt,
      licenseNote: normalized.licenseNote,
      productId: normalized.productId,
      productName: normalized.productName,
      diseaseArea: normalized.diseaseArea,
      productIds: normalized.productIds || [],
      diseaseAreas: normalized.diseaseAreas || [],
      documentCode: normalized.documentCode || '',
      version: normalized.version || 1,
      sourceType: normalized.sourceType || 'INTERNAL_EDUCATION',
      reviewStatus: normalized.reviewStatus || 'pending_review',
      usageScope: normalized.usageScope || 'patient_education',
      allowedChannels: normalized.allowedChannels || [],
      targetAudiences: normalized.targetAudiences || [],
      effectiveDate: normalized.effectiveDate,
      expirationDate: normalized.expirationDate,
      allowAIProcessing: normalized.allowAIProcessing !== false,
      allowExternalModel: normalized.allowExternalModel !== false,
      allowPatientEducation: normalized.allowPatientEducation !== false,
      fileId: normalized.fileId,
      fileName: normalized.fileName,
      contentHash: normalized.contentHash || '',
      ownerId: normalized.ownerId,
      ownerName: normalized.ownerName,
      createdAt: normalized.createdAt,
      updatedAt: normalized.updatedAt,
      canEdit: normalized.ownerId === viewer.userId || viewer.role === 'developer',
      canManage: normalized.ownerId === viewer.userId || viewer.role === 'developer',
      canReview: viewer.role === 'developer' || viewer.role === 'reviewer',
      usable: effectiveUsage.usable,
      usableReason: effectiveUsage.reason,
      versions: normalized.versions || [],
    };
  }

  private async resolveNames(items: InternalMaterial[]): Promise<void> {
    const ids = [...new Set(items.map((item) => item.ownerId).filter(Boolean))];
    if (!ids.length) return;
    const names = await this.accounts.displayNames(ids);
    for (const item of items) {
      if (!item.ownerName && item.ownerId) {
        item.ownerName = names.get(item.ownerId) ?? item.ownerId;
      }
    }
  }

  private async allRows(includeVersions = true): Promise<StoredInternalMaterial[]> {
    const valueColumn = includeVersions
      ? appSettingTable.value
      : sql<StoredInternalMaterial>`${appSettingTable.value} - 'versions'`;
    const rows = await this.db
      .select({ key: appSettingTable.key, value: valueColumn })
      .from(appSettingTable)
      .where(like(appSettingTable.key, `${KEY_PREFIX}%`))
      .orderBy(desc(appSettingTable.updatedAt))
      .limit(500);
    const out: StoredInternalMaterial[] = [];
    for (const row of rows) {
      const raw = row.value;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const doc = raw as unknown as StoredInternalMaterial;
      if (!doc.id || !doc.title || !doc.content) continue;
      out.push(normalizeStored(doc, { includeVersions }));
    }
    return out;
  }

  async list(
    viewer: Account,
    filters: InternalMaterialFilters = {},
    options: { includeVersions?: boolean } = {},
  ): Promise<InternalMaterial[]> {
    const rows = await this.allRows(options.includeVersions !== false);
    const now = Date.now();
    const q = text(filters.q, 100).toLowerCase();
    const filtered = rows.filter((doc) => {
      if (!this.canView(viewer, doc)) return false;
      if (q) {
        const haystack = [
          doc.title,
          doc.materialName,
          doc.documentCode,
          doc.summary,
          doc.content.slice(0, 2000),
          doc.category,
          doc.department,
          doc.productName,
          ...(doc.productIds || []),
          ...(doc.diseaseAreas || []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      if (filters.productId && !(doc.productIds || []).includes(filters.productId) && doc.productId !== filters.productId) return false;
      if (filters.diseaseArea && !(doc.diseaseAreas || []).includes(filters.diseaseArea) && doc.diseaseArea !== filters.diseaseArea) return false;
      if (filters.departmentId && doc.departmentId !== filters.departmentId && doc.department !== filters.departmentId) return false;
      if (filters.usageScope && doc.usageScope !== filters.usageScope) return false;
      if (filters.reviewStatus && doc.reviewStatus !== filters.reviewStatus) return false;
      if (filters.sourceType && doc.sourceType !== filters.sourceType) return false;
      if (filters.expiry) {
        const expiry = doc.expirationDate ? new Date(`${doc.expirationDate}T23:59:59`).getTime() : null;
        const expired = expiry !== null && expiry < now;
        const expiring = expiry !== null && !expired && expiry - now <= 30 * 24 * 3600 * 1000;
        if (filters.expiry === 'expired' && !expired) return false;
        if (filters.expiry === 'expiring' && !expiring) return false;
        if (filters.expiry === 'valid' && expired) return false;
      }
      return true;
    });
    const list = filtered.map((doc) => this.toModel(doc, viewer, options));
    await this.resolveNames(list);
    return list;
  }

  async getRow(id: string, viewer: Account): Promise<InternalMaterial> {
    const doc = await this.loadStored(id);
    this.assertCanView(viewer, doc);
    const model = this.toModel(doc, viewer);
    await this.resolveNames([model]);
    return model;
  }

  private async loadStored(id: string): Promise<StoredInternalMaterial> {
    if (!/^[a-zA-Z0-9_-]{8,80}$/u.test(id)) {
      throw new BadRequestException('内部资料编号无效');
    }
    const rows = await this.db
      .select({ value: appSettingTable.value })
      .from(appSettingTable)
      .where(eq(appSettingTable.key, keyOf(id)))
      .limit(1);
    if (!rows.length) throw new NotFoundException('内部资料不存在或已被删除');
    const doc = rows[0].value as unknown as StoredInternalMaterial;
    if (!doc || !doc.id) throw new NotFoundException('内部资料不存在或已被删除');
    return normalizeStored(doc);
  }

  async getVersions(actor: Account, id: string): Promise<InternalMaterialVersion[]> {
    const doc = await this.loadStored(id);
    this.assertCanView(actor, doc);
    return [...(doc.versions || [])].sort((a, b) => b.version - a.version);
  }

  /** 服务端内部核验使用：不受查看权限限制，只返回当前治理状态。 */
  async getGovernanceState(id: string): Promise<InternalMaterial | null> {
    try {
      const doc = await this.loadStored(id);
      const viewer: Account = {
        userId: doc.ownerId,
        role: 'developer',
        status: 'active',
        displayName: doc.ownerName || '',
        lastSeenAt: null,
      };
      return this.toModel(doc, viewer);
    } catch {
      return null;
    }
  }

  async getGovernanceStates(ids: string[]): Promise<Map<string, InternalMaterial>> {
    const out = new Map<string, InternalMaterial>();
    const unique = Array.from(
      new Set(ids.filter((id) => /^[a-zA-Z0-9_-]{8,80}$/u.test(id))),
    );
    if (!unique.length) return out;
    const rows = await this.db
      .select({
        key: appSettingTable.key,
        value: sql<StoredInternalMaterial>`${appSettingTable.value} - 'content' - 'versions'`,
      })
      .from(appSettingTable)
      .where(inArray(appSettingTable.key, unique.map(keyOf)))
      .limit(500);
    for (const row of rows) {
      const raw = row.value;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const doc = raw as unknown as StoredInternalMaterial;
      if (!doc.id) continue;
      const viewer: Account = {
        userId: doc.ownerId,
        role: 'developer',
        status: 'active',
        displayName: doc.ownerName || '',
        lastSeenAt: null,
      };
      out.set(doc.id, this.toModel(doc, viewer, { includeVersions: false }));
    }
    return out;
  }

  async create(actor: Account, raw: Record<string, unknown>): Promise<InternalMaterial> {
    const input = await this.applyUsagePolicy(normalizeInput(raw || {}));
    const id = globalThis.crypto.randomUUID();
    const now = nowIso();
    const names = await this.accounts.displayNames([actor.userId]);
    const doc: StoredInternalMaterial = {
      id,
      ...input,
      materialName: input.title,
      documentCode: input.documentCode || `MAT-${id.slice(0, 8).toUpperCase()}`,
      version: 1,
      reviewStatus: 'pending_review',
      contentHash: hashContent(input.content),
      archived: false,
      ownerId: actor.userId,
      ownerName: names.get(actor.userId) ?? actor.displayName ?? actor.userId,
      createdAt: now,
      updatedAt: now,
    };
    doc.versions = [snapshotOf(doc, actor.userId, '初始版本')];
    await this.db
      .insert(appSettingTable)
      .values({ key: keyOf(id), value: doc as never })
      .onConflictDoUpdate({
        target: appSettingTable.key,
        set: { value: doc as never, updatedAt: new Date() },
      });
    return this.toModel(doc, actor);
  }

  async update(
    actor: Account,
    id: string,
    raw: Record<string, unknown>,
  ): Promise<InternalMaterial> {
    const existing = await this.loadStored(id);
    this.assertCanEdit(actor, this.toModel(existing, actor));
    const input = await this.applyUsagePolicy(normalizeInput(raw, existing));
    const now = nowIso();
    const nextVersion = (existing.version || 1) + 1;
    const doc: StoredInternalMaterial = {
      ...existing,
      ...input,
      materialName: input.title,
      documentCode: input.documentCode || existing.documentCode || `MAT-${id.slice(0, 8).toUpperCase()}`,
      version: nextVersion,
      reviewStatus: 'pending_review',
      contentHash: hashContent(input.content),
      archived: false,
      updatedAt: now,
    };
    const versions = [...(existing.versions || [])];
    const nextSnapshot = snapshotOf(doc, actor.userId, text(raw.changeNote, 300) || '更新资料版本');
    versions.push(nextSnapshot);
    doc.versions = versions.slice(-30);
    await this.db
      .update(appSettingTable)
      .set({ value: doc as never, updatedAt: new Date() })
      .where(and(eq(appSettingTable.key, keyOf(id))));
    return this.toModel(doc, actor);
  }

  async requestReview(actor: Account, id: string): Promise<InternalMaterial> {
    const existing = await this.loadStored(id);
    this.assertCanEdit(actor, this.toModel(existing, actor));
    if (existing.reviewStatus === 'archived' || existing.reviewStatus === 'disabled') {
      throw new BadRequestException('已停用或已归档的资料不能申请审核，请先恢复或新建资料');
    }
    const now = nowIso();
    const doc: StoredInternalMaterial = {
      ...existing,
      reviewStatus: 'pending_review',
      archived: false,
      updatedAt: now,
    };
    await this.db
      .update(appSettingTable)
      .set({ value: doc as never, updatedAt: new Date() })
      .where(eq(appSettingTable.key, keyOf(id)));
    return this.toModel(doc, actor);
  }

  async review(
    actor: Account,
    id: string,
    decision: 'approve' | 'reject',
    note?: string,
  ): Promise<InternalMaterial> {
    if (actor.role !== 'developer' && actor.role !== 'reviewer') {
      throw new ForbiddenException('只有审核角色或开发者可以审核内部资料');
    }
    const existing = await this.loadStored(id);
    if (existing.ownerId === actor.userId && actor.role !== 'developer') {
      throw new ForbiddenException('不能审核自己提交的内部资料');
    }
    if (existing.reviewStatus !== 'pending_review') {
      throw new BadRequestException('该内部资料当前不在待审核状态');
    }
    const now = nowIso();
    const doc: StoredInternalMaterial = {
      ...existing,
      reviewStatus: decision === 'approve' ? 'approved' : 'rejected',
      licenseStatus: decision === 'approve' ? 'authorized' : existing.licenseStatus === 'authorized' ? 'pending' : existing.licenseStatus,
      reviewNote: text(note, 500),
      reviewedBy: actor.userId,
      reviewedAt: now,
      updatedAt: now,
    };
    const versions = [...(doc.versions || [])];
    if (versions.length) {
      versions[versions.length - 1] = {
        ...versions[versions.length - 1],
        reviewStatus: doc.reviewStatus || 'pending_review',
      };
      doc.versions = versions;
    }
    await this.db
      .update(appSettingTable)
      .set({ value: doc as never, updatedAt: new Date() })
      .where(eq(appSettingTable.key, keyOf(id)));
    return this.toModel(doc, actor);
  }

  async disable(actor: Account, id: string): Promise<InternalMaterial> {
    const existing = await this.loadStored(id);
    this.assertCanEdit(actor, this.toModel(existing, actor));
    const doc: StoredInternalMaterial = {
      ...existing,
      reviewStatus: 'disabled',
      updatedAt: nowIso(),
    };
    await this.db
      .update(appSettingTable)
      .set({ value: doc as never, updatedAt: new Date() })
      .where(eq(appSettingTable.key, keyOf(id)));
    return this.toModel(doc, actor);
  }

  async archive(actor: Account, id: string): Promise<InternalMaterial> {
    const existing = await this.loadStored(id);
    this.assertCanEdit(actor, this.toModel(existing, actor));
    const doc: StoredInternalMaterial = {
      ...existing,
      reviewStatus: 'archived',
      archived: true,
      updatedAt: nowIso(),
    };
    await this.db
      .update(appSettingTable)
      .set({ value: doc as never, updatedAt: new Date() })
      .where(eq(appSettingTable.key, keyOf(id)));
    return this.toModel(doc, actor);
  }

  async remove(actor: Account, id: string): Promise<{ deleted: true; id: string }> {
    const existing = await this.loadStored(id);
    this.assertCanEdit(actor, this.toModel(existing, actor));
    await this.db.delete(appSettingTable).where(eq(appSettingTable.key, keyOf(id)));
    return { deleted: true, id };
  }

  private assertCanEdit(actor: Account, material: InternalMaterial): void {
    if (actor.role === 'developer') return;
    if (material.ownerId === actor.userId) return;
    throw new ForbiddenException('只能修改或删除自己创建的内部资料');
  }
}
