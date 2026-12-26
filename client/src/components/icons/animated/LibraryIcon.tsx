import { motion } from "framer-motion";
import { ICON_CANVAS, ICON_EASE_OUT, shouldPlay, type AnimatedIconProps } from "./types";

/** 菱形：0~200ms 转 45° 并向左上移 1px，200~500ms 回到原始角度与位置 */
const DIAMOND = { duration: 0.5, ease: ICON_EASE_OUT, times: [0, 0.4, 1] };
/** 三角形：延迟 50ms，转 120° 并向右上移 1px；正三角形三重对称，停在 120° 即视觉上的原始方向 */
const TRIANGLE = { duration: 0.57, delay: 0.05, ease: ICON_EASE_OUT, times: [0, 0.351, 1] };
/** 圆形：延迟 100ms，缩小到 0.80 → 回弹 1.12 → 恢复 1 */
const CIRCLE = { duration: 0.42, delay: 0.1, ease: ICON_EASE_OUT, times: [0, 0.238, 0.476, 1] };
/** 正方形：延迟 150ms，转 90° 并向右下移 1px；正方形四重对称，停在 90° 即视觉上的原始方向 */
const SQUARE = { duration: 0.5, delay: 0.15, ease: ICON_EASE_OUT, times: [0, 0.4, 1] };

/**
 * 资源库：四个独立图形 2×2 排列——左上圆角菱形、右上圆角正三角形、左下圆形、右下圆角正方形，
 * 均为空心线稿，每个约 8.25px、间距 3.75px，整体视觉约 22px。
 * 四个图形各自分组、各自的旋转/缩放中心与时间轴，鼠标进入时错峰变化，总时长 650ms，结束后回到原始 2×2 排列。
 * 三角形绕重心旋转（`originY` 64.29% = 重心在 path 几何包围盒内的位置；正三角形只有绕重心转 120° 才与原图重合）。
 */
export function LibraryIcon({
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
        id="diamond"
        animate={play ? "move" : "rest"}
        variants={{
          rest: { rotate: 0, x: 0, y: 0 },
          move: {
            rotate: [0, 45, 0],
            x: [0, -1, 0],
            y: [0, -1, 0],
            transition: DIAMOND,
          },
        }}
      >
        <path d="M9.29 6.17A1 1 0 0 1 10.71 6.17L13.83 9.29A1 1 0 0 1 13.83 10.71L10.71 13.83A1 1 0 0 1 9.29 13.83L6.17 10.71A1 1 0 0 1 6.17 9.29Z" />
      </motion.g>
      <motion.g initial={false}
        id="triangle"
        style={{ originX: "50%", originY: "64.29%" }}
        animate={play ? "move" : "rest"}
        variants={{
          rest: { rotate: 120, x: 0, y: 0 },
          move: {
            rotate: [120, 240, 240],
            x: [0, 1, 0],
            y: [0, -1, 0],
            transition: TRIANGLE,
          },
        }}
      >
        <path d="M21.55 7.1A0.52 0.52 0 0 1 22.45 7.1L26.06 13.35A0.52 0.52 0 0 1 25.61 14.13L18.4 14.13A0.52 0.52 0 0 1 17.95 13.35Z" />
      </motion.g>
      <motion.g initial={false}
        id="circle"
        animate={play ? "move" : "rest"}
        variants={{
          rest: { scale: 1 },
          move: { scale: [1, 0.8, 1.12, 1], transition: CIRCLE },
        }}
      >
        <circle cx={10} cy={22} r={4.125} />
      </motion.g>
      <motion.g initial={false}
        id="square"
        animate={play ? "move" : "rest"}
        variants={{
          rest: { rotate: 90, x: 0, y: 0 },
          move: {
            rotate: [90, 180, 180],
            x: [0, 1, 0],
            y: [0, 1, 0],
            transition: SQUARE,
          },
        }}
      >
        <rect x={17.875} y={17.875} width={8.25} height={8.25} rx={1.6} />
      </motion.g>
    </svg>
  );
}
