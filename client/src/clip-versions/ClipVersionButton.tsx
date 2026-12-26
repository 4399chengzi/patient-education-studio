import type { ReactNode } from "react";
import { Icon } from "@/icons";
import type { Clip } from "@/types/workshop";
import {
  clipActiveVersion,
  type ClipVersionKind,
} from "@shared/clip-versions";

interface ClipVersionButtonProps {
  clip: Clip;
  kind: ClipVersionKind;
  fallbackCreatedAt?: string;
  onClick: () => void;
  className?: string;
}

export function ClipVersionButton({
  clip,
  kind,
  fallbackCreatedAt,
  onClick,
  className = "",
}: ClipVersionButtonProps): ReactNode {
  const active = clipActiveVersion(clip, kind, { createdAt: fallbackCreatedAt });
  if (!active) return null;
  const label = kind === "image" ? "参考图历史版本" : "视频历史版本";
  return (
    <button
      type="button"
      className={`clip-version-pill ${className}`.trim()}
      aria-label={`查看${clip.title || "分镜"}${label}，当前 v${active.version}`}
      title="查看版本历史、并排对比与提示词差异"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      <Icon name="clock" size={12} />
      <span>v{active.version} · 历史版本</span>
    </button>
  );
}

export default ClipVersionButton;
