import type { PrecheckFinding } from "@shared/compliance-precheck";

export interface PrecheckSnapshot {
  data: unknown;
  dirty: boolean;
}

export interface PrecheckWorkspaceHandle {
  getPrecheckSnapshot: () => PrecheckSnapshot | null;
  focusFinding: (finding: PrecheckFinding) => void;
  applyFindingFix: (finding: PrecheckFinding) => Promise<boolean>;
  saveIfDirty: () => Promise<boolean>;
  revealScene?: (index: number) => void;
}

export interface TextFixResult {
  value: string;
  changed: boolean;
}

export function applyFindingToText(text: string, finding: PrecheckFinding): TextFixResult {
  if (finding.fixMode === "append") {
    const add = (finding.appendText || finding.replacement || "").trim();
    if (!add || text.includes(add)) return { value: text, changed: false };
    const next = text.trim() ? `${text.replace(/\s+$/u, "")}\n${add}` : add;
    return { value: next, changed: true };
  }
  const match = finding.match || finding.original;
  const replacement = finding.replacement;
  if (!match || replacement === undefined) return { value: text, changed: false };
  const index = text.indexOf(match);
  if (index < 0) return { value: text, changed: false };
  const next = text.slice(0, index) + replacement + text.slice(index + match.length);
  return { value: next, changed: next !== text };
}

export function locatePrecheckAnchor(key: string): () => void {
  let cancelled = false;
  let retryTimer = 0;
  let clearTimer = 0;
  const attempt = (index: number): void => {
    if (cancelled) return;
    const el = document.querySelector<HTMLElement>(`[data-precheck-anchor="${key}"]`);
    if (!el) {
      if (index < 16) retryTimer = window.setTimeout(() => attempt(index + 1), 70);
      return;
    }
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
    el.classList.remove("precheck-flash");
    void el.offsetWidth;
    el.classList.add("precheck-flash");
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      el.focus({ preventScroll: true });
    }
    clearTimer = window.setTimeout(() => el.classList.remove("precheck-flash"), 1900);
  };
  retryTimer = window.setTimeout(() => attempt(0), 30);
  return () => {
    cancelled = true;
    window.clearTimeout(retryTimer);
    window.clearTimeout(clearTimer);
  };
}
