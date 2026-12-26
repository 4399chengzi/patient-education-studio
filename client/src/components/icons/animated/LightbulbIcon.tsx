import { motion } from "framer-motion";
import { ICON_CANVAS, ICON_EASE_OUT, shouldPlay, type AnimatedIconProps } from "./types";

/** 0→150ms 左倾 -8° → 150→300ms 右摆 6° 并上移 1px → 300→450ms 回正放大 1.06、射线出现 → 450→600ms 射线缩短消失、复位 */
const SPARK = {
  duration: 0.6,
  ease: ICON_EASE_OUT,
  times: [0, 0.25, 0.5, 0.75, 1],
};

/** 射线默认不显示；300~450ms 从灯泡向外画出，450~600ms 缩短并淡出 */
const RAY_REST = { pathLength: 0, opacity: 0 };
const RAY_SPARK = {
  pathLength: [0, 0, 0, 1, 0],
  opacity: [0, 0, 0, 1, 0],
  transition: SPARK,
};

/**
 * 创作灵感：圆润球形灯泡 + 向下收窄连接灯座（两段横线 + 弧形底部），宽约 15px、高约 21px。
 * 内部留白、无灯丝、无填充；顶部与左右短射线默认隐藏，鼠标进入时才出现，颜色跟随 currentColor。
 */
export function LightbulbIcon({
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
        style={{ originX: "50%", originY: "100%" }}
        animate={play ? "spark" : "rest"}
        variants={{
          rest: { rotate: 0, y: 0, scale: 1 },
          spark: {
            rotate: [0, -8, 6, 0, 0],
            y: [0, 0, -1, 0, 0],
            scale: [1, 1, 1, 1.06, 1],
            transition: SPARK,
          },
        }}
      >
        <motion.path initial={false}
          id="bulbBody"
          d="M12.5 21C11.3 19.8 8.5 17.35 8.5 12.75A7.5 7.5 0 0 1 23.5 12.75C23.5 17.35 20.7 19.8 19.5 21"
        />
        <motion.path initial={false}
          id="bulbBase"
          d="M12.5 21H19.5M13.5 23.5H18.5M14.2 25.6Q16 27 17.8 25.6"
        />
        <motion.path initial={false}
          id="lightRayTop"
          d="M16 3.4V1.8"
          animate={play ? "ray" : "rest"}
          variants={{ rest: RAY_REST, ray: RAY_SPARK }}
        />
        <motion.path initial={false}
          id="lightRayLeft"
          d="M6.3 12.75H4.7"
          animate={play ? "ray" : "rest"}
          variants={{ rest: RAY_REST, ray: RAY_SPARK }}
        />
        <motion.path initial={false}
          id="lightRayRight"
          d="M25.7 12.75H27.3"
          animate={play ? "ray" : "rest"}
          variants={{ rest: RAY_REST, ray: RAY_SPARK }}
        />
      </motion.g>
    </svg>
  );
}
