import { motion } from "framer-motion";
import { ICON_CANVAS, ICON_EASE_OUT, shouldPlay, type AnimatedIconProps } from "./types";

/** 0~150ms 屏幕上移 1px、代码符号向外收起 → 150~350ms 符号从左右两侧向中间重新画出 → 350~500ms 屏幕回位 */
const MONITOR = {
  duration: 0.5,
  ease: ICON_EASE_OUT,
  times: [0, 0.3, 0.7, 1],
};

/** 符号在 150ms 时已隐藏，此时把它挪到外侧 2.5px，再向中间滑回并画出 */

/**
 * 开发管理：极简圆角显示器（21×15px、圆角 2.5px）+ 中间支架 + 底部横线，屏幕内一对尖括号代码符号。
 * 屏幕上移 1px 时支架与底横线保持稳定（支架顶端停在屏幕底边下方 0.7px，上移后不会伸进屏幕内部）。
 */
export function MonitorIcon({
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
        animate={play ? "move" : "rest"}
        variants={{
          rest: { y: 0 },
          move: { y: [0, -1, -1, 0], transition: MONITOR },
        }}
      >
        <path
          id="monitorScreen"
          d="M8 5.5h16a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1-2.5 2.5H8a2.5 2.5 0 0 1-2.5-2.5V8A2.5 2.5 0 0 1 8 5.5z"
        />
        <motion.path initial={false}
          id="codeLeft"
          d="M13.4 10.2L10.8 13L13.4 15.8"
          animate={play ? "move" : "rest"}
          variants={{
            rest: { opacity: 1, pathLength: 1, x: 0 },
            move: {
              opacity: [1, 0, 1, 1],
              pathLength: [1, 0, 1, 1],
              x: [0, -2.5, 0, 0],
              transition: MONITOR,
            },
          }}
        />
        <motion.path initial={false}
          id="codeRight"
          d="M18.6 10.2L21.2 13L18.6 15.8"
          animate={play ? "move" : "rest"}
          variants={{
            rest: { opacity: 1, pathLength: 1, x: 0 },
            move: {
              opacity: [1, 0, 1, 1],
              pathLength: [1, 0, 1, 1],
              x: [0, 2.5, 0, 0],
              transition: MONITOR,
            },
          }}
        />
      </motion.g>
      <path id="stand" d="M16 21.2V26.5" />
      <path id="base" d="M11.4 26.5h9.2" />
    </svg>
  );
}
