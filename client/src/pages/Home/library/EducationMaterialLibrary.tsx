import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/icons";
import { requestJson } from "@/lib/http";
import {
  INTERNAL_MATERIAL_CATEGORIES,
  type InternalMaterial,
} from "@shared/preparation";
import {
  INTERNAL_MATERIAL_REVIEW_STATUSES,
  INTERNAL_MATERIAL_REVIEW_STATUS_LABELS,
  INTERNAL_MATERIAL_USAGE_SCOPES,
  REFERENCE_SOURCE_TYPES,
  REFERENCE_SOURCE_TYPE_LABELS,
  REFERENCE_SOURCE_TYPE_SHORT_LABELS,
  REFERENCE_VERIFICATION_STATUS_LABELS,
  USAGE_SCOPE_LABELS,
  type EducationMaterialItem,
  type InternalMaterialUsageScope,
  type ReferenceSourceType,
} from "@shared/reference-governance";
import { Modal } from "../Modal";
import { errorText } from "../panel-ui";
import { preparationApi } from "@/preparation/api";
import { InternalMaterialLibrary } from "@/preparation/InternalMaterialLibrary";
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';

interface EducationMaterialLibraryProps {
  view: string;
  onViewChange: (view: string) => void;
  currentUserId?: string;
  onOpenWorkflow?: (id: string) => void;
}

interface EducationFilters {
  q: string;
  sourceType: string;
  product: string;
  diseaseArea: string;
  department: string;
  usageScope: string;
  reviewStatus: string;
  expiry: string;
}

interface ReuseTarget {
  projectId: string;
  title: string;
  displayTitle?: string;
  updatedAt?: string;
}

interface InternalEditForm {
  title: string;
  documentCode: string;
  category: string;
  sourceType: ReferenceSourceType;
  departmentId: string;
  productIdsText: string;
  productName: string;
  diseaseAreasText: string;
  usageScope: InternalMaterialUsageScope;
  allowedChannelsText: string;
  targetAudiencesText: string;
  effectiveDate: string;
  expirationDate: string;
  allowAIProcessing: boolean;
  allowExternalModel: boolean;
  allowPatientEducation: boolean;
  summary: string;
  content: string;
}

const EDU_TABS: Array<{ key: string; label: string }> = [
  { key: "all", label: "全部患教资料" },
  { key: "internal", label: "企业内部资料" },
  { key: "public", label: "公开参考资料" },
  { key: "mine", label: "我的上传" },
  { key: "approved", label: "已审核可用" },
  { key: "pending", label: "待核验资料" },
];

const emptyFilters = (): EducationFilters => ({
  q: "",
  sourceType: "",
  product: "",
  diseaseArea: "",
  department: "",
  usageScope: "",
  reviewStatus: "",
  expiry: "",
});

const splitList = (value: string): string[] =>
  value
    .split(/[,，、\n]/u)
    .map((item) => item.trim())
    .filter(Boolean);

const tabFromView = (view: string): string => {
  const suffix = view.startsWith("education:") ? view.slice("education:".length) : "all";
  return EDU_TABS.some((tab) => tab.key === suffix) ? suffix : "all";
};

const publicSource = (sourceType: ReferenceSourceType): boolean =>
  sourceType === "PUBLIC_ARTICLE" ||
  sourceType === "ACADEMIC_PAPER" ||
  sourceType === "GUIDELINE" ||
  sourceType === "OFFICIAL_DOCUMENT";

const reviewTone = (status: string): string => {
  if (status === "approved") return "ok";
  if (status === "rejected" || status === "disabled" || status === "archived") return "danger";
  if (status === "pending_review" || status === "draft") return "warn";
  return "idle";
};

const expiryState = (expirationDate?: string): "none" | "expired" | "expiring" | "valid" => {
  if (!expirationDate) return "none";
  const time = new Date(`${expirationDate}T23:59:59`).getTime();
  if (!Number.isFinite(time)) return "none";
  const now = Date.now();
  if (time < now) return "expired";
  if (time - now <= 30 * 24 * 3600 * 1000) return "expiring";
  return "valid";
};

const editFormOf = (material: InternalMaterial): InternalEditForm => ({
  title: material.title,
  documentCode: material.documentCode || "",
  category: material.category || INTERNAL_MATERIAL_CATEGORIES[0],
  sourceType: material.sourceType || "INTERNAL_EDUCATION",
  departmentId: material.departmentId || material.department || "",
  productIdsText: (material.productIds || []).join("，"),
  productName: material.productName || "",
  diseaseAreasText: (material.diseaseAreas || []).join("，"),
  usageScope: material.usageScope || "patient_education",
  allowedChannelsText: (material.allowedChannels || []).join("，"),
  targetAudiencesText: (material.targetAudiences || []).join("，"),
  effectiveDate: material.effectiveDate || "",
  expirationDate: material.expirationDate || material.licenseExpiresAt || "",
  allowAIProcessing: material.allowAIProcessing !== false,
  allowExternalModel: material.allowExternalModel !== false,
  allowPatientEducation: material.allowPatientEducation !== false,
  summary: material.summary || "",
  content: material.content,
});

