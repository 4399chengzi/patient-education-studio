import { useEffect, useRef, useState } from "react";
import { Icon } from "@/icons";
import { Image } from "@client/src/components/ui/image";
import { downloadFile } from "@/lib/http";
import type { LibraryItem, LibraryReuseResult } from "@/types/workshop";
import { Modal } from "../Modal";
import { errorText } from "../panel-ui";
import { ReusePanel } from "./ReusePanel";
import {
  ASSET_TYPE_ICONS,
  ASSET_TYPE_LABELS,
  assetDuration,
  formatAssetDate,
  formatDuration,
  formatResolution,
  isImageAsset,
  itemExtension,
  itemSubtype,
} from "./helpers";

interface AssetPreviewModalProps {
  items: LibraryItem[];
  index: number;
  canGenerate: boolean;
  employeeNo?: string;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  onOpenWorkflow?: (projectId: string) => void;
}

interface PreviewToast {
  message: string;
  kind: "success" | "error";
}

function fallbackCopy(text: string): void {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  textarea.remove();
  if (!ok) throw new Error("copy failed");
}

function PreviewFallback({ icon, title, hint }: { icon: string; title: string; hint: string }) {
  return (
    <div className="lp-preview-fallback" role="status">
      <span className="lp-preview-fallback-icon"><Icon name={icon} size={34} /></span>
      <strong>{title}</strong>
      <p>{hint}</p>
    </div>
  );
}

