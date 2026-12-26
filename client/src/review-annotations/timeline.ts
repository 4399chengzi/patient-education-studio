import type { Project } from "@/types/workshop";
import type { ReviewAnnotation, ReviewAnnotationStep } from "@shared/review-annotations";
import { defaultStepForAnnotationTag } from "@shared/review-annotations";
import type { WorkflowStepKey } from "@/workflow-steps";

export interface ShotTimeRange {
  index: number;
  title: string;
  start: number;
  end: number;
}

export interface ShotTimeline {
  ranges: ShotTimeRange[];
  total: number;
}

const pad = (index: number): string => String(index + 1).padStart(2, "0");

const validSeconds = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

export function buildShotTimeline(project: Project): ShotTimeline {
  const shots = project.storyboardPlan?.shots || [];
  const clips = project.clips || [];
  const count = Math.max(shots.length, clips.length);
  const shotFallback = validSeconds(project.storyboardPlan?.shotDuration) || 10;
  const durations = Array.from({ length: count }, (_, index) => {
    const clipDuration = validSeconds(clips[index]?.duration);
    const shotDuration = validSeconds(
      (shots[index] as { duration?: number } | undefined)?.duration,
    );
    return clipDuration || shotDuration || shotFallback;
  });
  const sum = durations.reduce((total, value) => total + value, 0);
  const artifactDuration = validSeconds(project.artifact?.duration);
  const totalGuess = validSeconds(project.duration);
  const total = artifactDuration || sum || totalGuess;
  if (count === 0 || sum <= 0) {
    return {
      ranges:
        total > 0
          ? [{ index: 0, title: "全片", start: 0, end: total }]
          : [],
      total,
    };
  }
  const scale = total > 0 ? total / sum : 1;
  let cursor = 0;
  const ranges: ShotTimeRange[] = durations.map((duration, index) => {
    const start = cursor;
    const end = cursor + duration * scale;
    cursor = end;
    return {
      index,
      title:
        (shots[index]?.title || clips[index]?.title || `镜头 ${pad(index)}`).trim(),
      start: Math.round(start * 10) / 10,
      end: Math.round(end * 10) / 10,
    };
  });
  if (ranges.length) {
    ranges[ranges.length - 1].end = Math.round((total || cursor) * 10) / 10;
  }
  return { ranges, total: total || cursor };
}

export function shotAtTime(ranges: ShotTimeRange[], time: number): ShotTimeRange | null {
  if (!ranges.length) return null;
  const value = Number.isFinite(time) ? time : 0;
  const matched = ranges.find(
    (range) => value >= range.start && (value < range.end || range.index === ranges.length - 1),
  );
  if (matched) return matched;
  if (value <= ranges[0].start) return ranges[0];
  return ranges[ranges.length - 1];
}

export function shotIndexAtTime(ranges: ShotTimeRange[], time: number): number {
  const matched = shotAtTime(ranges, time);
  return matched ? matched.index + 1 : 1;
}

export function shotCountOf(project: Project): number {
  const shots = project.storyboardPlan?.shots?.length ?? 0;
  const clips = project.clips?.length ?? 0;
  const ranges = buildShotTimeline(project).ranges.length;
  return Math.max(1, shots, clips, ranges);
}

export function resolveAnnotationStep(
  tag: Parameters<typeof defaultStepForAnnotationTag>[0],
  project: Project,
): ReviewAnnotationStep {
  const clips = project.clips || [];
  return defaultStepForAnnotationTag(tag, {
    hasImages: clips.some((clip) => Boolean(clip.image)),
    hasVideos: clips.some((clip) => Boolean(clip.video)),
  });
}

export function annotationShotKey(
  annotation: Pick<ReviewAnnotation, "step" | "shotIndex">,
  project: Project,
): string | undefined {
  const shotIndex = Math.max(1, Math.round(Number(annotation.shotIndex) || 1));
  if (annotation.step === "script") {
    const scenes = project.scriptPlan?.scenes?.length ?? 0;
    if (scenes <= 0) return undefined;
    return `script:${Math.min(shotIndex - 1, scenes - 1)}`;
  }
  if (
    annotation.step === "storyboard" ||
    annotation.step === "images" ||
    annotation.step === "videos"
  ) {
    return `${annotation.step}:${shotIndex - 1}`;
  }
  return undefined;
}

export function annotationTargetStep(
  annotation: Pick<ReviewAnnotation, "step">,
  present: Partial<Record<WorkflowStepKey, boolean>>,
): WorkflowStepKey | null {
  const direct = annotation.step as WorkflowStepKey;
  if (present[direct]) return direct;
  if (present.storyboard) return "storyboard";
  if (present.script) return "script";
  if (present.strategy) return "strategy";
  if (present.compose) return "compose";
  return null;
}

export function sortAnnotationsForWorking(
  annotations: ReviewAnnotation[],
): ReviewAnnotation[] {
  const rank: Record<ReviewAnnotation["status"], number> = {
    open: 0,
    revised: 1,
    verified: 2,
  };
  return [...annotations].sort((a, b) => {
    const diff = rank[a.status] - rank[b.status];
    if (diff !== 0) return diff;
    if (a.time !== b.time) return a.time - b.time;
    return a.createdAt < b.createdAt ? -1 : 1;
  });
}

export function formatSeconds(value: number): string {
  const seconds = Math.max(0, Math.round(Number(value) || 0));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}
