import { useEffect, useMemo, useRef, useState } from "react";
import {
  INTERNAL_MATERIAL_CATEGORIES,
  LICENSE_STATUS_LABELS,
  PREPARATION_LICENSE_STATUSES,
  type InternalMaterial,
  type PreparationLicenseStatus,
} from "@shared/preparation";
import {
  INTERNAL_MATERIAL_REVIEW_STATUSES,
  INTERNAL_MATERIAL_REVIEW_STATUS_LABELS,
  INTERNAL_MATERIAL_USAGE_SCOPES,
  REFERENCE_SOURCE_TYPES,
  REFERENCE_SOURCE_TYPE_LABELS,
  USAGE_SCOPE_DESCRIPTIONS,
  USAGE_SCOPE_LABELS,
  type InternalMaterialReviewStatus,
  type InternalMaterialUsageScope,
  type ReferenceSourceType,
} from "@shared/reference-governance";
import { Icon } from "@/icons";
import { Modal } from "@/pages/Home/Modal";
import { preparationApi, type InternalMaterialInput } from "./api";

interface InternalMaterialLibraryProps {
  categories?: string[];
  citing: boolean;
  onCite: (materialId: string) => void;
  onClose: () => void;
  defaultProductId?: string;
  defaultProductName?: string;
  defaultDiseaseArea?: string;
}

interface MaterialFormState {
  title: string;
  category: string;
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
  productIdsText: string;
  diseaseAreasText: string;
  documentCode: string;
  sourceType: ReferenceSourceType;
  usageScope: InternalMaterialUsageScope;
  allowedChannelsText: string;
  targetAudiencesText: string;
  effectiveDate: string;
  expirationDate: string;
  allowAIProcessing: boolean;
  allowExternalModel: boolean;
  allowPatientEducation: boolean;
}

interface MaterialProductDefaults {
  productId?: string;
  productName?: string;
  diseaseArea?: string;
}

interface FiltersState {
  q: string;
  productId: string;
  diseaseArea: string;
  departmentId: string;
  usageScope: string;
  reviewStatus: string;
  expiry: string;
}

const emptyFilters = (): FiltersState => ({
  q: "",
  productId: "",
  diseaseArea: "",
  departmentId: "",
  usageScope: "",
  reviewStatus: "",
  expiry: "",
});

const emptyForm = (
  category: string,
  defaults?: MaterialProductDefaults,
): MaterialFormState => ({
  title: "",
  category,
  departmentId: "",
  summary: "",
  content: "",
  licenseStatus: "pending",
  licenseScope: "",
  licenseExpiresAt: "",
  licenseNote: "",
  productId: defaults?.productId || "",
  productName: defaults?.productName || "",
  diseaseArea: defaults?.diseaseArea || "",
  productIdsText: defaults?.productId || "",
  diseaseAreasText: defaults?.diseaseArea || "",
  documentCode: "",
  sourceType: "INTERNAL_EDUCATION",
  usageScope: "patient_education",
  allowedChannelsText: "",
  targetAudiencesText: "",
  effectiveDate: "",
  expirationDate: "",
  allowAIProcessing: true,
  allowExternalModel: true,
  allowPatientEducation: true,
});

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : "操作未完成，请稍后重试";

const splitList = (value: string): string[] =>
  value
    .split(/[,，、\n]/u)
    .map((item) => item.trim())
    .filter(Boolean);

const formFromMaterial = (material: InternalMaterial): MaterialFormState => ({
  title: material.title,
  category: material.category,
  departmentId: material.departmentId || material.department || "",
  summary: material.summary || "",
  content: material.content,
  licenseStatus: material.licenseStatus,
  licenseScope: material.licenseScope || "",
  licenseExpiresAt: material.licenseExpiresAt || "",
  licenseNote: material.licenseNote || "",
  productId: material.productId || "",
  productName: material.productName || "",
  diseaseArea: material.diseaseArea || "",
  productIdsText: (material.productIds || []).join("，"),
  diseaseAreasText: (material.diseaseAreas || []).join("，"),
  documentCode: material.documentCode || "",
  sourceType: material.sourceType || "INTERNAL_EDUCATION",
  usageScope: material.usageScope || "patient_education",
  allowedChannelsText: (material.allowedChannels || []).join("，"),
  targetAudiencesText: (material.targetAudiences || []).join("，"),
  effectiveDate: material.effectiveDate || "",
  expirationDate: material.expirationDate || material.licenseExpiresAt || "",
  allowAIProcessing: material.allowAIProcessing !== false,
  allowExternalModel: material.allowExternalModel !== false,
  allowPatientEducation: material.allowPatientEducation !== false,
});

