import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  LICENSE_STATUS_LABELS,
  PRECHECK_STATUS_LABELS,
  REFERENCE_KIND_LABELS,
  includedReferences,
  type PreparationReference,
  type PreparationState,
} from "@shared/preparation";
import {
  INTERNAL_MATERIAL_REVIEW_STATUS_LABELS,
  MEDICAL_CLAIM_CATEGORY_LABELS,
  MEDICAL_CLAIM_NOTICE,
  REFERENCE_COMPLIANCE_DETAILS,
  REFERENCE_COMPLIANCE_REMINDER_TEXT,
  REFERENCE_COMPLIANCE_REMINDER_TITLE,
  REFERENCE_COMPLIANCE_SPEC_VERSION,
  REFERENCE_SOURCE_TYPES,
  REFERENCE_SOURCE_TYPE_LABELS,
  REFERENCE_SOURCE_TYPE_SHORT_LABELS,
  REFERENCE_VERIFICATION_STATUS_LABELS,
  USAGE_SCOPE_LABELS,
  detectMedicalClaimFlags,
  type ReferenceSourceType,
  type ReferenceVerificationStatus,
} from "@shared/reference-governance";
import { Icon } from "@/icons";
import type { Project } from "@/types/workshop";
import type {
  PublicArticleInspectionResult,
} from "./api";

interface WorkbenchReferencesModuleProps {
  project: Project | null;
  prep: PreparationState;
  busyKey: string;
  onAddReference: (payload: Record<string, unknown>) => Promise<boolean>;
  onToggleIncluded: (reference: PreparationReference, included: boolean) => void;
  onRemove: (referenceId: string) => void;
  onUpload: (files: File[]) => void;
  onOpenLibrary: () => void;
  onNext: () => void;
  onInspectPublic: (payload: { url?: string; doi?: string; pmid?: string }) => Promise<PublicArticleInspectionResult>;
  onUploadAttachment: (file: File) => Promise<{ id: string; name: string }>;
  onVerifySource: (referenceId: string) => Promise<void>;
  onRevalidate: (referenceId: string) => Promise<void>;
  onUpdateReference: (referenceId: string, patch: Record<string, unknown>) => Promise<boolean>;
  onConfirmCompliance: (payload: {
    confirmedSourceAuthenticity: boolean;
    confirmedUsagePermission: boolean;
    confirmedInternalScenario?: boolean;
  }) => Promise<void>;
  focusReference?: { referenceId: string; tick: number } | null;
}

interface PublicFormState {
  sourceType: ReferenceSourceType;
  title: string;
  url: string;
  doi: string;
  pmid: string;
  publisher: string;
  author: string;
  publishedAt: string;
  content: string;
  manualReview: boolean;
}

interface TextFormState {
  title: string;
  content: string;
}

interface AttachmentState {
  id: string;
  name: string;
}

const PUBLIC_FORM_TYPES: ReferenceSourceType[] = [
  "PUBLIC_ARTICLE",
  "ACADEMIC_PAPER",
  "GUIDELINE",
  "OFFICIAL_DOCUMENT",
  "OTHER",
];

const UPLOADED_TYPES: ReferenceSourceType[] = [
  "PUBLIC_ARTICLE",
  "ACADEMIC_PAPER",
  "GUIDELINE",
  "OFFICIAL_DOCUMENT",
  "APPROVED_PRODUCT_INFO",
  "INTERNAL_EDUCATION",
  "INTERNAL_REFERENCE",
  "OTHER",
];

const emptyPublicForm = (): PublicFormState => ({
  sourceType: "PUBLIC_ARTICLE",
  title: "",
  url: "",
  doi: "",
  pmid: "",
  publisher: "",
  author: "",
  publishedAt: "",
  content: "",
  manualReview: false,
});

const emptyTextForm = (): TextFormState => ({ title: "", content: "" });

const precheckTone = (reference: PreparationReference): string => {
  if (reference.precheck.status === "passed") return "ok";
  if (reference.precheck.status === "blocked") return "danger";
  if (reference.precheck.status === "warning") return "warn";
  return "idle";
};

const verificationTone = (status: ReferenceVerificationStatus): string => {
  if (status === "verified" || status === "not_required") return "ok";
  if (status === "pending" || status === "manual_review" || status === "unverified") return "warn";
  return "danger";
};

const hasInternalGovernance = (prep: PreparationState): boolean =>
  prep.references.some(
    (reference) =>
      reference.kind === "internal" ||
      reference.sourceType.startsWith("INTERNAL_") ||
      reference.sourceType === "APPROVED_PRODUCT_INFO",
  );

const publicLike = (reference: PreparationReference): boolean =>
  reference.kind === "public" ||
  reference.sourceType === "PUBLIC_ARTICLE" ||
  reference.sourceType === "ACADEMIC_PAPER" ||
  reference.sourceType === "GUIDELINE" ||
  reference.sourceType === "OFFICIAL_DOCUMENT";

