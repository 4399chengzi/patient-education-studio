import { useMemo, useRef, useState } from "react";
import {
  LICENSE_STATUS_LABELS,
  PRECHECK_STATUS_LABELS,
  REFERENCE_KIND_LABELS,
  type PreparationReference,
  type PreparationState,
} from "@shared/preparation";
import {
  MEDICAL_CLAIM_NOTICE,
  REFERENCE_COMPLIANCE_REMINDER_TEXT,
  REFERENCE_COMPLIANCE_REMINDER_TITLE,
  REFERENCE_SOURCE_TYPE_LABELS,
  REFERENCE_SOURCE_TYPE_SHORT_LABELS,
  REFERENCE_VERIFICATION_STATUS_LABELS,
  detectMedicalClaimFlags,
} from "@shared/reference-governance";
import type { Project } from "@/types/workshop";
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';

interface ReferencesSectionProps {
  project: Project;
  prep: PreparationState;
  busyKey: string;
  locked: boolean;
  onAddPublic: (payload: Record<string, unknown>) => void;
  onAddUploaded: (sourceId: string) => void;
  onToggleIncluded: (reference: PreparationReference, included: boolean) => void;
  onRemove: (referenceId: string) => void;
  onUpload: (files: File[]) => void;
  onOpenLibrary: () => void;
  onConfirmCompliance: (payload: {
    confirmedSourceAuthenticity: boolean;
    confirmedUsagePermission: boolean;
    confirmedInternalScenario?: boolean;
  }) => void;
  onRevalidate: (referenceId: string) => void;
  onUpdateReference: (referenceId: string, patch: Record<string, unknown>) => void;
}

interface PublicFormState {
  sourceType: string;
  title: string;
  url: string;
  doi: string;
  pmid: string;
  publisher: string;
  author: string;
  publishedAt: string;
  content: string;
}

interface TextFormState {
  title: string;
  content: string;
}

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
});

const emptyTextForm = (): TextFormState => ({ title: "", content: "" });

function validationText(reference: PreparationReference): string {
  if (reference.precheck.status === "passed") return "来源、医学依据与合规检查通过";
  return reference.precheck.summary;
}

