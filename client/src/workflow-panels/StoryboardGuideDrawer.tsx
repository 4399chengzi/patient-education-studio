import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/icons";
import { lockPageScroll, unlockPageScroll } from "@/pages/Home/Modal";
import type { StoryboardPlan } from "@/types/workshop";
import { copyTextToClipboard } from "./clipboard";

export interface StoryboardGuideDrawerProps {
  open: boolean;
  plan: StoryboardPlan | null;
  onClose: () => void;
}

type CopyState = "idle" | "copied" | "failed";

const GUIDE_SECTIONS: Array<{
  key: "visual" | "character" | "continuity";
  title: string;
  field: "visualStyle" | "characterPrompt" | "continuityGuide";
}> = [
  { key: "visual", title: "全局视觉总则", field: "visualStyle" },
  { key: "character", title: "人物设定", field: "characterPrompt" },
  { key: "continuity", title: "连续性设定", field: "continuityGuide" },
];

export function StoryboardGuideDrawer({ open, plan, onClose }: StoryboardGuideDrawerProps) {
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const drawerRef = useRef<HTMLElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    setCopyState("idle");
    if (copyTimerRef.current) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [open]);

  useEffect(() => () => {
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
  }, []);

  useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lockPageScroll();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    document.addEventListener("keydown", onKeyDown, true);
    const timer = window.setTimeout(() => drawerRef.current?.focus({ preventScroll: true }), 30);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown, true);
      unlockPageScroll();
      previousFocusRef.current?.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  const sections = GUIDE_SECTIONS.map((section) => ({
    ...section,
    content: (plan?.[section.field] || "").trim(),
  }));
  const fullText = sections
    .map((section) => `【${section.title}】\n${section.content || "暂无"}`)
    .join("\n\n");
  const hasContent = sections.some((section) => Boolean(section.content));

  const handleCopy = async (): Promise<void> => {
    const copied = await copyTextToClipboard(fullText);
    setCopyState(copied ? "copied" : "failed");
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopyState("idle"), 1900);
  };

  return createPortal(
    <div className="strategy-drawer-layer">
      <div
        className="strategy-drawer-scrim"
        aria-hidden="true"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      />
      <aside
        ref={drawerRef}
        className="strategy-drawer storyboard-guide-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="storyboard-guide-title"
        tabIndex={-1}
      >
        <header className="strategy-drawer-head">
          <div className="strategy-drawer-head-copy">
            <span className="strategy-drawer-eyebrow">VISUAL GUIDE · 全片设定</span>
            <h2 id="storyboard-guide-title">全片视觉总则与人物连续性设定</h2>
            {plan?.title ? <p>{plan.title}</p> : null}
          </div>
          <button
            type="button"
            className="strategy-drawer-close"
            aria-label="关闭全片视觉总则与人物连续性设定"
            title="关闭"
            onClick={onClose}
          >
            <Icon name="close" size={18} />
          </button>
        </header>
        <div className="strategy-drawer-body storyboard-guide-body">
          <div className="storyboard-guide-top">
            <span>全片统一视觉与角色连续性约束</span>
            <button
              type="button"
              className={`storyboard-guide-copy ${copyState === "copied" ? "is-copied" : ""}`}
              onClick={() => { void handleCopy(); }}
              disabled={!hasContent}
              aria-live="polite"
            >
              <Icon name={copyState === "copied" ? "checkMark" : "copy"} size={14} />
              {copyState === "copied" ? "已复制全部设定" : copyState === "failed" ? "复制失败，请手动选择" : "复制全部设定"}
            </button>
          </div>
          {sections.map((section) => (
            <section className="storyboard-guide-section" key={section.key}>
              <h3>{section.title}</h3>
              {section.content ? (
                <p>{section.content}</p>
              ) : (
                <p className="storyboard-guide-empty">暂无{section.title}内容。</p>
              )}
            </section>
          ))}
        </div>
      </aside>
    </div>,
    document.body,
  );
}

export default StoryboardGuideDrawer;