function WorkbenchReferencesModuleInner({
  project,
  prep,
  busyKey,
  onAddReference,
  onToggleIncluded,
  onRemove,
  onUpload,
  onOpenLibrary,
  onNext,
  onInspectPublic,
  onUploadAttachment,
  onVerifySource,
  onRevalidate,
  onUpdateReference,
  onConfirmCompliance,
  focusReference = null,
}: WorkbenchReferencesModuleProps) {
  const [activeForm, setActiveForm] = useState<"none" | "public" | "text">("none");
  const [publicForm, setPublicForm] = useState<PublicFormState>(emptyPublicForm);
  const [textForm, setTextForm] = useState<TextFormState>(emptyTextForm);
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<PublicArticleInspectionResult | null>(null);
  const [attachment, setAttachment] = useState<AttachmentState | null>(null);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [confirmSource, setConfirmSource] = useState(false);
  const [confirmUsage, setConfirmUsage] = useState(false);
  const [confirmInternal, setConfirmInternal] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editPatch, setEditPatch] = useState<Record<string, string>>({});
  const [editSourceType, setEditSourceType] = useState<ReferenceSourceType>("OTHER");
  const [editAttachment, setEditAttachment] = useState<AttachmentState | null>(null);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [sourceTypeDraft, setSourceTypeDraft] = useState<Record<string, ReferenceSourceType>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const attachmentRef = useRef<HTMLInputElement>(null);
  const editAttachmentRef = useRef<HTMLInputElement>(null);
  const lastInspectedKey = useRef("");
  const prepRef = useRef(prep);
  prepRef.current = prep;

  useEffect(() => {
    if (!focusReference?.referenceId) return undefined;
    const target = prepRef.current.references.find(
      (reference: PreparationReference) => reference.id === focusReference.referenceId,
    );
    if (!target) return undefined;
    setEditingId(target.id);
    setEditSourceType(target.sourceType);
    setEditPatch({
      title: target.title,
      url: target.url || "",
      publisher: target.publisher || "",
      author: target.author || "",
      publishedAt: target.publishedAt || "",
      content: target.content || "",
    });
    setEditAttachment(
      target.attachmentSourceId
        ? { id: target.attachmentSourceId, name: target.attachmentName || "已上传附件" }
        : null,
    );
    setFormError("");
    const timer = window.setTimeout(() => {
      document
        .querySelector(`[data-reference-id="${target.id}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [focusReference?.tick, focusReference?.referenceId]);

  const busy = Boolean(busyKey);
  const includedCount = includedReferences(prep).length;
  const needsInternalConfirm = hasInternalGovernance(prep);
  const confirmed = Boolean(prep.complianceConfirmation);
  const textFlags = useMemo(
    () => detectMedicalClaimFlags(textForm.content),
    [textForm.content],
  );
  const referencedSourceIds = new Set(
    prep.references
      .filter((item: PreparationReference) => item.kind === "uploaded" && item.sourceId)
      .map((item: PreparationReference) => item.sourceId),
  );
  const unusedSources = (project?.sources || []).filter(
    (source) => !referencedSourceIds.has(source.id),
  );

  useEffect(() => {
    if (!prep.complianceConfirmation) {
      setConfirmSource(false);
      setConfirmUsage(false);
      setConfirmInternal(false);
    } else {
      setConfirmSource(prep.complianceConfirmation.confirmedSourceAuthenticity === true);
      setConfirmUsage(prep.complianceConfirmation.confirmedUsagePermission === true);
      setConfirmInternal(prep.complianceConfirmation.confirmedInternalScenario === true);
    }
  }, [prep.complianceConfirmation]);

  const patchPublic = <K extends keyof PublicFormState>(key: K, value: PublicFormState[K]): void => {
    setPublicForm((current) => ({ ...current, [key]: value }));
  };

  const inspectNow = async (force = false): Promise<PublicArticleInspectionResult | null> => {
    const url = publicForm.url.trim();
    const doi = publicForm.doi.trim();
    const pmid = publicForm.pmid.trim();
    if (!url && !doi && !pmid) return null;
    const key = `${url}|${doi}|${pmid}`;
    if (!force && lastInspectedKey.current === key && inspection) return inspection;
    setInspecting(true);
    setFormError("");
    try {
      const result = await onInspectPublic({ url, doi, pmid });
      lastInspectedKey.current = key;
      setInspection(result);
      if (
        result.ok ||
        result.title ||
        result.publisher ||
        result.author ||
        result.publishedAt
      ) {
        setPublicForm((current) => ({
          ...current,
          title: current.title.trim() || result.title || "",
          publisher: current.publisher.trim() || result.publisher || "",
          author: current.author.trim() || result.author || "",
          publishedAt: current.publishedAt.trim() || result.publishedAt || "",
          content: current.content.trim() || (result.ok ? result.content || "" : ""),
          url: current.url.trim() || result.url || "",
        }));
      }
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "来源核验未完成";
      setInspection({
        url,
        ok: false,
        status: "pending",
        message,
        method: "none",
        citationReferences: [],
      });
      return null;
    } finally {
      setInspecting(false);
    }
  };

  const submitPublic = async (): Promise<void> => {
    setFormError("");
    const url = publicForm.url.trim();
    const doi = publicForm.doi.trim();
    const pmid = publicForm.pmid.trim();
    if (!url && !doi && !pmid && !publicForm.content.trim()) {
      setFormError("请填写原文链接、DOI / PMID，或粘贴文章正文");
      return;
    }
    if (!url && !doi && !pmid && !publicForm.title.trim()) {
      setFormError("请填写文章标题与正文");
      return;
    }
    setSubmitting(true);
    try {
      let effective = publicForm;
      if (url || doi || pmid) {
        const key = `${url}|${doi}|${pmid}`;
        const result =
          lastInspectedKey.current === key && inspection
            ? inspection
            : await inspectNow(true);
        if (
          result &&
          (result.ok || result.title || result.publisher || result.author || result.publishedAt)
        ) {
          effective = {
            ...publicForm,
            title: publicForm.title.trim() || result.title || "",
            publisher: publicForm.publisher.trim() || result.publisher || "",
            author: publicForm.author.trim() || result.author || "",
            publishedAt: publicForm.publishedAt.trim() || result.publishedAt || "",
            content: publicForm.content.trim() || (result.ok ? result.content || "" : ""),
            url: publicForm.url.trim() || result.url || "",
          };
          setPublicForm(effective);
        }
      }
      if (!effective.title.trim()) {
        setFormError("未能自动提取文章标题，请补充文章标题后再添加");
        return;
      }
      const added = await onAddReference({
        kind: "public",
        sourceType: effective.sourceType,
        title: effective.title,
        url: effective.url,
        doi: effective.doi,
        pmid: effective.pmid,
        publisher: effective.publisher,
        author: effective.author,
        publishedAt: effective.publishedAt,
        content: effective.content,
        ...(attachment ? { attachmentSourceId: attachment.id } : {}),
        ...(effective.manualReview ? { requestManualReview: true } : {}),
      });
      if (added) {
        setPublicForm(emptyPublicForm());
        setInspection(null);
        setAttachment(null);
        lastInspectedKey.current = "";
        setActiveForm("none");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const submitText = async (
    mode: "creative" | "pending" | "manual_review",
  ): Promise<void> => {
    setFormError("");
    if (!textForm.content.trim()) {
      setFormError("请粘贴或输入文字内容");
      return;
    }
    setSubmitting(true);
    try {
      const added = await onAddReference({
        kind: "text",
        title: textForm.title,
        content: textForm.content,
        ...(mode === "creative" ? { isCreativeRequirement: true } : {}),
        ...(mode === "manual_review" ? { requestManualReview: true } : {}),
      });
      if (added) {
        setTextForm(emptyTextForm());
        setActiveForm("none");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const uploadPublicAttachment = async (file: File): Promise<void> => {
    setUploadingAttachment(true);
    setFormError("");
    try {
      const source = await onUploadAttachment(file);
      setAttachment(source);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "附件上传失败");
    } finally {
      setUploadingAttachment(false);
    }
  };

  const uploadEditAttachment = async (reference: PreparationReference, file: File): Promise<void> => {
    setRowBusyId(reference.id);
    try {
      const source = await onUploadAttachment(file);
      setEditAttachment(source);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "附件上传失败");
    } finally {
      setRowBusyId(null);
    }
  };

  const startEdit = (reference: PreparationReference): void => {
    setEditingId(reference.id);
    setEditSourceType(reference.sourceType);
    setEditPatch({
      title: reference.title,
      url: reference.url || "",
      publisher: reference.publisher || "",
      author: reference.author || "",
      publishedAt: reference.publishedAt || "",
      content: reference.content || "",
    });
    setEditAttachment(
      reference.attachmentSourceId
        ? { id: reference.attachmentSourceId, name: reference.attachmentName || "已上传附件" }
        : null,
    );
    setFormError("");
  };

  const saveEdit = async (reference: PreparationReference): Promise<void> => {
    setRowBusyId(reference.id);
    setFormError("");
    try {
      const patch: Record<string, unknown> = {
        title: editPatch.title || "",
        ...(reference.kind === "text"
          ? { content: editPatch.content || "" }
          : {
              url: editPatch.url || "",
              publisher: editPatch.publisher || "",
              author: editPatch.author || "",
              publishedAt: editPatch.publishedAt || "",
              content: editPatch.content || "",
              sourceType: editSourceType,
              ...(editAttachment ? { attachmentSourceId: editAttachment.id } : {}),
            }),
      };
      const ok = await onUpdateReference(reference.id, patch);
      if (ok) {
        setEditingId(null);
        setEditAttachment(null);
      }
    } finally {
      setRowBusyId(null);
    }
  };

  const requestManualReview = async (reference: PreparationReference): Promise<void> => {
    setRowBusyId(reference.id);
    try {
      await onUpdateReference(reference.id, { requestManualReview: true });
    } finally {
      setRowBusyId(null);
    }
  };

  const verifySource = async (referenceId: string): Promise<void> => {
    setRowBusyId(referenceId);
    setFormError("");
    try {
      await onVerifySource(referenceId);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "来源核验未完成");
    } finally {
      setRowBusyId(null);
    }
  };

  const revalidate = async (referenceId: string): Promise<void> => {
    setRowBusyId(referenceId);
    setFormError("");
    try {
      await onRevalidate(referenceId);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "重新核验未完成");
    } finally {
      setRowBusyId(null);
    }
  };

  const confirmCompliance = async (): Promise<void> => {
    if (confirming) return;
    setConfirming(true);
    setFormError("");
    try {
      await onConfirmCompliance({
        confirmedSourceAuthenticity: confirmSource,
        confirmedUsagePermission: confirmUsage,
        ...(needsInternalConfirm ? { confirmedInternalScenario: confirmInternal } : {}),
      });
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "资料使用确认未完成");
    } finally {
      setConfirming(false);
    }
  };

  const canConfirm =
    confirmSource && confirmUsage && (!needsInternalConfirm || confirmInternal) && !confirming;

  return (
    <div className="wb-references">
      <div className="wb-ref-reminder" role="note">
        <div className="wb-ref-reminder-head">
          <span className="wb-ref-reminder-icon">
            <Icon name="alert" size={16} />
          </span>
          <div>
            <strong>{REFERENCE_COMPLIANCE_REMINDER_TITLE}</strong>
            <p>{REFERENCE_COMPLIANCE_REMINDER_TEXT}</p>
          </div>
        </div>
        <button
          type="button"
          className="wb-link-btn"
          onClick={() => setDetailsOpen((value) => !value)}
          aria-expanded={detailsOpen}
        >
          {detailsOpen ? "收起详细规范" : "查看详细规范"}
        </button>
        {detailsOpen ? (
          <ul className="wb-ref-rules">
            {REFERENCE_COMPLIANCE_DETAILS.map((item) => (
              <li key={item}>{item}</li>
            ))}
            <li>当前规范版本：{REFERENCE_COMPLIANCE_SPEC_VERSION}</li>
          </ul>
        ) : null}
      </div>

      <div className="wb-toolbar">
        <button
          type="button"
          className="wb-btn wb-btn-ghost"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          aria-busy={busyKey === "upload"}
        >
          <Icon name="plus" size={15} />
          {busyKey === "upload" ? "上传解析中…" : "上传本地文件"}
        </button>
        <button
          type="button"
          className="wb-btn wb-btn-ghost"
          onClick={() => {
            setActiveForm((value) => (value === "public" ? "none" : "public"));
            setFormError("");
          }}
          disabled={busy}
          aria-expanded={activeForm === "public"}
          aria-controls="wb-public-form"
        >
          <Icon name="link" size={14} />
          {activeForm === "public" ? "收起公开文章" : "粘贴公开文章链接"}
        </button>
        <button
          type="button"
          className="wb-btn wb-btn-ghost"
          onClick={() => {
            setActiveForm((value) => (value === "text" ? "none" : "text"));
            setFormError("");
          }}
          disabled={busy}
          aria-expanded={activeForm === "text"}
          aria-controls="wb-text-form"
        >
          <Icon name="file" size={14} />
          {activeForm === "text" ? "收起文字输入" : "粘贴文章正文 / 文字"}
        </button>
        <button
          type="button"
          className="wb-btn wb-btn-ghost"
          onClick={onOpenLibrary}
          disabled={busy}
        >
          <Icon name="folder" size={15} />
          从内部资料库选择
        </button>
        <input
          ref={fileRef}
          type="file"
          hidden
          multiple
          accept=".pdf,.doc,.docx,.pptx,.md,.txt,.csv,.json,.html,.htm,.zip,.png,.jpg,.jpeg,.webp,.gif,.mp3,.wav,.mp4,.mov"
          onChange={(event) => {
            const files = Array.from(event.target.files || []);
            event.target.value = "";
            if (files.length) onUpload(files);
          }}
        />
      </div>

      {activeForm === "public" ? (
        <div className="wb-public-form" id="wb-public-form">
          <div className="wb-public-form-head">
            <div>
              <strong>添加公开文章 / 正式文献</strong>
              <p>优先填写原文链接，系统会在后端安全校验后自动读取网页正文与元数据；也可使用 DOI / PMID 核验来源。</p>
            </div>
            <span className="wb-tag">支持 DOI / PMID</span>
          </div>
          <div className="wb-form-grid">
            <label className="wb-field">
              <span>来源类型 *</span>
              <select
                value={publicForm.sourceType}
                onChange={(event) =>
                  patchPublic("sourceType", event.target.value as ReferenceSourceType)
                }
                disabled={busy || submitting}
              >
                {PUBLIC_FORM_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {REFERENCE_SOURCE_TYPE_LABELS[type]}
                  </option>
                ))}
              </select>
            </label>
            <label className="wb-field">
              <span>原文链接（优先）</span>
              <input
                value={publicForm.url}
                onChange={(event) => {
                  patchPublic("url", event.target.value);
                  lastInspectedKey.current = "";
                }}
                onBlur={() => {
                  if (publicForm.url.trim() && !inspecting) void inspectNow();
                }}
                placeholder="https://…"
                maxLength={1000}
                disabled={busy || submitting}
              />
            </label>
            <label className="wb-field">
              <span>DOI</span>
              <input
                value={publicForm.doi}
                onChange={(event) => {
                  patchPublic("doi", event.target.value);
                  lastInspectedKey.current = "";
                }}
                onBlur={() => {
                  if (publicForm.doi.trim() && !inspecting) void inspectNow();
                }}
                placeholder="10.xxxx/xxxxx"
                maxLength={200}
                disabled={busy || submitting}
              />
            </label>
            <label className="wb-field">
              <span>PMID</span>
              <input
                value={publicForm.pmid}
                onChange={(event) => {
                  patchPublic("pmid", event.target.value);
                  lastInspectedKey.current = "";
                }}
                onBlur={() => {
                  if (publicForm.pmid.trim() && !inspecting) void inspectNow();
                }}
                placeholder="例如：12345678"
                maxLength={40}
                disabled={busy || submitting}
              />
            </label>
            <label className="wb-field">
              <span>文章标题 *</span>
              <input
                value={publicForm.title}
                onChange={(event) => patchPublic("title", event.target.value)}
                placeholder="例如：儿童咳嗽诊疗指南解读"
                maxLength={300}
                disabled={busy || submitting}
              />
            </label>
            <label className="wb-field">
              <span>发布机构 / 期刊</span>
              <input
                value={publicForm.publisher}
                onChange={(event) => patchPublic("publisher", event.target.value)}
                placeholder="例如：中华医学会"
                maxLength={200}
                disabled={busy || submitting}
              />
            </label>
            <label className="wb-field">
              <span>作者</span>
              <input
                value={publicForm.author}
                onChange={(event) => patchPublic("author", event.target.value)}
                placeholder="作者或编写组"
                maxLength={200}
                disabled={busy || submitting}
              />
            </label>
            <label className="wb-field">
              <span>发布日期</span>
              <input
                value={publicForm.publishedAt}
                onChange={(event) => patchPublic("publishedAt", event.target.value)}
                placeholder="YYYY-MM-DD"
                maxLength={60}
                disabled={busy || submitting}
              />
            </label>
            <div className="wb-field wb-field-full">
              <span>附件（可选，上传原始文件补充来源）</span>
              <div className="wb-inline-upload">
                <button
                  type="button"
                  className="wb-btn wb-btn-ghost"
                  onClick={() => attachmentRef.current?.click()}
                  disabled={busy || submitting || uploadingAttachment}
                  aria-busy={uploadingAttachment}
                >
                  <Icon name="plus" size={14} />
                  {uploadingAttachment ? "附件上传中…" : attachment ? "替换附件" : "上传原始文件"}
                </button>
                <input
                  ref={attachmentRef}
                  type="file"
                  hidden
                  accept=".pdf,.doc,.docx,.pptx,.txt,.png,.jpg,.jpeg,.webp"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void uploadPublicAttachment(file);
                  }}
                />
                {attachment ? (
                  <span className="wb-attachment-chip">
                    <Icon name="file" size={13} />
                    {attachment.name}
                    <button
                      type="button"
                      className="wb-link-btn"
                      onClick={() => setAttachment(null)}
                      disabled={busy || submitting}
                    >
                      移除
                    </button>
                  </span>
                ) : (
                  <span className="wb-foot-note">PDF / Word / PPTX / 图片</span>
                )}
              </div>
            </div>
            <label className="wb-field wb-field-full">
              <span>原文正文（可粘贴全文；仅填写链接时由后端安全读取公开页面）</span>
              <textarea
                value={publicForm.content}
                onChange={(event) => patchPublic("content", event.target.value)}
                rows={4}
                placeholder="粘贴文章正文，便于来源核验、医学依据检查与合规预审"
                maxLength={60000}
                disabled={busy || submitting}
              />
            </label>
          </div>

          {inspection ? (
            <div
              className={`wb-inspect-card tone-${verificationTone(
                inspection.ok ? "verified" : "pending",
              )}`}
              role="status"
            >
              <div className="wb-inspect-head">
                <span className={`wb-status-chip tone-${verificationTone(inspection.ok ? "verified" : "pending")}`}>
                  <Icon name={inspection.ok ? "checkMark" : "alert"} size={12} />
                  {inspection.ok ? "来源已核验" : "来源待核验"}
                </span>
                <strong>{inspection.message}</strong>
              </div>
              <p className="wb-ref-meta">
                {[
                  inspection.siteName ? `发布网站：${inspection.siteName}` : "",
                  inspection.title ? `标题：${inspection.title}` : "",
                  inspection.publisher ? `发布机构：${inspection.publisher}` : "",
                  inspection.author ? `作者：${inspection.author}` : "",
                  inspection.publishedAt ? `发布日期：${inspection.publishedAt}` : "",
                  inspection.doi ? `DOI：${inspection.doi}` : "",
                  inspection.pmid ? `PMID：${inspection.pmid}` : "",
                  inspection.citationReferences.length
                    ? `识别到 ${inspection.citationReferences.length} 条引用资料`
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {!inspection.ok ? (
                <p className="wb-foot-note">
                  无法自动获取原文时，可补充原文链接、上传原始文件、补充发表信息，或勾选下方“提交人工核验”。
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="wb-public-actions-row">
            <label className="wb-check-line">
              <input
                type="checkbox"
                checked={publicForm.manualReview}
                onChange={(event) => patchPublic("manualReview", event.target.checked)}
                disabled={busy || submitting}
              />
              <span>无法自动核验时提交人工核验</span>
            </label>
            <button
              type="button"
              className="wb-btn wb-btn-ghost"
              onClick={() => { void inspectNow(true); }}
              disabled={
                busy ||
                submitting ||
                inspecting ||
                (!publicForm.url.trim() && !publicForm.doi.trim() && !publicForm.pmid.trim())
              }
              aria-busy={inspecting}
            >
              {inspecting ? "核验中…" : "自动读取并核验来源"}
            </button>
          </div>

          {formError ? (
            <p className="wb-field-error" role="alert">
              {formError}
            </p>
          ) : null}
          <div className="wb-form-actions">
            <button
              type="button"
              className="wb-btn wb-btn-ghost"
              onClick={() => {
                setActiveForm("none");
                setFormError("");
              }}
              disabled={submitting}
            >
              取消
            </button>
            <button
              type="button"
              className="wb-btn wb-btn-secondary"
              onClick={() => { void submitPublic(); }}
              disabled={busy || submitting || inspecting}
              aria-busy={submitting}
            >
              {submitting ? "添加中…" : "添加到参考资料"}
            </button>
          </div>
        </div>
      ) : null}

      {activeForm === "text" ? (
        <div className="wb-public-form" id="wb-text-form">
          <div className="wb-public-form-head">
            <div>
              <strong>粘贴文章正文 / 输入文字</strong>
              <p>普通创意要求可作为创作需求保存；涉及医学数据、疗效、剂量、适应症、不良反应、安全性、临床结论或治疗结论时，需补充可核验来源，未经核验不会进入正式医学事实集合。</p>
            </div>
            <span className="wb-tag">来源类型：用户自行输入内容</span>
          </div>
          <div className="wb-form-grid">
            <label className="wb-field wb-field-full">
              <span>标题（可选）</span>
              <input
                value={textForm.title}
                onChange={(event) =>
                  setTextForm((current) => ({ ...current, title: event.target.value }))
                }
                placeholder="例如：患教视频创作想法 / 医生提供的要点"
                maxLength={300}
                disabled={busy || submitting}
              />
            </label>
            <label className="wb-field wb-field-full">
              <span>文字内容 *</span>
              <textarea
                value={textForm.content}
                onChange={(event) =>
                  setTextForm((current) => ({ ...current, content: event.target.value }))
                }
                rows={6}
                placeholder="粘贴文章正文或输入文字内容"
                maxLength={60000}
                disabled={busy || submitting}
              />
            </label>
          </div>

          {textFlags.length > 0 ? (
            <div className="wb-claim-alert" role="alert">
              <strong>{MEDICAL_CLAIM_NOTICE}</strong>
              <ul>
                {textFlags.map((flag, index) => (
                  <li key={`${flag.category}-${index}`}>
                    <span className="wb-tag">{MEDICAL_CLAIM_CATEGORY_LABELS[flag.category]}</span>
                    <span>{flag.excerpt}</span>
                  </li>
                ))}
              </ul>
              <div className="wb-claim-actions">
                <button
                  type="button"
                  className="wb-btn wb-btn-ghost"
                  onClick={() => {
                    setPublicForm({
                      ...emptyPublicForm(),
                      title: textForm.title,
                      content: textForm.content,
                    });
                    setActiveForm("public");
                    setFormError("");
                  }}
                  disabled={busy || submitting}
                >
                  补充依据
                </button>
                <button
                  type="button"
                  className="wb-btn wb-btn-ghost"
                  onClick={() => { void submitText("manual_review"); }}
                  disabled={busy || submitting}
                >
                  提交人工核验
                </button>
                <button
                  type="button"
                  className="wb-btn wb-btn-ghost"
                  onClick={() => {
                    setTextForm(emptyTextForm());
                    setActiveForm("none");
                  }}
                  disabled={busy || submitting}
                >
                  删除该信息
                </button>
              </div>
            </div>
          ) : (
            <p className="wb-foot-note">
              未检测到明确的医学依据支持内容，可作为创作需求保存，不作为医学依据。
            </p>
          )}

          {formError ? (
            <p className="wb-field-error" role="alert">
              {formError}
            </p>
          ) : null}
          <div className="wb-form-actions">
            <button
              type="button"
              className="wb-btn wb-btn-ghost"
              onClick={() => {
                setActiveForm("none");
                setFormError("");
              }}
              disabled={submitting}
            >
              取消
            </button>
            {textFlags.length > 0 ? (
              <button
                type="button"
                className="wb-btn wb-btn-secondary"
                onClick={() => { void submitText("pending"); }}
                disabled={busy || submitting || !textForm.content.trim()}
                aria-busy={submitting}
              >
                {submitting ? "保存中…" : "仅作为待核实创作需求"}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="wb-btn wb-btn-ghost"
                  onClick={() => { void submitText("pending"); }}
                  disabled={busy || submitting || !textForm.content.trim()}
                >
                  作为待核实资料保存
                </button>
                <button
                  type="button"
                  className="wb-btn wb-btn-secondary"
                  onClick={() => { void submitText("creative"); }}
                  disabled={busy || submitting || !textForm.content.trim()}
                  aria-busy={submitting}
                >
                  {submitting ? "保存中…" : "保存为创作需求"}
                </button>
              </>
            )}
          </div>
        </div>
      ) : null}

      {prep.references.length > 0 ? (
        <div className={`wb-ref-confirm ${confirmed ? "is-confirmed" : ""}`}>
          {confirmed && prep.complianceConfirmation ? (
            <div className="wb-ref-confirm-done">
              <span className="wb-status-chip tone-ok">
                <Icon name="checkMark" size={12} />
                已完成资料使用确认
              </span>
              <span className="wb-foot-note">
                确认人：{prep.complianceConfirmation.userId} · 时间：
                {prep.complianceConfirmation.confirmedAt.slice(0, 19).replace("T", " ")} · 规范版本：
                {prep.complianceConfirmation.specVersion}
              </span>
            </div>
          ) : (
            <>
              <div className="wb-ref-confirm-head">
                <strong>提交资料预审前确认</strong>
                <span className="wb-foot-note">确认行为不能代替系统权限校验与资料审核。</span>
              </div>
              <label className="wb-check-line">
                <input
                  type="checkbox"
                  checked={confirmSource}
                  onChange={(event) => setConfirmSource(event.target.checked)}
                  disabled={confirming}
                />
                <span>我已确认所提供资料的来源及真实性。</span>
              </label>
              <label className="wb-check-line">
                <input
                  type="checkbox"
                  checked={confirmUsage}
                  onChange={(event) => setConfirmUsage(event.target.checked)}
                  disabled={confirming}
                />
                <span>我已确认具备相应资料使用权限。</span>
              </label>
              {needsInternalConfirm ? (
                <label className="wb-check-line">
                  <input
                    type="checkbox"
                    checked={confirmInternal}
                    onChange={(event) => setConfirmInternal(event.target.checked)}
                    disabled={confirming}
                  />
                  <span>我已确认当前资料允许用于本次创作及所选投放场景。</span>
                </label>
              ) : null}
              <div className="wb-ref-confirm-actions">
                <span className="wb-foot-note">
                  将记录用户ID、确认时间、资料版本、当前项目与规范版本（{REFERENCE_COMPLIANCE_SPEC_VERSION}）
                </span>
                <button
                  type="button"
                  className="wb-btn wb-btn-secondary"
                  onClick={() => { void confirmCompliance(); }}
                  disabled={!canConfirm || busy}
                  aria-busy={confirming}
                >
                  {confirming ? "确认中…" : "确认资料使用声明"}
                </button>
              </div>
            </>
          )}
        </div>
      ) : null}

      {prep.references.length ? (
        <ul className="wb-ref-list" aria-label="已添加的参考资料">
          {prep.references.map((reference: PreparationReference) => {
            const isEditing = editingId === reference.id;
            const isText = reference.kind === "text" || reference.sourceType === "USER_INPUT";
            const isInternal = reference.kind === "internal";
            const needsRevalidation = reference.revalidation?.status === "needs_revalidation";
            const verification = reference.sourceVerification;
            const canVerify = !isInternal && !isText && Boolean(reference.url || verification.doi || verification.pmid);
            return (
              <li key={reference.id} className="wb-ref-row" data-reference-id={reference.id}>
                <div className="wb-ref-main">
                  <div className="wb-ref-head">
                    <span className="wb-tag">
                      {REFERENCE_SOURCE_TYPE_SHORT_LABELS[reference.sourceType] || REFERENCE_KIND_LABELS[reference.kind]}
                    </span>
                    <strong title={reference.title}>{reference.title}</strong>
                  </div>
                  <div className="wb-ref-meta">
                    {reference.autoAdded ? <span className="wb-tag">产品带出</span> : null}
                    {isInternal ? (
                      <>
                        {reference.documentCode ? <span>{reference.documentCode}</span> : null}
                        <span>v{reference.materialVersion || 1}</span>
                        {reference.usageScope ? <span>{USAGE_SCOPE_LABELS[reference.usageScope]}</span> : null}
                        {reference.reviewStatus ? (
                          <span>{INTERNAL_MATERIAL_REVIEW_STATUS_LABELS[reference.reviewStatus]}</span>
                        ) : null}
                        {reference.allowExternalModel === false ? (
                          <span className="wb-tag is-danger">禁止外部模型处理</span>
                        ) : null}
                      </>
                    ) : null}
                    {reference.publisher ? <span>{reference.publisher}</span> : null}
                    {reference.author ? <span>{reference.author}</span> : null}
                    {reference.publishedAt ? <span>{reference.publishedAt}</span> : null}
                    {reference.kind === "uploaded" ? (
                      <span>{reference.attachmentName || reference.sourceName || "已上传文件"}</span>
                    ) : null}
                    {reference.attachmentName && reference.kind !== "uploaded" ? (
                      <span>附件：{reference.attachmentName}</span>
                    ) : null}
                    {isText ? (
                      <span>
                        {reference.isCreativeRequirement
                          ? "创作需求（不作为医学依据）"
                          : reference.manualReviewRequested
                            ? "已申请人工核验"
                            : "用户自行输入 · 未核验"}
                      </span>
                    ) : null}
                    {!isInternal && !isText ? (
                      <span>
                        {reference.content?.trim()
                          ? "已获取正文"
                          : reference.url || verification.doi || verification.pmid
                            ? "待读取原文"
                            : "尚未获取正文"}
                      </span>
                    ) : null}
                  </div>

                  {!isInternal && !isText ? (
                    <div className="wb-ref-verify-row">
                      <span className={`wb-status-chip tone-${verificationTone(verification.status)}`}>
                        <Icon
                          name={
                            verification.status === "verified"
                              ? "checkMark"
                              : verification.status === "not_required"
                                ? "clock"
                                : "alert"
                          }
                          size={12}
                        />
                        {REFERENCE_VERIFICATION_STATUS_LABELS[verification.status]}
                      </span>
                      {verification.message ? (
                        <span className="wb-ref-verify-msg">{verification.message}</span>
                      ) : null}
                      {verification.detectedSite ? (
                        <span className="wb-foot-note">发布网站：{verification.detectedSite}</span>
                      ) : null}
                    </div>
                  ) : null}

                  {publicLike(reference) &&
                  verification.status !== "verified" &&
                  verification.status !== "not_required" ? (
                    <div className="wb-ref-pending-actions">
                      <span className="wb-foot-note">来源待核验，可补充原文链接、上传原始文件、补充发表信息，或申请人工核验。</span>
                      <div className="wb-ref-pending-buttons">
                        {canVerify ? (
                          <button
                            type="button"
                            className="wb-link-btn"
                            onClick={() => { void verifySource(reference.id); }}
                            disabled={busy || rowBusyId === reference.id}
                          >
                            {rowBusyId === reference.id ? "核验中…" : "重新核验来源"}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="wb-link-btn"
                          onClick={() => startEdit(reference)}
                          disabled={busy}
                        >
                          补充链接 / 上传原始文件 / 发表信息
                        </button>
                        <button
                          type="button"
                          className="wb-link-btn"
                          onClick={() => { void requestManualReview(reference); }}
                          disabled={busy || rowBusyId === reference.id || reference.manualReviewRequested}
                        >
                          {reference.manualReviewRequested ? "已申请人工核验" : "申请人工核验"}
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {needsRevalidation ? (
                    <div className="wb-revalidation-alert" role="alert">
                      <span>
                        <Icon name="alert" size={13} /> 关联的内部资料已更新、撤回或失效：
                        {reference.revalidation?.reason || reference.revalidation?.message || "请重新核验"}
                      </span>
                      <button
                        type="button"
                        className="wb-link-btn"
                        onClick={() => { void revalidate(reference.id); }}
                        disabled={busy || rowBusyId === reference.id}
                      >
                        {rowBusyId === reference.id ? "核验中…" : "重新核验并更新至最新版本"}
                      </button>
                    </div>
                  ) : null}

                  {reference.medicalClaimFlags?.length ? (
                    <div className="wb-ref-claim-note">
                      <span className="wb-tag is-danger">需医学依据支持</span>
                      {reference.medicalClaimFlags.map((flag, index) => (
                        <span key={`${flag.category}-${index}`}>
                          {flag.label}：{flag.excerpt}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {reference.kind === "internal" && reference.licenseStatus ? (
                    <p className="wb-ref-meta">
                      授权状态：{LICENSE_STATUS_LABELS[reference.licenseStatus]}
                      {reference.licenseScope ? ` · ${reference.licenseScope}` : ""}
                    </p>
                  ) : null}

                  {isEditing ? (
                    <div className="wb-ref-edit">
                      <div className="wb-form-grid">
                        <label className="wb-field">
                          <span>标题 *</span>
                          <input
                            value={editPatch.title || ""}
                            onChange={(event) =>
                              setEditPatch((current) => ({ ...current, title: event.target.value }))
                            }
                            disabled={busy || rowBusyId === reference.id}
                          />
                        </label>
                        {!isText ? (
                          <label className="wb-field">
                            <span>来源类型</span>
                            <select
                              value={editSourceType}
                              onChange={(event) =>
                                setEditSourceType(event.target.value as ReferenceSourceType)
                              }
                              disabled={busy || rowBusyId === reference.id}
                            >
                              {(reference.kind === "uploaded" ? UPLOADED_TYPES : PUBLIC_FORM_TYPES).map((type) => (
                                <option key={type} value={type}>
                                  {REFERENCE_SOURCE_TYPE_LABELS[type]}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : null}
                        {!isText ? (
                          <>
                            <label className="wb-field">
                              <span>原文链接</span>
                              <input
                                value={editPatch.url || ""}
                                onChange={(event) =>
                                  setEditPatch((current) => ({ ...current, url: event.target.value }))
                                }
                                placeholder="https://…"
                                disabled={busy || rowBusyId === reference.id}
                              />
                            </label>
                            <label className="wb-field">
                              <span>发布机构 / 期刊</span>
                              <input
                                value={editPatch.publisher || ""}
                                onChange={(event) =>
                                  setEditPatch((current) => ({ ...current, publisher: event.target.value }))
                                }
                                disabled={busy || rowBusyId === reference.id}
                              />
                            </label>
                            <label className="wb-field">
                              <span>作者</span>
                              <input
                                value={editPatch.author || ""}
                                onChange={(event) =>
                                  setEditPatch((current) => ({ ...current, author: event.target.value }))
                                }
                                disabled={busy || rowBusyId === reference.id}
                              />
                            </label>
                            <label className="wb-field">
                              <span>发布日期</span>
                              <input
                                value={editPatch.publishedAt || ""}
                                onChange={(event) =>
                                  setEditPatch((current) => ({ ...current, publishedAt: event.target.value }))
                                }
                                placeholder="YYYY-MM-DD"
                                disabled={busy || rowBusyId === reference.id}
                              />
                            </label>
                            <div className="wb-field wb-field-full">
                              <span>原始文件附件</span>
                              <div className="wb-inline-upload">
                                <button
                                  type="button"
                                  className="wb-btn wb-btn-ghost"
                                  onClick={() => editAttachmentRef.current?.click()}
                                  disabled={busy || rowBusyId === reference.id}
                                >
                                  <Icon name="plus" size={14} />
                                  {editAttachment ? "替换附件" : "上传原始文件"}
                                </button>
                                <input
                                  ref={editAttachmentRef}
                                  type="file"
                                  hidden
                                  accept=".pdf,.doc,.docx,.pptx,.txt,.png,.jpg,.jpeg,.webp"
                                  onChange={(event) => {
                                    const file = event.target.files?.[0];
                                    event.target.value = "";
                                    if (file) void uploadEditAttachment(reference, file);
                                  }}
                                />
                                {editAttachment ? (
                                  <span className="wb-attachment-chip">
                                    <Icon name="file" size={13} />
                                    {editAttachment.name}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </>
                        ) : null}
                        <label className="wb-field wb-field-full">
                          <span>正文内容</span>
                          <textarea
                            value={editPatch.content || ""}
                            onChange={(event) =>
                              setEditPatch((current) => ({ ...current, content: event.target.value }))
                            }
                            rows={4}
                            disabled={busy || rowBusyId === reference.id}
                          />
                        </label>
                      </div>
                      <div className="wb-form-actions">
                        <button
                          type="button"
                          className="wb-btn wb-btn-ghost"
                          onClick={() => {
                            setEditingId(null);
                            setEditAttachment(null);
                          }}
                          disabled={rowBusyId === reference.id}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="wb-btn wb-btn-secondary"
                          onClick={() => { void saveEdit(reference); }}
                          disabled={busy || rowBusyId === reference.id}
                        >
                          {rowBusyId === reference.id ? "保存中…" : "保存修改"}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>

                <div className="wb-ref-actions">
                  <span className={`wb-status-chip tone-${precheckTone(reference)}`}>
                    <Icon
                      name={
                        reference.precheck.status === "passed"
                          ? "checkMark"
                          : reference.precheck.status === "blocked"
                            ? "alert"
                            : "clock"
                      }
                      size={12}
                    />
                    {PRECHECK_STATUS_LABELS[reference.precheck.status]}
                  </span>
                  <label
                    className="wb-ref-include"
                    title={isText ? "用户自行输入内容未经核验，不能纳入正式医学依据" : undefined}
                  >
                    <input
                      type="checkbox"
                      checked={reference.included}
                      onChange={(event) => onToggleIncluded(reference, event.target.checked)}
                      disabled={busy || isText}
                      aria-label={`纳入参考资料：${reference.title}`}
                    />
                    <span>纳入使用</span>
                  </label>
                  {!isInternal && !isEditing ? (
                    <button
                      type="button"
                      className="wb-link-btn"
                      onClick={() => startEdit(reference)}
                      disabled={busy}
                    >
                      编辑
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="wb-row-remove"
                    onClick={() => onRemove(reference.id)}
                    disabled={busy}
                    aria-label={`移除参考资料：${reference.title}`}
                    title="移除参考资料"
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="wb-empty">
          <span className="wb-empty-icon">
            <Icon name="file" size={20} />
          </span>
          <div>
            <strong>还没有参考资料</strong>
            <p>上传本地文件（PDF / Word / PPTX / 图片等）、粘贴公开文章链接、粘贴文章正文，或从公司内部患教资料库选择。</p>
          </div>
        </div>
      )}

      {unusedSources.length > 0 ? (
        <div className="wb-unused-sources">
          <span className="wb-field-label">项目里还有未纳入的资料</span>
          {unusedSources.map((source) => {
            const selectedType = sourceTypeDraft[source.id] || "OTHER";
            return (
              <div key={source.id} className="wb-source-row">
                <span>
                  <Icon name="file" size={14} />
                  {source.name}
                </span>
                <div className="wb-source-actions">
                  <select
                    value={selectedType}
                    onChange={(event) =>
                      setSourceTypeDraft((current) => ({
                        ...current,
                        [source.id]: event.target.value as ReferenceSourceType,
                      }))
                    }
                    disabled={busy}
                    aria-label={`资料来源类型：${source.name}`}
                  >
                    {UPLOADED_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {REFERENCE_SOURCE_TYPE_LABELS[type]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="wb-link-btn"
                    onClick={() => {
                      void onAddReference({
                        kind: "uploaded",
                        sourceId: source.id,
                        sourceType: selectedType,
                      });
                    }}
                    disabled={busy}
                  >
                    加入参考资料
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="wb-module-foot">
        <span className="wb-foot-note">
          {includedCount > 0
            ? `共 ${prep.references.length} 份资料，其中 ${includedCount} 份纳入使用`
            : "添加资料后需完成资料使用确认与合规预审，未预审的资料不能作为正式依据"}
        </span>
        <button
          type="button"
          className="wb-btn wb-btn-secondary"
          onClick={onNext}
          disabled={busy || prep.references.length === 0}
        >
          进入合规预审
          <Icon name="chevron" size={14} />
        </button>
      </div>
    </div>
  );
}

export const WorkbenchReferencesModule = memo(WorkbenchReferencesModuleInner);