export function EducationMaterialLibrary({
  view,
  onViewChange,
  currentUserId,
  onOpenWorkflow,
}: EducationMaterialLibraryProps) {
  const [items, setItems] = useState<EducationMaterialItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const [filters, setFilters] = useState<EducationFilters>(emptyFilters);
  const [detail, setDetail] = useState<EducationMaterialItem | null>(null);
  const [managerOpen, setManagerOpen] = useState(false);
  const [citeItem, setCiteItem] = useState<EducationMaterialItem | null>(null);
  const [targets, setTargets] = useState<ReuseTarget[]>([]);
  const [targetsLoading, setTargetsLoading] = useState(false);
  const [targetId, setTargetId] = useState("");
  const [citeBusy, setCiteBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [citedTarget, setCitedTarget] = useState<{ id: string; title: string } | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [editItem, setEditItem] = useState<EducationMaterialItem | null>(null);
  const [editForm, setEditForm] = useState<InternalEditForm | null>(null);
  const [editFile, setEditFile] = useState<File | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState("");
  const [confirmItem, setConfirmItem] = useState<{ item: EducationMaterialItem; action: "disable" | "archive" } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const requestSeq = useRef(0);
  const activeTab = tabFromView(view);

  useEffect(() => {
    const seq = ++requestSeq.current;
    let active = true;
    setLoading(true);
    preparationApi
      .educationMaterials()
      .then((result) => {
        if (!active || seq !== requestSeq.current) return;
        setItems(result.items || []);
        setError("");
      })
      .catch((err: unknown) => {
        if (!active || seq !== requestSeq.current) return;
        setItems([]);
        setError(errorText(err));
      })
      .finally(() => {
        if (active && seq === requestSeq.current) setLoading(false);
      });
    return () => { active = false; };
  }, [reloadTick]);

  const facets = useMemo(() => {
    const products = new Set<string>();
    const diseaseAreas = new Set<string>();
    const departments = new Set<string>();
    for (const item of items) {
      item.productNames.forEach((value) => products.add(value));
      item.productIds.forEach((value) => products.add(value));
      item.diseaseAreas.forEach((value) => diseaseAreas.add(value));
      if (item.department) departments.add(item.department);
      if (item.departmentId) departments.add(item.departmentId);
    }
    return {
      products: [...products].sort((a, b) => a.localeCompare(b, "zh-CN")),
      diseaseAreas: [...diseaseAreas].sort((a, b) => a.localeCompare(b, "zh-CN")),
      departments: [...departments].sort((a, b) => a.localeCompare(b, "zh-CN")),
    };
  }, [items]);

  const matchesTab = (item: EducationMaterialItem, tab: string): boolean => {
    if (tab === "all") return true;
    if (tab === "internal") return item.sourceKind === "internal";
    if (tab === "public") {
      return publicSource(item.sourceType) || (item.sourceKind === "project_reference" && item.kind === "public");
    }
    if (tab === "mine") {
      return (
        Boolean(currentUserId) &&
        item.ownerId === currentUserId &&
        (item.sourceKind === "internal" || item.kind === "uploaded")
      );
    }
    if (tab === "approved") return item.reviewStatus === "approved";
    if (tab === "pending") {
      return (
        item.reviewStatus === "pending_review" ||
        item.reviewStatus === "draft" ||
        item.reviewStatus === "rejected" ||
        (Boolean(item.verificationStatus) &&
          item.verificationStatus !== "verified" &&
          item.verificationStatus !== "not_required") ||
        item.precheckStatus === "blocked" ||
        item.precheckStatus === "unchecked"
      );
    }
    return true;
  };

  const counts = useMemo(() => {
    const result: Record<string, number> = {};
    for (const tab of EDU_TABS) {
      result[tab.key] = items.filter((item) => matchesTab(item, tab.key)).length;
    }
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, currentUserId]);

  const visible = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    return items.filter((item) => {
      if (!matchesTab(item, activeTab)) return false;
      if (q) {
        const haystack = [
          item.title,
          item.documentCode || "",
          item.projectTitle || "",
          item.ownerName || "",
          item.publisher || "",
          item.author || "",
          item.department || "",
          item.departmentId || "",
          item.contentPreview,
          ...item.productNames,
          ...item.diseaseAreas,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      if (filters.sourceType && item.sourceType !== filters.sourceType) return false;
      if (
        filters.product &&
        !item.productNames.includes(filters.product) &&
        !item.productIds.includes(filters.product)
      ) {
        return false;
      }
      if (filters.diseaseArea && !item.diseaseAreas.includes(filters.diseaseArea)) return false;
      if (
        filters.department &&
        item.department !== filters.department &&
        item.departmentId !== filters.department
      ) {
        return false;
      }
      if (filters.usageScope && item.usageScope !== filters.usageScope) return false;
      if (filters.reviewStatus && item.reviewStatus !== filters.reviewStatus) return false;
      if (filters.expiry) {
        const state = expiryState(item.expirationDate);
        if (filters.expiry === "expired" && state !== "expired") return false;
        if (filters.expiry === "expiring" && state !== "expiring") return false;
        if (filters.expiry === "valid" && state === "expired") return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, filters, activeTab, currentUserId]);

  const selectTab = (key: string): void => {
    onViewChange(key === "all" ? "education" : `education:${key}`);
  };

  const patchFilter = (key: keyof EducationFilters, value: string): void => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const refresh = (): void => setReloadTick((value) => value + 1);

  const openCite = async (item: EducationMaterialItem): Promise<void> => {
    setCiteItem(item);
    setTargetId("");
    setNotice("");
    setTargetsLoading(true);
    try {
      const response = await requestJson<{ targets: ReuseTarget[] }>("/api/library/reuse-targets");
      setTargets(response.targets || []);
    } catch (err) {
      setTargets([]);
      setNotice(errorText(err));
    } finally {
      setTargetsLoading(false);
    }
  };

  const confirmCite = async (): Promise<void> => {
    if (!citeItem || !targetId || citeBusy) return;
    setCiteBusy(true);
    setNotice("");
    try {
      await requestJson<{ ok: true; targetProjectId: string }>("/api/library/cite-material", {
        method: "POST",
        data: { materialId: citeItem.materialId || citeItem.id, targetProjectId: targetId },
      });
      const target = targets.find((item) => item.projectId === targetId);
      setCitedTarget({
        id: targetId,
        title: target?.displayTitle || target?.title || "目标工作流",
      });
      setNotice(`已引用到工作流《${target?.displayTitle || target?.title || "目标工作流"}》，引用版本已保存。`);
      setCiteItem(null);
      refresh();
    } catch (err) {
      setNotice(errorText(err));
    } finally {
      setCiteBusy(false);
    }
  };

  const reviewMaterial = async (item: EducationMaterialItem, decision: "approve" | "reject"): Promise<void> => {
    if (!item.materialId || reviewBusy) return;
    if (decision === "reject" && reviewNote.trim().length < 2) {
      setNotice("退回资料请填写至少 2 个字的审核意见");
      return;
    }
    setReviewBusy(true);
    setNotice("");
    try {
      await preparationApi.reviewInternalMaterial(item.materialId, decision, reviewNote.trim());
      setNotice(decision === "approve" ? "内部资料已审核通过，可用于引用。" : "内部资料已退回修改。");
      setReviewNote("");
      setDetail(null);
      refresh();
    } catch (err) {
      setNotice(errorText(err));
    } finally {
      setReviewBusy(false);
    }
  };

  const requestReview = async (item: EducationMaterialItem): Promise<void> => {
    if (!item.materialId || actionBusy) return;
    setActionBusy(true);
    setNotice("");
    try {
      await preparationApi.requestInternalMaterialReview(item.materialId);
      setNotice("已提交内部资料审核申请。");
      refresh();
    } catch (err) {
      setNotice(errorText(err));
    } finally {
      setActionBusy(false);
    }
  };

  const openEdit = async (item: EducationMaterialItem): Promise<void> => {
    if (!item.materialId) return;
    setEditError("");
    setEditFile(null);
    try {
      const material = await preparationApi.getInternalMaterial(item.materialId);
      setEditItem(item);
      setEditForm(editFormOf(material));
    } catch (err) {
      setNotice(errorText(err));
    }
  };

  const saveEdit = async (): Promise<void> => {
    if (!editItem?.materialId || !editForm || editBusy) return;
    if (!editForm.title.trim()) {
      setEditError("请填写资料名称");
      return;
    }
    if (!editForm.content.trim() && !editFile) {
      setEditError("请填写资料正文或上传新版本文件");
      return;
    }
    setEditBusy(true);
    setEditError("");
    const productIds = splitList(editForm.productIdsText);
    const diseaseAreas = splitList(editForm.diseaseAreasText);
    const payload = {
      title: editForm.title,
      documentCode: editForm.documentCode,
      category: editForm.category,
      sourceType: editForm.sourceType,
      departmentId: editForm.departmentId,
      department: editForm.departmentId,
      productIds,
      diseaseAreas,
      productId: productIds[0] || "",
      productName: editForm.productName,
      diseaseArea: diseaseAreas[0] || "",
      usageScope: editForm.usageScope,
      allowedChannels: splitList(editForm.allowedChannelsText),
      targetAudiences: splitList(editForm.targetAudiencesText),
      effectiveDate: editForm.effectiveDate,
      expirationDate: editForm.expirationDate,
      allowAIProcessing: editForm.allowAIProcessing,
      allowExternalModel: editForm.allowExternalModel,
      allowPatientEducation: editForm.allowPatientEducation,
      summary: editForm.summary,
      content: editForm.content,
    };
    const fields: Record<string, string> = {
      title: editForm.title,
      documentCode: editForm.documentCode,
      category: editForm.category,
      sourceType: editForm.sourceType,
      departmentId: editForm.departmentId,
      department: editForm.departmentId,
      productIds: productIds.join(","),
      diseaseAreas: diseaseAreas.join(","),
      productId: productIds[0] || "",
      productName: editForm.productName,
      diseaseArea: diseaseAreas[0] || "",
      usageScope: editForm.usageScope,
      allowedChannels: splitList(editForm.allowedChannelsText).join(","),
      targetAudiences: splitList(editForm.targetAudiencesText).join(","),
      effectiveDate: editForm.effectiveDate,
      expirationDate: editForm.expirationDate,
      allowAIProcessing: String(editForm.allowAIProcessing),
      allowExternalModel: String(editForm.allowExternalModel),
      allowPatientEducation: String(editForm.allowPatientEducation),
      summary: editForm.summary,
    };
    try {
      if (editFile) {
        await preparationApi.uploadInternalMaterialVersion(editItem.materialId, editFile, fields);
      } else {
        await preparationApi.updateInternalMaterial(editItem.materialId, payload);
      }
      setNotice("已保存为新版本并重新进入待审核，引用该资料的工作流会收到重新核验提醒。");
      setEditItem(null);
      setEditForm(null);
      setEditFile(null);
      setDetail(null);
      refresh();
    } catch (err) {
      setEditError(errorText(err));
    } finally {
      setEditBusy(false);
    }
  };

  const confirmLifecycle = async (): Promise<void> => {
    if (!confirmItem || actionBusy) return;
    const materialId = confirmItem.item.materialId;
    if (!materialId) return;
    setActionBusy(true);
    setNotice("");
    try {
      if (confirmItem.action === "disable") {
        await preparationApi.disableInternalMaterial(materialId);
        setNotice("内部资料已停用，相关进行中项目会收到重新核验提醒。");
      } else {
        await preparationApi.archiveInternalMaterial(materialId);
        setNotice("内部资料已归档，相关进行中项目会收到重新核验提醒。");
      }
      setConfirmItem(null);
      setDetail(null);
      refresh();
    } catch (err) {
      setNotice(errorText(err));
    } finally {
      setActionBusy(false);
    }
  };

  const typeLabel =
    EDU_TABS.find((tab) => tab.key === activeTab)?.label || "全部患教资料";

  return (
    <section className="library-page edu-page" aria-label="患教资料">
      <header className="library-head">
        <div>
          <h1>患教资料</h1>
          <p>
            企业内部患教资料、公开参考资料与项目上传资料的统一目录，支持来源核验、授权范围、审核状态与有效期筛选。
          </p>
        </div>
        <div className="edu-head-actions">
          <button
            type="button"
            className="library-refresh"
            onClick={() => setManagerOpen(true)}
          >
            <Icon name="plus" size={15} />
            新增 / 管理内部资料
          </button>
          <button
            type="button"
            className="library-refresh"
            onClick={refresh}
            disabled={loading}
            aria-busy={loading}
          >
            <Icon name="refresh" size={15} />
            {loading ? "刷新中…" : "刷新"}
          </button>
        </div>
      </header>

      <nav className="edu-tabs" role="tablist" aria-label="患教资料分类">
        {EDU_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.key}
            className={activeTab === tab.key ? "active" : ""}
            onClick={() => selectTab(tab.key)}
          >
            <span>{tab.label}</span>
            <b>{counts[tab.key] || 0}</b>
          </button>
        ))}
      </nav>

      {notice ? (
        <div className="edu-notice" role="status">
          <span>{notice}</span>
          {citedTarget && onOpenWorkflow ? (
            <button
              type="button"
              className="edu-link-btn"
              onClick={() => {
                onOpenWorkflow(citedTarget.id);
                setNotice("");
                setCitedTarget(null);
              }}
            >
              打开目标工作流
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="edu-filters">
        <div className="library-search-box">
          <Icon name="search" size={16} />
          <input
            type="search"
            placeholder="搜索资料名称、编号、产品、疾病领域、项目、作者…"
            aria-label="搜索患教资料"
            value={filters.q}
            onChange={(event) => patchFilter("q", event.target.value)}
          />
          {filters.q ? (
            <button
              type="button"
              className="library-search-clear"
              onClick={() => patchFilter("q", "")}
              aria-label="清空搜索"
            >
              <Icon name="close" size={14} />
            </button>
          ) : null}
        </div>
        <select
          aria-label="按来源类型筛选"
          value={filters.sourceType}
          onChange={(event) => patchFilter("sourceType", event.target.value)}
        >
          <option value="">全部来源类型</option>
          {REFERENCE_SOURCE_TYPES.map((type) => (
            <option key={type} value={type}>{REFERENCE_SOURCE_TYPE_LABELS[type]}</option>
          ))}
        </select>
        <select
          aria-label="按产品筛选"
          value={filters.product}
          onChange={(event) => patchFilter("product", event.target.value)}
        >
          <option value="">全部产品</option>
          {facets.products.map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
        <select
          aria-label="按疾病领域筛选"
          value={filters.diseaseArea}
          onChange={(event) => patchFilter("diseaseArea", event.target.value)}
        >
          <option value="">全部疾病领域</option>
          {facets.diseaseAreas.map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
        <select
          aria-label="按部门筛选"
          value={filters.department}
          onChange={(event) => patchFilter("department", event.target.value)}
        >
          <option value="">全部部门</option>
          {facets.departments.map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
        <select
          aria-label="按授权范围筛选"
          value={filters.usageScope}
          onChange={(event) => patchFilter("usageScope", event.target.value)}
        >
          <option value="">全部使用范围</option>
          {INTERNAL_MATERIAL_USAGE_SCOPES.map((scope) => (
            <option key={scope} value={scope}>{USAGE_SCOPE_LABELS[scope]}</option>
          ))}
        </select>
        <select
          aria-label="按审核状态筛选"
          value={filters.reviewStatus}
          onChange={(event) => patchFilter("reviewStatus", event.target.value)}
        >
          <option value="">全部审核状态</option>
          {INTERNAL_MATERIAL_REVIEW_STATUSES.map((status) => (
            <option key={status} value={status}>{INTERNAL_MATERIAL_REVIEW_STATUS_LABELS[status]}</option>
          ))}
        </select>
        <select
          aria-label="按有效期筛选"
          value={filters.expiry}
          onChange={(event) => patchFilter("expiry", event.target.value)}
        >
          <option value="">全部有效期</option>
          <option value="valid">有效期内</option>
          <option value="expiring">30 天内到期</option>
          <option value="expired">已过期</option>
        </select>
        <button
          type="button"
          className="edu-link-btn"
          onClick={() => setFilters(emptyFilters())}
        >
          重置筛选
        </button>
      </div>

      {loading ? (
        <div className="edu-skeleton" aria-label="正在加载患教资料">
          <span /><span /><span /><span />
        </div>
      ) : error ? (
        <div className="edu-empty" role="alert">
          <strong>患教资料加载失败</strong>
          <p>{error}</p>
          <button type="button" className="edu-link-btn" onClick={refresh}>重新加载</button>
        </div>
      ) : visible.length ? (
        <div className="edu-grid">
          {visible.map((item) => {
            const isInternal = item.sourceKind === "internal";
            const expiry = expiryState(item.expirationDate);
            return (
              <article key={item.id} className="edu-card">
                <header className="edu-card-head">
                  <div className="edu-card-badges">
                    <span className="edu-badge">{REFERENCE_SOURCE_TYPE_SHORT_LABELS[item.sourceType]}</span>
                    <span className={`edu-badge tone-${reviewTone(item.reviewStatus)}`}>
                      {INTERNAL_MATERIAL_REVIEW_STATUS_LABELS[item.reviewStatus]}
                    </span>
                    {item.verificationStatus && item.verificationStatus !== "not_required" ? (
                      <span className={`edu-badge tone-${item.verificationStatus === "verified" ? "ok" : "warn"}`}>
                        {REFERENCE_VERIFICATION_STATUS_LABELS[item.verificationStatus]}
                      </span>
                    ) : null}
                    {expiry === "expired" ? <span className="edu-badge tone-danger">已过期</span> : null}
                    {expiry === "expiring" ? <span className="edu-badge tone-warn">即将到期</span> : null}
                    {item.allowExternalModel === false ? (
                      <span className="edu-badge tone-warn">禁止外部模型处理</span>
                    ) : null}
                  </div>
                  <strong className="edu-card-title" title={item.title}>{item.title}</strong>
                </header>
                <p className="edu-card-meta">
                  {[
                    item.documentCode,
                    isInternal ? `v${item.version}` : item.kind === "uploaded" ? "上传资料" : item.kind === "text" ? "用户输入" : "公开文章",
                    item.usageScope ? USAGE_SCOPE_LABELS[item.usageScope] : "",
                    item.department || item.departmentId,
                    item.ownerName,
                    item.projectTitle ? `项目：${item.projectTitle}` : "",
                    item.expirationDate ? `有效期至 ${item.expirationDate}` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {item.productNames.length || item.diseaseAreas.length ? (
                  <p className="edu-card-meta">
                    {[
                      item.productNames.length ? `产品：${item.productNames.join("、")}` : "",
                      item.diseaseAreas.length ? `疾病领域：${item.diseaseAreas.join("、")}` : "",
                      item.publisher ? `发布机构：${item.publisher}` : "",
                      item.author ? `作者：${item.author}` : "",
                      item.publishedAt ? `日期：${item.publishedAt}` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ) : null}
                <p className="edu-card-preview">{item.contentPreview || "暂无正文预览"}</p>
                {item.usable === false && item.usableReason ? (
                  <p className="edu-card-warning">{item.usableReason}</p>
                ) : null}
                <div className="edu-card-actions">
                  <button
                    type="button"
                    className="edu-btn edu-btn-primary"
                    onClick={() => {
                      setReviewNote("");
                      setDetail(item);
                    }}
                  >
                    查看详情
                  </button>
                  {isInternal && item.usable ? (
                    <button
                      type="button"
                      className="edu-btn"
                      onClick={() => { void openCite(item); }}
                    >
                      引用到工作流
                    </button>
                  ) : null}
                  {isInternal && item.canManage && (item.reviewStatus === "draft" || item.reviewStatus === "rejected") ? (
                    <button
                      type="button"
                      className="edu-btn"
                      onClick={() => { void requestReview(item); }}
                      disabled={actionBusy}
                    >
                      申请审核
                    </button>
                  ) : null}
                  {isInternal && item.canManage ? (
                    <button
                      type="button"
                      className="edu-btn"
                      onClick={() => { void openEdit(item); }}
                    >
                      更新版本
                    </button>
                  ) : null}
                  {isInternal && item.canReview && item.reviewStatus === "pending_review" ? (
                    <button
                      type="button"
                      className="edu-btn"
                      onClick={() => {
                        setReviewNote("");
                        setDetail(item);
                      }}
                    >
                      审核
                    </button>
                  ) : null}
                  {isInternal && item.canManage && item.reviewStatus !== "disabled" && item.reviewStatus !== "archived" ? (
                    <button
                      type="button"
                      className="edu-btn edu-btn-danger"
                      onClick={() => setConfirmItem({ item, action: "disable" })}
                    >
                      停用
                    </button>
                  ) : null}
                  {isInternal && item.canManage && item.reviewStatus !== "archived" ? (
                    <button
                      type="button"
                      className="edu-btn edu-btn-danger"
                      onClick={() => setConfirmItem({ item, action: "archive" })}
                    >
                      归档
                    </button>
                  ) : null}
                  {!isInternal && item.projectId && onOpenWorkflow ? (
                    <button
                      type="button"
                      className="edu-btn"
                      onClick={() => onOpenWorkflow(item.projectId!)}
                    >
                      打开所属工作流
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="edu-empty">
          <strong>暂无符合条件的患教资料</strong>
          <p>
            {items.length
              ? "可以切换分类或重置筛选条件查看其他资料。"
              : "在 STEP 00 添加参考资料或新增内部资料后，会统一归档到这里。"}
          </p>
          {filters.q || Object.values(filters).some(Boolean) ? (
            <button type="button" className="edu-link-btn" onClick={() => setFilters(emptyFilters())}>
              重置筛选条件
            </button>
          ) : null}
        </div>
      )}

      <p className="edu-footnote">
        当前分类：{typeLabel} · 共 {visible.length} 项 · 内部敏感资料仅对负责人、开发者与审核角色可见
      </p>

      {detail ? (
        <Modal
          title={detail.title}
          subtitle={`${REFERENCE_SOURCE_TYPE_LABELS[detail.sourceType]} · ${INTERNAL_MATERIAL_REVIEW_STATUS_LABELS[detail.reviewStatus]}`}
          wide
          onClose={() => setDetail(null)}
          className="edu-dialog"
        >
          <div className="edu-detail">
            <div className="edu-detail-grid">
              <span><b>来源类型</b>{REFERENCE_SOURCE_TYPE_LABELS[detail.sourceType]}</span>
              <span><b>资料版本</b>v{detail.version}</span>
              {detail.documentCode ? <span><b>内部编号</b>{detail.documentCode}</span> : null}
              {detail.materialId ? <span><b>资料 ID</b>{detail.materialId}</span> : null}
              {detail.usageScope ? <span><b>使用范围</b>{USAGE_SCOPE_LABELS[detail.usageScope]}</span> : null}
              {detail.department || detail.departmentId ? (
                <span><b>所属部门</b>{detail.department || detail.departmentId}</span>
              ) : null}
              {detail.ownerName ? <span><b>资料负责人</b>{detail.ownerName}</span> : null}
              {detail.projectTitle ? <span><b>所属项目</b>{detail.projectTitle}</span> : null}
              {detail.effectiveDate ? <span><b>生效日期</b>{detail.effectiveDate}</span> : null}
              {detail.expirationDate ? <span><b>有效期限</b>{detail.expirationDate}</span> : null}
              {detail.productNames.length ? <span><b>关联产品</b>{detail.productNames.join("、")}</span> : null}
              {detail.diseaseAreas.length ? <span><b>疾病领域</b>{detail.diseaseAreas.join("、")}</span> : null}
              {detail.allowedChannels.length ? <span><b>允许渠道</b>{detail.allowedChannels.join("、")}</span> : null}
              {detail.targetAudiences.length ? <span><b>目标人群</b>{detail.targetAudiences.join("、")}</span> : null}
              {detail.allowAIProcessing !== undefined ? (
                <span><b>AI 处理</b>{detail.allowAIProcessing ? "允许" : "禁止"}</span>
              ) : null}
              {detail.allowExternalModel !== undefined ? (
                <span><b>外部模型</b>{detail.allowExternalModel ? "允许" : "禁止"}</span>
              ) : null}
              {detail.allowPatientEducation !== undefined ? (
                <span><b>患者教育</b>{detail.allowPatientEducation ? "允许" : "禁止"}</span>
              ) : null}
              {detail.publisher ? <span><b>发布机构</b>{detail.publisher}</span> : null}
              {detail.author ? <span><b>作者</b>{detail.author}</span> : null}
              {detail.publishedAt ? <span><b>发布日期</b>{detail.publishedAt}</span> : null}
              {detail.url ? <span><b>原文链接</b><UniversalLink to={detail.url} target="_blank" rel="noreferrer">{detail.url}</UniversalLink></span> : null}
              {detail.contentHash ? <span><b>内容校验</b>{detail.contentHash.slice(0, 16)}</span> : null}
            </div>
            {detail.usableReason ? (
              <p className={detail.usable ? "edu-detail-ok" : "edu-card-warning"}>{detail.usableReason}</p>
            ) : null}
            {detail.content ? (
              <div className="edu-detail-content">
                <h4>资料正文</h4>
                <p>{detail.content}</p>
              </div>
            ) : (
              <p className="edu-card-warning">暂无正文内容，可查看来源信息或所属项目。</p>
            )}
            {detail.materialId && detail.canReview && detail.reviewStatus === "pending_review" ? (
              <div className="edu-review-box">
                <h4>内部资料审核</h4>
                <textarea
                  value={reviewNote}
                  onChange={(event) => setReviewNote(event.target.value)}
                  rows={3}
                  placeholder="审核意见（退回必填，至少 2 个字）"
                  maxLength={500}
                  disabled={reviewBusy}
                />
                <div className="edu-card-actions">
                  <button
                    type="button"
                    className="edu-btn edu-btn-primary"
                    onClick={() => { void reviewMaterial(detail, "approve"); }}
                    disabled={reviewBusy}
                  >
                    {reviewBusy ? "处理中…" : "审核通过"}
                  </button>
                  <button
                    type="button"
                    className="edu-btn edu-btn-danger"
                    onClick={() => { void reviewMaterial(detail, "reject"); }}
                    disabled={reviewBusy}
                  >
                    退回
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </Modal>
      ) : null}

      {citeItem ? (
        <Modal
          title="引用内部患教资料到工作流"
          subtitle={`将引用《${citeItem.title}》的当前版本 v${citeItem.version}，并保存授权快照用于后续合规预审。`}
          onClose={() => {
            if (!citeBusy) setCiteItem(null);
          }}
          busy={citeBusy}
          className="edu-dialog"
        >
          <div className="edu-cite-body">
            {targetsLoading ? (
              <p className="edu-footnote">正在加载可引用的工作流…</p>
            ) : targets.length ? (
              <label className="edu-field">
                <span>目标工作流</span>
                <select
                  value={targetId}
                  onChange={(event) => setTargetId(event.target.value)}
                  disabled={citeBusy}
                >
                  <option value="">请选择目标工作流</option>
                  {targets.map((target) => (
                    <option key={target.projectId} value={target.projectId}>
                      {target.displayTitle || target.title}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="edu-card-warning">
                暂无可引用的工作流，请先新建一个尚未完成且未通过审核的患教工作流。
              </p>
            )}
            <div className="edu-card-actions">
              <button
                type="button"
                className="edu-btn"
                onClick={() => setCiteItem(null)}
                disabled={citeBusy}
              >
                取消
              </button>
              <button
                type="button"
                className="edu-btn edu-btn-primary"
                onClick={() => { void confirmCite(); }}
                disabled={!targetId || citeBusy}
                aria-busy={citeBusy}
              >
                {citeBusy ? "引用中…" : "确认引用"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {editItem && editForm ? (
        <Modal
          title="更新内部资料版本"
          subtitle="保存后会创建新版本并重新进入待审核；引用该资料的工作流会显示重新核验提醒。"
          wide
          onClose={() => {
            if (!editBusy) {
              setEditItem(null);
              setEditForm(null);
              setEditFile(null);
            }
          }}
          busy={editBusy}
          className="edu-dialog"
        >
          <div className="edu-edit-form">
            <div className="edu-edit-grid">
              <label className="edu-field">
                <span>资料名称 *</span>
                <input
                  value={editForm.title}
                  onChange={(event) => setEditForm({ ...editForm, title: event.target.value })}
                  disabled={editBusy}
                />
              </label>
              <label className="edu-field">
                <span>内部资料编号</span>
                <input
                  value={editForm.documentCode}
                  onChange={(event) => setEditForm({ ...editForm, documentCode: event.target.value })}
                  disabled={editBusy}
                />
              </label>
              <label className="edu-field">
                <span>来源类型</span>
                <select
                  value={editForm.sourceType}
                  onChange={(event) =>
                    setEditForm({ ...editForm, sourceType: event.target.value as ReferenceSourceType })
                  }
                  disabled={editBusy}
                >
                  {REFERENCE_SOURCE_TYPES.filter((type) => type !== "USER_INPUT").map((type) => (
                    <option key={type} value={type}>{REFERENCE_SOURCE_TYPE_LABELS[type]}</option>
                  ))}
                </select>
              </label>
              <label className="edu-field">
                <span>所属部门</span>
                <input
                  value={editForm.departmentId}
                  onChange={(event) => setEditForm({ ...editForm, departmentId: event.target.value })}
                  disabled={editBusy}
                />
              </label>
              <label className="edu-field">
                <span>关联产品 ID（逗号分隔）</span>
                <input
                  value={editForm.productIdsText}
                  onChange={(event) => setEditForm({ ...editForm, productIdsText: event.target.value })}
                  disabled={editBusy}
                />
              </label>
              <label className="edu-field">
                <span>关联产品名称</span>
                <input
                  value={editForm.productName}
                  onChange={(event) => setEditForm({ ...editForm, productName: event.target.value })}
                  disabled={editBusy}
                />
              </label>
              <label className="edu-field">
                <span>疾病领域（逗号分隔）</span>
                <input
                  value={editForm.diseaseAreasText}
                  onChange={(event) => setEditForm({ ...editForm, diseaseAreasText: event.target.value })}
                  disabled={editBusy}
                />
              </label>
              <label className="edu-field">
                <span>使用范围</span>
                <select
                  value={editForm.usageScope}
                  onChange={(event) =>
                    setEditForm({
                      ...editForm,
                      usageScope: event.target.value as InternalMaterialUsageScope,
                    })
                  }
                  disabled={editBusy}
                >
                  {INTERNAL_MATERIAL_USAGE_SCOPES.map((scope) => (
                    <option key={scope} value={scope}>{USAGE_SCOPE_LABELS[scope]}</option>
                  ))}
                </select>
              </label>
              <label className="edu-field">
                <span>允许使用渠道（逗号分隔）</span>
                <input
                  value={editForm.allowedChannelsText}
                  onChange={(event) => setEditForm({ ...editForm, allowedChannelsText: event.target.value })}
                  disabled={editBusy}
                />
              </label>
              <label className="edu-field">
                <span>适用目标人群（逗号分隔）</span>
                <input
                  value={editForm.targetAudiencesText}
                  onChange={(event) => setEditForm({ ...editForm, targetAudiencesText: event.target.value })}
                  disabled={editBusy}
                />
              </label>
              <label className="edu-field">
                <span>生效日期</span>
                <input
                  type="date"
                  value={editForm.effectiveDate}
                  onChange={(event) => setEditForm({ ...editForm, effectiveDate: event.target.value })}
                  disabled={editBusy}
                />
              </label>
              <label className="edu-field">
                <span>有效期限</span>
                <input
                  type="date"
                  value={editForm.expirationDate}
                  onChange={(event) => setEditForm({ ...editForm, expirationDate: event.target.value })}
                  disabled={editBusy}
                />
              </label>
              <label className="edu-field">
                <span>资料分类</span>
                <select
                  value={editForm.category}
                  onChange={(event) => setEditForm({ ...editForm, category: event.target.value })}
                  disabled={editBusy}
                >
                  {INTERNAL_MATERIAL_CATEGORIES.map((category) => (
                    <option key={category} value={category}>{category}</option>
                  ))}
                </select>
              </label>
              <label className="edu-field edu-field-full">
                <span>内容摘要</span>
                <input
                  value={editForm.summary}
                  onChange={(event) => setEditForm({ ...editForm, summary: event.target.value })}
                  disabled={editBusy}
                />
              </label>
              <div className="edu-field edu-field-full">
                <span>AI 与使用授权</span>
                <div className="edu-checks">
                  <label>
                    <input
                      type="checkbox"
                      checked={editForm.allowAIProcessing}
                      onChange={(event) => setEditForm({ ...editForm, allowAIProcessing: event.target.checked })}
                      disabled={editBusy}
                    />
                    <span>允许 AI 处理</span>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={editForm.allowExternalModel}
                      onChange={(event) => setEditForm({ ...editForm, allowExternalModel: event.target.checked })}
                      disabled={editBusy}
                    />
                    <span>允许外部模型处理</span>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={editForm.allowPatientEducation}
                      onChange={(event) => setEditForm({ ...editForm, allowPatientEducation: event.target.checked })}
                      disabled={editBusy}
                    />
                    <span>允许患者教育使用</span>
                  </label>
                </div>
              </div>
              <div className="edu-field edu-field-full">
                <span>上传新版本文件（可选）</span>
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,.pptx,.txt,.md,.csv,.json,.png,.jpg,.jpeg,.webp"
                  onChange={(event) => setEditFile(event.target.files?.[0] || null)}
                  disabled={editBusy}
                />
                {editFile ? <small className="edu-footnote">已选择：{editFile.name}</small> : null}
              </div>
              <label className="edu-field edu-field-full">
                <span>资料正文</span>
                <textarea
                  value={editForm.content}
                  onChange={(event) => setEditForm({ ...editForm, content: event.target.value })}
                  rows={6}
                  disabled={editBusy}
                />
              </label>
            </div>
            {editError ? <p className="edu-card-warning" role="alert">{editError}</p> : null}
            <div className="edu-card-actions">
              <button
                type="button"
                className="edu-btn"
                onClick={() => {
                  setEditItem(null);
                  setEditForm(null);
                  setEditFile(null);
                }}
                disabled={editBusy}
              >
                取消
              </button>
              <button
                type="button"
                className="edu-btn edu-btn-primary"
                onClick={() => { void saveEdit(); }}
                disabled={editBusy}
                aria-busy={editBusy}
              >
                {editBusy ? "保存中…" : "保存为新版本"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {confirmItem ? (
        <Modal
          variant="confirm"
          title={confirmItem.action === "disable" ? "停用这份内部资料？" : "归档这份内部资料？"}
          onClose={() => {
            if (!actionBusy) setConfirmItem(null);
          }}
          busy={actionBusy}
          className="edu-dialog"
        >
          <p className="confirm-body">
            {confirmItem.action === "disable"
              ? "停用后不可用于新的正式创作；进行中的项目会显示重新核验提醒，历史获批成片保留原审核记录。"
              : "归档后不可用于新的正式创作；进行中的项目会显示重新核验提醒，历史获批成片保留原审核记录。"}
          </p>
          <div className="confirm-actions">
            <button
              type="button"
              className="confirm-btn"
              onClick={() => setConfirmItem(null)}
              disabled={actionBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="confirm-btn danger"
              onClick={() => { void confirmLifecycle(); }}
              disabled={actionBusy}
            >
              {actionBusy ? "处理中…" : confirmItem.action === "disable" ? "确认停用" : "确认归档"}
            </button>
          </div>
        </Modal>
      ) : null}

      {managerOpen ? (
        <InternalMaterialLibrary
          categories={[...INTERNAL_MATERIAL_CATEGORIES]}
          citing={false}
          onCite={(materialId) => {
            setManagerOpen(false);
            const target = items.find((item) => item.materialId === materialId);
            if (target) void openCite(target);
          }}
          onClose={() => {
            setManagerOpen(false);
            refresh();
          }}
        />
      ) : null}
    </section>
  );
}
