import type { Transition } from "framer-motion";

/** 导航图标统一属性：父组件只管交互与颜色，形状与动画在各自图标内部 */
export interface AnimatedIconProps {
  /** SVG 动画画布尺寸（px）；可见图形约 21px，其余是留给动画的余量 */
  size?: number;
  /** 描边颜色，缺省跟随 currentColor */
  color?: string;
  /** 实际视觉笔画宽度（px） */
  strokeWidth?: number;
  /** 当前选中：保留选中样式，仍可响应悬停动画 */
  active?: boolean;
  /** 交互区被悬停或键盘聚焦 */
  hovered?: boolean;
  disabled?: boolean;
  /** 关闭后不播放局部动画 */
  animate?: boolean;
  className?: string;
}

/** 画布 32px、图形区约 5.5~26.5（21px），笔画 1.75px */
export const ICON_CANVAS = 32;
export const ICON_STROKE = 1.75;

/** 动画统一规范：柔和 Ease Out 曲线，所有图标共用 */
export const ICON_EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** 动画统一规范：需要轻微回弹时的弹性减速曲线 */
export const ICON_EASE_SPRING: [number, number, number, number] = [0.34, 1.28, 0.64, 1];

/** 位移/缩放/旋转共用的弹性过渡：轻、有一点回弹但不晃 */
export const ICON_SPRING: Transition = {
  type: "spring",
  stiffness: 260,
  damping: 22,
  mass: 0.6,
};

/** 描线类动画的缓动 */
export const ICON_DRAW: Transition = { duration: 0.34, ease: ICON_EASE_OUT };

/** 统一判断当前图标是否该播放局部动画 */
export function shouldPlay({ hovered, disabled, animate = true }: AnimatedIconProps): boolean {
  return Boolean(hovered) && animate && !disabled;
}
