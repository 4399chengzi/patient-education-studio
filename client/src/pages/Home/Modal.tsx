import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/icons";
import { dirtyErrorMessage } from "@/dirty-form";

export interface ModalCloseApi {
  requestClose: () => void;
}

export interface ModalProps {
  title?: string;
  subtitle?: string;
  ariaLabel?: string;
  onClose: () => void;
  children: ReactNode | ((api: ModalCloseApi) => ReactNode);
  wide?: boolean;
  className?: string;
  variant?: "default" | "confirm";
  hideHeader?: boolean;
  busy?: boolean;
  dirty?: boolean;
  changedFields?: number;
  dirtyLabel?: string;
  onDiscard?: () => void;
  onSaveAndLeave?: () => Promise<boolean | void> | boolean | void;
}

let scrollLockCount = 0;
let previousBodyOverflow = "";
let previousHtmlOverflow = "";
let previousBodyPaddingRight = "";
const openModalStack: HTMLDialogElement[] = [];

export function lockPageScroll(): void {
  if (typeof document === "undefined") return;
  if (scrollLockCount === 0) {
    const body = document.body;
    const html = document.documentElement;
    previousBodyOverflow = body.style.overflow;
    previousHtmlOverflow = html.style.overflow;
    previousBodyPaddingRight = body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - html.clientWidth;
    body.style.overflow = "hidden";
    html.style.overflow = "hidden";
    if (scrollbarWidth > 0) body.style.paddingRight = `${scrollbarWidth}px`;
  }
  scrollLockCount += 1;
}

export function unlockPageScroll(): void {
  if (typeof document === "undefined" || scrollLockCount <= 0) return;
  scrollLockCount -= 1;
  if (scrollLockCount === 0) {
    document.body.style.overflow = previousBodyOverflow;
    document.documentElement.style.overflow = previousHtmlOverflow;
    document.body.style.paddingRight = previousBodyPaddingRight;
  }
}

/**
 * 全局统一 Modal：原生 dialog 置顶渲染，显式 role/aria-modal、背景滚动锁定、
 * Escape/遮罩关闭、焦点归还；带未保存表单时统一弹出「继续编辑 / 放弃修改 / 保存并离开」。
 */
export function Modal({
  title,
  subtitle,
  ariaLabel,
  onClose,
  children,
  wide = false,
  className = "",
  variant = "default",
  hideHeader = false,
  busy = false,
  dirty = false,
  changedFields = 0,
  dirtyLabel,
  onDiscard,
  onSaveAndLeave,
}: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [leaveOpen, setLeaveOpen] = useState(false);
  const requestCloseRef = useRef<() => void>(() => {});

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return undefined;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openModalStack.push(dialog);
    lockPageScroll();
    if (!dialog.open) {
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute("open", "");
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (openModalStack[openModalStack.length - 1] !== dialog) return;
      event.preventDefault();
      event.stopPropagation();
      requestCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      const stackIndex = openModalStack.lastIndexOf(dialog);
      if (stackIndex >= 0) openModalStack.splice(stackIndex, 1);
      if (dialog.open) dialog.close();
      unlockPageScroll();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  const requestClose = (): void => {
    if (busy) return;
    if (dirty) {
      setLeaveOpen(true);
      return;
    }
    onClose();
  };
  requestCloseRef.current = requestClose;

  const content = typeof children === "function" ? children({ requestClose }) : children;
  const classes = [
    "modal-base",
    wide ? "wide" : "",
    variant === "confirm" ? "confirm-dialog" : "",
    hideHeader ? "modal-bare" : "",
    className,
  ].filter(Boolean).join(" ");
  const labelledBy = hideHeader && ariaLabel ? undefined : titleId;

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      <dialog
        ref={ref}
        className={classes}
        role="dialog"
        aria-modal="true"
        aria-label={hideHeader && ariaLabel ? ariaLabel : undefined}
        aria-labelledby={labelledBy}
        onCancel={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (openModalStack[openModalStack.length - 1] !== event.currentTarget) return;
          requestClose();
        }}
        onMouseDown={(event) => {
          if (event.target !== event.currentTarget) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const outside = event.clientX < rect.left || event.clientX > rect.right
            || event.clientY < rect.top || event.clientY > rect.bottom;
          if (outside) requestClose();
        }}
      >
        {variant === "confirm" ? (
          <>
            <h2 id={titleId} className="confirm-title">{title}</h2>
            {subtitle ? <p className="confirm-body">{subtitle}</p> : null}
            {content}
          </>
        ) : hideHeader ? (
          content
        ) : (
          <>
            <div className="dialog-head">
              <div>
                <h2 id={titleId}>{title}</h2>
                {subtitle ? <p>{subtitle}</p> : null}
              </div>
              <button type="button" className="icon-btn" aria-label="关闭" onClick={requestClose} disabled={busy}>
                <Icon name="close" />
              </button>
            </div>
            {content}
          </>
        )}
      </dialog>
      <DirtyConfirmDialog
        open={leaveOpen}
        changedFields={changedFields}
        contextLabel={dirtyLabel}
        onContinue={() => setLeaveOpen(false)}
        onDiscard={() => {
          setLeaveOpen(false);
          onDiscard?.();
          onClose();
        }}
        onSaveAndLeave={async () => {
          if (!onSaveAndLeave) {
            setLeaveOpen(false);
            onClose();
            return true;
          }
          const result = await onSaveAndLeave();
          if (result === false) return false;
          setLeaveOpen(false);
          onClose();
          return true;
        }}
      />
    </>,
    document.body,
  );
}

export interface DirtyConfirmDialogProps {
  open: boolean;
  changedFields: number;
  contextLabel?: string;
  onContinue: () => void;
  onDiscard: () => void;
  onSaveAndLeave: () => Promise<boolean | void> | boolean | void;
}

export function DirtyConfirmDialog({
  open,
  changedFields,
  contextLabel,
  onContinue,
  onDiscard,
  onSaveAndLeave,
}: DirtyConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lockRef = useRef(false);

  useEffect(() => {
    if (!open) {
      lockRef.current = false;
      setBusy(false);
      setError("");
    }
  }, [open]);

  if (!open) return null;

  const handleSave = async (): Promise<void> => {
    if (lockRef.current) return;
    lockRef.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await onSaveAndLeave();
      if (result === false) {
        lockRef.current = false;
        setBusy(false);
      }
    } catch (saveError) {
      setError(dirtyErrorMessage(saveError));
      lockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal
      variant="confirm"
      title="有未保存的修改"
      onClose={onContinue}
      busy={busy}
      className="dirty-confirm-dialog"
      ariaLabel="有未保存的修改"
    >
      <p className="confirm-body">
        {contextLabel ? `「${contextLabel}」有未保存修改（${changedFields} 项）。` : `当前有 ${changedFields} 项未保存修改。`}
        离开后这些修改将丢失，请选择下一步操作。
      </p>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="confirm-actions dirty-confirm-actions">
        <button
          type="button"
          className="confirm-btn"
          onClick={onContinue}
          disabled={busy}
          autoFocus
        >
          继续编辑
        </button>
        <button
          type="button"
          className="confirm-btn danger"
          onClick={onDiscard}
          disabled={busy}
        >
          放弃修改
        </button>
        <button
          type="button"
          className="confirm-btn primary"
          onClick={() => { void handleSave(); }}
          disabled={busy}
          aria-busy={busy}
        >
          {busy ? "保存中…" : "保存并离开"}
        </button>
      </div>
    </Modal>
  );
}
