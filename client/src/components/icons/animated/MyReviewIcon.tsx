import { motion } from "framer-motion";
import { ICON_CANVAS, ICON_DRAW, ICON_SPRING, shouldPlay, type AnimatedIconProps } from "./types";

/** 我的审核结果：盾牌轻微鼓起，对勾重新描一遍 */
export function MyReviewIcon({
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
        d="M16 5.5l10.5 3.6v6.6c0 5.6-4.3 9.7-10.5 11.8C9.8 25.4 5.5 21.3 5.5 15.7V9.1z"
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        animate={{ scale: play ? 1.05 : 1 }}
        transition={ICON_SPRING}
      />
      <motion.path initial={false}
        d="M11.8 16.2l3.2 3.2 5.8-6.2"
        animate={{ pathLength: play ? [0.25, 1] : 1 }}
        transition={{ ...ICON_DRAW, delay: 0.05 }}
      />
    </svg>
  );
}
