import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Image } from "@client/src/components/ui/image";
import { Icon } from "@/icons";
import { requestJson } from "@/lib/http";
import { personLabel } from "@/pages/Home/panel-ui";
import type { Notify, Project } from "@/types/workshop";
import type { WorkflowDisplayState } from "@shared/workflow-display-state";

function clockText(value: number): string {
  const seconds = Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function monthDay(at?: string): string {
  if (!at) return "";
  const parsed = new Date(at);
  if (Number.isNaN(parsed.getTime())) return "";
  return `${String(parsed.getMonth() + 1).padStart(2, "0")}/${String(parsed.getDate()).padStart(2, "0")}`;
}

function statusTone(status: WorkflowDisplayState["status"]): string {
  switch (status) {
    case "approved":
      return "approved";
    case "in_review":
    case "composing":
      return "review";
    case "changes":
    case "compose_failed":
      return "changes";
    case "ready_to_submit":
      return "ready";
    case "stale":
      return "stale";
    default:
      return "neutral";
  }
}

function statusLabel(displayState: WorkflowDisplayState): string {
  if (displayState.status === "approved") {
    const person = displayState.currentReview?.reviewer
      ? personLabel(displayState.currentReview.reviewer)
      : "";
    const date = monthDay(displayState.currentReview?.at);
    return `已通过医学审核${person ? ` · ${person}` : ""}${date ? ` ${date}` : ""}`;
  }
  if (displayState.status === "in_review") return "审核中 · 等待审核结果";
  if (displayState.status === "ready_to_submit") return "待提交审核";
  return displayState.name;
}

export interface Step06CinemaProps {
  p: Project;
  displayState: WorkflowDisplayState;
  running: boolean;
  onCompose: () => void;
  onRequestSubmit?: () => void;
  submitting?: boolean;
  precheckLoading?: boolean;
  notify?: Notify;
}

export function Step06Cinema({
  p,
  displayState,
  running,
  onCompose,
  onRequestSubmit,
  submitting = false,
  precheckLoading = false,
  notify,
}: Step06CinemaProps): ReactNode {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [downloadDone, setDownloadDone] = useState(false);
  const downloadLock = useRef(false);
  const downloadTimer = useRef<number | null>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const fallbackShotDuration = p.storyboardPlan?.shotDuration || 10;

  const segments = useMemo(() => {
    let cursor = 0;
    return p.clips.map((clip, index) => {
      const rawDuration = Number(clip.duration);
      const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : fallbackShotDuration;
      const start = cursor;
      cursor += duration;
      return {
        key: clip.id || `segment-${index}`,
        index,
        clip,
        title: clip.title || p.storyboardPlan?.shots?.[index]?.title || `镜头 ${String(index + 1).padStart(2, "0")}`,
        image: clip.image || "",
        duration,
        start,
        end: cursor,
      };
    });
  }, [p.clips, p.storyboardPlan, fallbackShotDuration]);

  useEffect(() => () => {
    if (downloadTimer.current) window.clearTimeout(downloadTimer.current);
  }, []);

  const activeIndex = (() => {
    if (!segments.length) return -1;
    const found = segments.findIndex((segment, index) =>
      currentTime >= segment.start && (currentTime < segment.end || index === segments.length - 1),
    );
    return found >= 0 ? found : 0;
  })();

  useEffect(() => {
    const strip = stripRef.current;
    if (!strip || activeIndex < 0) return;
    const segment = strip.children[activeIndex] as HTMLElement | undefined;
    if (!segment) return;
    const left = segment.offsetLeft;
    const right = left + segment.offsetWidth;
    if (left < strip.scrollLeft) {
      strip.scrollTo({ left: Math.max(0, left - 8), behavior: "smooth" });
    } else if (right > strip.scrollLeft + strip.clientWidth) {
      strip.scrollTo({ left: right - strip.clientWidth + 8, behavior: "smooth" });
    }
  }, [activeIndex]);

  if (!p.artifact) {
    return (
      <div className="muse-cinema-empty-stage">
        <span className="muse-cinema-empty-icon" aria-hidden="true">
          <Icon name="film" size={26} />
        </span>
        <h3>{displayState.name}</h3>
        <p>{displayState.description}</p>
        <button
          type="button"
          className="muse-delivery-primary"
          onClick={onCompose}
          disabled={!displayState.canCompose}
          title={displayState.disabledReason.compose}
        >
          <Icon name="spark" size={16} />
          一键出片
        </button>
        {!displayState.canCompose && displayState.disabledReason.compose ? (
          <p className="muse-cinema-empty-hint">{displayState.disabledReason.compose}</p>
        ) : null}
      </div>
    );
  }

  const artifactDuration = Number(p.artifact.duration);
  const totalDuration = Number.isFinite(artifactDuration) && artifactDuration > 0
    ? artifactDuration
    : segments.length > 0 ? segments[segments.length - 1].end : 0;
  const safeTotal = Number.isFinite(totalDuration) && totalDuration > 0 ? totalDuration : 0;
  const tone = statusTone(displayState.status);
  const version = displayState.artifactVersion ?? p.contentVersion ?? p.artifact.version;
  const meta = `v${version} · ${clockText(safeTotal)} · ${p.ratio || "16:9"}`;
  const canSubmit = displayState.canSubmit && !submitting && !precheckLoading;
  const currentReview = displayState.currentReview;
  const reviewNote = currentReview?.note?.trim() || "";
  const reviewPoints = currentReview?.timePoints || [];
  const showReviewNote = Boolean(reviewNote || reviewPoints.length || currentReview?.auto);

  const scrollToSegment = (segmentIndex: number): void => {
    const segment = segments[segmentIndex];
    if (!segment) return;
    const video = videoRef.current;
    const target = segment.start;
    setCurrentTime(target);
    if (!video) return;
    const apply = (): void => {
      video.currentTime = target;
    };
    if (video.readyState >= 1) apply();
    else video.addEventListener("loadedmetadata", apply, { once: true });
  };

  const downloadFilm = async (): Promise<void> => {
    if (downloadLock.current || downloading || !p.id) return;
    downloadLock.current = true;
    setDownloading(true);
    try {
      const link = await requestJson<{ url: string; filename?: string }>(
        `/api/projects/${p.id}/export/link`,
        {},
        "获批成片下载链接获取失败",
      );
      const anchor = document.createElement("a");
      anchor.href = link.url;
      anchor.download = link.filename || "film.mp4";
      anchor.target = "_blank";
      anchor.rel = "noopener";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      notify?.("获批成片已开始下载", "success");
      setDownloadDone(true);
      if (downloadTimer.current) window.clearTimeout(downloadTimer.current);
      downloadTimer.current = window.setTimeout(() => setDownloadDone(false), 1800);
    } catch (error) {
      notify?.(error instanceof Error ? error.message : "下载失败", "error");
    } finally {
      downloadLock.current = false;
      setDownloading(false);
    }
  };

  const poster = segments.find((segment) => segment.image)?.image || p.clips[0]?.image || undefined;

  return (
    <div className="muse-cinema-workbench">
      <div className="muse-film-stage">
        <video
          ref={videoRef}
          key={`${p.artifact.url}-${p.artifact.version}`}
          className="muse-film-player"
          src={p.artifact.url}
          poster={poster}
          controls
          playsInline
          preload="metadata"
          onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime || 0)}
        >
          当前浏览器不支持视频播放。
        </video>
      </div>

      {segments.length > 0 ? (
        <div className="muse-story-strip-wrap">
          <div className="muse-story-strip-head">
            <span>分镜轨道</span>
            <em>{segments.length} 段 · 点击缩略图跳转</em>
          </div>
          <div className="muse-story-strip" ref={stripRef} role="group" aria-label="成片分镜轨道">
            {segments.map((segment, index) => {
              const no = String(index + 1).padStart(2, "0");
              const active = index === activeIndex;
              return (
                <button
                  key={segment.key}
                  type="button"
                  className={`muse-story-seg${active ? " is-active" : ""}`}
                  onClick={() => scrollToSegment(index)}
                  aria-current={active ? "true" : undefined}
                  aria-label={`跳到镜头 ${no} ${segment.title}，起点 ${clockText(segment.start)}`}
                  title={`${no} ${segment.title} · ${clockText(segment.start)}–${clockText(segment.end)}`}
                >
                  {segment.image ? (
                    <Image
                      src={segment.image}
                      alt={`镜头 ${no} ${segment.title} 缩略图`}
                      className="muse-story-thumb"
                      style={{ backgroundImage: "none" }}
                    />
                  ) : (
                    <span className="muse-story-placeholder" aria-hidden="true">{no}</span>
                  )}
                  <span className="muse-story-shade" aria-hidden="true" />
                  <span className="muse-story-label">{no} · {clockText(segment.start)}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="muse-delivery-bar">
        <div className="muse-delivery-status">
          <span className={`muse-review-badge is-${tone}`}>
            <span className="muse-review-dot" aria-hidden="true" />
            {statusLabel(displayState)}
          </span>
          <span className="muse-delivery-meta">{meta}</span>
        </div>
        <div className="muse-delivery-actions">
          <button
            type="button"
            className="muse-delivery-btn ghost"
            onClick={onCompose}
            disabled={!displayState.canCompose || running}
            title={displayState.disabledReason.compose}
          >
            <Icon name="refresh" size={14} />
            重新出片
          </button>
          <button
            type="button"
            className={`muse-delivery-btn secondary${canSubmit ? " is-ready" : ""}`}
            onClick={() => onRequestSubmit?.()}
            disabled={!canSubmit}
            aria-busy={submitting || precheckLoading}
            title={displayState.disabledReason.submit}
          >
            <Icon name="check" size={14} />
            {precheckLoading ? "自检中…" : submitting ? "提交中…" : "提交审核"}
          </button>
          <button
            type="button"
            className={`muse-delivery-primary${displayState.currentApproved ? " is-enabled" : " is-locked"}`}
            onClick={() => { void downloadFilm(); }}
            disabled={!displayState.currentApproved || downloading}
            aria-busy={downloading}
            title={displayState.currentApproved
              ? "下载当前已通过医学审核的成片"
              : "当前版本尚未通过医学审核，获批后可下载获批成片"}
          >
            <Icon name="download" size={15} />
            {displayState.currentApproved
              ? downloading ? "正在准备下载…" : downloadDone ? "已开始下载" : "下载获批成片"
              : "下载预览成片"}
          </button>
        </div>
      </div>

      {!displayState.canCompose && displayState.disabledReason.compose && p.status !== "approved" ? (
        <p className="muse-delivery-hint">{displayState.disabledReason.compose}</p>
      ) : null}
      {showReviewNote && currentReview ? (
        <div className="muse-delivery-review-note">
          <span>审核意见</span>
          <p>{reviewNote || (currentReview.auto ? "由自动模式标记，未经人工核对。" : "无补充意见")}</p>
          {reviewPoints.length ? (
            <div className="muse-delivery-review-points">
              {reviewPoints.map((point) => <code key={point}>{point}</code>)}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export default Step06Cinema;
