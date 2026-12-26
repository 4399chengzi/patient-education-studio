import { motion } from "framer-motion";
import { ICON_CANVAS, ICON_EASE_OUT, shouldPlay, type AnimatedIconProps } from "./types";

/** 三条调节线错峰：滑块先沿水平方向移动 2px，再回到原始位置；最晚 70ms + 420ms = 490ms */
const LINE_1 = { duration: 0.42, ease: ICON_EASE_OUT, times: [0, 0.45, 1] };
const LINE_2 = { duration: 0.42, delay: 0.035, ease: ICON_EASE_OUT, times: [0, 0.45, 1] };
const LINE_3 = { duration: 0.42, delay: 0.07, ease: ICON_EASE_OUT, times: [0, 0.45, 1] };

const KNOB_R = 2.25;

/**
 * 线段在滑块处断开：左段从线左端画到滑块左缘、右段从线右端画到滑块右缘。
 * 每段路径固定覆盖滑块整个滑动区间，用 pathLength 控制可见长度，端点自然跟着滑块走
 * （不改写 d、不需要背景色填充，线也不会从圆里透出）。
 */
function segmentVariants(rest: number, moved: number, transition: typeof LINE_1): {
  rest: { pathLength: number };
  move: { pathLength: number[]; transition: typeof LINE_1 };
} {
  return { rest: { pathLength: rest }, move: { pathLength: [rest, moved, rest], transition } };
}

function knobVariants(shift: number, transition: typeof LINE_1): {
  rest: { x: number };
  move: { x: number[]; transition: typeof LINE_1 };
} {
  return { rest: { x: 0 }, move: { x: [0, shift, 0], transition } };
}

/**
 * 设置：三条长度不同的水平调节线（19 / 14.5 / 15.5px），每条带一个独立的空心圆形滑块。
 * 动画时三个滑块错峰沿水平方向移动 2px（第一、三条向右，第二条向左）后回到原始位置。
 */
export function SettingsIcon({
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
      <g id="adjustLine1">
        <motion.path initial={false}
          d="M6.5 8.5H17.25"
          animate={play ? "move" : "rest"}
          variants={segmentVariants(0.814, 1, LINE_1)}
        />
        <motion.path initial={false}
          d="M25.5 8.5H19.75"
          animate={play ? "move" : "rest"}
          variants={segmentVariants(1, 0.652, LINE_1)}
        />
        <motion.circle initial={false}
          cx={17.5}
          cy={8.5}
          r={KNOB_R}
          animate={play ? "move" : "rest"}
          variants={knobVariants(2, LINE_1)}
        />
      </g>
      <g id="adjustLine2">
        <motion.path initial={false}
          d="M6.5 16H8.75"
          animate={play ? "move" : "rest"}
          variants={segmentVariants(1, 0.111, LINE_2)}
        />
        <motion.path initial={false}
          d="M21 16H11.25"
          animate={play ? "move" : "rest"}
          variants={segmentVariants(0.795, 1, LINE_2)}
        />
        <motion.circle initial={false}
          cx={11}
          cy={16}
          r={KNOB_R}
          animate={play ? "move" : "rest"}
          variants={knobVariants(-2, LINE_2)}
        />
      </g>
      <g id="adjustLine3">
        <motion.path initial={false}
          d="M10 23.5H18.75"
          animate={play ? "move" : "rest"}
          variants={segmentVariants(0.771, 1, LINE_3)}
        />
        <motion.path initial={false}
          d="M25.5 23.5H21.25"
          animate={play ? "move" : "rest"}
          variants={segmentVariants(1, 0.529, LINE_3)}
        />
        <motion.circle initial={false}
          cx={19}
          cy={23.5}
          r={KNOB_R}
          animate={play ? "move" : "rest"}
          variants={knobVariants(2, LINE_3)}
        />
      </g>
    </svg>
  );
}
