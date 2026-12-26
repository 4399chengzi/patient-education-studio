import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { Image } from "@client/src/components/ui/image";
import { MoreActionsMenu } from "@client/src/components/workbench/MoreActionsMenu";
import type { MoreActionItem } from "@client/src/components/workbench/MoreActionsMenu";
import { Icon } from "@/icons";
import { Modal } from "@/pages/Home/Modal";
import type { Clip, DialogueLine, StoryboardShot } from "@/types/workshop";
import { clipActiveVersion } from "@shared/clip-versions";

function clockText(value: number): string {
  const seconds = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function clipDialogue(clip: Clip, shot?: StoryboardShot): string {
  const direct = clip.dialogue || "";
  if (direct) return direct;
  const value: string | DialogueLine[] | undefined = shot?.dialogue;
  if (!value) return "";
  if (typeof value === "string") return value;
  return value
    .map((line) => [line.speaker, line.line].filter(Boolean).join("："))
    .filter(Boolean)
    .join("\n");
}

interface CinemaPreviewDialogProps {
  clip: Clip;
  index: number;
  onClose: () => void;
}

function CinemaPreviewDialog({ clip, index, onClose }: CinemaPreviewDialogProps): ReactNode {
  const no = String(index + 1).padStart(2, "0");
  return (
    <Modal
      wide
      hideHeader
      ariaLabel="有声片段大屏预览"
      onClose={onClose}
      className="muse-cinema-preview-dialog"
    >
      <div className="muse-cinema-preview">
        <header className="muse-cinema-preview-head">
          <div>
            <span>SCREENING · {no}</span>
            <h2>{no} {clip.title || "有声片段"}</h2>
          </div>
          <button type="button" className="muse-lightbox-close" onClick={onClose} aria-label="关闭大屏预览">
            <Icon name="close" size={18} />
          </button>
        </header>
        <video
          className="muse-cinema-preview-video"
          src={clip.video}
          poster={clip.image || undefined}
          controls
          autoPlay
          playsInline
          preload="metadata"
        />
      </div>
    </Modal>
  );
}

interface CinemaClipCardProps {
  clip: Clip;
  index: number;
  shot?: StoryboardShot;
  running: boolean;
  fallbackCreatedAt?: string;
  activeId: string | null;
  onActivate: (id: string) => void;
  onOpenVersion: (clipId: string) => void;
  onRegenerate: (clip: Clip, index: number) => void;
  onPreview: (clipId: string) => void;
}

function CinemaClipCard({
  clip,
  index,
  shot,
  running,
  fallbackCreatedAt,
  activeId,
  onActivate,
  onOpenVersion,
  onRegenerate,
  onPreview,
}: CinemaClipCardProps): ReactNode {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(clip.duration || 10);
  const no = String(index + 1).padStart(2, "0");
  const title = clip.title || `镜头 ${no}`;
  const hasVideo = Boolean(clip.video);
  const version = clipActiveVersion(clip, "video", { createdAt: fallbackCreatedAt });
  const dialogue = clipDialogue(clip, shot);
  const regenDisabled = running || !clip.image || clip.state === "uncertain";
  const progressPercent = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (activeId !== clip.id && !video.paused) video.pause();
  }, [activeId, clip.id]);

  useEffect(() => {
    if (!hasVideo) setPlaying(false);
  }, [hasVideo]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted;
  }, [muted]);

  const togglePlay = (): void => {
    const video = videoRef.current;
    if (!video || !hasVideo) return;
    if (video.paused) {
      onActivate(clip.id);
      if (video.ended) video.currentTime = 0;
      void video.play().catch(() => setPlaying(false));
    } else {
      video.pause();
    }
  };

  const handleSeek = (value: number): void => {
    const video = videoRef.current;
    if (!video) return;
    const next = Math.min(Math.max(value, 0), duration || 0);
    video.currentTime = next;
    setCurrentTime(next);
  };

  const toggleMute = (): void => {
    const next = !muted;
    setMuted(next);
    if (videoRef.current) videoRef.current.muted = next;
  };

  const durationLabel = clockText(clip.duration || duration || 10);
  const regenLabel = clip.video ? "重新生成" : clip.taskId ? "恢复本段" : "生成本段";
  const actions: MoreActionItem[] = [
    {
      key: "version",
      label: version ? `版本对比 v${version.version}` : "版本对比",
      icon: <Icon name="clock" size={13} />,
      disabled: !version,
      title: version ? `查看镜头 ${no} ${title} 的视频版本对比，当前 v${version.version}` : "暂无历史版本",
      onSelect: () => onOpenVersion(clip.id),
    },
    {
      key: "preview",
      label: "大屏预览",
      icon: <Icon name="monitor" size={13} />,
      disabled: !hasVideo,
      title: hasVideo ? `大屏预览镜头 ${no} ${title}` : "尚未生成有声片段",
      onSelect: () => onPreview(clip.id),
    },
    {
      key: "regenerate",
      label: regenLabel,
      icon: <Icon name="refresh" size={13} />,
      disabled: regenDisabled,
      title: !clip.image ? "请先生成对应分镜参考图" : `${regenLabel}：镜头 ${no} ${title}`,
      onSelect: () => onRegenerate(clip, index),
    },
  ];

  return (
    <figure
      className="muse-cinema-card"
      data-annotation-shot={`videos:${index}`}
      data-actions-host
    >
      <div className={`muse-cinema-frame${playing ? " is-playing" : ""}${hasVideo ? "" : " is-empty"}`}>
        {hasVideo ? (
          <>
            <video
              ref={videoRef}
              key={clip.video}
              className="muse-cinema-video"
              src={clip.video}
              poster={clip.image || undefined}
              preload="none"
              playsInline
              onClick={togglePlay}
              onPlay={() => {
                setPlaying(true);
                onActivate(clip.id);
              }}
              onPause={() => setPlaying(false)}
              onEnded={() => {
                setPlaying(false);
                setCurrentTime(duration);
              }}
              onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime || 0)}
              onLoadedMetadata={(event) => {
                const next = event.currentTarget.duration;
                if (Number.isFinite(next) && next > 0) setDuration(next);
              }}
            >
              当前浏览器不支持视频播放。
            </video>
            {!playing ? (
              <button
                type="button"
                className="muse-cinema-bigplay"
                onClick={togglePlay}
                aria-label={`播放镜头 ${no} ${title}`}
              >
                <Icon name="play" size={22} fill="currentColor" stroke="none" />
              </button>
            ) : null}
            <span className="muse-cinema-duration" aria-label={`时长 ${durationLabel}`}>
              {durationLabel}
            </span>
            <div className="muse-cinema-controls" role="group" aria-label={`镜头 ${no} 播放控制`}>
              <input
                className="muse-cinema-progress"
                type="range"
                min={0}
                max={duration || 1}
                step={0.05}
                value={Math.min(currentTime, duration || 1)}
                onChange={(event) => handleSeek(Number(event.target.value))}
                aria-label={`镜头 ${no} 播放进度`}
                style={{ "--muse-progress": `${progressPercent}%` } as CSSProperties}
              />
              <div className="muse-cinema-controls-row">
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={playing ? `暂停镜头 ${no}` : `播放镜头 ${no}`}
                >
                  <Icon name={playing ? "pause" : "play"} size={15} />
                </button>
                <span className="muse-cinema-time">{clockText(currentTime)} / {durationLabel}</span>
                <span className="muse-cinema-controls-spacer" />
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={muted ? "取消静音" : "静音"}
                  title={muted ? "取消静音" : "静音"}
                >
                  <Icon name={muted ? "volumeX" : "volume"} size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => onPreview(clip.id)}
                  aria-label={`大屏预览镜头 ${no} ${title}`}
                  title="大屏预览"
                >
                  <Icon name="monitor" size={15} />
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="muse-cinema-empty">
            {clip.image ? (
              <Image
                src={clip.image}
                alt={`${title} 首帧海报`}
                className="muse-cinema-poster"
                style={{ backgroundImage: "none" }}
              />
            ) : null}
            <span className="muse-cinema-empty-copy">
              {clip.state === "generating" || clip.state === "submitting"
                ? "有声片段生成中…"
                : clip.state === "failed"
                  ? "有声片段生成失败"
                  : clip.state === "uncertain"
                    ? "状态待核实"
                    : "尚未生成有声片段"}
            </span>
          </div>
        )}
      </div>

      <figcaption className="muse-cinema-caption">
        <div className="muse-cinema-title-row">
          <h3><span>{no}</span>{title}</h3>
          {version ? (
            <button
              type="button"
              className="muse-cinema-version"
              onClick={() => onOpenVersion(clip.id)}
              aria-label={`查看镜头 ${no} ${title} 的视频版本对比，当前 v${version.version}`}
              title="查看版本对比"
            >
              v{version.version}
            </button>
          ) : null}
        </div>
        <div className="muse-cinema-dialogue">
          <span className="muse-cinema-dialogue-label">
            <Icon name="chat" size={14} />
            对白 / 旁白
          </span>
          <p title={dialogue}>{dialogue || "本段暂无对白 / 旁白"}</p>
          <div className="muse-cinema-dialogue-actions">
            <MoreActionsMenu
              items={actions}
              label={`镜头 ${no} ${title} 更多操作`}
            />
          </div>
        </div>
        {clip.error ? <p className="muse-cinema-error">{clip.error}</p> : null}
      </figcaption>
    </figure>
  );
}

