import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Icon } from "@/icons";
import type { Project } from "@/types/workshop";
import type { ReviewAnnotation } from "@shared/review-annotations";
import {
  buildShotTimeline,
  formatSeconds,
  shotAtTime,
  shotCountOf,
  type ShotTimeRange,
} from "./timeline";

export interface ReviewTimelineStageHandle {
  seekTo: (time: number, autoplay?: boolean) => void;
  pause: () => void;
}

export interface ReviewTimelineAddRequest {
  time: number;
  shotIndex: number;
  shotCount: number;
}

interface ReviewTimelineStageProps {
  project: Project;
  annotations: ReviewAnnotation[];
  canAnnotate: boolean;
  onRequestAdd: (request: ReviewTimelineAddRequest) => void;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export const ReviewTimelineStage = forwardRef<
  ReviewTimelineStageHandle,
  ReviewTimelineStageProps
>(function ReviewTimelineStage(
  { project, annotations, canAnnotate, onRequestAdd },
  ref,
): ReactNode {
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const timeline = useMemo(() => buildShotTimeline(project), [project]);
  const [duration, setDuration] = useState<number>(() => timeline.total);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setDuration(timeline.total);
    setCurrentTime(0);
    setPlaying(false);
    const video = videoRef.current;
    if (video) video.pause();
  }, [project.artifact?.url, timeline.total]);

  const effectiveDuration = Math.max(1, duration || timeline.total || 1);
  const currentShot = shotAtTime(timeline.ranges, currentTime);
  const shotCount = shotCountOf(project);
  const poster = (project.clips || []).find((clip) => Boolean(clip.image))?.image;

  const seekTo = (time: number, autoplay = false): void => {
    const video = videoRef.current;
    const next = clamp(Number.isFinite(time) ? time : 0, 0, effectiveDuration);
    setCurrentTime(next);
    if (video) {
      try {
        video.currentTime = next;
      } catch {
        // 元数据尚未加载完成时由 loadedmetadata 兜底
      }
      if (autoplay) {
        void video.play().catch(() => undefined);
      }
    }
  };

  useImperativeHandle(ref, () => ({
    seekTo,
    pause: () => {
      videoRef.current?.pause();
    },
  }));

