import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Image } from "@client/src/components/ui/image";
import { MoreActionsMenu } from "@client/src/components/workbench/MoreActionsMenu";
import type { MoreActionItem } from "@client/src/components/workbench/MoreActionsMenu";
import { Icon } from "@/icons";
import { Modal } from "@/pages/Home/Modal";
import { uploadFiles } from "@/lib/http";
import type { Clip, Perform, Project, StoryboardShot } from "@/types/workshop";
import { clipActiveVersion } from "@shared/clip-versions";

function CharacterSilhouette({ compact = false }: { compact?: boolean }): ReactNode {
  return (
    <span
      className={`character-silhouette${compact ? " is-compact" : ""}`}
      role="img"
      aria-label="默认人物剪影占位图"
    >
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="40" r="21" />
        <path d="M20 108c0-23 18-38 40-38s40 15 40 38z" />
      </svg>
    </span>
  );
}

export interface CharacterReferenceBannerProps {
  src?: string | null;
  characterPrompt?: string;
  onOpen: () => void;
}

export function CharacterReferenceBanner({
  src,
  characterPrompt,
  onOpen,
}: CharacterReferenceBannerProps): ReactNode {
  const [failed, setFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const retry = (): void => {
    setFailed(false);
    setRetryTick((value) => value + 1);
  };
  const description = characterPrompt?.trim() || "尚未填写人物设定，查看后可上传或替换全片共用参考图。";

  return (
    <section className="muse-ref-banner" aria-label="人物参考图">
      <button
        type="button"
        className="muse-ref-thumb"
        onClick={onOpen}
        aria-label="打开人物参考图弹窗"
      >
        {src && !failed ? (
          <Image
            key={`${src}-${retryTick}`}
            src={src}
            alt="人物参考图"
            onError={() => setFailed(true)}
            style={{ backgroundImage: "none" }}
          />
        ) : (
          <span className="muse-ref-silhouette">
            <CharacterSilhouette compact />
          </span>
        )}
      </button>
      <div className="muse-ref-copy">
        <div className="muse-ref-title-row">
          <h3>人物参考图</h3>
          <span>全片共用定妆</span>
        </div>
        <p title={description}>{description}</p>
        {src && failed ? (
          <button type="button" className="muse-ref-retry" onClick={retry}>
            缩略图加载失败，点击重试
          </button>
        ) : null}
      </div>
      <button type="button" className="muse-ref-action" onClick={onOpen}>
        查看 / 替换参考图
      </button>
    </section>
  );
}

interface CharacterReferenceDialogProps {
  project: Project;
  image: string;
  onClose: () => void;
  perform: Perform;
  onUpdated: (image: string) => void;
}

export function CharacterReferenceDialog({
  project,
  image,
  onClose,
  perform,
  onUpdated,
}: CharacterReferenceDialogProps): ReactNode {
  const [localSrc, setLocalSrc] = useState(image);
  const [failed, setFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadLock = useRef(false);

  useEffect(() => {
    setLocalSrc(image);
    setFailed(false);
  }, [image]);

  const retry = (): void => {
    setFailed(false);
    setRetryTick((value) => value + 1);
  };

  const upload = async (file: File): Promise<void> => {
    if (uploadLock.current) return;
    if (!["image/png", "image/jpeg", "image/jpg", "image/webp"].includes(file.type)) {
      setError("仅支持 PNG、JPG、WebP 格式的图片");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setError("人物参考图不能超过 8MB");
      return;
    }
    uploadLock.current = true;
    setUploading(true);
    setError("");
    setSuccess("");
    try {
      const payload = new FormData();
      payload.append("file", file, file.name);
      const updated = await perform(
        () => uploadFiles<Project>(`/api/projects/${project.id}/character-image`, payload, "人物参考图替换失败"),
        true,
      );
      if (updated?.characterImage) {
        setLocalSrc(updated.characterImage);
        setFailed(false);
        onUpdated(updated.characterImage);
        setSuccess("人物参考图已替换，后续分镜将使用新参考图");
      }
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "人物参考图替换失败，请稍后重试");
    } finally {
      uploadLock.current = false;
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const characterPrompt = project.storyboardPlan?.characterPrompt || "尚未填写人物设定。";
  const hasImage = Boolean(localSrc);
  return (
    <Modal
      wide
      title="人物参考图"
      subtitle="全片共用的人物形象与服装参考；可查看大图或上传替换。"
      onClose={onClose}
      busy={uploading}
      className="character-ref-dialog"
    >
      <div className="character-ref-body">
        <div className="character-ref-stage">
          {failed || !localSrc ? (
            <div className="character-ref-fallback" role="status">
              <CharacterSilhouette />
              <strong>{hasImage ? "参考图加载失败" : "尚未设置人物参考图"}</strong>
              <p>{hasImage ? "已展示默认人物剪影，可重试加载或上传新参考图。" : "上传一张全片共用的人物参考图，后续分镜将保持一致。"}</p>
              {hasImage ? (
                <button type="button" className="btn" onClick={retry} disabled={uploading}>
                  重试加载
                </button>
              ) : null}
            </div>
          ) : (
            <Image
              key={`${localSrc}-${retryTick}`}
              src={localSrc}
              alt="人物参考图大图"
              onError={() => setFailed(true)}
              style={{ backgroundImage: "none" }}
            />
          )}
        </div>
        <div className="character-ref-side">
          <div className="character-ref-info">
            <span className="character-ref-kicker">CHARACTER REFERENCE</span>
            <h3>全片共用人物设定</h3>
            <p>{characterPrompt}</p>
          </div>
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          {success ? <p className="character-ref-success" role="status">{success}</p> : null}
          <div className="character-ref-actions">
            <input
              ref={fileRef}
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void upload(file);
              }}
            />
            <button
              type="button"
              className="btn primary"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              aria-busy={uploading}
            >
              {uploading ? "替换中…" : "上传替换参考图"}
            </button>
            <button type="button" className="btn" onClick={onClose} disabled={uploading}>
              关闭
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

interface GalleryItem {
  clip: Clip;
  index: number;
}

export interface Step04ImageGalleryProps {
  clips: Clip[];
  shots: StoryboardShot[];
  running: boolean;
  fallbackCreatedAt?: string;
  onOpenVersion: (clipId: string) => void;
  onRegenerate: (clip: Clip, index: number) => void;
}

function shotNumber(index: number): string {
  return String(index + 1).padStart(2, "0");
}

function gallerySummary(clip: Clip, shot?: StoryboardShot): string {
  return shot?.visual || shot?.scenePurpose || clip.visual || "镜头画面说明待补充。";
}

function StoryboardImageLightbox({
  items,
  position,
  running,
  onPositionChange,
  onClose,
  onOpenVersion,
  onRegenerate,
}: {
  items: GalleryItem[];
  position: number;
  running: boolean;
  onPositionChange: (position: number) => void;
  onClose: () => void;
  onOpenVersion: (clipId: string) => void;
  onRegenerate: (clip: Clip, index: number) => void;
}): ReactNode {
  const current = items[position];
  const changePositionRef = useRef(onPositionChange);
  changePositionRef.current = onPositionChange;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const target = event.target as HTMLElement | null;
      if (target && (target.closest("input, textarea, select, [contenteditable='true']"))) return;
      if (items.length < 2) return;
      event.preventDefault();
      const delta = event.key === "ArrowLeft" ? -1 : 1;
      changePositionRef.current((position + delta + items.length) % items.length);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [items.length, position]);

  if (!current) return null;
  const { clip, index } = current;
  const title = clip.title || `镜头 ${shotNumber(index)}`;
  const no = shotNumber(index);
  const version = clipActiveVersion(clip, "image");

  return (
    <Modal
      wide
      hideHeader
      ariaLabel="分镜参考图大图预览"
      onClose={onClose}
      className="muse-lightbox-dialog"
    >
      <div className="muse-lightbox">
        <header className="muse-lightbox-head">
          <div>
            <span className="muse-lightbox-eyebrow">STORYBOARD</span>
            <h2>{no} {title}</h2>
          </div>
          <div className="muse-lightbox-head-actions">
            <span className="muse-lightbox-count">{position + 1} / {items.length}</span>
            <button type="button" className="muse-lightbox-close" onClick={onClose} aria-label="关闭大图预览">
              <Icon name="close" size={18} />
            </button>
          </div>
        </header>
        <div className="muse-lightbox-stage">
          <button
            type="button"
            className="muse-lightbox-nav is-prev"
            onClick={() => onPositionChange((position - 1 + items.length) % items.length)}
            aria-label="上一张分镜图"
            disabled={items.length < 2}
          >
            <Icon name="chevron" size={20} />
          </button>
          <div className="muse-lightbox-image-wrap">
            {clip.image ? (
              <Image src={clip.image} alt={`${title} 分镜参考图大图`} style={{ backgroundImage: "none" }} />
            ) : null}
          </div>
          <button
            type="button"
            className="muse-lightbox-nav is-next"
            onClick={() => onPositionChange((position + 1) % items.length)}
            aria-label="下一张分镜图"
            disabled={items.length < 2}
          >
            <Icon name="chevron" size={20} />
          </button>
        </div>
        <footer className="muse-lightbox-foot">
          <div className="muse-lightbox-copy">
            <p>{clip.visual || "镜头画面说明待补充。"}</p>
            <span>使用键盘 ← → 浏览全部 {items.length} 张分镜图，Esc 关闭</span>
          </div>
          <div className="muse-lightbox-actions">
            {version ? (
              <button
                type="button"
                className="muse-lightbox-action"
                onClick={() => onOpenVersion(clip.id)}
              >
                <Icon name="clock" size={14} />
                版本对比 v{version.version}
              </button>
            ) : null}
            <button
              type="button"
              className="muse-lightbox-action primary"
              onClick={() => onRegenerate(clip, index)}
              disabled={running}
            >
              <Icon name="refresh" size={14} />
              重新生成
            </button>
          </div>
        </footer>
      </div>
    </Modal>
  );
}

export function Step04ImageGallery({
  clips,
  shots,
  running,
  fallbackCreatedAt,
  onOpenVersion,
  onRegenerate,
}: Step04ImageGalleryProps): ReactNode {
  const [lightboxPosition, setLightboxPosition] = useState<number | null>(null);
  const imageItems: GalleryItem[] = clips
    .map((clip, index) => ({ clip, index }))
    .filter((item) => Boolean(item.clip.image));

  const openLightbox = (index: number): void => {
    const position = imageItems.findIndex((item) => item.index === index);
    if (position >= 0) setLightboxPosition(position);
  };

  return (
    <>
      <div className="muse-gallery-grid">
        {clips.map((clip, index) => {
          const shot = shots[index];
          const title = clip.title || `镜头 ${shotNumber(index)}`;
          const no = shotNumber(index);
          const hasImage = Boolean(clip.image);
          const version = clipActiveVersion(clip, "image", { createdAt: fallbackCreatedAt });
          const summary = gallerySummary(clip, shot);
          const actions: MoreActionItem[] = [
            {
              key: "preview",
              label: "大图预览",
              icon: <Icon name="search" size={13} />,
              disabled: !hasImage,
              title: hasImage ? `大图预览：镜头 ${no} ${title}` : "尚未生成参考图",
              onSelect: () => openLightbox(index),
            },
            {
              key: "version",
              label: version ? `版本对比 v${version.version}` : "版本对比",
              icon: <Icon name="clock" size={13} />,
              disabled: !version,
              title: version ? `版本对比：镜头 ${no} ${title}` : "暂无历史版本",
              onSelect: () => onOpenVersion(clip.id),
            },
            {
              key: "regenerate",
              label: hasImage ? "重新生成" : "生成本张",
              icon: <Icon name="refresh" size={13} />,
              disabled: running,
              title: hasImage ? `重新生成：镜头 ${no} ${title}` : `生成：镜头 ${no} ${title}`,
              onSelect: () => onRegenerate(clip, index),
            },
          ];
          return (
            <figure
              className={`muse-gallery-card${hasImage ? "" : " is-empty"}`}
              key={clip.id || `${title}-${index}`}
              data-annotation-shot={`images:${index}`}
              data-actions-host
            >
              <div className={`muse-gallery-frame${hasImage ? " is-interactive" : ""}`}>
                {hasImage ? (
                  <button
                    type="button"
                    className="muse-gallery-open"
                    onClick={() => openLightbox(index)}
                    aria-label={`打开镜头 ${no} ${title} 大图预览`}
                  >
                    <Image
                      src={clip.image as string}
                      alt={`${title} 分镜参考图`}
                      style={{ backgroundImage: "none" }}
                    />
                  </button>
                ) : (
                  <div className="muse-gallery-blank">
                    <span>{no}</span>
                    <p>{clip.state === "generating" || clip.state === "submitting" ? "参考图生成中…" : clip.state === "failed" ? "参考图生成失败" : "尚未生成参考图"}</p>
                    <button
                      type="button"
                      className="muse-gallery-blank-btn"
                      onClick={() => onRegenerate(clip, index)}
                      disabled={running}
                    >
                      <Icon name="refresh" size={13} />
                      {clip.image ? "重新生成本张" : "生成本张"}
                    </button>
                  </div>
                )}
              </div>
              <figcaption className="muse-gallery-caption">
                <div className="muse-gallery-caption-head">
                  <strong><span>{no}</span>{title}</strong>
                  {version ? (
                    <button
                      type="button"
                      className="muse-gallery-version"
                      onClick={() => onOpenVersion(clip.id)}
                      aria-label={`查看镜头 ${no} ${title} 的图片版本对比，当前 v${version.version}`}
                      title="查看版本对比"
                    >
                      v{version.version}
                    </button>
                  ) : null}
                </div>
                <div className="muse-gallery-caption-body">
                  <p title={summary}>{summary}</p>
                  <div className="muse-gallery-caption-actions">
                    <MoreActionsMenu
                      items={actions}
                      label={`镜头 ${no} ${title} 更多操作`}
                    />
                  </div>
                </div>
              </figcaption>
            </figure>
          );
        })}
      </div>
      {lightboxPosition !== null && imageItems[lightboxPosition] ? (
        <StoryboardImageLightbox
          items={imageItems}
          position={lightboxPosition}
          running={running}
          onPositionChange={setLightboxPosition}
          onClose={() => setLightboxPosition(null)}
          onOpenVersion={(clipId) => {
            setLightboxPosition(null);
            onOpenVersion(clipId);
          }}
          onRegenerate={(clip, index) => {
            setLightboxPosition(null);
            onRegenerate(clip, index);
          }}
        />
      ) : null}
    </>
  );
}

export default Step04ImageGallery;
