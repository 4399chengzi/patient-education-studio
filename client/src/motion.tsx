export type SkeletonLayout = "cards" | "media" | "document";

export interface ContentSkeletonProps {
  layout?: SkeletonLayout;
  count?: number;
}

export function ContentSkeleton({ layout = "cards", count = 3 }: ContentSkeletonProps) {
  return (
    <div
      className={`content-skeleton skeleton-${layout}`}
      role="status"
      aria-label="正在加载内容"
      aria-busy="true"
    >
      <span className="sr-only">正在加载内容</span>
      <div className="skeleton-layout" aria-hidden="true">
        {Array.from({ length: count }, (_, index) => (
          <div className="skeleton-card" key={index}>
            {layout === "media" && <div className="skeleton-block skeleton-media" />}
            <div className="skeleton-block skeleton-title" />
            <div className="skeleton-block skeleton-line" />
            <div className="skeleton-block skeleton-line" />
            <div className="skeleton-block skeleton-short" />
            {layout !== "media" && <div className="skeleton-block skeleton-paragraph" />}
          </div>
        ))}
      </div>
    </div>
  );
}

export interface RealProgressProps {
  value?: number;
  label?: string;
}

export function RealProgress({ value, label = "资料处理进度" }: RealProgressProps) {
  const known = typeof value === "number" && Number.isFinite(value);
  const progress = known ? Math.min(100, Math.max(0, value)) : 0;
  return (
    <div
      className="real-progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={known ? progress : undefined}
      aria-valuetext={known ? `${progress}%` : "等待实际进度"}
    >
      <i style={{ transform: `translateX(${progress - 100}%)` }} />
    </div>
  );
}
