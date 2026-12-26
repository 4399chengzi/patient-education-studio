import { motion } from "framer-motion";
import { ICON_CANVAS, ICON_EASE_OUT, shouldPlay, type AnimatedIconProps } from "./types";

/** 拿起放大镜快速查看一下：左上移 + 镜片放大 + 旋转 -10° → 右移 + 旋转 6° → 整体收至 0.98 → 复位 */
const LOOK_KEYS = {
  x: [0, -1, 0.6, 0, 0],
  y: [0, -1, 0, 0, 0],
  rotate: [0, -10, 6, 0, 0],
  scale: [1, 1, 1, 0.98, 1],
};

const LENS_KEYS = { scale: [1, 1.08, 1, 1, 1] };

const LOOK_TRANSITION = {
  duration: 0.5,
  ease: ICON_EASE_OUT,
  times: [0, 0.25, 0.55, 0.8, 1],
};

/**
 * 搜索：圆形镜片（直径 16px）+ 右下 45° 斜向手柄（长约 7.9px，端点圆形），整体视觉约 21px。
 * 镜片与手柄拆成独立分组，手柄根部压在镜片边缘内侧，镜片放大时连接点不会分离；
 * 位移、旋转与整体缩放都加在父级分组上，两者始终同步。
 */
export function SearchIcon({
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
        style={{ transformBox: "view-box" }}
        animate={play ? "look" : "rest"}
        variants={{
          rest: { x: 0, y: 0, rotate: 0, scale: 1 },
          look: { ...LOOK_KEYS, transition: LOOK_TRANSITION },
        }}
      >
        <motion.g initial={false}
          animate={play ? "look" : "rest"}
          variants={{
            rest: { scale: 1 },
            look: { ...LENS_KEYS, transition: LOOK_TRANSITION },
          }}
        >
          <circle cx={14.5} cy={14.5} r={8} />
        </motion.g>
        <path d="M19.9 19.9L25.5 25.5" />
      </motion.g>
    </svg>
  );
}
