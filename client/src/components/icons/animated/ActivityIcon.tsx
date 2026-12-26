import { motion } from "framer-motion";
import { ICON_CANVAS, ICON_EASE_OUT, shouldPlay, type AnimatedIconProps } from "./types";

/** 0→150ms 纸张错开 → 150→350ms 前纸回正并重画横线 → 350→550ms 复位，总时长 550ms */
const T_SHIFT = 150 / 550;
const T_LINES = 350 / 550;
/** 第二条横线比第一条晚 60ms 开始重画（150ms + 60ms） */
const T_SECOND = 210 / 550;
const FLIP_TIMES = [0, T_SHIFT, T_LINES, 1];
const SECOND_TIMES = [0, T_SHIFT, T_SECOND, 1];
const FLIP = { duration: 0.55, ease: ICON_EASE_OUT };

/**
 * 我的审核结果：前后两张圆角纸张。前纸 16×20px、圆角 2.75px，后纸向左露出 4px、底部对齐；
 * 前纸上半部分两条左对齐横线（第一条长、第二条短）。
 * 后纸绕与前纸相接的顶部端点旋转，前纸绕自身中心旋转，错开时连接处不脱开。
 */
export function ActivityIcon({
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
        id="backPaper"
        d="M10 7H8.75A2.75 2.75 0 0 0 6 9.75V23.25A2.75 2.75 0 0 0 8.75 26H10"
        style={{ originX: "100%", originY: "0%" }}
        animate={play ? "flip" : "rest"}
        variants={{
          rest: { x: 0, rotate: 0 },
          flip: {
            x: [0, -1.5, -1.5, 0],
            rotate: [0, -5, -5, 0],
            transition: { ...FLIP, times: FLIP_TIMES },
          },
        }}
      />
      <motion.g initial={false}
        animate={play ? "flip" : "rest"}
        variants={{
          rest: { y: 0, rotate: 0 },
          flip: {
            y: [0, -1.5, -1.5, 0],
            rotate: [0, 4, 0, 0],
            transition: { ...FLIP, times: FLIP_TIMES },
          },
        }}
      >
        <motion.path initial={false}
          id="frontPaper"
          d="M12.75 6H23.25A2.75 2.75 0 0 1 26 8.75V23.25A2.75 2.75 0 0 1 23.25 26H12.75A2.75 2.75 0 0 1 10 23.25V8.75A2.75 2.75 0 0 1 12.75 6Z"
        />
        <motion.path initial={false}
          id="firstLine"
          d="M13.25 11.25H22.25"
          animate={play ? "draw" : "rest"}
          variants={{
            rest: { pathLength: 1 },
            draw: {
              pathLength: [1, 0, 1, 1],
              transition: { ...FLIP, times: FLIP_TIMES },
            },
          }}
        />
        <motion.path initial={false}
          id="secondLine"
          d="M13.25 15.25H18.75"
          animate={play ? "draw" : "rest"}
          variants={{
            rest: { pathLength: 1 },
            draw: {
              pathLength: [1, 0, 0, 1],
              transition: { ...FLIP, times: SECOND_TIMES },
            },
          }}
        />
      </motion.g>
    </svg>
  );
}