export interface Step05VideoCinemaProps {
  clips: Clip[];
  shots: StoryboardShot[];
  running: boolean;
  fallbackCreatedAt?: string;
  onOpenVersion: (clipId: string) => void;
  onRegenerate: (clip: Clip, index: number) => void;
}

export function Step05VideoCinema({
  clips,
  shots,
  running,
  fallbackCreatedAt,
  onOpenVersion,
  onRegenerate,
}: Step05VideoCinemaProps): ReactNode {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const previewIndex = previewId ? clips.findIndex((clip) => clip.id === previewId) : -1;
  const previewClip = previewIndex >= 0 ? clips[previewIndex] : null;

  const openPreview = (clipId: string): void => {
    setActiveId(null);
    setPreviewId(clipId);
  };

  return (
    <>
      <div className="muse-cinema-grid">
        {clips.map((clip, index) => (
          <CinemaClipCard
            key={clip.id || `${clip.title || "clip"}-${index}`}
            clip={clip}
            index={index}
            shot={shots[index]}
            running={running}
            fallbackCreatedAt={fallbackCreatedAt}
            activeId={activeId}
            onActivate={setActiveId}
            onOpenVersion={onOpenVersion}
            onRegenerate={onRegenerate}
            onPreview={openPreview}
          />
        ))}
      </div>
      {previewClip ? (
        <CinemaPreviewDialog
          clip={previewClip}
          index={previewIndex}
          onClose={() => setPreviewId(null)}
        />
      ) : null}
    </>
  );
}

export default Step05VideoCinema;
