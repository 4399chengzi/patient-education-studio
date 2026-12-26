import { useEffect, useRef, useState } from "react";
import {
  PRECHECK_STATUS_LABELS,
  REFERENCE_KIND_LABELS,
  type PreparationReference,
  type PreparationState,
} from "@shared/preparation";
import {
  REFERENCE_SOURCE_TYPE_SHORT_LABELS,
  REFERENCE_VERIFICATION_STATUS_LABELS,
} from "@shared/reference-governance";
import { Icon } from "@/icons";
import type { PublicArticleInspectionResult } from "./api";
import { WizardCompliance } from "./WizardCompliance";
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';

interface WizardReferencesStepProps {
  prep: PreparationState;
  busyKey: string;
  focusReference?: { referenceId: string; tick: number } | null;
  onAddReference: (payload: Record<string, unknown>) => Promise<boolean>;
  onToggleIncluded: (reference: PreparationReference, included: boolean) => void;
  onRemove: (referenceId: string) => void;
  onUpload: (files: File[]) => void;
  onOpenLibrary: () => void;
  onInspectPublic: (payload: {
    url?: string;
    doi?: string;
    pmid?: string;
  }) => Promise<PublicArticleInspectionResult>;
  onVerifySource: (referenceId: string) => Promise<void>;
  onRevalidate: (referenceId: string) => Promise<void>;
  onUpdateReference: (referenceId: string, patch: Record<string, unknown>) => Promise<boolean>;
  onConfirmCompliance: (payload: {
    confirmedSourceAuthenticity: boolean;
    confirmedUsagePermission: boolean;
    confirmedInternalScenario?: boolean;
  }) => Promise<void>;
}

interface ReferenceCardProps {
  reference: PreparationReference;
  busy: boolean;
  expanded: boolean;
  onToggle: () => void;
  onToggleIncluded: (reference: PreparationReference, included: boolean) => void;
  onRemove: (referenceId: string) => void;
  onVerifySource: (referenceId: string) => Promise<void>;
  onRevalidate: (referenceId: string) => Promise<void>;
  onUpdateReference: (referenceId: string, patch: Record<string, unknown>) => Promise<boolean>;
}

const isPublicLike = (reference: PreparationReference): boolean =>
  reference.kind === "public" ||
  reference.kind === "uploaded" ||
  reference.sourceType === "PUBLIC_ARTICLE" ||
  reference.sourceType === "ACADEMIC_PAPER" ||
  reference.sourceType === "GUIDELINE" ||
  reference.sourceType === "OFFICIAL_DOCUMENT";

function referenceStatus(reference: PreparationReference): {
  label: string;
  tone: "ok" | "warn" | "danger" | "idle";
} {
  const precheck = reference.precheck.status;
  if (precheck === "passed") return { label: "已通过预审", tone: "ok" };
  if (precheck === "blocked") return { label: PRECHECK_STATUS_LABELS.blocked, tone: "danger" };
  if (precheck === "warning") return { label: PRECHECK_STATUS_LABELS.warning, tone: "warn" };
  const verification = reference.sourceVerification.status;
  if (verification === "verified") return { label: "来源已核验", tone: "ok" };
  if (verification === "failed") return { label: "来源核验失败", tone: "danger" };
  if (verification === "unverified") return { label: "未核验", tone: "warn" };
  if (verification === "manual_review") return { label: "待人工核验", tone: "warn" };
  return { label: PRECHECK_STATUS_LABELS.pending, tone: "idle" };
}