/** 双栏高清预览与复用弹窗：左 62% 预览 / 右 38% 详情，方向键切换、Esc 关闭。 */
export function AssetPreviewModal({
  items,
  index,
  canGenerate,
  employeeNo,
  onIndexChange,
  onClose,
  onOpenWorkflow,
}: AssetPreviewModalProps) {
  const item = items[index];
  const [zoom, setZoom] = useState(1);
  const [failed, setFailed] = useState(false);
  const [naturalWidth, setNaturalWidth] = useState<number | null>(null);
  const [naturalHeight, setNaturalHeight] = useState<number | null>(null);
  const [mediaDuration, setMediaDuration] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [toast, setToast] = useState<PreviewToast | null>(null);
  const [reuseOpen, setReuseOpen] = useState(false);
  const downloadLock = useRef(false);
  const toastTimer = useRef<number | null>(null);
  const copiedTimer = useRef<number | null>(null);
  const itemId = item?.id || "";

  useEffect(() => {
    setZoom(1);
    setFailed(false);
    setNaturalWidth(null);
    setNaturalHeight(null);
    setMediaDuration(null);
    setCopied(false);
    setReuseOpen(false);
    setToast(null);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
  }, [itemId]);

  useEffect(() => () => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || reuseOpen) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const target = event.target as HTMLElement | null;
      if (target && (target.closest("input, textarea, select") || target.isContentEditable)) return;
      if (event.key === "ArrowLeft" && index > 0) {
        event.preventDefault();
        onIndexChange(index - 1);
      } else if (event.key === "ArrowRight" && index < items.length - 1) {
        event.preventDefault();
        onIndexChange(index + 1);
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [index, items.length, onIndexChange, reuseOpen]);

  if (!item) return null;

  const image = isImageAsset(item);
  const video = item.type === "video";
  const subtype = itemSubtype(item);
  const measuredResolution = formatResolution(naturalWidth, naturalHeight);
  const resolutionText = image || video
    ? measuredResolution || item.resolution || (item.ratio ? `画幅 ${item.ratio}` : "—")
    : "—";
  const durationValue = assetDuration(item, mediaDuration);
  const durationText = durationValue ? formatDuration(durationValue) : "—";

  const showToast = (message: string, kind: PreviewToast["kind"] = "success"): void => {
    setToast({ message, kind });
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), kind === "error" ? 3600 : 2200);
  };

  const copyPrompt = async (): Promise<void> => {
    if (!item.prompt) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(item.prompt);
      } else {
        fallbackCopy(item.prompt);
      }
      setCopied(true);
      showToast("提示词已复制");
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast("复制失败，请手动选择提示词复制", "error");
    }
  };

  const download = async (): Promise<void> => {
    if (downloadLock.current) return;
    downloadLock.current = true;
    setDownloading(true);
    try {
      const stableUrl = item.stableUrl || item.url;
      const { blob, filename } = await downloadFile(`/api/library/download?url=${encodeURIComponent(stableUrl)}`);
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = filename || item.fileName || `${item.title}${itemExtension(item)}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(href);
      showToast("已开始下载原文件");
    } catch (error) {
      showToast(errorText(error), "error");
    } finally {
      downloadLock.current = false;
      setDownloading(false);
    }
  };

  const openReuse = (): void => {
    if (!image) {
      showToast("仅图片资产可引用为人物参考图或分镜参考图", "error");
      return;
    }
    if (!canGenerate) {
      showToast("当前是访问者角色，只能使用聊天；引用参考图需要用户及以上权限", "error");
      return;
    }
    setReuseOpen(true);
  };

  const handleReused = (result: LibraryReuseResult): void => {
    showToast(result.message, "success");
  };

  const openWorkflow = (projectId: string): void => {
    onClose();
    onOpenWorkflow?.(projectId);
  };

  return (
    <Modal
      hideHeader
      ariaLabel={`资产预览：${item.title}`}
      onClose={onClose}
      className="library-preview-dialog"
    >
      <div className="lp-shell">
        <section className="lp-stage" aria-label="资产预览区">
          <header className="lp-stage-bar">
            <div className="lp-stage-title">
              <span className={`lp-type-chip is-${item.type}`}>
                <Icon name={ASSET_TYPE_ICONS[item.type]} size={14} />
                {ASSET_TYPE_LABELS[item.type]}
              </span>
              <span className="lp-counter" aria-label={`第 ${index + 1} 项，共 ${items.length} 项`}>
                {index + 1} / {items.length}
              </span>
            </div>
            <div className="lp-stage-nav">
              <button
                type="button"
                className="lp-icon-btn"
                onClick={() => onIndexChange(index - 1)}
                disabled={index <= 0}
                aria-label="上一项"
                title="上一项（←）"
              >
                <Icon name="back" size={17} />
              </button>
              <button
                type="button"
                className="lp-icon-btn"
                onClick={() => onIndexChange(index + 1)}
                disabled={index >= items.length - 1}
                aria-label="下一项"
                title="下一项（→）"
              >
                <Icon name="chevron" size={17} />
              </button>
              <button type="button" className="lp-icon-btn lp-close-btn" onClick={onClose} aria-label="关闭预览">
                <Icon name="close" size={18} />
              </button>
            </div>
          </header>

          <div className={`lp-stage-main is-${item.type}`}>
            {image ? (
              failed ? (
                <PreviewFallback icon="image" title="图片加载失败" hint="原文件可能已失效，可尝试下载原文件或切换下一项。" />
              ) : (
                <>
                  <div className="lp-image-viewport">
                    <div
                      className={`lp-image-canvas ${zoom > 1 ? "is-zoomed" : ""}`}
                      style={zoom > 1 ? { width: `${zoom * 100}%`, height: `${zoom * 100}%` } : undefined}
                    >
                      <Image
                        key={item.url}
                        src={item.url}
                        alt={`${item.title}高清预览`}
                        onLoad={(event) => {
                          setNaturalWidth(event.currentTarget.naturalWidth);
                          setNaturalHeight(event.currentTarget.naturalHeight);
                        }}
                        onError={() => setFailed(true)}
                        style={{ backgroundImage: "none" }}
                      />
                    </div>
                  </div>
                  <div className="lp-zoom-bar" role="group" aria-label="图片缩放控制">
                    <button
                      type="button"
                      className="lp-icon-btn"
                      onClick={() => setZoom((value) => Math.max(1, Math.round((value - 0.25) * 100) / 100))}
                      disabled={zoom <= 1}
                      aria-label="缩小图片"
                    >
                      <span aria-hidden="true">−</span>
                    </button>
                    <span className="lp-zoom-value" aria-live="polite">{Math.round(zoom * 100)}%</span>
                    <button
                      type="button"
                      className="lp-icon-btn"
                      onClick={() => setZoom((value) => Math.min(3, Math.round((value + 0.25) * 100) / 100))}
                      disabled={zoom >= 3}
                      aria-label="放大图片"
                    >
                      <Icon name="plus" size={16} />
                    </button>
                    <button
                      type="button"
                      className="lp-zoom-reset"
                      onClick={() => setZoom(1)}
                      disabled={zoom === 1}
                    >
                      重置缩放
                    </button>
                  </div>
                </>
              )
            ) : video ? (
              failed ? (
                <PreviewFallback icon="film" title="视频加载失败" hint="原文件可能已失效，可尝试下载原文件或切换下一项。" />
              ) : (
                <video
                  key={item.id}
                  className="lp-media"
                  src={item.url}
                  poster={item.poster || undefined}
                  controls
                  playsInline
                  preload="metadata"
                  onLoadedMetadata={(event) => {
                    const element = event.currentTarget;
                    setNaturalWidth(element.videoWidth);
                    setNaturalHeight(element.videoHeight);
                    setMediaDuration(Number.isFinite(element.duration) ? element.duration : null);
                  }}
                  onError={() => setFailed(true)}
                />
              )
            ) : (
              <PreviewFallback icon="file" title={subtype} hint="该参考资料暂不支持在线预览，可下载原文件查看。" />
            )}
          </div>
        </section>

        <aside className="lp-info" aria-label="资产详情">
          <div className="lp-info-scroll">
            <header className="lp-info-head">
              <span className="lp-info-subtype">{subtype}</span>
              <h2>{item.title}</h2>
              <p>{item.projectTitle || "未归属项目"}</p>
            </header>

            <dl className="lp-meta">
              <div>
                <dt>所属项目</dt>
                <dd>{item.projectTitle || "未归属项目"}</dd>
              </div>
              <div>
                <dt>作者</dt>
                <dd>
                  {item.ownerName || "未分配归属"}
                  {employeeNo ? <small>工号 {employeeNo}</small> : null}
                </dd>
              </div>
              <div>
                <dt>创建时间</dt>
                <dd>{formatAssetDate(item.createdAt)}</dd>
              </div>
              <div>
                <dt>分辨率</dt>
                <dd>{resolutionText}</dd>
              </div>
              <div>
                <dt>时长</dt>
                <dd>{durationText}</dd>
              </div>
              <div>
                <dt>资产来源</dt>
                <dd>{item.source || ASSET_TYPE_LABELS[item.type]}</dd>
              </div>
            </dl>

            <section className="lp-prompt-card" aria-label="完整生成提示词">
              <header>
                <span>生成提示词</span>
                <small>{item.prompt ? `${item.prompt.length} 字` : "暂无"}</small>
              </header>
              <div className="lp-prompt-scroll" tabIndex={0}>
                <p>{item.prompt || "该资产暂无生成提示词。"}</p>
              </div>
            </section>
          </div>

          {toast ? (
            <div className={`lp-toast ${toast.kind}`} role="status" aria-live="polite">
              <Icon name={toast.kind === "error" ? "close" : "checkMark"} size={15} />
              <span>{toast.message}</span>
            </div>
          ) : null}

          <footer className="lp-actions" aria-label="资产操作">
            <button
              type="button"
              className="lp-action"
              onClick={() => { void copyPrompt(); }}
              disabled={!item.prompt}
              title={item.prompt ? "一键复制完整生成提示词" : "该资产暂无生成提示词"}
              aria-label="一键复制提示词"
            >
              <Icon name={copied ? "checkMark" : "copy"} size={15} />
              {copied ? "已复制" : "一键复制提示词"}
            </button>
            <button
              type="button"
              className="lp-action"
              onClick={() => { void download(); }}
              disabled={downloading}
              aria-busy={downloading}
            >
              <Icon name="download" size={15} />
              {downloading ? "下载中…" : "下载原文件"}
            </button>
            <button
              type="button"
              className="lp-action primary"
              onClick={openReuse}
              title={image ? "选择目标工作流与参考位进行复用" : "仅图片资产可引用到工作流"}
            >
              <Icon name="link" size={15} />
              引用到工作流
            </button>
          </footer>

          {reuseOpen ? (
            <ReusePanel
              item={item}
              canGenerate={canGenerate}
              onClose={() => setReuseOpen(false)}
              onReused={handleReused}
              onOpenWorkflow={onOpenWorkflow ? openWorkflow : undefined}
            />
          ) : null}
        </aside>
      </div>
    </Modal>
  );
}
