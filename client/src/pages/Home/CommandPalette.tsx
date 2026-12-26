import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { SearchIcon } from "@/components/icons/animated";
import { lockPageScroll, unlockPageScroll } from "./Modal";

export interface CommandPaletteItem {
  id: string;
  title: string;
  summary: string;
  updatedAt?: string;
}

interface CommandPaletteProps {
  open: boolean;
  items: CommandPaletteItem[];
  onClose: () => void;
  onSelect: (item: CommandPaletteItem) => void;
}

interface CommandSearchTriggerProps {
  open: boolean;
  onClick: () => void;
}

function MagnifierIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.8-3.8" />
    </svg>
  );
}

function ChatBubbleIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20.5 11.5a8 8 0 0 1-8 8H4.5l1.6-3.3a8 8 0 1 1 14.4-4.7Z" />
    </svg>
  );
}

function formatPaletteTime(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const diff = Math.max(0, Date.now() - date.getTime());
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return "刚刚";
  if (diff < hour) return `${Math.floor(diff / minute)}分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)}小时前`;
  if (diff < 7 * day) return `${Math.floor(diff / day)}天前`;
  const now = new Date();
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

export function CommandSearchTrigger({ open, onClick }: CommandSearchTriggerProps) {
  const [hovered, setHovered] = useState(false);
  const [tipPosition, setTipPosition] = useState<{ left: number; top: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const play = hovered;
  const shortcut = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(`${navigator.platform} ${navigator.userAgent}`)
    ? "⌘K"
    : "Ctrl K";

  useEffect(() => {
    if (!hovered) return undefined;
    const place = (): void => {
      const node = buttonRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      setTipPosition({ left: rect.right + 10, top: rect.top + rect.height / 2 });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [hovered]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`rail-btn nav-icon command-search-trigger${open ? " active is-active" : ""}`}
        aria-label="搜索对话"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-keyshortcuts="Meta+K Control+K"
        onClick={onClick}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible")) setHovered(true);
        }}
        onBlur={() => setHovered(false)}
      >
        <span className="nav-icon-bg" aria-hidden="true" />
        <SearchIcon hovered={play} className="nav-icon-svg command-search-icon" />
      </button>
      {hovered && tipPosition && typeof document !== "undefined" && createPortal(
        <span
          className="rail-tip rail-tip-floating command-search-tip"
          role="tooltip"
          style={{ left: tipPosition.left, top: tipPosition.top }}
        >
          搜索
          <kbd>{shortcut}</kbd>
        </span>,
        document.body,
      )}
    </>
  );
}

export function CommandPalette({ open, items, onClose, onSelect }: CommandPaletteProps) {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const listboxId = `${labelId}-list`;

  useEffect(() => {
    if (open) {
      setMounted(true);
      setClosing(false);
      return undefined;
    }
    if (!mounted) return undefined;
    setClosing(true);
    const timer = window.setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
  }, [open]);

  useEffect(() => {
    if (!mounted) return undefined;
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lockPageScroll();
    if (!dialog.open) {
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute("open", "");
      }
    }
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
      if (dialog.open) dialog.close();
      unlockPageScroll();
      if (opener?.isConnected && !document.querySelector("dialog[open]")) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [mounted]);

  const normalizedQuery = query.trim().toLowerCase();
  const displayedItems = useMemo(() => {
    if (!normalizedQuery) return items.slice(0, 6);
    return items.filter((item) =>
      `${item.title} ${item.summary}`.toLowerCase().includes(normalizedQuery),
    );
  }, [items, normalizedQuery]);

  useEffect(() => {
    setActiveIndex(0);
  }, [normalizedQuery]);

  const safeActiveIndex = displayedItems.length
    ? Math.min(activeIndex, displayedItems.length - 1)
    : -1;

  useEffect(() => {
    if (!mounted || safeActiveIndex < 0) return;
    const node = listRef.current?.querySelector<HTMLElement>(
      `[data-command-index="${safeActiveIndex}"]`,
    );
    node?.scrollIntoView({ block: "nearest" });
  }, [mounted, safeActiveIndex, displayedItems.length]);

  const chooseItem = (item: CommandPaletteItem): void => {
    onSelect(item);
    onClose();
  };

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!displayedItems.length) return;
      setActiveIndex((current) => {
        const base = Math.min(current, displayedItems.length - 1);
        return (base + 1) % displayedItems.length;
      });
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!displayedItems.length) return;
      setActiveIndex((current) => {
        const base = Math.min(current, displayedItems.length - 1);
        return (base - 1 + displayedItems.length) % displayedItems.length;
      });
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const item = displayedItems[safeActiveIndex];
      if (item) chooseItem(item);
    }
  };

  if (!mounted || typeof document === "undefined") return null;

  return createPortal(
    <dialog
      ref={dialogRef}
      className="command-palette-dialog"
      data-closing={closing ? "true" : "false"}
      role="dialog"
      aria-modal="true"
      aria-label="搜索对话"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const outside =
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom;
        if (outside) onClose();
      }}
    >
      <div className="command-palette-search">
        <span className="command-palette-search-icon">
          <MagnifierIcon size={18} />
        </span>
        <input
          ref={inputRef}
          className="command-palette-input"
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleInputKeyDown}
          placeholder="搜索"
          aria-label="搜索对话"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-expanded="true"
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={
            safeActiveIndex >= 0 ? `${listboxId}-option-${safeActiveIndex}` : undefined
          }
        />
      </div>
      <div className="command-palette-heading" id={labelId}>
        最近访问
      </div>
      {displayedItems.length ? (
        <div
          ref={listRef}
          className="command-palette-list"
          id={listboxId}
          role="listbox"
          aria-labelledby={labelId}
        >
          {displayedItems.map((item, index) => {
            const active = index === safeActiveIndex;
            const timeLabel = formatPaletteTime(item.updatedAt);
            return (
              <button
                key={item.id}
                id={`${listboxId}-option-${index}`}
                type="button"
                role="option"
                aria-selected={active}
                data-command-index={index}
                data-active={active ? "true" : "false"}
                className="command-palette-item"
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => chooseItem(item)}
              >
                <span className="command-palette-badge">
                  <ChatBubbleIcon />
                </span>
                <span className="command-palette-copy">
                  <span className="command-palette-title">{item.title}</span>
                  <span className="command-palette-meta">
                    <span className="command-palette-summary">{item.summary}</span>
                    {timeLabel ? (
                      <span className="command-palette-time">· {timeLabel}</span>
                    ) : null}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="command-palette-empty" role="status">
          未找到相关对话
        </div>
      )}
    </dialog>,
    document.body,
  );
}