function ReferenceCard({
  reference,
  busy,
  expanded,
  onToggle,
  onToggleIncluded,
  onRemove,
  onVerifySource,
  onRevalidate,
  onUpdateReference,
}: ReferenceCardProps) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [acting, setActing] = useState("");
  const [error, setError] = useState("");
  const [title, setTitle] = useState(reference.title);
  const [url, setUrl] = useState(reference.url || "");
  const [publisher, setPublisher] = useState(reference.publisher || "");
  const [author, setAuthor] = useState(reference.author || "");
  const [publishedAt, setPublishedAt] = useState(reference.publishedAt || "");
  const [content, setContent] = useState(reference.content || "");
  const status = referenceStatus(reference);
  const missingLink =
    isPublicLike(reference) &&
    !reference.url &&
    !reference.sourceVerification.doi &&
    !reference.sourceVerification.pmid;
  const publicLike = isPublicLike(reference);
  const isUserInput = reference.sourceType === "USER_INPUT";
  const isPastedOriginal = reference.isPastedOriginal === true;

  const startEdit = (): void => {
    setTitle(reference.title);
    setUrl(reference.url || "");
    setPublisher(reference.publisher || "");
    setAuthor(reference.author || "");
    setPublishedAt(reference.publishedAt || "");
    setContent(reference.content || "");
    setError("");
    setEditing(true);
  };

  const saveEdit = async (): Promise<void> => {
    if (saving) return;
    if (!title.trim() && !content.trim()) {
      setError("请至少填写资料名称或正文");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const ok = await onUpdateReference(reference.id, {
        title: title.trim(),
        url: url.trim(),
        publisher: publisher.trim(),
        author: author.trim(),
        publishedAt: publishedAt.trim(),
        content: content.trim(),
      });
      if (ok) setEditing(false);
      else setError("资料保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  const runAction = async (key: string, task: () => Promise<void>): Promise<void> => {
    if (acting) return;
    setActing(key);
    setError("");
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作未完成，请稍后重试");
    } finally {
      setActing("");
    }
  };

  return (
    <article
      className={`wz-ref-card ${expanded ? "is-open" : ""}`}
      data-reference-id={reference.id}
    >
      <div className="wz-ref-row">
        <button
          type="button"
          className="wz-ref-main"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={`${expanded ? "收起" : "展开"}资料详情：${reference.title}`}
        >
          <span className={`wz-ref-icon kind-${reference.kind}`}>
            <Icon
              name={reference.kind === "public" ? "link" : reference.kind === "internal" ? "folder" : "file"}
              size={17}
            />
          </span>
          <span className="wz-ref-copy">
            <strong>{reference.title || "未命名资料"}</strong>
            <span>
              {isPastedOriginal
                ? "用户粘贴的原文"
                : REFERENCE_SOURCE_TYPE_SHORT_LABELS[reference.sourceType] ||
                  REFERENCE_KIND_LABELS[reference.kind]}
              {reference.materialVersion ? ` · v${reference.materialVersion}` : ""}
              {reference.included ? " · 已纳入" : " · 未纳入"}
            </span>
          </span>
        </button>
        <span className={`wz-status-chip tone-${status.tone}`}>{status.label}</span>
        {missingLink ? <span className="wz-ref-missing">待补充链接</span> : null}
        {reference.revalidation?.status === "needs_revalidation" ? (
          <span className="wz-ref-missing">需重新核验</span>
        ) : null}
        <button
          type="button"
          className="wz-icon-btn"
          onClick={() => onRemove(reference.id)}
          disabled={busy}
          aria-label={`删除资料：${reference.title}`}
          title="删除资料"
        >
          <Icon name="close" size={15} />
        </button>
      </div>

      {expanded ? (
        <div className="wz-ref-detail">
          {error ? (
            <p className="wz-field-error" role="alert">
              {error}
            </p>
          ) : null}
          {reference.sourceVerification.message ? (
            <p className={`wz-ref-verify ${reference.sourceVerification.status === "verified" ? "is-ok" : "is-warn"}`}>
              {REFERENCE_VERIFICATION_STATUS_LABELS[reference.sourceVerification.status]}：
              {reference.sourceVerification.message}
            </p>
          ) : null}
          {reference.revalidation?.status === "needs_revalidation" ? (
            <div className="wz-ref-warning" role="alert">
              <span>{reference.revalidation.message || "关联的内部资料已更新、撤回或失效，请重新核验。"}</span>
              <button
                type="button"
                className="wz-link-btn"
                disabled={Boolean(acting) || busy}
                onClick={() => {
                  void runAction("revalidate", () => onRevalidate(reference.id));
                }}
              >
                {acting === "revalidate" ? "核验中…" : "重新核验并更新至最新版本"}
              </button>
            </div>
          ) : null}

          {editing ? (
            <div className="wz-ref-edit">
              <label>
                <span>资料名称</span>
                <input
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={300}
                  disabled={saving}
                />
              </label>
              <label>
                <span>原文链接</span>
                <input
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="https://…"
                  maxLength={1000}
                  disabled={saving}
                />
              </label>
              <div className="wz-ref-edit-grid">
                <label>
                  <span>发布机构 / 期刊</span>
                  <input
                    value={publisher}
                    onChange={(event) => setPublisher(event.target.value)}
                    maxLength={200}
                    disabled={saving}
                  />
                </label>
                <label>
                  <span>作者</span>
                  <input
                    value={author}
                    onChange={(event) => setAuthor(event.target.value)}
                    maxLength={200}
                    disabled={saving}
                  />
                </label>
                <label>
                  <span>发布日期</span>
                  <input
                    value={publishedAt}
                    onChange={(event) => setPublishedAt(event.target.value)}
                    placeholder="YYYY-MM-DD"
                    maxLength={60}
                    disabled={saving}
                  />
                </label>
              </div>
              <label>
                <span>正文内容</span>
                <textarea
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                  rows={4}
                  maxLength={60000}
                  disabled={saving}
                />
              </label>
              <div className="wz-ref-edit-actions">
                <button
                  type="button"
                  className="wz-btn wz-btn-ghost"
                  onClick={() => setEditing(false)}
                  disabled={saving}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="wz-btn wz-btn-secondary"
                  onClick={() => {
                    void saveEdit();
                  }}
                  disabled={saving}
                  aria-busy={saving}
                >
                  {saving ? "保存中…" : "保存修改"}
                </button>
              </div>
            </div>
          ) : (
            <>
              {reference.url ? (
                <p className="wz-ref-meta">
                  <span>原文链接</span>
                  <UniversalLink to={reference.url} target="_blank" rel="noreferrer">
                    {reference.url}
                  </UniversalLink>
                </p>
              ) : null}
              {reference.publisher || reference.author || reference.publishedAt ? (
                <p className="wz-ref-meta">
                  <span>来源信息</span>
                  <em>
                    {[reference.publishedAt, reference.publisher, reference.author]
                      .filter(Boolean)
                      .join(" · ")}
                  </em>
                </p>
              ) : null}
              {reference.content ? (
                <p className="wz-ref-excerpt">
                  {reference.content.slice(0, 360)}
                  {reference.content.length > 360 ? "…" : ""}
                </p>
              ) : (
                <p className="wz-ref-empty-note">暂未解析到正文，可补充原文链接或上传原始文件。</p>
              )}
              {reference.precheck.findings.length ? (
                <ul className="wz-ref-findings">
                  {reference.precheck.findings.slice(0, 4).map((finding) => (
                    <li key={finding.id} className={`is-${finding.level}`}>
                      <span>{finding.message}</span>
                      {finding.suggestion ? <small>建议：{finding.suggestion}</small> : null}
                    </li>
                  ))}
                </ul>
              ) : reference.precheck.status !== "pending" && reference.precheck.summary ? (
                <p className="wz-ref-precheck-note">{reference.precheck.summary}</p>
              ) : null}
              <div className="wz-ref-actions">
                {!isUserInput ? (
                  <button
                    type="button"
                    className="wz-link-btn"
                    onClick={() => onToggleIncluded(reference, !reference.included)}
                    disabled={Boolean(acting) || busy}
                  >
                    {reference.included ? "移出策略依据" : "纳入策略依据"}
                  </button>
                ) : null}
                {publicLike ? (
                  <button
                    type="button"
                    className="wz-link-btn"
                    onClick={() => {
                      void runAction("verify", () => onVerifySource(reference.id));
                    }}
                    disabled={Boolean(acting) || busy}
                  >
                    {acting === "verify" ? "核验中…" : "重新核验来源"}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="wz-link-btn"
                  onClick={startEdit}
                  disabled={Boolean(acting) || busy}
                >
                  补充 / 编辑信息
                </button>
                {isUserInput ? (
                  <span className="wz-ref-note">
                    {isPastedOriginal
                      ? "用户粘贴的原文仅作参考资料；补充原文链接或上传原文文件后，才可核验并纳入策略依据"
                      : "用户自行输入内容，未经核验不能作为正式医学依据"}
                  </span>
                ) : null}
              </div>
            </>
          )}
        </div>
      ) : null}
    </article>
  );
}

export function WizardReferencesStep({
  prep,
  busyKey,
  focusReference = null,
  onAddReference,
  onToggleIncluded,
  onRemove,
  onUpload,
  onOpenLibrary,
  onInspectPublic,
  onVerifySource,
  onRevalidate,
  onUpdateReference,
  onConfirmCompliance,
}: WizardReferencesStepProps) {
  const [activeForm, setActiveForm] = useState<"none" | "link" | "text">("none");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkTitle, setLinkTitle] = useState("");
  const [needsTitle, setNeedsTitle] = useState(false);
  const [textTitle, setTextTitle] = useState("");
  const [textContent, setTextContent] = useState("");
  const [formError, setFormError] = useState("");
  const [formBusy, setFormBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const busy = Boolean(busyKey);
  const uploading = busyKey === "upload";

  useEffect(() => {
    if (!focusReference) return undefined;
    setExpandedId(focusReference.referenceId);
    const timer = window.setTimeout(() => {
      const element = document.querySelector(`[data-reference-id="${focusReference.referenceId}"]`);
      element?.scrollIntoView({ behavior: "smooth", block: "center" });
      element?.classList.add("wz-ref-flash");
      window.setTimeout(() => element?.classList.remove("wz-ref-flash"), 2200);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [focusReference?.referenceId, focusReference?.tick]);

  const openForm = (form: "link" | "text"): void => {
    setActiveForm((current) => (current === form ? "none" : form));
    setFormError("");
    setNeedsTitle(false);
  };

  const submitLink = async (): Promise<void> => {
    const value = linkUrl.trim();
    if (!value || formBusy) return;
    setFormError("");
    setFormBusy(true);
    try {
      let inspection: PublicArticleInspectionResult | null = null;
      try {
        inspection = await onInspectPublic({ url: value });
      } catch {
        inspection = null;
      }
      const titleValue = linkTitle.trim() || inspection?.title || "";
      if (!titleValue) {
        const contentUnavailable = Boolean(
          inspection && !inspection.ok && !(inspection.content || "").trim(),
        );
        setNeedsTitle(!contentUnavailable);
        setFormError(
          contentUnavailable && inspection?.message
            ? inspection.message
            : inspection?.message
              ? `${inspection.message}；请补充标题或改用「粘贴文章正文」。`
              : "未能自动读取文章标题，请补充标题或改用「粘贴文章正文」。",
        );
        return;
      }
      const ok = await onAddReference({
        kind: "public",
        url: inspection?.url || value,
        sourceType: "PUBLIC_ARTICLE",
        title: titleValue,
        ...(inspection?.publisher ? { publisher: inspection.publisher } : {}),
        ...(inspection?.author ? { author: inspection.author } : {}),
        ...(inspection?.publishedAt ? { publishedAt: inspection.publishedAt } : {}),
        ...(inspection?.content ? { content: inspection.content } : {}),
      });
      if (!ok) {
        setFormError("参考资料添加失败，请检查链接后重试。");
        return;
      }
      setLinkUrl("");
      setLinkTitle("");
      setNeedsTitle(false);
      setActiveForm("none");
    } finally {
      setFormBusy(false);
    }
  };

  const submitText = async (): Promise<void> => {
    const content = textContent.trim();
    if (!content || formBusy) return;
    setFormError("");
    setFormBusy(true);
    try {
      const ok = await onAddReference({
        kind: "text",
        ...(textTitle.trim() ? { title: textTitle.trim() } : {}),
        content,
      });
      if (!ok) {
        setFormError("正文保存失败，请稍后重试。");
        return;
      }
      setTextTitle("");
      setTextContent("");
      setActiveForm("none");
    } finally {
      setFormBusy(false);
    }
  };

  const addFiles = (files: File[]): void => {
    const valid = files.filter((file) => file.size > 0);
    if (valid.length) onUpload(valid);
  };

  return (
    <section className="wz-section wz-refs" aria-label="参考资料">
      <div className="wz-section-head">
        <h2>参考资料</h2>
        <span>上传文件、粘贴公开文章链接、粘贴正文或从内部资料库选择</span>
      </div>

      <div
        className={`wz-ref-entry ${dragOver ? "is-drag" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragOver(false);
          addFiles(Array.from(event.dataTransfer.files || []));
        }}
      >
        <input
          ref={fileRef}
          type="file"
          hidden
          multiple
          accept=".pdf,.doc,.docx,.pptx,.md,.txt,.csv,.json,.html,.htm,.png,.jpg,.jpeg,.webp,.gif"
          onChange={(event) => {
            const files = Array.from(event.target.files || []);
            event.target.value = "";
            addFiles(files);
          }}
        />
        <button
          type="button"
          className="wz-ref-entry-btn"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          aria-busy={uploading}
        >
          <Icon name={uploading ? "refresh" : "plus"} size={16} className={uploading ? "wb-spin" : undefined} />
          {uploading ? "上传解析中…" : "上传文件"}
        </button>
        <button
          type="button"
          className={`wz-ref-entry-btn ${activeForm === "link" ? "is-active" : ""}`}
          onClick={() => openForm("link")}
          disabled={busy}
          aria-expanded={activeForm === "link"}
        >
          <Icon name="link" size={16} />
          粘贴链接
        </button>
        <button
          type="button"
          className="wz-ref-entry-btn"
          onClick={onOpenLibrary}
          disabled={busy}
        >
          <Icon name="folder" size={16} />
          内部资料库
        </button>
        <span className="wz-ref-drop-hint">也可将文件拖拽到此处</span>
      </div>

      {activeForm === "link" ? (
        <div className="wz-ref-form" id="wz-link-form">
          <div className="wz-ref-form-head">
            <strong>粘贴公开文章链接</strong>
            <button
              type="button"
              className="wz-link-btn"
              onClick={() => openForm("text")}
            >
              改为粘贴文章正文
            </button>
          </div>
          <div className="wz-ref-link-row">
            <label className="wz-input-wrap">
              <span className="sr-only">公开文章链接</span>
              <input
                value={linkUrl}
                onChange={(event) => {
                  setLinkUrl(event.target.value);
                  setNeedsTitle(false);
                  setFormError("");
                }}
                placeholder="https://…（贴入链接后将自动读取标题、来源与正文）"
                maxLength={1000}
                disabled={formBusy || busy}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void submitLink();
                  }
                }}
              />
            </label>
            <button
              type="button"
              className="wz-btn wz-btn-secondary"
              onClick={() => {
                void submitLink();
              }}
              disabled={!linkUrl.trim() || formBusy || busy}
              aria-busy={formBusy}
            >
              {formBusy ? "解析中…" : "解析并添加"}
            </button>
          </div>
          {needsTitle ? (
            <label className="wz-input-wrap">
              <span>文章标题</span>
              <input
                value={linkTitle}
                onChange={(event) => setLinkTitle(event.target.value)}
                placeholder="补充文章标题后再次添加"
                maxLength={300}
                disabled={formBusy || busy}
              />
            </label>
          ) : null}
          {formError ? (
            <p className="wz-field-error" role="alert">
              {formError}
            </p>
          ) : null}
        </div>
      ) : null}

      {activeForm === "text" ? (
        <div className="wz-ref-form" id="wz-text-form">
          <div className="wz-ref-form-head">
            <strong>粘贴文章正文</strong>
            <button
              type="button"
              className="wz-link-btn"
              onClick={() => openForm("link")}
            >
              改为粘贴链接
            </button>
          </div>
          <label className="wz-input-wrap">
            <span>标题（可选）</span>
            <input
              value={textTitle}
              onChange={(event) => setTextTitle(event.target.value)}
              placeholder="不填写时自动取正文开头作为名称"
              maxLength={300}
              disabled={formBusy || busy}
            />
          </label>
          <label className="wz-input-wrap">
            <span>文章正文</span>
            <textarea
              value={textContent}
              onChange={(event) => setTextContent(event.target.value)}
              placeholder="粘贴文章正文，系统会保存并标注为用户输入内容"
              rows={5}
              maxLength={60000}
              disabled={formBusy || busy}
            />
          </label>
          {formError ? (
            <p className="wz-field-error" role="alert">
              {formError}
            </p>
          ) : null}
          <div className="wz-form-actions">
            <button
              type="button"
              className="wz-btn wz-btn-ghost"
              onClick={() => setActiveForm("none")}
              disabled={formBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="wz-btn wz-btn-secondary"
              onClick={() => {
                void submitText();
              }}
              disabled={!textContent.trim() || formBusy || busy}
              aria-busy={formBusy}
            >
              {formBusy ? "保存中…" : "保存正文"}
            </button>
          </div>
        </div>
      ) : null}

      {prep.references.length ? (
        <div className="wz-ref-list" aria-label="已添加资料">
          {prep.references.map((reference: PreparationReference) => (
            <ReferenceCard
              key={reference.id}
              reference={reference}
              busy={busy}
              expanded={expandedId === reference.id}
              onToggle={() =>
                setExpandedId((current) => (current === reference.id ? null : reference.id))
              }
              onToggleIncluded={onToggleIncluded}
              onRemove={(id) => {
                onRemove(id);
                if (expandedId === id) setExpandedId(null);
              }}
              onVerifySource={onVerifySource}
              onRevalidate={onRevalidate}
              onUpdateReference={onUpdateReference}
            />
          ))}
        </div>
      ) : (
        <div className="wz-ref-empty">
          <Icon name="file" size={18} />
          <span>还没有参考资料。上传文件或粘贴公开文章链接，噜噜会自动整理来源信息。</span>
        </div>
      )}

      <WizardCompliance
        prep={prep}
        busy={busy}
        onConfirm={onConfirmCompliance}
      />
    </section>
  );
}