const reviewTone = (status: InternalMaterialReviewStatus): string => {
  if (status === "approved") return "ok";
  if (status === "rejected" || status === "disabled" || status === "archived") return "danger";
  if (status === "pending_review") return "warn";
  return "idle";
};

export function InternalMaterialLibrary({
  categories,
  citing,
  onCite,
  onClose,
  defaultProductId,
  defaultProductName,
  defaultDiseaseArea,
}: InternalMaterialLibraryProps) {
  const options = categories?.length ? categories : [...INTERNAL_MATERIAL_CATEGORIES];
  const [items, setItems] = useState<InternalMaterial[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState<FiltersState>(emptyFilters);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<MaterialFormState>(() => emptyForm(options[0]));
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{ id: string; action: "delete" | "disable" | "archive" } | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async (): Promise<void> => {
    setLoading(true);
    setError("");
    try {
      const result = await preparationApi.listInternalMaterials();
      setItems(result.items);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const facets = useMemo(() => {
    const products = new Set<string>();
    const diseaseAreas = new Set<string>();
    const departments = new Set<string>();
    for (const item of items) {
      (item.productIds || []).forEach((value) => products.add(value));
      if (item.productName) products.add(item.productName);
      (item.diseaseAreas || []).forEach((value) => diseaseAreas.add(value));
      if (item.departmentId) departments.add(item.departmentId);
      if (item.department) departments.add(item.department);
    }
    return {
      products: [...products].sort((a, b) => a.localeCompare(b, "zh-CN")),
      diseaseAreas: [...diseaseAreas].sort((a, b) => a.localeCompare(b, "zh-CN")),
      departments: [...departments].sort((a, b) => a.localeCompare(b, "zh-CN")),
    };
  }, [items]);

  const visible = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    const now = Date.now();
    return items.filter((item) => {
      if (q) {
        const haystack = [
          item.title,
          item.documentCode || "",
          item.summary || "",
          item.content.slice(0, 2000),
          item.ownerName || "",
          item.productName || "",
          ...(item.productIds || []),
          ...(item.diseaseAreas || []),
          item.department || "",
          item.departmentId || "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      if (filters.productId) {
        const match =
          (item.productIds || []).includes(filters.productId) ||
          item.productId === filters.productId ||
          item.productName === filters.productId;
        if (!match) return false;
      }
      if (filters.diseaseArea) {
        const match =
          (item.diseaseAreas || []).includes(filters.diseaseArea) ||
          item.diseaseArea === filters.diseaseArea;
        if (!match) return false;
      }
      if (
        filters.departmentId &&
        item.departmentId !== filters.departmentId &&
        item.department !== filters.departmentId
      ) {
        return false;
      }
      if (filters.usageScope && item.usageScope !== filters.usageScope) return false;
      if (filters.reviewStatus && item.reviewStatus !== filters.reviewStatus) return false;
      if (filters.expiry) {
        const expiry = item.expirationDate
          ? new Date(`${item.expirationDate}T23:59:59`).getTime()
          : null;
        const expired = expiry !== null && expiry < now;
        const expiring = expiry !== null && !expired && expiry - now <= 30 * 24 * 3600 * 1000;
        if (filters.expiry === "expired" && !expired) return false;
        if (filters.expiry === "expiring" && !expiring) return false;
        if (filters.expiry === "valid" && expired) return false;
      }
      return true;
    });
  }, [items, filters]);

  const patchFilter = (key: keyof FiltersState, value: string): void => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const patch = <K extends keyof MaterialFormState>(key: K, value: MaterialFormState[K]): void => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const openCreate = (): void => {
    setEditingId(null);
    setUploadFile(null);
    setForm(
      emptyForm(options[0], {
        productId: defaultProductId,
        productName: defaultProductName,
        diseaseArea: defaultDiseaseArea,
      }),
    );
    setFormOpen(true);
    setError("");
  };

  const openEdit = (material: InternalMaterial): void => {
    setEditingId(material.id);
    setUploadFile(null);
    setForm(formFromMaterial(material));
    setFormOpen(true);
    setError("");
  };

  const save = async (): Promise<void> => {
    if (saving) return;
    if (!form.title.trim()) {
      setError("请填写资料名称");
      return;
    }
    if (!form.content.trim() && !uploadFile) {
      setError("请填写资料正文，或上传 PDF / Word / PPTX / 图片等资料文件");
      return;
    }
    setSaving(true);
    setError("");
    const productIds = splitList(form.productIdsText);
    const diseaseAreas = splitList(form.diseaseAreasText);
    const payload: InternalMaterialInput = {
      title: form.title,
      category: form.category,
      department: form.departmentId,
      summary: form.summary,
      content: form.content,
      licenseStatus: form.licenseStatus,
      licenseScope: form.licenseScope,
      licenseExpiresAt: form.licenseExpiresAt,
      licenseNote: form.licenseNote,
      productId: form.productId || productIds[0] || "",
      productName: form.productName,
      diseaseArea: form.diseaseArea || diseaseAreas[0] || "",
      productIds,
      diseaseAreas,
      documentCode: form.documentCode,
      sourceType: form.sourceType,
      usageScope: form.usageScope,
      allowedChannels: splitList(form.allowedChannelsText),
      targetAudiences: splitList(form.targetAudiencesText),
      effectiveDate: form.effectiveDate,
      expirationDate: form.expirationDate || form.licenseExpiresAt,
      allowAIProcessing: form.allowAIProcessing,
      allowExternalModel: form.allowExternalModel,
      allowPatientEducation: form.allowPatientEducation,
    };
    const fields: Record<string, string> = {
      title: payload.title,
      category: payload.category,
      departmentId: form.departmentId,
      department: form.departmentId,
      summary: payload.summary || "",
      licenseStatus: payload.licenseStatus || "pending",
      licenseScope: payload.licenseScope || "",
      licenseExpiresAt: payload.licenseExpiresAt || "",
      licenseNote: payload.licenseNote || "",
      productId: payload.productId || "",
      productName: payload.productName || "",
      diseaseArea: payload.diseaseArea || "",
      productIds: productIds.join(","),
      diseaseAreas: diseaseAreas.join(","),
      documentCode: payload.documentCode || "",
      sourceType: form.sourceType,
      usageScope: form.usageScope,
      allowedChannels: splitList(form.allowedChannelsText).join(","),
      targetAudiences: splitList(form.targetAudiencesText).join(","),
      effectiveDate: form.effectiveDate,
      expirationDate: payload.expirationDate || "",
      allowAIProcessing: String(form.allowAIProcessing),
      allowExternalModel: String(form.allowExternalModel),
      allowPatientEducation: String(form.allowPatientEducation),
    };
    try {
      if (uploadFile) {
        if (editingId) {
          await preparationApi.uploadInternalMaterialVersion(editingId, uploadFile, fields);
        } else {
          await preparationApi.uploadInternalMaterial(uploadFile, fields);
        }
      } else if (editingId) {
        await preparationApi.updateInternalMaterial(editingId, payload);
      } else {
        await preparationApi.createInternalMaterial(payload);
      }
      setFormOpen(false);
      setEditingId(null);
      setUploadFile(null);
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  };

  const runAction = async (
    material: InternalMaterial,
    action: "request" | "approve" | "reject" | "disable" | "archive" | "delete",
  ): Promise<void> => {
    if (rowBusyId) return;
    setRowBusyId(material.id);
    setError("");
    try {
      if (action === "request") {
        await preparationApi.requestInternalMaterialReview(material.id);
      } else if (action === "approve") {
        await preparationApi.reviewInternalMaterial(
          material.id,
          "approve",
          reviewNotes[material.id] || "",
        );
      } else if (action === "reject") {
        const note = (reviewNotes[material.id] || "").trim();
        if (note.length < 2) {
          setError("退回资料请填写至少 2 个字的审核意见");
          return;
        }
        await preparationApi.reviewInternalMaterial(material.id, "reject", note);
      } else if (action === "disable") {
        await preparationApi.disableInternalMaterial(material.id);
      } else if (action === "archive") {
        await preparationApi.archiveInternalMaterial(material.id);
      } else {
        await preparationApi.removeInternalMaterial(material.id);
      }
      setConfirmAction(null);
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setRowBusyId(null);
    }
  };

  return (
    <Modal
      title="内部患教资料库"
      subtitle="统一管理企业内部私域资料的元数据、审核状态、使用范围与版本；引用时会保存实际使用的资料版本并进入 STEP 00 合规预审。"
      wide
      busy={saving || Boolean(rowBusyId)}
      onClose={onClose}
      className="prep-library-dialog"
    >
      <div className="prep-library">
        {error ? <p className="prep-error" role="alert">{error}</p> : null}
        <div className="prep-library-toolbar">
          <div>
            <strong>共 {items.length} 份可见内部资料</strong>
            <p className="prep-reference-meta">
              当前筛选后 {visible.length} 份 · 仅审核通过、在有效期内且授权范围覆盖本次场景的资料可直接引用
            </p>
          </div>
          <button type="button" className="prep-btn prep-btn-primary" onClick={openCreate} disabled={saving}>
            <Icon name="plus" size={14} /> 新增 / 上传内部资料
          </button>
        </div>

        <div className="prep-library-filters">
          <input
            value={filters.q}
            onChange={(event) => patchFilter("q", event.target.value)}
            placeholder="搜索资料名称、编号、产品、疾病领域、正文…"
            aria-label="搜索内部资料"
            disabled={saving}
          />
          <select
            value={filters.productId}
            onChange={(event) => patchFilter("productId", event.target.value)}
            aria-label="按产品筛选"
            disabled={saving}
          >
            <option value="">全部产品</option>
            {facets.products.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
          <select
            value={filters.diseaseArea}
            onChange={(event) => patchFilter("diseaseArea", event.target.value)}
            aria-label="按疾病领域筛选"
            disabled={saving}
          >
            <option value="">全部疾病领域</option>
            {facets.diseaseAreas.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
          <select
            value={filters.departmentId}
            onChange={(event) => patchFilter("departmentId", event.target.value)}
            aria-label="按部门筛选"
            disabled={saving}
          >
            <option value="">全部部门</option>
            {facets.departments.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
          <select
            value={filters.usageScope}
            onChange={(event) => patchFilter("usageScope", event.target.value)}
            aria-label="按使用范围筛选"
            disabled={saving}
          >
            <option value="">全部使用范围</option>
            {INTERNAL_MATERIAL_USAGE_SCOPES.map((scope) => (
              <option key={scope} value={scope}>{USAGE_SCOPE_LABELS[scope]}</option>
            ))}
          </select>
          <select
            value={filters.reviewStatus}
            onChange={(event) => patchFilter("reviewStatus", event.target.value)}
            aria-label="按审核状态筛选"
            disabled={saving}
          >
            <option value="">全部审核状态</option>
            {INTERNAL_MATERIAL_REVIEW_STATUSES.map((status) => (
              <option key={status} value={status}>{INTERNAL_MATERIAL_REVIEW_STATUS_LABELS[status]}</option>
            ))}
          </select>
          <select
            value={filters.expiry}
            onChange={(event) => patchFilter("expiry", event.target.value)}
            aria-label="按有效期筛选"
            disabled={saving}
          >
            <option value="">全部有效期</option>
            <option value="valid">有效期内</option>
            <option value="expiring">30 天内到期</option>
            <option value="expired">已过期</option>
          </select>
          <button
            type="button"
            className="prep-btn prep-btn-ghost"
            onClick={() => setFilters(emptyFilters())}
            disabled={saving}
          >
            重置筛选
          </button>
        </div>

        {formOpen ? (
          <div className="prep-library-form">
            <h4>{editingId ? "更新内部资料（将创建新版本并重新进入审核）" : "新增内部资料"}</h4>
            <div className="prep-library-upload-row">
              <input
                ref={fileRef}
                type="file"
                hidden
                accept=".pdf,.doc,.docx,.pptx,.txt,.md,.csv,.json,.html,.htm,.png,.jpg,.jpeg,.webp"
                onChange={(event) => {
                  const file = event.target.files?.[0] || null;
                  event.target.value = "";
                  setUploadFile(file);
                  if (file && !form.title.trim()) {
                    patch("title", file.name.replace(/\.[^.]+$/u, "").slice(0, 200));
                  }
                }}
              />
              <button
                type="button"
                className="prep-btn prep-btn-ghost"
                onClick={() => fileRef.current?.click()}
                disabled={saving}
              >
                <Icon name="plus" size={14} />
                {uploadFile ? `已选择：${uploadFile.name}` : editingId ? "上传新版本文件" : "上传本地文件（PDF / Word / PPTX / 图片）"}
              </button>
              {uploadFile ? (
                <button
                  type="button"
                  className="prep-text-btn"
                  onClick={() => setUploadFile(null)}
                  disabled={saving}
                >
                  移除文件
                </button>
              ) : null}
            </div>
            <div className="prep-form-grid">
              <label className="prep-field">
                <span>资料名称 *</span>
                <input
                  value={form.title}
                  onChange={(event) => patch("title", event.target.value)}
                  maxLength={200}
                  disabled={saving}
                />
              </label>
              <label className="prep-field">
                <span>内部资料编号</span>
                <input
                  value={form.documentCode}
                  onChange={(event) => patch("documentCode", event.target.value)}
                  placeholder="不填将自动生成，例如 MAT-2026-001"
                  maxLength={120}
                  disabled={saving}
                />
              </label>
              <label className="prep-field">
                <span>资料分类</span>
                <select
                  value={form.category}
                  onChange={(event) => patch("category", event.target.value)}
                  disabled={saving}
                >
                  {options.map((category) => (
                    <option key={category} value={category}>{category}</option>
                  ))}
                </select>
              </label>
              <label className="prep-field">
                <span>来源类型</span>
                <select
                  value={form.sourceType}
                  onChange={(event) => patch("sourceType", event.target.value as ReferenceSourceType)}
                  disabled={saving}
                >
                  {REFERENCE_SOURCE_TYPES.filter((type) => type !== "USER_INPUT").map((type) => (
                    <option key={type} value={type}>{REFERENCE_SOURCE_TYPE_LABELS[type]}</option>
                  ))}
                </select>
              </label>
              <label className="prep-field">
                <span>所属部门（部门 ID / 名称）</span>
                <input
                  value={form.departmentId}
                  onChange={(event) => patch("departmentId", event.target.value)}
                  placeholder="例如：市场部 · 医学事务"
                  maxLength={120}
                  disabled={saving}
                />
              </label>
              <label className="prep-field">
                <span>关联产品 ID（多个用逗号分隔）</span>
                <input
                  value={form.productIdsText}
                  onChange={(event) => patch("productIdsText", event.target.value)}
                  placeholder="例如：prod-001，prod-002"
                  maxLength={500}
                  disabled={saving}
                />
              </label>
              <label className="prep-field">
                <span>关联产品名称</span>
                <input
                  value={form.productName}
                  onChange={(event) => patch("productName", event.target.value)}
                  placeholder="例如：示例产品"
                  maxLength={120}
                  disabled={saving}
                />
              </label>
              <label className="prep-field">
                <span>疾病领域（多个用逗号分隔）</span>
                <input
                  value={form.diseaseAreasText}
                  onChange={(event) => patch("diseaseAreasText", event.target.value)}
                  placeholder="例如：呼吸系统，儿科"
                  maxLength={500}
                  disabled={saving}
                />
              </label>
              <label className="prep-field">
                <span>使用范围 *</span>
                <select
                  value={form.usageScope}
                  onChange={(event) =>
                    patch("usageScope", event.target.value as InternalMaterialUsageScope)
                  }
                  disabled={saving}
                >
                  {INTERNAL_MATERIAL_USAGE_SCOPES.map((scope) => (
                    <option key={scope} value={scope}>{USAGE_SCOPE_LABELS[scope]}</option>
                  ))}
                </select>
                <small className="prep-field-hint">{USAGE_SCOPE_DESCRIPTIONS[form.usageScope]}</small>
              </label>
              <label className="prep-field">
                <span>允许使用渠道（多个用逗号分隔，留空不限制）</span>
                <input
                  value={form.allowedChannelsText}
                  onChange={(event) => patch("allowedChannelsText", event.target.value)}
                  placeholder="例如：微信，官网，院内患教屏"
                  maxLength={500}
                  disabled={saving}
                />
              </label>
              <label className="prep-field">
                <span>适用目标人群（多个用逗号分隔，留空不限制）</span>
                <input
                  value={form.targetAudiencesText}
                  onChange={(event) => patch("targetAudiencesText", event.target.value)}
                  placeholder="例如：患者，患者家属"
                  maxLength={500}
                  disabled={saving}
                />
              </label>
              <label className="prep-field">
                <span>生效日期</span>
                <input
                  type="date"
                  value={form.effectiveDate}
                  onChange={(event) => patch("effectiveDate", event.target.value)}
                  disabled={saving}
                />
              </label>
              <label className="prep-field">
                <span>有效期限</span>
                <input
                  type="date"
                  value={form.expirationDate}
                  onChange={(event) => patch("expirationDate", event.target.value)}
                  disabled={saving}
                />
              </label>
              <label className="prep-field">
                <span>授权使用范围说明</span>
                <input
                  value={form.licenseScope}
                  onChange={(event) => patch("licenseScope", event.target.value)}
                  placeholder="渠道 / 产品 / 区域 / 使用场景"
                  maxLength={500}
                  disabled={saving}
                />
              </label>
              <label className="prep-field">
                <span>授权状态（审核通过后自动生效）</span>
                <select
                  value={form.licenseStatus}
                  onChange={(event) =>
                    patch("licenseStatus", event.target.value as PreparationLicenseStatus)
                  }
                  disabled={saving}
                >
                  {PREPARATION_LICENSE_STATUSES.map((status) => (
                    <option key={status} value={status}>{LICENSE_STATUS_LABELS[status]}</option>
                  ))}
                </select>
              </label>
              <label className="prep-field prep-field-full">
                <span>内容摘要</span>
                <input
                  value={form.summary}
                  onChange={(event) => patch("summary", event.target.value)}
                  maxLength={500}
                  disabled={saving}
                />
              </label>
              <label className="prep-field prep-field-full">
                <span>使用边界 / 授权备注</span>
                <input
                  value={form.licenseNote}
                  onChange={(event) => patch("licenseNote", event.target.value)}
                  placeholder="例如：仅限内部患教视频使用，不得修改医学结论"
                  maxLength={500}
                  disabled={saving}
                />
              </label>
              <div className="prep-field prep-field-full">
                <span>AI 与使用授权</span>
                <div className="prep-library-checks">
                  <label className="wb-check-line">
                    <input
                      type="checkbox"
                      checked={form.allowAIProcessing}
                      onChange={(event) => patch("allowAIProcessing", event.target.checked)}
                      disabled={saving}
                    />
                    <span>允许 AI 处理（AI 辅助预审与内容生成）</span>
                  </label>
                  <label className="wb-check-line">
                    <input
                      type="checkbox"
                      checked={form.allowExternalModel}
                      onChange={(event) => patch("allowExternalModel", event.target.checked)}
                      disabled={saving}
                    />
                    <span>允许外部模型处理（关闭后不得发送至第三方模型，当前无内部模型能力时会明确提示无法使用）</span>
                  </label>
                  <label className="wb-check-line">
                    <input
                      type="checkbox"
                      checked={form.allowPatientEducation}
                      onChange={(event) => patch("allowPatientEducation", event.target.checked)}
                      disabled={saving}
                    />
                    <span>允许患者教育使用</span>
                  </label>
                </div>
              </div>
              <label className="prep-field prep-field-full">
                <span>资料正文 {uploadFile ? "（可由上传文件自动解析，也可手动补充）" : "*"}</span>
                <textarea
                  value={form.content}
                  onChange={(event) => patch("content", event.target.value)}
                  rows={6}
                  maxLength={120000}
                  disabled={saving}
                  placeholder="粘贴可授权用于患教创作的正文内容；上传 PDF / Word / PPTX / 图片时由服务端解析"
                />
              </label>
            </div>
            <div className="prep-form-foot">
              <button
                type="button"
                className="prep-btn prep-btn-ghost"
                onClick={() => {
                  setFormOpen(false);
                  setEditingId(null);
                  setUploadFile(null);
                  setError("");
                }}
                disabled={saving}
              >
                取消
              </button>
              <button
                type="button"
                className="prep-btn prep-btn-primary"
                onClick={() => { void save(); }}
                disabled={saving}
                aria-busy={saving}
              >
                {saving ? "保存中…" : editingId ? "保存为新版本" : "保存资料并提交审核"}
              </button>
            </div>
          </div>
        ) : null}

        {loading ? (
          <div className="prep-library-skeleton" aria-label="正在加载内部资料">
            <span />
            <span />
            <span />
          </div>
        ) : visible.length ? (
          <div className="prep-library-list">
            {visible.map((material: InternalMaterial) => {
              const expanded = expandedId === material.id;
              const reviewStatus = (material.reviewStatus || "draft") as InternalMaterialReviewStatus;
              const note = reviewNotes[material.id] || "";
              const rowBusy = rowBusyId === material.id;
              return (
                <article key={material.id} className="prep-library-item">
                  <div className="prep-library-item-main">
                    <div className="prep-library-item-head">
                      <strong>{material.title}</strong>
                      <span className={`prep-chip prep-review-${reviewStatus}`}>
                        {INTERNAL_MATERIAL_REVIEW_STATUS_LABELS[reviewStatus]}
                      </span>
                      {material.usable ? (
                        <span className="prep-chip is-ok">可引用</span>
                      ) : (
                        <span className="prep-chip is-danger">不可引用</span>
                      )}
                      {material.allowExternalModel === false ? (
                        <span className="prep-chip is-warn">禁止外部模型处理</span>
                      ) : null}
                    </div>
                    <p className="prep-reference-meta">
                      {[
                        material.documentCode,
                        `v${material.version || 1}`,
                        material.sourceType ? REFERENCE_SOURCE_TYPE_LABELS[material.sourceType] : "",
                        material.category,
                        material.departmentId || material.department,
                        material.ownerName,
                        material.productName ? `产品：${material.productName}` : "",
                        material.usageScope ? USAGE_SCOPE_LABELS[material.usageScope] : "",
                        material.expirationDate ? `有效期至：${material.expirationDate}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {material.summary ? <p className="prep-library-summary">{material.summary}</p> : null}
                    {!material.usable ? (
                      <p className="prep-reference-summary is-danger">{material.usableReason}</p>
                    ) : null}
                    {expanded ? (
                      <div className="prep-library-detail">
                        <div className="prep-library-detail-grid">
                          <span><b>资料 ID</b>{material.materialId || material.id}</span>
                          <span><b>内容校验</b>{material.contentHash?.slice(0, 16) || "—"}</span>
                          <span><b>允许渠道</b>{material.allowedChannels?.join("、") || "未限制"}</span>
                          <span><b>目标人群</b>{material.targetAudiences?.join("、") || "未限制"}</span>
                          <span><b>生效日期</b>{material.effectiveDate || "—"}</span>
                          <span><b>有效期限</b>{material.expirationDate || "—"}</span>
                          <span><b>AI 处理</b>{material.allowAIProcessing === false ? "禁止" : "允许"}</span>
                          <span><b>外部模型</b>{material.allowExternalModel === false ? "禁止" : "允许"}</span>
                          <span><b>患者教育</b>{material.allowPatientEducation === false ? "禁止" : "允许"}</span>
                          <span><b>文件</b>{material.fileName || "—"}</span>
                        </div>
                        <p className="prep-library-content">{material.content}</p>
                        <div className="prep-library-versions">
                          <strong>历史版本（{(material.versions || []).length}）</strong>
                          {(material.versions || []).slice().sort((a, b) => b.version - a.version).map((version) => (
                            <details key={`${material.id}-${version.version}`}>
                              <summary>
                                v{version.version} · {INTERNAL_MATERIAL_REVIEW_STATUS_LABELS[version.reviewStatus] || version.reviewStatus}
                                {version.changeNote ? ` · ${version.changeNote}` : ""} · {String(version.createdAt || "").slice(0, 19).replace("T", " ")}
                              </summary>
                              <p className="prep-library-content">{version.content}</p>
                            </details>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                  <div className="prep-library-item-actions">
                    <button
                      type="button"
                      className="prep-btn prep-btn-primary"
                      disabled={!material.usable || citing || rowBusy}
                      title={material.usable ? undefined : material.usableReason}
                      onClick={() => onCite(material.id)}
                    >
                      {citing ? "引用中…" : "引用到当前工作流"}
                    </button>
                    <button
                      type="button"
                      className="prep-btn prep-btn-ghost"
                      onClick={() => setExpandedId(expanded ? null : material.id)}
                      aria-expanded={expanded}
                    >
                      {expanded ? "收起详情" : "详情 / 历史版本"}
                    </button>
                    {material.canEdit ? (
                      <button
                        type="button"
                        className="prep-btn prep-btn-ghost"
                        onClick={() => openEdit(material)}
                        disabled={saving || rowBusy}
                      >
                        更新版本
                      </button>
                    ) : null}
                    {material.canEdit &&
                    (reviewStatus === "draft" || reviewStatus === "rejected") ? (
                      <button
                        type="button"
                        className="prep-btn prep-btn-ghost"
                        onClick={() => { void runAction(material, "request"); }}
                        disabled={saving || rowBusy}
                      >
                        申请审核
                      </button>
                    ) : null}
                    {material.canReview && reviewStatus === "pending_review" ? (
                      <>
                        <input
                          value={note}
                          onChange={(event) =>
                            setReviewNotes((current) => ({
                              ...current,
                              [material.id]: event.target.value,
                            }))
                          }
                          placeholder="审核意见（退回必填）"
                          className="prep-review-note"
                          maxLength={500}
                          disabled={rowBusy}
                          aria-label={`审核意见：${material.title}`}
                        />
                        <button
                          type="button"
                          className="prep-btn prep-btn-primary"
                          onClick={() => { void runAction(material, "approve"); }}
                          disabled={saving || rowBusy}
                        >
                          审核通过
                        </button>
                        <button
                          type="button"
                          className="prep-btn prep-btn-danger"
                          onClick={() => { void runAction(material, "reject"); }}
                          disabled={saving || rowBusy}
                        >
                          退回
                        </button>
                      </>
                    ) : null}
                    {material.canManage &&
                    reviewStatus !== "disabled" &&
                    reviewStatus !== "archived" ? (
                      <button
                        type="button"
                        className="prep-text-btn is-danger"
                        onClick={() => setConfirmAction({ id: material.id, action: "disable" })}
                        disabled={saving || rowBusy}
                      >
                        停用
                      </button>
                    ) : null}
                    {material.canManage && reviewStatus !== "archived" ? (
                      <button
                        type="button"
                        className="prep-text-btn is-danger"
                        onClick={() => setConfirmAction({ id: material.id, action: "archive" })}
                        disabled={saving || rowBusy}
                      >
                        归档
                      </button>
                    ) : null}
                    {material.canManage && confirmAction?.id === material.id ? (
                      <>
                        <span className="prep-reference-summary is-danger">
                          {confirmAction.action === "delete"
                            ? "确认删除该内部资料？"
                            : confirmAction.action === "disable"
                              ? "确认停用？停用后不可用于新的正式创作。"
                              : "确认归档？归档后不可用于新的正式创作。"}
                        </span>
                        <button
                          type="button"
                          className="prep-btn prep-btn-danger"
                          onClick={() => { void runAction(material, confirmAction.action); }}
                          disabled={saving || rowBusy}
                        >
                          确认
                        </button>
                        <button
                          type="button"
                          className="prep-btn prep-btn-ghost"
                          onClick={() => setConfirmAction(null)}
                          disabled={saving || rowBusy}
                        >
                          取消
                        </button>
                      </>
                    ) : material.canManage ? (
                      <button
                        type="button"
                        className="prep-text-btn is-danger"
                        onClick={() => setConfirmAction({ id: material.id, action: "delete" })}
                        disabled={saving || rowBusy}
                      >
                        删除
                      </button>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="prep-empty">
            <strong>{items.length ? "没有符合条件的内部资料" : "内部资料库还是空的"}</strong>
            <p>
              {items.length
                ? "调整搜索或筛选条件，或点击重置筛选查看全部资料。"
                : "点击「新增 / 上传内部资料」登记已获授权的患教手册、合规话术或医学指南；审核通过后团队成员即可引用。"}
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
}
