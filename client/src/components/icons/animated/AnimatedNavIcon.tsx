import { useEffect, useRef, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { ActivityIcon } from "./ActivityIcon";
import { ChatIcon } from "./ChatIcon";
import { LibraryIcon } from "./LibraryIcon";
import { MonitorIcon } from "./MonitorIcon";
import { ReviewIcon } from "./ReviewIcon";
import { SettingsIcon } from "./SettingsIcon";
import type { AnimatedIconProps } from "./types";

export type NavIconName = "chat" | "library" | "my-reviews" | "review" | "admin" | "settings";

const ICONS: Record<NavIconName, ComponentType<AnimatedIconProps>> = {
  chat: ChatIcon,
  library: LibraryIcon,
  "my-reviews": ActivityIcon,
  review: ReviewIcon,
  admin: MonitorIcon,
  settings: SettingsIcon,
};

interface NavIconGlyphProps {
  icon: NavIconName;
  active?: boolean;
  /** SVG 画布尺寸（px），可见图形约为画布的 2/3 */
  size?: number;
  className?: string;
}

/** 只渲染图标字形（不带 44×44 圆形交互区与 Tooltip），供移动端导航行复用桌面同一套图标 */
export function NavIconGlyph({ icon, active = false, size = 28, className }: NavIconGlyphProps) {
  const IconComponent = ICONS[icon];
  return (
    <IconComponent
      active={active}
      size={size}
      className={["nav-icon-svg", className ?? ""].filter(Boolean).join(" ")}
    />
  );
}

interface AnimatedNavIconProps {
  icon: NavIconName;
  /** 同时用于 aria-label 与悬浮提示 */
  label: string;
  /** 悬浮提示里的快捷键文案 */
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  /** 关闭后悬停不再播放图标动画 */
  animate?: boolean;
  onClick?: () => void;
  className?: string;
}

/**
 * 一级导航入口：44×44 圆形交互区 + Tooltip + 键盘焦点。
 * 鼠标进入/离开与键盘 focus-visible 统一由整个交互区触发，图标内部不再各自监听事件；
 * 鼠标点击带来的普通 focus 不触发图标动画（只有 `:focus-visible` 才播）。
 * 选中态保持圆形背景，悬停/键盘聚焦时仍播放图标动画；
 * 图标动画是轻量微交互动效，不因系统「减少动画」偏好关闭。
 */
export function AnimatedNavIcon({
  icon,
  label,
  shortcut,
  active = false,
  disabled = false,
  animate = true,
  onClick,
  className,
}: AnimatedNavIconProps) {
  const [hovered, setHovered] = useState(false);
  const [tipPosition, setTipPosition] = useState<{ left: number; top: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const IconComponent = ICONS[icon];
  const play = hovered && !disabled && animate;

  useEffect(() => {
    if (!hovered) return undefined;
    const place = () => {
      const node = buttonRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      setTipPosition({ left: rect.right + 10, top: rect.top + rect.height / 2 });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [hovered]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={["rail-btn", "nav-icon", active ? "active" : "", className ?? ""]
          .filter(Boolean)
          .join(" ")}
        onClick={onClick}
        aria-label={label}
        aria-current={active ? "page" : undefined}
        disabled={disabled}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible")) setHovered(true);
        }}
        onBlur={() => setHovered(false)}
      >
        <span className="nav-icon-bg" aria-hidden="true" />
        <IconComponent
          hovered={play}
          active={active}
          disabled={disabled}
          animate={animate}
          className="nav-icon-svg"
        />
        {!hovered && (
          <span className="rail-tip" role="tooltip">
            {label}
            {shortcut ? <kbd>{shortcut}</kbd> : null}
          </span>
        )}
      </button>
      {hovered && tipPosition && typeof document !== "undefined" && createPortal(
        <span
          className="rail-tip rail-tip-floating"
          role="tooltip"
          style={{ left: tipPosition.left, top: tipPosition.top }}
        >
          {label}
          {shortcut ? <kbd>{shortcut}</kbd> : null}
        </span>,
        document.body,
      )}
    </>
  );
}