export function ReferencesSection({
  project,
  prep,
  busyKey,
  locked,
  onAddPublic,
  onAddUploaded,
  onToggleIncluded,
  onRemove,
  onUpload,
  onOpenLibrary,
  onConfirmCompliance,
  onRevalidate,
  onUpdateReference,
}: ReferencesSectionProps) {
  const [showForm, setShowForm] = useState(false);
  const [showTextForm, setShowTextForm] = useState(false);
  const [form, setForm] = useState<PublicFormState>(emptyPublicForm);
  const [textForm, setTextForm] = useState<TextFormState>(emptyTextForm);
  const [formError, setFormError] = useState("");
  const [confirmSource, setConfirmSource] = useState(false);
  const [confirmUsage, setConfirmUsage] = useState(false);
  const [confirmInternal, setConfirmInternal] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const busy = Boolean(busyKey);
  const textFlags = useMemo(() => detectMedicalClaimFlags(textForm.content), [textForm.content]);
  const confirmed = Boolean(prep.complianceConfirmation);
  const needsInternalConfirm = prep.references.some(
    (reference: PreparationReference) =>
      reference.kind === "internal" ||
      reference.sourceType.startsWith("INTERNAL_") ||
      reference.sourceType === "APPROVED_PRODUCT_INFO",
  );
  const referencedSourceIds = new Set(
    prep.references
      .filter((item: PreparationReference) => item.kind === "uploaded" && item.sourceId)
      .map((item: PreparationReference) => item.sourceId),
  );
  const unusedSources = (project.sources || []).filter((source) => !referencedSourceIds.has(source.id));

  const patch = (key: keyof PublicFormState, value: string): void => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const submitPublic = (): void => {
    onAddPublic({ ...form, kind: "public" });
    setFormError("");
  };

  return (
    <section className="prep-section" id="prep-references" aria-labelledby="prep-references-title">
      <header className="prep-section-head">
        <div>
          <span className="prep-index">00.3</span>
          <h3 id="prep-references-title">参考资料</h3>
          <p>添加公开发表文章、上传本地资料，或从公司内部患教资料库引用。所有资料都会进入合规预审。</p>
        </div>
        <div className="prep-section-actions">
          <button
            type="button"
            className="prep-btn prep-btn-ghost"
            onClick={() => setShowForm((value) => !value)}
            disabled={locked || busy}
            aria-expanded={showForm}
          >
            {showForm ? "收起公开文章表单" : "添加公开文章"}
          </button>
          <button
            type="button"
            className="prep-btn prep-btn-ghost"
            onClick={() => setShowTextForm((value) => !value)}
            disabled={locked || busy}
            aria-expanded={showTextForm}
          >
            {showTextForm ? "收起文字输入" : "粘贴文章正文 / 文字"}
          </button>
          <button
            type="button"
            className="prep-btn prep-btn-ghost"
            onClick={() => fileRef.current?.click()}
            disabled={locked || busy}
            aria-busy={busyKey === "upload"}
          >
            {busyKey === "upload" ? "上传解析中…" : "上传本地资料"}
          </button>
          <button
            type="button"
            className="prep-btn prep-btn-ghost"
            onClick={onOpenLibrary}
            disabled={locked || busy}
          >
            内部资料库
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
      </header>

      {showForm ? (
        <div className="prep-public-form">
          <h4>添加公开发表文章</h4>
          <div className="prep-form-grid">
            <label className="prep-field">
              <span>来源类型</span>
              <select
                value={form.sourceType}
                onChange={(event) => patch("sourceType", event.target.value)}
                disabled={locked}
              >
                {["PUBLIC_ARTICLE", "ACADEMIC_PAPER", "GUIDELINE", "OFFICIAL_DOCUMENT", "OTHER"].map(
                  (type) => (
                    <option key={type} value={type}>
                      {REFERENCE_SOURCE_TYPE_LABELS[type as keyof typeof REFERENCE_SOURCE_TYPE_LABELS]}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label className="prep-field">
              <span>DOI / PMID（可选）</span>
              <input
                value={form.doi || form.pmid}
                onChange={(event) => {
                  const value = event.target.value.trim();
                  if (/^\d{5,9}$/u.test(value)) patch("pmid", value);
                  else patch("doi", value);
                }}
                placeholder="DOI 或 PMID"
                maxLength={200}
                disabled={locked}
              />
            </label>
            <label className="prep-field">
              <span>文章标题 *</span>
              <input
                value={form.title}
                onChange={(event) => patch("title", event.target.value)}
                placeholder="例如：儿童咳嗽诊疗指南解读"
                maxLength={300}
                disabled={locked}
              />
            </label>
            <label className="prep-field">
              <span>原文链接</span>
              <input
                value={form.url}
                onChange={(event) => patch("url", event.target.value)}
                placeholder="https://..."
                maxLength={1000}
                disabled={locked}
              />
            </label>
            <label className="prep-field">
              <span>发布机构 / 期刊</span>
              <input
                value={form.publisher}
                onChange={(event) => patch("publisher", event.target.value)}
                placeholder="例如：中华医学会"
                maxLength={200}
                disabled={locked}
              />
            </label>
            <label className="prep-field">
              <span>作者</span>
              <input
                value={form.author}
                onChange={(event) => patch("author", event.target.value)}
                placeholder="作者或编写组"
                maxLength={200}
                disabled={locked}
              />
            </label>
            <label className="prep-field">
              <span>发表日期</span>
              <input
                value={form.publishedAt}
                onChange={(event) => patch("publishedAt", event.target.value)}
                placeholder="YYYY-MM-DD"
                maxLength={60}
                disabled={locked}
              />
            </label>
            <label className="prep-field prep-field-full">
              <span>文章正文（可粘贴全文；只有链接时预审会尝试读取公开页面）</span>
              <textarea
                value={form.content}
                onChange={(event) => patch("content", event.target.value)}
                rows={5}
                placeholder="粘贴文章正文，便于来源核验、医学依据检查与合规预审"
                maxLength={60000}
                disabled={locked}
              />
            </label>
          </div>
          {formError ? <p className="prep-error" role="alert">{formError}</p> : null}
          <div className="prep-form-foot">
            <button
              type="button"
              className="prep-btn prep-btn-primary"
              disabled={locked || busy || !form.title.trim() || (!form.content.trim() && !form.url.trim())}
              onClick={() => {
                if (!form.title.trim()) {
                  setFormError("请填写文章标题");
                  return;
                }
                if (!form.content.trim() && !form.url.trim()) {
                  setFormError("请填写文章正文或公开链接");
                  return;
                }
                submitPublic();
              }}
            >
              添加到参考资料
            </button>
          </div>
        </div>
      ) : null}

      {showTextForm ? (
        <div className="prep-public-form">
          <h4>粘贴文章正文 / 输入文字</h4>
          <p className="prep-reference-meta">
            用户自行输入内容不会自动视为已核实医学依据；涉及医学数据、疗效、剂量、适应症、不良反应、安全性或治疗结论时，需补充可核验来源。
          </p>
          <div className="prep-form-grid">
            <label className="prep-field prep-field-full">
              <span>标题（可选）</span>
              <input
                value={textForm.title}
                onChange={(event) => setTextForm((current) => ({ ...current, title: event.target.value }))}
                maxLength={300}
                disabled={locked}
              />
            </label>
            <label className="prep-field prep-field-full">
              <span>文字内容 *</span>
              <textarea
                value={textForm.content}
                onChange={(event) => setTextForm((current) => ({ ...current, content: event.target.value }))}
                rows={5}
                maxLength={60000}
                disabled={locked}
              />
            </label>
          </div>
          {textFlags.length ? (
            <p className="prep-error" role="alert">
              {MEDICAL_CLAIM_NOTICE}
            </p>
          ) : null}
          <div className="prep-form-foot">
            <button
              type="button"
              className="prep-btn prep-btn-ghost"
              onClick={() => {
                onAddPublic({ kind: "text", title: textForm.title, content: textForm.content });
                setTextForm(emptyTextForm());
                setShowTextForm(false);
              }}
              disabled={locked || busy || !textForm.content.trim()}
            >
              仅作为待核实创作需求
            </button>
            <button
              type="button"
              className="prep-btn prep-btn-primary"
              onClick={() => {
                onAddPublic({
                  kind: "text",
                  title: textForm.title,
                  content: textForm.content,
                  ...(textFlags.length
                    ? { requestManualReview: true }
                    : { isCreativeRequirement: true }),
                });
                setTextForm(emptyTextForm());
                setShowTextForm(false);
              }}
              disabled={locked || busy || !textForm.content.trim()}
            >
              {textFlags.length ? "提交人工核验" : "保存为创作需求"}
            </button>
          </div>
        </div>
      ) : null}

      <div className="wb-ref-reminder" role="note">
        <div className="wb-ref-reminder-head">
          <div>
            <strong>{REFERENCE_COMPLIANCE_REMINDER_TITLE}</strong>
            <p>{REFERENCE_COMPLIANCE_REMINDER_TEXT}</p>
          </div>
        </div>
      </div>

      {prep.references.length ? (
        <div className="wb-ref-confirm">
          {confirmed && prep.complianceConfirmation ? (
            <span className="prep-reference-meta">
              已完成资料使用确认 · {prep.complianceConfirmation.confirmedAt.slice(0, 19).replace("T", " ")} · 规范版本 {prep.complianceConfirmation.specVersion}
            </span>
          ) : (
            <>
              <strong>提交资料预审前确认</strong>
              <label className="wb-check-line">
                <input type="checkbox" checked={confirmSource} onChange={(event) => setConfirmSource(event.target.checked)} disabled={locked || busy} />
                <span>我已确认所提供资料的来源及真实性。</span>
              </label>
              <label className="wb-check-line">
                <input type="checkbox" checked={confirmUsage} onChange={(event) => setConfirmUsage(event.target.checked)} disabled={locked || busy} />
                <span>我已确认具备相应资料使用权限。</span>
              </label>
              {needsInternalConfirm ? (
                <label className="wb-check-line">
                  <input type="checkbox" checked={confirmInternal} onChange={(event) => setConfirmInternal(event.target.checked)} disabled={locked || busy} />
                  <span>我已确认当前资料允许用于本次创作及所选投放场景。</span>
                </label>
              ) : null}
              <div className="wb-ref-confirm-actions">
                <span className="prep-reference-meta">确认行为不能代替系统权限校验与资料审核。</span>
                <button
                  type="button"
                  className="prep-btn prep-btn-primary"
                  disabled={locked || busy || !confirmSource || !confirmUsage || (needsInternalConfirm && !confirmInternal)}
                  onClick={() => onConfirmCompliance({
                    confirmedSourceAuthenticity: confirmSource,
                    confirmedUsagePermission: confirmUsage,
                    ...(needsInternalConfirm ? { confirmedInternalScenario: confirmInternal } : {}),
                  })}
                >
                  确认资料使用声明
                </button>
              </div>
            </>
          )}
        </div>
      ) : null}

      <div className="prep-reference-list">
        {prep.references.length ? (
          prep.references.map((reference: PreparationReference) => (
            <article key={reference.id} className={`prep-reference ${reference.included ? "" : "is-excluded"}`}>
              <div className="prep-reference-head">
                <label className="prep-reference-check">
                  <input
                    type="checkbox"
                    checked={reference.included}
                    onChange={(event) => onToggleIncluded(reference, event.target.checked)}
                    disabled={locked || busy}
                    aria-label={`纳入策略依据：${reference.title}`}
                  />
                  <span className="sr-only">纳入策略依据</span>
                </label>
                <div className="prep-reference-main">
                  <div className="prep-reference-title-line">
                    <strong>{reference.title}</strong>
                    <span className="prep-chip is-muted">{REFERENCE_SOURCE_TYPE_SHORT_LABELS[reference.sourceType] || REFERENCE_KIND_LABELS[reference.kind]}</span>
                    <span className={`prep-chip prep-status-${reference.precheck.status}`}>
                      {PRECHECK_STATUS_LABELS[reference.precheck.status]}
                    </span>
                  </div>
                  <p className="prep-reference-meta">
                    {reference.kind === "public"
                      ? [reference.publisher, reference.author, reference.publishedAt].filter(Boolean).join(" · ") || "未填写来源信息"
                      : reference.kind === "internal"
                        ? `${LICENSE_STATUS_LABELS[reference.licenseStatus || "unknown"]}${reference.licenseScope ? ` · ${reference.licenseScope}` : " · 未填写授权范围"}`
                        : "上传资料（已自动关联解析正文）"}
                  </p>
                  {reference.kind !== "internal" && reference.kind !== "text" ? (
                    <p className="prep-reference-meta">
                      {REFERENCE_VERIFICATION_STATUS_LABELS[reference.sourceVerification.status]}
                      {reference.sourceVerification.message ? `：${reference.sourceVerification.message}` : ""}
                    </p>
                  ) : null}
                  {reference.revalidation?.status === "needs_revalidation" ? (
                    <p className="prep-reference-summary is-danger">
                      关联内部资料已更新、撤回或失效：{reference.revalidation.reason || reference.revalidation.message || "请重新核验"}
                    </p>
                  ) : null}
                  <p className={`prep-reference-summary ${reference.precheck.status === "blocked" ? "is-danger" : ""}`}>
                    {validationText(reference)}
                  </p>
                </div>
                <div className="prep-reference-actions">
                  {reference.revalidation?.status === "needs_revalidation" && !locked ? (
                    <button
                      type="button"
                      className="prep-btn prep-btn-ghost"
                      onClick={() => onRevalidate(reference.id)}
                      disabled={busy}
                    >
                      重新核验
                    </button>
                  ) : null}
                  {reference.kind !== "internal" && reference.kind !== "text" && reference.sourceVerification.status !== "verified" && !locked ? (
                    <button
                      type="button"
                      className="prep-btn prep-btn-ghost"
                      onClick={() => onUpdateReference(reference.id, { requestManualReview: true })}
                      disabled={busy || reference.manualReviewRequested}
                    >
                      {reference.manualReviewRequested ? "已申请人工核验" : "申请人工核验"}
                    </button>
                  ) : null}
                  {reference.url ? (
                    <UniversalLink
                      className="prep-link"
                      to={reference.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      原文 ↗
                    </UniversalLink>
                  ) : null}
                  {!locked ? (
                    <button
                      type="button"
                      className="prep-text-btn is-danger"
                      onClick={() => onRemove(reference.id)}
                      disabled={busy}
                      aria-label={`移除参考资料：${reference.title}`}
                    >
                      移除
                    </button>
                  ) : null}
                </div>
              </div>
            </article>
          ))
        ) : (
          <div className="prep-empty">
            <strong>还没有参考资料</strong>
            <p>至少添加 1 份可核验的公开文章、上传资料或内部资料，完成预审后才能确认创作需求。</p>
          </div>
        )}
      </div>

      {unusedSources.length && !locked ? (
        <div className="prep-uploaded-unused">
          <h4>已上传但尚未引用的资料</h4>
          <div className="prep-uploaded-list">
            {unusedSources.map((source) => (
              <button
                key={source.id}
                type="button"
                className="prep-btn prep-btn-ghost"
                onClick={() => onAddUploaded(source.id)}
                disabled={busy}
              >
                + 引用 {source.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
