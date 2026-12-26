import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Image } from "@client/src/components/ui/image";
import { LULU_ACTION_ASSETS } from "./lulu-assets";
import {
  LULU_ACTIONS,
  LULU_ACTION_META,
  isLuluActionKey,
  type LuluActionKey,
} from "@/lib/lulu-state";

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
/** 角色位置移动与缩放共用 360ms，自然减速、不回弹 */
const SHARED_TRANSITION = { duration: 0.36, ease: EASE };
/** 角色本体按面板尺寸渲染，收起态用 scale 缩到 56px，始终是同一个实例 */
const BASE_SIZE = 128;
const FLOAT_SIZE = 56;
const FLOAT_TOP = 12;
const FLOAT_LEFT = 12;
/** 面板展开宽度（与 --profile-width 一致），面板未完成展开时用它推算中心 */
const PROFILE_WIDTH = 340;
/** 面板顶部头像中心的回退值（.profile-scroll padding-top 22 + .profile-hero margin-top 48 + 半径 64） */
const PANEL_CENTER_Y = 134;
interface LuluCharacterProps {
  size: number;
  /** 噜噜当前动作（真实项目状态派生），对应九宫格中的一格 */
  actionKey: string;
  /** 收起态入口上只要角色本体，不带光环 */
  decorated?: boolean;
}

function resolveAction(actionKey: string): LuluActionKey {
  return isLuluActionKey(actionKey) ? actionKey : "greet";
}

/** 噜噜角色本体：只负责形象与动作，位置和尺寸由外层共享元素容器控制 */
export function LuluCharacter({ size, actionKey, decorated = true }: LuluCharacterProps) {
  const activeAction = resolveAction(actionKey);
  const meta = LULU_ACTION_META[activeAction];
  return (
    <div
      className={`lulu-hero lulu-action lulu-${activeAction}`}
      style={{ width: size, height: size }}
      data-lulu-action={activeAction}
    >
      {decorated ? <span className="lulu-aura" aria-hidden="true" /> : null}
      <span className="lulu-character" role="img" aria-label={meta.alt}>
        {LULU_ACTIONS.map((key) => (
          <Image
            key={key}
            src={LULU_ACTION_ASSETS[key]}
            width={size}
            height={size}
            alt=""
            aria-hidden="true"
            className={`lulu-frame${key === activeAction ? " is-active" : ""}`}
            loading="eager"
            decoding="async"
            draggable={false}
          />
        ))}
      </span>
    </div>
  );
}

interface LuluTarget {
  x: number;
  y: number;
  scale: number;
}

interface LuluStageProps {
  /** 右侧面板是否展开；展开时角色停在面板顶部，收起时停在聊天区顶部正中央 */
  open: boolean;
  /** 空白聊天首页已有欢迎形象：收起态不再显示悬浮噜噜 */
  blank: boolean;
  actionKey: LuluActionKey;
  onOpen: () => void;
}

/**
 * 噜噜在整个界面上只有这一个角色实例：绝对定位在 .app-shell 内，
 * 靠 translate + scale 在面板顶部与聊天区顶部之间连续移动，类似 iOS 共享元素转场。
 * 因为节点不卸载、也不在 .profile 的裁剪上下文里，飞行全程可见，素材与动作动画不会重来。
 */
export function LuluStage({ open, blank, actionKey, onOpen }: LuluStageProps) {
  const reducedMotion = useReducedMotion();
  const stage = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<LuluTarget | null>(null);
  const hidden = !open && blank;

  const measure = useCallback(() => {
    const viewportWidth = window.innerWidth;
    if (open) {
      // 面板始终贴在视口右侧且宽度固定，直接按视口推算，避免面板展开动画中量到 0 宽
      setTarget({
        x: viewportWidth - PROFILE_WIDTH / 2 - BASE_SIZE / 2,
        y: PANEL_CENTER_Y - BASE_SIZE / 2,
        scale: 1,
      });
      return;
    }
    const workspaceRect = document.querySelector<HTMLElement>(".workspace")?.getBoundingClientRect();
    const left = workspaceRect && workspaceRect.width > 0 ? workspaceRect.left : 0;
    const top = workspaceRect && workspaceRect.height > 0 ? workspaceRect.top : 0;
    setTarget({
      x: left + FLOAT_LEFT + FLOAT_SIZE / 2 - BASE_SIZE / 2,
      y: top + FLOAT_TOP + FLOAT_SIZE / 2 - BASE_SIZE / 2,
      scale: FLOAT_SIZE / BASE_SIZE,
    });
  }, [open]);

  useLayoutEffect(() => {
    measure();
  }, [measure]);

  useEffect(() => {
    const observer = new ResizeObserver(() => measure());
    const shell = document.querySelector<HTMLElement>(".app-shell");
    const workspace = document.querySelector<HTMLElement>(".workspace");
    if (shell) observer.observe(shell);
    if (workspace) observer.observe(workspace);
    return () => observer.disconnect();
  }, [measure]);

  const position: LuluTarget = target ?? { x: 0, y: 0, scale: FLOAT_SIZE / BASE_SIZE };

  return (
    <div
      className="lulu-stage"
      ref={stage}
      data-open={open}
      data-hidden={hidden}
      style={{ position: "fixed", top: 0, left: 0, width: 0, height: 0, zIndex: 45, pointerEvents: "none" }}
    >
      <motion.div
        className="lulu-stage-track"
        initial={false}
        animate={{ x: position.x, y: position.y, scale: position.scale }}
        transition={reducedMotion ? { duration: 0 } : SHARED_TRANSITION}
        style={{ opacity: target ? 1 : 0 }}
      >
        <button
          type="button"
          className="lulu-stage-avatar"
          onClick={onOpen}
          aria-label="打开噜噜面板"
          aria-expanded={open}
          aria-controls="profile-panel"
          tabIndex={open || hidden ? -1 : 0}
        >
          <LuluCharacter size={BASE_SIZE} actionKey={actionKey} decorated={open} />
        </button>
      </motion.div>
    </div>
  );
}

interface LuluPillProps {
  open: boolean;
  blank: boolean;
  onOpen: () => void;
}

/**
 * 收起态名称胶囊：只有头像下方这颗胶囊，角色本体交给 LuluStage。
 * 外层容器 pointer-events: none，不拦截底层聊天消息。
 */
export function LuluPill({ open, blank, onOpen }: LuluPillProps) {
  return (
    <div className="lulu-float">
      <AnimatePresence initial={false}>
        {open || blank ? null : (
          <motion.button
            key="lulu-float-name"
            type="button"
            className="lulu-float-name"
            onClick={onOpen}
            aria-label="打开噜噜面板"
            aria-expanded={open}
            aria-controls="profile-panel"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.14, delay: 0.22, ease: EASE } }}
            exit={{ opacity: 0, transition: { duration: 0.12, ease: EASE } }}
          >
            噜噜
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
