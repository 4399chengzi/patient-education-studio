import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";

export interface MoreActionItem {
  key: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  title?: string;
  onSelect: () => void;
}

export interface MoreActionsMenuProps {
  items: MoreActionItem[];
  label?: string;
  className?: string;
}

export function MoreActionsMenu({
  items,
  label = "更多操作",
  className = "",
}: MoreActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: PointerEvent): void => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const visible: MoreActionItem[] = items.filter((item: MoreActionItem) => item);
  if (!visible.length) return null;

  return (
    <span
      ref={ref}
      className={`more-actions${className ? ` ${className}` : ""}`}
      data-open={open ? "true" : undefined}
    >
      <span className="more-actions-inline">
        {visible.map((item: MoreActionItem) => (
          <button
            key={item.key}
            type="button"
            className="more-actions-inline-btn"
            aria-label={item.label}
            title={item.title || item.label}
            disabled={item.disabled}
            onClick={item.onSelect}
          >
            {item.icon}
            <span className="more-actions-inline-label">{item.label}</span>
          </button>
        ))}
      </span>
      <button
        type="button"
        className="more-actions-trigger"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value: boolean) => !value)}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </button>
      {open ? (
        <span role="menu" className="more-actions-menu" aria-label={label}>
          {visible.map((item: MoreActionItem) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              className="more-actions-menu-item"
              disabled={item.disabled}
              title={item.title}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
            >
              {item.icon ? <span className="more-actions-menu-icon">{item.icon}</span> : null}
              {item.label}
            </button>
          ))}
        </span>
      ) : null}
    </span>
  );
}

export default MoreActionsMenu;