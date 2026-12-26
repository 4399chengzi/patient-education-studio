import { motion } from "framer-motion";
import { ICON_CANVAS, ICON_EASE_OUT, shouldPlay, type AnimatedIconProps } from "./types";

/** 0→120ms 外框左倾 -10°、对勾收起 → 120→250ms 回弹到 5° → 250→450ms 外框回正、对勾从左侧起点重绘 → 450→550ms 整体放大 1.04 后恢复 */
const T_TILT = 120 / 550;
const T_REBOUND = 250 / 550;
const T_DRAW = 450 / 550;
/** 450~550ms 内的放大峰值，550ms 回到 1，结束后与默认图标完全一致 */
const T_PEAK = 500 / 550;
const TRANSITION = {
  duration: 0.55,
  ease: ICON_EASE_OUT,
  times: [0, T_TILT, T_REBOUND, T_DRAW, T_PEAK, 1],
};

/**
 * 成片审核：19×19px 圆角方框（圆角 4px）+ 框内自然倾斜的对勾（左短右长、圆形端点、四周留白）。
 * 对勾路径从左侧起点出发先画短线再画长线，重绘时按 pathLength 0 → 1 推进。
 */
export function ReviewIcon({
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
      <motion.g initial={false}
        animate={play ? "pop" : "rest"}
        variants={{
          rest: { scale: 1 },
          pop: { scale: [1, 1, 1, 1, 1.04, 1], transition: TRANSITION },
        }}
      >
        <motion.rect initial={false}
          id="outerBox"
          x={6.5}
          y={6.5}
          width={19}
          height={19}
          rx={4}
          animate={play ? "tilt" : "rest"}
          variants={{
            rest: { rotate: 0 },
            tilt: { rotate: [0, -10, 5, 0, 0, 0], transition: TRANSITION },
          }}
        />
        <motion.path initial={false}
          id="checkMark"
          d="M11.2 16.5L14.2 19.5L20.8 12.5"
          animate={play ? "draw" : "rest"}
          variants={{
            rest: { pathLength: 1, opacity: 1 },
            draw: {
              pathLength: [1, 0, 0, 1, 1, 1],
              opacity: [1, 0, 0, 1, 1, 1],
              transition: TRANSITION,
            },
          }}
        />
      </motion.g>
    </svg>
  );
}