  const togglePlay = (): void => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  };

  const seekByTrackPoint = (clientX: number): void => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    seekTo(ratio * effectiveDuration, false);
  };

  const onTrackClick = (event: MouseEvent<HTMLDivElement>): void => {
    seekByTrackPoint(event.clientX);
  };

  const onTrackKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      seekTo(currentTime - 2, false);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      seekTo(currentTime + 2, false);
    } else if (event.key === "Home") {
      event.preventDefault();
      seekTo(0, false);
    } else if (event.key === "End") {
      event.preventDefault();
      seekTo(effectiveDuration, false);
    }
  };

  const seekDot = (event: MouseEvent<HTMLButtonElement>, annotation: ReviewAnnotation): void => {
    event.stopPropagation();
    seekTo(annotation.time, true);
  };

  const addAtCurrent = (): void => {
    const video = videoRef.current;
    if (video && !video.paused) video.pause();
    const time = video && Number.isFinite(video.currentTime) ? video.currentTime : currentTime;
    const shotIndex = shotAtTime(timeline.ranges, time)?.index;
    onRequestAdd({
      time: Math.round(time * 10) / 10,
      shotIndex: typeof shotIndex === "number" ? shotIndex + 1 : 1,
      shotCount,
    });
  };

  if (!project.artifact) {
    return (
      <div className="rva-stage-empty" role="status">
        这个项目还没有可审核的成片。
      </div>
    );
  }

  const activeShotIndex = currentShot?.index ?? -1;

  return (
    <div className="rva-player" aria-label="成片视频播放器与时间轴">
      <div className="rva-video-wrap">
        <video
          ref={videoRef}
          className="rva-video"
          src={project.artifact.url}
          poster={poster}
          preload="metadata"
          playsInline
          onClick={togglePlay}
          onLoadedMetadata={(event) => {
            const value = event.currentTarget.duration;
            if (Number.isFinite(value) && value > 0) setDuration(value);
          }}
          onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
        >
          当前浏览器不支持视频播放。
        </video>
        {!playing ? (
          <button
            type="button"
            className="rva-video-overlay-play"
            aria-label="播放成片"
            onClick={togglePlay}
          >
            <Icon name="play" size={22} />
          </button>
        ) : null}
      </div>

      <div className="rva-timeline-panel">
        <div className="rva-shot-strip" aria-label="分镜时间段映射条">
          <div className="rva-shot-strip-head">
            <span>分镜时间段映射</span>
            <strong>
              {currentShot
                ? `镜头 ${String(currentShot.index + 1).padStart(2, "0")} · ${currentShot.title}`
                : "尚未生成分镜映射"}
            </strong>
          </div>
          {timeline.ranges.length ? (
            <div className="rva-shot-segments">
              {timeline.ranges.map((range: ShotTimeRange) => {
                const width = Math.max(
                  2,
                  ((range.end - range.start) / effectiveDuration) * 100,
                );
                const active = range.index === activeShotIndex;
                return (
                  <button
                    key={range.index}
                    type="button"
                    className={`rva-shot-segment ${active ? "is-active" : ""}`}
                    style={{ width: `calc(${width}% - 2px)` }}
                    aria-label={`镜头 ${String(range.index + 1).padStart(2, "0")} ${range.title}，${formatSeconds(range.start)} 至 ${formatSeconds(range.end)}`}
                    aria-current={active ? "true" : undefined}
                    title={`镜头 ${String(range.index + 1).padStart(2, "0")} · ${range.title}（${formatSeconds(range.start)}–${formatSeconds(range.end)}）`}
                    onClick={(event) => {
                      event.stopPropagation();
                      seekTo(range.start, false);
                    }}
                  >
                    <span>{String(range.index + 1).padStart(2, "0")}</span>
                    <em>{range.title}</em>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="rva-shot-empty">暂无分镜时间段，可直接按时间点批注。</p>
          )}
        </div>

        <div className="rva-progress-area">
          <div
            ref={trackRef}
            className="rva-progress"
            role="slider"
            tabIndex={0}
            aria-label="成片播放进度"
            aria-valuemin={0}
            aria-valuemax={Math.round(effectiveDuration)}
            aria-valuenow={Math.round(currentTime)}
            aria-valuetext={`${formatSeconds(currentTime)} / ${formatSeconds(effectiveDuration)}`}
            onClick={onTrackClick}
            onKeyDown={onTrackKey}
          >
            <span
              className="rva-progress-fill"
              style={{ width: `${clamp((currentTime / effectiveDuration) * 100, 0, 100)}%` }}
            />
            <span
              className="rva-progress-head"
              style={{ left: `${clamp((currentTime / effectiveDuration) * 100, 0, 100)}%` }}
            />
            {annotations.map((annotation, index) => (
              <button
                key={annotation.id}
                type="button"
                className="rva-progress-dot"
                data-tag={annotation.tag}
                data-status={annotation.status}
                style={{
                  left: `${clamp((annotation.time / effectiveDuration) * 100, 0, 100)}%`,
                  top: index % 2 === 0 ? "2px" : "11px",
                }}
                aria-label={`跳转到批注 ${formatSeconds(annotation.time)}，镜头 ${String(annotation.shotIndex).padStart(2, "0")}`}
                title={`${formatSeconds(annotation.time)} · 镜头 ${String(annotation.shotIndex).padStart(2, "0")} · ${annotation.comment}`}
                onClick={(event) => seekDot(event, annotation)}
              />
            ))}
          </div>
          <div className="rva-controls">
            <button
              type="button"
              className="rva-play-btn"
              aria-label={playing ? "暂停播放" : "播放成片"}
              onClick={togglePlay}
            >
              <Icon name={playing ? "pause" : "play"} size={16} />
            </button>
            <span className="rva-time" aria-live="off">
              {formatSeconds(currentTime)} / {formatSeconds(effectiveDuration)}
            </span>
            <span className="rva-legend" aria-label="批注标记图例">
              <i data-tag="medical" />医学
              <i data-tag="wording" />口播
              <i data-tag="visual" />画面
              <i data-tag="audio" />音效
              <i data-tag="compliance" />合规
            </span>
            {canAnnotate ? (
              <button
                type="button"
                className="rva-add-btn"
                onClick={addAtCurrent}
              >
                <Icon name="plus" size={15} />
                在当前时间点添加批注
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
});

export default ReviewTimelineStage;
