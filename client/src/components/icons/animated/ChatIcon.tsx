import { motion } from "framer-motion";
import { ICON_CANVAS, ICON_EASE_SPRING, shouldPlay, type AnimatedIconProps } from "./types";

/** 0% 正常 → 20% 上提拉长 → 45% 回落压扁 → 70% 轻回弹 → 100% 复位，只播一次 */
const BOUNCE_KEYS = {
  y: [0, -1.5, 0.5, -0.5, 0],
  scaleX: [1, 0.96, 1.06, 1.02, 1],
  scaleY: [1, 1.08, 0.96, 1.02, 1],
  rotate: [0, -5, 3, 0, 0],
};

const BOUNCE_TRANSITION = {
  duration: 0.45,
  ease: ICON_EASE_SPRING,
  times: [0, 0.2, 0.45, 0.7, 1],
};

/**
 * 对话创作：圆润椭圆气泡（宽约 21px、高约 19px），左下角小尾巴与轮廓连续连接，内部留白。
 * 鼠标进入时整体做一次轻盈的弹性跳动，不循环。
 */
export function ChatIcon({
  size = ICON_CANVAS,
  color,
  strokeWidth = 1.75,
  className,
  ...state
}: AnimatedIconProps) {
  const play = shouldPlay(state);
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke={color ?? "currentColor"}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <motion.path initial={false}
        d="M16 6.5C21.8 6.5 26.5 10.53 26.5 15.5C26.5 20.47 21.8 24.5 16 24.5C14.2 24.5 12.5 24.15 11 23.5C10.2 24.4 9.3 25.1 8.3 25.5C8.5 24.4 8.4 23.2 8.3 21.6C6.5 20.3 5.5 18.1 5.5 15.5C5.5 10.53 10.2 6.5 16 6.5Z"
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        animate={play ? "bounce" : "rest"}
        variants={{
          rest: { y: 0, scaleX: 1, scaleY: 1, rotate: 0 },
          bounce: { ...BOUNCE_KEYS, transition: BOUNCE_TRANSITION },
        }}
      />
    </svg>
  );
}
