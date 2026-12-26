import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  LICENSE_STATUS_LABELS,
  complianceScopeFingerprint,
  hasReferenceSourceAnnotation,
  isAnnotatedUserTextReference,
  isInternalPreparationReference,
  isUserSuppliedTextReference,
  preparationReferenceDisplayStatus,
  type PreparationReference,
  type PreparationState,
} from "@shared/preparation";
import {
  REFERENCE_SOURCE_TYPE_SHORT_LABELS,
  USAGE_SCOPE_LABELS,
} from "@shared/reference-governance";
import {
  friendlyStep00Error,
  pendingReferenceAccessReferences,
  referenceAccessState,
} from "@shared/step00-feedback";
import { UniversalLink } from "@lark-apaas/client-toolkit/components/UniversalLink";
import { Icon } from "@/icons";
import { Modal } from "@/pages/Home/Modal";
import { EvidenceBuckets } from "../EvidenceBuckets";
import { referencePendingIssues } from "../workbench-model";

interface Step00ReferencesModuleProps {
  prep: PreparationState;
  busyKey: string;
  onUpload: (files: File[]) => void;
  onAddLinks: (urls: string[]) => Promise<{ ok: boolean; message: string }>;
  onAddText: (payload: {
    title?: string;
    url?: string;
    sourceAnnotation?: string;
    content: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  onRemove: (referenceId: string) => void;
  onUpdateReference: (
    referenceId: string,
    patch: Record<string, unknown>,
  ) => Promise<boolean>;
  onVerifySource: (referenceId: string) => Promise<void>;
  onReparse: (referenceId: string) => Promise<void>;
  onSupplementFile: (referenceId: string, file: File) => Promise<void>;
  onConfirmAccess: (payload: {
    referenceIds: string[];
    expectedScopeSignature: string;
    confirmedSourceAuthenticity: boolean;
    confirmedUsagePermission: boolean;
    confirmedInternalScenario?: boolean;
  }) => Promise<void>;
  onAccessDialogOpenChange?: (open: boolean) => void;
  highlighted?: boolean;
  highlightReferenceId?: string | null;
  disabled?: boolean;
  knowledgeBaseSection?: ReactNode;
}

const WECHAT_LIMIT_MESSAGE =
  "微信暂时限制了文章读取。你可以在微信中打开文章，复制正文粘贴到这里，噜噜会继续帮你整理。";

const statusTone = (status: string): string => {
  if (status === "ready") return "ok";
  if (status === "partial" || status === "needs_supplement") return "warn";
  if (status === "unusable") return "danger";
  return "idle";
};

const isWechatReference = (reference: PreparationReference): boolean =>
  /mp\.weixin\.qq\.com/iu.test(reference.url || "") ||
  /微信/.test(reference.sourceVerification.message || "");

const sourceLabelOf = (reference: PreparationReference): string => {
  if (reference.kind === "knowledge-base") return "产品知识库";
  if (reference.contentSuppliedByUser || reference.contentSource === "user_supplement") {
    return "用户补充正文";
  }
  if (reference.kind === "text") return "用户粘贴正文";
  if (reference.kind === "uploaded") return "上传文件";
  if (reference.kind === "internal") return "内部资料";
  if (reference.kind === "public") return "公开文章";
  return REFERENCE_SOURCE_TYPE_SHORT_LABELS[reference.sourceType] || "参考资料";
};

export function Step00ReferencesModule({
  prep,
  busyKey,
  onUpload,
  onAddLinks,
  onAddText,
  onRemove,
  onUpdateReference,
  onVerifySource,
  onReparse,
  onSupplementFile,
  onConfirmAccess,
  onAccessDialogOpenChange,
  highlighted = false,
  highlightReferenceId = null,
  disabled = false,
  knowledgeBaseSection,
}: Step00ReferencesModuleProps) {
  const [form, setForm] = useState<"none" | "links" | "text">("none");
  const [linksText, setLinksText] = useState("");
  const [textTitle, setTextTitle] = useState("");
  const [textUrl, setTextUrl] = useState("");
  const [textSourceNote, setTextSourceNote] = useState("");
  const [textContent, setTextContent] = useState("");
  const [formError, setFormError] = useState("");
  const [formBusy, setFormBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [supplementId, setSupplementId] = useState<string | null>(null);
  const [supplementText, setSupplementText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [sourceEditId, setSourceEditId] = useState<string | null>(null);
  const [sourceUrlDraft, setSourceUrlDraft] = useState("");
  const [sourceNoteDraft, setSourceNoteDraft] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [accessOpen, setAccessOpen] = useState(false);
  const [accessShownKey, setAccessShownKey] = useState("");
  const [accessScopeNotice, setAccessScopeNotice] = useState("");
  const [accessChecks, setAccessChecks] = useState({
    source: false,
    usage: false,
    scenario: false,
  });
  const [accessBusy, setAccessBusy] = useState(false);
  const [accessError, setAccessError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const supplementFileRef = useRef<HTMLInputElement>(null);
  const supplementTargetRef = useRef<string>("");

  const busy = Boolean(busyKey);
  const uploading = busyKey === "upload";
  const addingLinks = busyKey === "links";
  const savingText = busyKey === "text";
  const detailReference = useMemo(
    () => prep.references.find((reference) => reference.id === detailId) || null,
    [detailId, prep.references],
  );
  const accessReferences = useMemo(
    () => pendingReferenceAccessReferences(prep),
    [prep],
  );
  const accessScopeSignature = useMemo(() => complianceScopeFingerprint(prep), [prep]);
  const accessScopeKey = useMemo(
    () => `${accessReferences.map((reference) => reference.id).join("|")}::${accessScopeSignature}`,
    [accessReferences, accessScopeSignature],
  );
  const accessSingleReference = accessReferences.length === 1 ? accessReferences[0] : null;
  const accessNeedsInternal = accessReferences.some(isInternalPreparationReference);
  const accessChecked =
    accessChecks.source &&
    accessChecks.usage &&
    (!accessNeedsInternal || accessChecks.scenario);
  useEffect(() => {
    if (!accessOpen) return;
    if (!accessReferences.length) {
      setAccessOpen(false);
      setAccessError("");
      setAccessScopeNotice("");
      onAccessDialogOpenChange?.(false);
      return;
    }
    if (accessShownKey && accessShownKey !== accessScopeKey) {
      setAccessShownKey(accessScopeKey);
      setAccessChecks({ source: false, usage: false, scenario: false });
      setAccessScopeNotice("待确认资料已发生变化，请重新核对当前列表并确认。");
    }
  }, [
    accessOpen,
    accessReferences.length,
    accessScopeKey,
    accessShownKey,
    onAccessDialogOpenChange,
  ]);
  const setCardError = (referenceId: string, message: string): void => {
    setCardErrors((current) => ({ ...current, [referenceId]: message }));
  };
  const clearCardError = (referenceId: string): void => {
    setCardErrors((current) => {
      if (!current[referenceId]) return current;
      const next = { ...current };
      delete next[referenceId];
      return next;
    });
  };

  const openForm = (next: "links" | "text"): void => {
    setForm((current) => (current === next ? "none" : next));
    setFormError("");
  };

  const submitLinks = async (): Promise<void> => {
    if (formBusy || addingLinks) return;
    const urls = linksText
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean);
    if (!urls.length) {
      setFormError("请粘贴至少一个文章链接，每行一个");
      return;
    }
    setFormError("");
    setFormBusy(true);
    try {
      const result = await onAddLinks(urls);
      if (result.ok) {
        setLinksText("");
        setForm("none");
      } else {
        setFormError(result.message || "链接添加未完成，请检查后重试");
      }
    } finally {
      setFormBusy(false);
    }
  };

  const submitText = async (): Promise<void> => {
    const content = textContent.trim();
    if (!content || formBusy || savingText) {
      if (!content) setFormError("请粘贴文章正文");
      return;
    }
    setFormError("");
    setFormBusy(true);
    try {
      const result = await onAddText({
        ...(textTitle.trim() ? { title: textTitle.trim() } : {}),
        ...(textUrl.trim() ? { url: textUrl.trim() } : {}),
        ...(textSourceNote.trim() ? { sourceAnnotation: textSourceNote.trim() } : {}),
        content,
      });
      if (result.ok) {
        setTextTitle("");
        setTextUrl("");
        setTextSourceNote("");
        setTextContent("");
        setForm("none");
      } else {
        setFormError(result.message || "正文保存失败，请稍后重试");
      }
    } finally {
      setFormBusy(false);
    }
  };

  const addFiles = (files: File[]): void => {
    const valid = files.filter((file) => file.size > 0);
    if (!valid.length) return;
    onUpload(valid);
  };

  const openSupplement = (reference: PreparationReference): void => {
    clearCardError(reference.id);
    setSupplementId(reference.id);
    setSupplementText(reference.content || "");
    setEditingId(null);
  };

  const saveSupplement = async (referenceId: string): Promise<void> => {
    const content = supplementText.trim();
    if (!content) {
      setCardError(referenceId, "请粘贴文章正文后再保存");
      return;
    }
    if (busy) return;
    clearCardError(referenceId);
    const ok = await onUpdateReference(referenceId, {
      content,
      supplementContent: true,
    });
    if (ok) {
      setSupplementId(null);
      setSupplementText("");
    } else {
      setCardError(referenceId, "正文保存失败，请稍后重试");
    }
  };

  const startEdit = (reference: PreparationReference): void => {
    clearCardError(reference.id);
    setEditingId(reference.id);
    setEditTitle(reference.title);
    setEditContent(reference.content || "");
    setSupplementId(null);
  };

  const saveEdit = async (referenceId: string): Promise<void> => {
    if (busy) return;
    const content = editContent.trim();
    const title = editTitle.trim();
    if (!title && !content) {
      setCardError(referenceId, "请至少填写资料名称或正文");
      return;
    }
    clearCardError(referenceId);
    const ok = await onUpdateReference(referenceId, {
      ...(title ? { title } : {}),
      content,
      ...(content ? { supplementContent: true } : {}),
    });
    if (ok) {
      setEditingId(null);
    } else {
      setCardError(referenceId, "资料保存失败，请稍后重试");
    }
  };

  const startSourceEdit = (reference: PreparationReference): void => {
    clearCardError(reference.id);
    setSourceEditId(reference.id);
    setSourceUrlDraft(reference.url || "");
    setSourceNoteDraft(reference.sourceAnnotation || "");
    setEditingId(null);
  };

  const cancelSourceEdit = (): void => {
    setSourceEditId(null);
    setSourceUrlDraft("");
    setSourceNoteDraft("");
  };

  const saveSourceEdit = async (referenceId: string): Promise<void> => {
    if (busy) return;
    const url = sourceUrlDraft.trim();
    const note = sourceNoteDraft.trim();
    if (!url && !note) {
      setCardError(referenceId, "请填写原文链接或来源说明");
      return;
    }
    if (url && !/^https?:\/\//iu.test(url)) {
      setCardError(referenceId, "原文链接需以 http:// 或 https:// 开头");
      return;
    }
    clearCardError(referenceId);
    const ok = await onUpdateReference(referenceId, {
      url,
      sourceAnnotation: note,
    });
    if (ok) {
      cancelSourceEdit();
    } else {
      setCardError(referenceId, "来源标注保存失败，请稍后重试");
    }
  };

  const triggerSupplementFile = (referenceId: string): void => {
    supplementTargetRef.current = referenceId;
    if (supplementFileRef.current) {
      supplementFileRef.current.value = "";
      supplementFileRef.current.click();
    }
  };

  const handleSupplementFileChange = (file: File | null): void => {
    if (!file) return;
    const target = supplementTargetRef.current;
    if (!target) return;
    clearCardError(target);
    void onSupplementFile(target, file).catch((error: unknown) => {
      setCardError(target, friendlyStep00Error(error, "文件上传失败，请稍后重试"));
    });
  };

  const runVerify = (reference: PreparationReference): void => {
    clearCardError(reference.id);
    void onVerifySource(reference.id).catch((error: unknown) => {
      setCardError(reference.id, friendlyStep00Error(error, "重新读取失败，请稍后重试"));
    });
  };

  const runReparse = (reference: PreparationReference): void => {
    clearCardError(reference.id);
    void onReparse(reference.id).catch((error: unknown) => {
      setCardError(reference.id, friendlyStep00Error(error, "重新解析失败，请稍后重试"));
    });
  };

  const openAccessDialog = (reference: PreparationReference): void => {
    if (!accessReferences.some((item) => item.id === reference.id)) return;
    clearCardError(reference.id);
    setAccessChecks({ source: false, usage: false, scenario: false });
    setAccessError("");
    setAccessScopeNotice("");
    setAccessShownKey(accessScopeKey);
    setAccessOpen(true);
    onAccessDialogOpenChange?.(true);
  };

  const closeAccessDialog = (): void => {
    if (accessBusy) return;
    setAccessOpen(false);
    setAccessShownKey("");
    setAccessScopeNotice("");
    setAccessError("");
    onAccessDialogOpenChange?.(false);
  };

  const submitAccessConfirm = async (): Promise<void> => {
    if (!accessReferences.length || !accessChecked || accessBusy) return;
    setAccessBusy(true);
    setAccessError("");
    try {
      await onConfirmAccess({
        referenceIds: accessReferences.map((reference) => reference.id),
        expectedScopeSignature: accessScopeSignature,
        confirmedSourceAuthenticity: accessChecks.source,
        confirmedUsagePermission: accessChecks.usage,
        ...(accessNeedsInternal ? { confirmedInternalScenario: accessChecks.scenario } : {}),
      });
      setAccessOpen(false);
      setAccessShownKey("");
      setAccessScopeNotice("");
      onAccessDialogOpenChange?.(false);
    } catch (error: unknown) {
      setAccessError(friendlyStep00Error(error, "授权确认暂时没保存成功，请稍后重试。"));
    } finally {
      setAccessBusy(false);
    }
  };

  const triggerReplace = (reference: PreparationReference): void => {
    clearCardError(reference.id);
    document.getElementById("s0-ref-entry")?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
    window.setTimeout(() => fileRef.current?.click(), 140);
  };

  const usageScopeText = (reference: PreparationReference): string => {
    if (reference.usageScope) {
      return USAGE_SCOPE_LABELS[reference.usageScope] || "受限使用";
    }
    if (reference.licenseStatus) {
      return LICENSE_STATUS_LABELS[reference.licenseStatus] || "受限使用";
    }
    return "受限使用";
  };

  const usagePurposeText = (): string => {
    const channels = prep.coreInfo.channels.filter((item: string) => (item ?? "").trim());
    if ((prep.coreInfo.channelOther ?? "").trim()) channels.push((prep.coreInfo.channelOther ?? "").trim());
    return channels.length
      ? `用于本次患者教育内容创作及 ${channels.join("、")} 投放场景`
      : "用于本次患者教育内容创作及所选投放场景";
  };

  return (
    <section
      id="s0-refs"
      className={`s0-module${highlighted ? " is-located" : ""}`}
      aria-label="已发表科普资料"
      tabIndex={highlighted ? -1 : undefined}
    >
      <input
        ref={supplementFileRef}
        type="file"
        hidden
        accept=".pdf,.doc,.docx,.txt,.md,.html,.htm"
        onChange={(event) => {
          const file = event.target.files?.[0] || null;
          event.target.value = "";
          handleSupplementFileChange(file);
        }}
      />

      <div
        id="s0-ref-entry"
        className={`s0-ref-entry ${dragOver ? "is-drag" : ""}`}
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
        <div className="s0-ref-entry-actions">
          <button
            type="button"
            className="s0-btn s0-btn-secondary"
            onClick={() => fileRef.current?.click()}
            disabled={busy || disabled}
            aria-busy={uploading}
          >
            <Icon name={uploading ? "refresh" : "upload"} size={15} className={uploading ? "wb-spin" : undefined} />
            {uploading ? "正在读取…" : "上传文件"}
          </button>
          <button
            type="button"
            className={`s0-btn s0-btn-secondary ${form === "links" ? "is-active" : ""}`}
            onClick={() => openForm("links")}
            disabled={busy || disabled}
            aria-expanded={form === "links"}
          >
            <Icon name="link" size={15} />
            添加链接
          </button>
          <button
            type="button"
            className={`s0-btn s0-btn-secondary ${form === "text" ? "is-active" : ""}`}
            onClick={() => openForm("text")}
            disabled={busy || disabled}
            aria-expanded={form === "text"}
          >
            <Icon name="file" size={15} />
            粘贴正文
          </button>
        </div>
        <span className="s0-ref-drop-hint">
          支持批量选择或拖拽文件到此处，PDF、Word、文本、图片均可
        </span>
      </div>

      {form === "links" ? (
        <div className="s0-ref-form">
          <div className="s0-ref-form-head">
            <strong>添加文章链接</strong>
            <span>每行一个链接，支持微信公众号文章及可读取的公开文章</span>
          </div>
          <textarea
            value={linksText}
            onChange={(event) => {
              setLinksText(event.target.value);
              setFormError("");
            }}
            rows={4}
            placeholder={"https://mp.weixin.qq.com/s/...\nhttps://example.com/article"}
            disabled={formBusy || busy || disabled}
            aria-label="文章链接，每行一个"
          />
          {formError ? (
            <p className="s0-error" role="alert">{formError}</p>
          ) : null}
          <div className="s0-form-actions">
            <button
              type="button"
              className="s0-btn s0-btn-ghost"
              onClick={() => setForm("none")}
              disabled={formBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="s0-btn s0-btn-primary"
              onClick={() => {
                void submitLinks();
              }}
              disabled={!linksText.trim() || formBusy || busy || disabled}
              aria-busy={formBusy || addingLinks}
            >
              {formBusy || addingLinks ? "正在读取链接…" : "读取并添加"}
            </button>
          </div>
        </div>
      ) : null}

      {form === "text" ? (
        <div className="s0-ref-form">
          <div className="s0-ref-form-head">
            <strong>粘贴文章正文</strong>
            <span>可以直接粘贴已发表文章正文；填写原文链接或来源说明后，保存即可用于本次创作</span>
          </div>
          <div className="s0-ref-form-grid">
            <label>
              <span>文章标题（可选，留空会自动识别）</span>
              <input
                value={textTitle}
                onChange={(event) => setTextTitle(event.target.value)}
                placeholder="例如：长期规范治疗，患者需要知道什么"
                maxLength={300}
                disabled={formBusy || busy || disabled}
              />
            </label>
            <label>
              <span>原始链接（选填）</span>
              <input
                value={textUrl}
                onChange={(event) => setTextUrl(event.target.value)}
                placeholder="https://…"
                maxLength={1000}
                disabled={formBusy || busy || disabled}
              />
            </label>
          </div>
          <label>
            <span>来源说明（选填，例如：微信公众号「XX」2026-12-20 发布的文章）</span>
            <input
              value={textSourceNote}
              onChange={(event) => setTextSourceNote(event.target.value)}
              placeholder="填写发布公众号、文章标题、发布日期等来源信息"
              maxLength={500}
              disabled={formBusy || busy || disabled}
            />
          </label>
          <label>
            <span>文章正文</span>
            <textarea
              value={textContent}
              onChange={(event) => {
                setTextContent(event.target.value);
                setFormError("");
              }}
              rows={7}
              placeholder="把文章正文粘贴到这里"
              maxLength={60000}
              disabled={formBusy || busy || disabled}
            />
          </label>
          {formError ? (
            <p className="s0-error" role="alert">{formError}</p>
          ) : null}
          <div className="s0-form-actions">
            <button
              type="button"
              className="s0-btn s0-btn-ghost"
              onClick={() => setForm("none")}
              disabled={formBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="s0-btn s0-btn-primary"
              onClick={() => {
                void submitText();
              }}
              disabled={!textContent.trim() || formBusy || busy || disabled}
              aria-busy={formBusy || savingText}
            >
              {formBusy || savingText ? "保存中…" : "保存并整理"}
            </button>
          </div>
        </div>
      ) : null}

      {knowledgeBaseSection}

      {prep.references.length ? (
        <ul className="s0-ref-list" aria-label="已添加的资料">
          {prep.references.map((reference: PreparationReference) => {
            const display = preparationReferenceDisplayStatus(reference, prep);
            const hasContent = Boolean(String(reference.content || "").trim());
            const needsSupplement = display.status === "needs_supplement";
            const wechat = isWechatReference(reference);
            const isPublic = reference.kind === "public";
            const isExpanded = expandedId === reference.id;
            const isEditing = editingId === reference.id;
            const isSupplementOpen = supplementId === reference.id;
            const isSourceEditing = sourceEditId === reference.id;
            const isUserText =
              isUserSuppliedTextReference(reference) &&
              reference.isCreativeRequirement !== true;
            const isUploaded = reference.kind === "uploaded";
            const canAnnotateSource = isUserText || isUploaded;
            const isSourceAnnotated = isUserText
              ? isAnnotatedUserTextReference(reference)
              : isUploaded
                ? hasReferenceSourceAnnotation(reference)
                : false;
            const needsSourceAnnotation = canAnnotateSource && !isSourceAnnotated;
            const access = referenceAccessState(reference, prep);
            return (
              <li
                key={reference.id}
                className={`s0-ref-card${highlightReferenceId === reference.id ? " is-located" : ""}${access.denied ? " is-denied" : ""}`}
                data-reference-id={reference.id}
                tabIndex={highlightReferenceId === reference.id ? -1 : undefined}
              >
                <div className="s0-ref-row">
                  <span className="s0-ref-icon">
                    <Icon
                      name={
                        reference.kind === "public"
                          ? "link"
                          : reference.kind === "internal" || reference.kind === "knowledge-base"
                            ? "folder"
                            : "file"
                      }
                      size={17}
                    />
                  </span>
                  <div className="s0-ref-copy">
                    <strong title={reference.title}>{reference.title || "未命名资料"}</strong>
                    <span>
                      {sourceLabelOf(reference)}
                      {reference.publisher ? ` · ${reference.publisher}` : ""}
                    </span>
                  </div>
                  <span className={`s0-status tone-${statusTone(display.status)}`}>
                    {display.label}
                  </span>
                  <div className="s0-ref-row-actions">
                    <button
                      type="button"
                      className="s0-link-btn"
                      onClick={() => setDetailId(reference.id)}
                      disabled={disabled}
                    >
                      查看详情
                    </button>
                    <button
                      type="button"
                      className="s0-icon-btn"
                      onClick={() => onRemove(reference.id)}
                      disabled={busy || disabled}
                      aria-label={`移出本次创作：${reference.title}`}
                      title="移出本次创作"
                    >
                      <Icon name="close" size={15} />
                    </button>
                  </div>
                </div>

                {access.denied ? (
                  <div className="s0-ref-access is-danger" role="status">
                    <div className="s0-ref-access-copy">
                      <strong>这份资料不能用于患者教育</strong>
                      <p>系统已确认该资料的使用范围不允许患者教育，无法通过普通确认继续使用。</p>
                    </div>
                    <div className="s0-ref-access-actions">
                      <button
                        type="button"
                        className="s0-btn s0-btn-secondary"
                        onClick={() => onRemove(reference.id)}
                        disabled={busy || disabled}
                      >
                        移出本次创作
                      </button>
                      <button
                        type="button"
                        className="s0-btn s0-btn-ghost"
                        onClick={() => triggerReplace(reference)}
                        disabled={busy || disabled}
                      >
                        更换资料
                      </button>
                    </div>
                  </div>
                ) : access.needsConfirmation ? (
                  <div className="s0-ref-access is-warning" role="status">
                    <div className="s0-ref-access-copy">
                      <strong>这份资料存在使用范围限制</strong>
                      <p>请确认是否允许用于本次患者教育创作。</p>
                    </div>
                    <div className="s0-ref-access-actions">
                      <button
                        type="button"
                        className="s0-btn s0-btn-secondary"
                        onClick={() => openAccessDialog(reference)}
                        disabled={busy || disabled}
                      >
                        确认使用权限
                      </button>
                      <button
                        type="button"
                        className="s0-btn s0-btn-ghost"
                        onClick={() => onRemove(reference.id)}
                        disabled={busy || disabled}
                      >
                        移出本次创作
                      </button>
                    </div>
                  </div>
                ) : access.restricted && access.confirmed ? (
                  <div className="s0-ref-access is-confirmed" role="status">
                    <Icon name="checkMark" size={15} />
                    <span>已确认使用权限，可用于本次创作</span>
                  </div>
                ) : null}

                {cardErrors[reference.id] ? (
                  <p className="s0-error s0-ref-card-error" role="alert">
                    {cardErrors[reference.id]}
                  </p>
                ) : null}

                {needsSupplement ? (
                  <div className="s0-ref-supplement">
                    <p>{wechat ? WECHAT_LIMIT_MESSAGE : display.summary}</p>
                    <div className="s0-ref-supplement-actions">
                      <button
                        type="button"
                        className="s0-btn s0-btn-secondary"
                        onClick={() => openSupplement(reference)}
                        disabled={busy || disabled}
                      >
                        粘贴文章正文
                      </button>
                      <button
                        type="button"
                        className="s0-btn s0-btn-secondary"
                        onClick={() => triggerSupplementFile(reference.id)}
                        disabled={busy || disabled}
                      >
                        上传文章PDF
                      </button>
                      {isPublic ? (
                        <button
                          type="button"
                          className="s0-btn s0-btn-ghost"
                          onClick={() => runVerify(reference)}
                          disabled={busy || disabled}
                        >
                          重新读取
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="s0-btn s0-btn-ghost"
                          onClick={() => runReparse(reference)}
                          disabled={busy || disabled}
                        >
                          重新解析
                        </button>
                      )}
                    </div>
                    {isSupplementOpen ? (
                      <div className="s0-ref-supplement-editor">
                        <label>
                          <span>粘贴文章正文</span>
                          <textarea
                            value={supplementText}
                            onChange={(event) => setSupplementText(event.target.value)}
                            rows={6}
                            maxLength={60000}
                            placeholder="在微信中打开文章，复制正文粘贴到这里"
                            disabled={busy || disabled}
                          />
                        </label>
                        <div className="s0-form-actions">
                          <button
                            type="button"
                            className="s0-btn s0-btn-ghost"
                            onClick={() => {
                              setSupplementId(null);
                              setSupplementText("");
                            }}
                            disabled={busy}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="s0-btn s0-btn-primary"
                            onClick={() => {
                              void saveSupplement(reference.id);
                            }}
                            disabled={!supplementText.trim() || busy || disabled}
                          >
                            保存正文并继续整理
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {canAnnotateSource ? (
                  <div
                    className={`s0-ref-source${needsSourceAnnotation ? " is-needed" : " is-done"}`}
                  >
                    {isSourceEditing ? (
                      <div className="s0-ref-source-edit">
                        <div className="s0-ref-form-grid">
                          <label>
                            <span>原文链接（选填）</span>
                            <input
                              value={sourceUrlDraft}
                              onChange={(event) => setSourceUrlDraft(event.target.value)}
                              placeholder="https://…"
                              maxLength={1000}
                              disabled={busy || disabled}
                            />
                          </label>
                          <label>
                            <span>来源说明（选填）</span>
                            <input
                              value={sourceNoteDraft}
                              onChange={(event) => setSourceNoteDraft(event.target.value)}
                              placeholder="如：微信公众号"
                              maxLength={500}
                              disabled={busy || disabled}
                            />
                          </label>
                        </div>
                        <p className="s0-hint">
                          链接或来源说明至少填写一项；保存后这份资料即可用于本次创作，内容仍会经过合规预审。
                        </p>
                        <div className="s0-form-actions">
                          <button
                            type="button"
                            className="s0-btn s0-btn-ghost"
                            onClick={cancelSourceEdit}
                            disabled={busy}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="s0-btn s0-btn-primary"
                            onClick={() => {
                              void saveSourceEdit(reference.id);
                            }}
                            disabled={
                              busy ||
                              disabled ||
                              (!sourceUrlDraft.trim() && !sourceNoteDraft.trim())
                            }
                          >
                            保存来源
                          </button>
                        </div>
                      </div>
                    ) : needsSourceAnnotation ? (
                      <div className="s0-ref-source-copy">
                        <div>
                          <strong>补充来源后即可使用</strong>
                          <p>
                            {isUserText
                              ? "微信文章无法自动读取时，可以填写原文链接，或填写来源说明（如发布公众号、文章标题与日期）。"
                              : "可以填写原文链接，或填写来源说明（如发布公众号、文章标题与日期）。"}
                          </p>
                        </div>
                        <button
                          type="button"
                          className="s0-btn s0-btn-secondary"
                          onClick={() => startSourceEdit(reference)}
                          disabled={busy || disabled}
                        >
                          标注来源
                        </button>
                      </div>
                    ) : (
                      <div className="s0-ref-source-copy">
                        <div>
                          <strong>来源已标注</strong>
                          <p>
                            {reference.url ? (
                              <UniversalLink to={reference.url} target="_blank" rel="noreferrer">
                                {reference.url}
                              </UniversalLink>
                            ) : null}
                            {reference.url && reference.sourceAnnotation ? " · " : ""}
                            {reference.sourceAnnotation || ""}
                          </p>
                        </div>
                        <button
                          type="button"
                          className="s0-link-btn"
                          onClick={() => startSourceEdit(reference)}
                          disabled={busy || disabled}
                        >
                          修改来源
                        </button>
                      </div>
                    )}
                  </div>
                ) : null}

                {!needsSupplement ? (
                  <div className="s0-ref-body">
                    {isEditing ? (
                      <div className="s0-ref-edit">
                        <label>
                          <span>资料名称</span>
                          <input
                            value={editTitle}
                            onChange={(event) => setEditTitle(event.target.value)}
                            maxLength={300}
                            disabled={busy || disabled}
                          />
                        </label>
                        <label>
                          <span>正文内容</span>
                          <textarea
                            value={editContent}
                            onChange={(event) => setEditContent(event.target.value)}
                            rows={7}
                            maxLength={60000}
                            disabled={busy || disabled}
                          />
                        </label>
                        <div className="s0-form-actions">
                          <button
                            type="button"
                            className="s0-btn s0-btn-ghost"
                            onClick={() => setEditingId(null)}
                            disabled={busy}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="s0-btn s0-btn-primary"
                            onClick={() => {
                              void saveEdit(reference.id);
                            }}
                            disabled={busy || disabled}
                          >
                            保存修改
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {reference.url ? (
                          <p className="s0-ref-meta">
                            <span>原文链接</span>
                            <UniversalLink to={reference.url} target="_blank" rel="noreferrer">
                              {reference.url}
                            </UniversalLink>
                          </p>
                        ) : null}
                        <p className="s0-ref-summary">
                          {display.summary}
                          {reference.contentSuppliedByUser ||
                          reference.sourceVerification.status === "pending" ||
                          reference.sourceVerification.status === "unverified"
                            ? " 这份资料可作参考素材，未经核验的内容不会直接作为医学依据。"
                            : ""}
                        </p>
                        {hasContent ? (
                          <div className={`s0-ref-excerpt ${isExpanded ? "is-open" : ""}`}>
                            {isExpanded ? (
                              <pre>{reference.content}</pre>
                            ) : (
                              <p>
                                {String(reference.content).slice(0, 180)}
                                {String(reference.content).length > 180 ? "…" : ""}
                              </p>
                            )}
                          </div>
                        ) : null}
                        <div className="s0-ref-actions">
                          {hasContent ? (
                            <button
                              type="button"
                              className="s0-link-btn"
                              onClick={() =>
                                setExpandedId((current) =>
                                  current === reference.id ? null : reference.id,
                                )
                              }
                            >
                              {isExpanded ? "收起正文" : "查看正文"}
                            </button>
                          ) : null}
                          {hasContent ? (
                            <button
                              type="button"
                              className="s0-link-btn"
                              onClick={() => startEdit(reference)}
                              disabled={busy || disabled}
                            >
                              编辑正文
                            </button>
                          ) : null}
                          {isPublic ? (
                            <button
                              type="button"
                              className="s0-link-btn"
                              onClick={() => runVerify(reference)}
                              disabled={busy || disabled}
                            >
                              重新读取
                            </button>
                          ) : null}
                          {reference.kind === "uploaded" ? (
                            <button
                              type="button"
                              className="s0-link-btn"
                              onClick={() => runReparse(reference)}
                              disabled={busy || disabled}
                            >
                              重新解析
                            </button>
                          ) : null}
                          {reference.kind === "text" ? (
                            <button
                              type="button"
                              className="s0-link-btn"
                              onClick={() => openSupplement(reference)}
                              disabled={busy || disabled}
                            >
                              补充 / 修改正文
                            </button>
                          ) : null}
                        </div>
                        {isSupplementOpen ? (
                          <div className="s0-ref-supplement-editor">
                            <textarea
                              value={supplementText}
                              onChange={(event) => setSupplementText(event.target.value)}
                              rows={5}
                              maxLength={60000}
                              disabled={busy || disabled}
                              aria-label="修改资料正文"
                            />
                            <div className="s0-form-actions">
                              <button
                                type="button"
                                className="s0-btn s0-btn-ghost"
                                onClick={() => setSupplementId(null)}
                                disabled={busy}
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                className="s0-btn s0-btn-primary"
                                onClick={() => {
                                  void saveSupplement(reference.id);
                                }}
                                disabled={!supplementText.trim() || busy || disabled}
                              >
                                保存修改
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="s0-ref-empty">
          <Icon name="file" size={18} />
          <span>还没有科普资料。上传文件、添加文章链接或粘贴正文，噜噜会自动整理可用内容。</span>
        </div>
      )}

      {detailReference ? (
        <Modal
          title={`资料详情 · ${detailReference.title || "未命名资料"}`}
          onClose={() => setDetailId(null)}
          className="s0-detail-dialog"
        >
          <div className="s0-detail">
            <div className="s0-detail-head">
              <span
                className={`s0-status tone-${statusTone(
                  preparationReferenceDisplayStatus(detailReference, prep).status,
                )}`}
              >
                {preparationReferenceDisplayStatus(detailReference, prep).label}
              </span>
              <span>{sourceLabelOf(detailReference)}</span>
              {detailReference.sourceVerification.status ? (
                <span>来源状态：{detailReference.sourceVerification.status === "verified" ? "已核验" : "待核验"}</span>
              ) : null}
            </div>
            <p className="s0-detail-summary">
              {(() => {
                const count = referencePendingIssues(prep, detailReference.id).length;
                if (count > 0) {
                  return `有 ${count} 项提醒（仅作提醒，资料已纳入参考，最终以成片审核为准）`;
                }
                return (
                  detailReference.precheck.summary ||
                  detailReference.sourceVerification.message ||
                  "生成前会自动完成资料整理与检查。"
                );
              })()}
            </p>
            {detailReference.kind === "knowledge-base" ? (
              <p className="s0-hint">
                已摘录 {detailReference.knowledgeBaseSnippets?.length ?? 0} 段，出处见下方依据。
              </p>
            ) : null}
            {detailReference.url || detailReference.sourceAnnotation ? (
              <p className="s0-ref-meta">
                <span>来源标注</span>
                {detailReference.url ? (
                  <UniversalLink to={detailReference.url} target="_blank" rel="noreferrer">
                    {detailReference.url}
                  </UniversalLink>
                ) : null}
                {detailReference.url && detailReference.sourceAnnotation ? " · " : ""}
                {detailReference.sourceAnnotation || ""}
              </p>
            ) : null}
            {(() => {
              const issues = referencePendingIssues(prep, detailReference.id);
              if (issues.length) {
                return (
                  <div className="s0-detail-findings">
                    <strong>需要留意的内容</strong>
                    <ul>
                      {issues.slice(0, 10).map((issue) => (
                        <li
                          key={issue.issueId}
                          className={`level-${issue.severity === "BLOCKING" ? "high" : "medium"}`}
                        >
                          <span>{issue.reason}</span>
                          {issue.suggestion ? <small>建议：{issue.suggestion}</small> : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              }
              if (detailReference.precheck.findings.length) {
                return (
                  <div className="s0-detail-findings">
                    <strong>需要留意的内容</strong>
                    <ul>
                      {detailReference.precheck.findings.slice(0, 10).map((finding) => (
                        <li key={finding.id} className={`level-${finding.level}`}>
                          <span>{finding.message}</span>
                          {finding.suggestion ? <small>建议：{finding.suggestion}</small> : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              }
              return <p className="s0-hint">当前没有额外需要处理的资料风险。</p>;
            })()}
            <EvidenceBuckets reference={detailReference} prep={prep} />
            <p className="s0-hint">
              完整预审结果会保留在后台。这里只展示与当前资料相关的要点，不需要逐条手动确认。
            </p>
          </div>
        </Modal>
      ) : null}

      {accessOpen && accessReferences.length ? (
        <Modal
          title="确认资料使用权限"
          onClose={closeAccessDialog}
          className="s0-access-dialog"
          busy={accessBusy}
        >
          <div className="s0-detail">
            <p className="s0-detail-summary">
              {accessSingleReference
                ? "这份资料存在使用范围限制，请确认是否允许用于本次患者教育创作。"
                : `本次创作有 ${accessReferences.length} 份资料需要确认使用权限。`}
            </p>
            {accessScopeNotice ? (
              <p className="s0-hint s0-access-scope-notice" role="status">
                {accessScopeNotice}
              </p>
            ) : null}
            {accessSingleReference ? (
              <>
                <dl className="s0-access-summary">
                  <div>
                    <dt>资料名称</dt>
                    <dd>{accessSingleReference.title || "未命名资料"}</dd>
                  </div>
                  <div>
                    <dt>资料来源</dt>
                    <dd>
                      {sourceLabelOf(accessSingleReference)}
                      {accessSingleReference.publisher
                        ? ` · ${accessSingleReference.publisher}`
                        : ""}
                    </dd>
                  </div>
                  <div>
                    <dt>当前使用范围</dt>
                    <dd>{usageScopeText(accessSingleReference)}</dd>
                  </div>
                  <div>
                    <dt>本次使用目的</dt>
                    <dd>{usagePurposeText()}</dd>
                  </div>
                </dl>
                <div className="s0-access-remove-row">
                  <button
                    type="button"
                    className="s0-link-btn"
                    onClick={() => onRemove(accessSingleReference.id)}
                    disabled={busy || accessBusy || disabled}
                  >
                    移出本次创作
                  </button>
                </div>
              </>
            ) : (
              <>
                <ul className="s0-access-list" aria-label="待确认使用权限的受限资料">
                  {accessReferences.map((reference) => (
                    <li key={reference.id}>
                      <div className="s0-access-item-copy">
                        <strong title={reference.title}>{reference.title || "未命名资料"}</strong>
                        <span>
                          来源：{sourceLabelOf(reference)}
                          {reference.publisher ? ` · ${reference.publisher}` : ""}
                        </span>
                        <span>使用范围：{usageScopeText(reference)}</span>
                      </div>
                      <button
                        type="button"
                        className="s0-link-btn"
                        onClick={() => onRemove(reference.id)}
                        disabled={busy || accessBusy || disabled}
                        aria-label={`移出本次创作：${reference.title}`}
                      >
                        移出本次创作
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="s0-hint">本次使用目的：{usagePurposeText()}</p>
              </>
            )}
            <div className="s0-access-checks" role="group" aria-label="授权确认项">
              <label>
                <input
                  type="checkbox"
                  checked={accessChecks.source}
                  onChange={(event) =>
                    setAccessChecks((current) => ({
                      ...current,
                      source: event.target.checked,
                    }))
                  }
                  disabled={accessBusy}
                />
                <span>
                  {accessSingleReference
                    ? "我确认这份资料来源真实、可追溯。"
                    : "我确认以上资料来源真实。"}
                </span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={accessChecks.usage}
                  onChange={(event) =>
                    setAccessChecks((current) => ({
                      ...current,
                      usage: event.target.checked,
                    }))
                  }
                  disabled={accessBusy}
                />
                <span>
                  {accessSingleReference
                    ? "我确认这份资料允许用于本次患者教育创作及所选投放场景。"
                    : "我确认以上资料允许用于本次患者教育创作及所选投放场景。"}
                </span>
              </label>
              {accessNeedsInternal ? (
                <label>
                  <input
                    type="checkbox"
                    checked={accessChecks.scenario}
                    onChange={(event) =>
                      setAccessChecks((current) => ({
                        ...current,
                        scenario: event.target.checked,
                      }))
                    }
                    disabled={accessBusy}
                  />
                  <span>我确认当前创作属于企业内部资料允许的使用场景。</span>
                </label>
              ) : null}
            </div>
            {accessError ? (
              <p className="s0-error" role="alert">{accessError}</p>
            ) : null}
            <div className="s0-form-actions">
              <button
                type="button"
                className="s0-btn s0-btn-ghost"
                onClick={closeAccessDialog}
                disabled={accessBusy}
              >
                取消
              </button>
              <button
                type="button"
                className="s0-btn s0-btn-primary"
                onClick={() => {
                  void submitAccessConfirm();
                }}
                disabled={!accessChecked || accessBusy}
                aria-busy={accessBusy}
              >
                {accessBusy ? "正在确认…" : "确认使用权限"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
