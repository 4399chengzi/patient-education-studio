import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  LULU_CELEBRATE_MS,
  LULU_REST_IDLE_MS,
  isLuluSuccessTransition,
  luluSuccessSnapshot,
  resolveLuluAction,
  type LuluActionKey,
  type LuluChatActivity,
  type LuluInteraction,
  type LuluProjectLike,
  type LuluSuccessSnapshot,
} from "@/lib/lulu-state";

const READ_ROOT_SELECTOR = [
  ".command-palette-dialog",
  ".command-palette-search",
  ".library-search-box",
  ".library-side-search",
  ".library-preview-dialog",
  ".threads-search",
].join(", ");

const EDIT_ROOT_SELECTOR = [
  ".s0-page",
  ".plan-editor",
  ".strategy-workspace",
  ".storyboard-workspace",
  ".workflow-step-card",
  ".script-reader",
  ".profile",
].join(", ");

function classifyTarget(target: EventTarget | null): LuluInteraction {
  if (!(target instanceof Element)) return null;
  if (target.closest(READ_ROOT_SELECTOR)) return "read";
  const editable = target.closest("input, textarea, [contenteditable='true']");
  if (!editable) return null;
  if (editable.closest(".main-composer")) return null;
  if (editable.closest(READ_ROOT_SELECTOR)) return "read";
  if (editable instanceof HTMLInputElement && editable.type === "search") return "read";
  if (editable.closest(EDIT_ROOT_SELECTOR)) return "write";
  return "write";
}

export interface UseLuluStateOptions {
  configured: boolean;
  project: LuluProjectLike | null;
  nav: string;
  showWorkbench: boolean;
  workbenchActiveModule?: string | null;
  workbenchBusy?: boolean;
  workbenchAnalyzing?: boolean;
  paletteOpen: boolean;
  libraryQueryActive: boolean;
  chatActivity: LuluChatActivity;
  chatSuccessTick: number;
}

export interface LuluStateResult {
  actionKey: LuluActionKey;
  hidden: boolean;
}

export function useLuluState(options: UseLuluStateOptions): LuluStateResult {
  const [interaction, setInteraction] = useState<LuluInteraction>(null);
  const [idle, setIdle] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [hidden, setHidden] = useState(
    () => typeof document !== "undefined" && document.hidden,
  );
  const interactionRef = useRef<LuluInteraction>(null);
  const idleRef = useRef(false);
  const idleTimer = useRef<number | null>(null);
  const canIdleRef = useRef(false);
  const celebrateTimer = useRef<number | null>(null);
  const previousSnapshot = useRef<LuluSuccessSnapshot | null>(null);
  const successTickRef = useRef(options.chatSuccessTick);

  const applyInteraction = useCallback((kind: LuluInteraction): void => {
    if (interactionRef.current === kind) return;
    interactionRef.current = kind;
    setInteraction(kind);
  }, []);

  const markActive = useCallback((): void => {
    if (idleRef.current) {
      idleRef.current = false;
      setIdle(false);
    }
    if (idleTimer.current !== null) {
      window.clearTimeout(idleTimer.current);
      idleTimer.current = null;
    }
    if (canIdleRef.current && interactionRef.current === null) {
      idleTimer.current = window.setTimeout(() => {
        idleTimer.current = null;
        idleRef.current = true;
        setIdle(true);
      }, LULU_REST_IDLE_MS);
    }
  }, []);

  const triggerCelebrate = useCallback((): void => {
    if (typeof document !== "undefined" && document.hidden) return;
    if (celebrateTimer.current !== null) window.clearTimeout(celebrateTimer.current);
    setCelebrating(true);
    celebrateTimer.current = window.setTimeout(() => {
      celebrateTimer.current = null;
      setCelebrating(false);
    }, LULU_CELEBRATE_MS);
  }, []);

  useEffect(() => {
    const syncVisibility = (): void => {
      const next = document.hidden;
      setHidden(next);
      if (next) {
        document.documentElement.dataset.luluHidden = "true";
      } else {
        delete document.documentElement.dataset.luluHidden;
        markActive();
      }
    };
    document.addEventListener("visibilitychange", syncVisibility);
    syncVisibility();
    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
      delete document.documentElement.dataset.luluHidden;
    };
  }, [markActive]);

  useEffect(() => {
    const onPointer = (): void => markActive();
    const onKey = (): void => markActive();
    const onFocusIn = (event: FocusEvent): void => {
      markActive();
      applyInteraction(classifyTarget(event.target));
    };
    const onFocusOut = (event: FocusEvent): void => {
      markActive();
      applyInteraction(classifyTarget(event.relatedTarget));
    };
    const onInput = (event: Event): void => {
      markActive();
      const kind = classifyTarget(event.target);
      if (kind) applyInteraction(kind);
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    document.addEventListener("input", onInput, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      document.removeEventListener("input", onInput, true);
    };
  }, [markActive, applyInteraction]);

  const snapshot = useMemo(
    () => luluSuccessSnapshot(options.project),
    [options.project],
  );

  useEffect(() => {
    const previous = previousSnapshot.current;
    previousSnapshot.current = snapshot;
    if (isLuluSuccessTransition(previous, snapshot)) triggerCelebrate();
  }, [snapshot, triggerCelebrate]);

  useEffect(() => {
    if (options.chatSuccessTick === successTickRef.current) return;
    successTickRef.current = options.chatSuccessTick;
    triggerCelebrate();
  }, [options.chatSuccessTick, triggerCelebrate]);

  const taskActive = Boolean(
    (options.project && (
      options.project.status === "running" ||
      (typeof options.project.taskProgress === "number" &&
        options.project.taskProgress > 0 &&
        options.project.taskProgress < 100)
    )) ||
      options.workbenchBusy ||
      options.workbenchAnalyzing ||
      options.chatActivity !== null,
  );

  useEffect(() => {
    canIdleRef.current = !hidden && !taskActive && !celebrating;
    if (idleTimer.current !== null) {
      window.clearTimeout(idleTimer.current);
      idleTimer.current = null;
    }
    if (!canIdleRef.current || interactionRef.current !== null) {
      if (idleRef.current) {
        idleRef.current = false;
        setIdle(false);
      }
      return undefined;
    }
    idleTimer.current = window.setTimeout(() => {
      idleTimer.current = null;
      idleRef.current = true;
      setIdle(true);
    }, LULU_REST_IDLE_MS);
    return () => {
      if (idleTimer.current !== null) {
        window.clearTimeout(idleTimer.current);
        idleTimer.current = null;
      }
    };
  }, [hidden, taskActive, celebrating, interaction]);

  useEffect(() => () => {
    if (idleTimer.current !== null) window.clearTimeout(idleTimer.current);
    if (celebrateTimer.current !== null) window.clearTimeout(celebrateTimer.current);
  }, []);

  const actionKey = useMemo(
    () => resolveLuluAction({
      configured: options.configured,
      project: options.project,
      nav: options.nav,
      showWorkbench: options.showWorkbench,
      workbenchActiveModule: options.workbenchActiveModule,
      workbenchBusy: options.workbenchBusy,
      workbenchAnalyzing: options.workbenchAnalyzing,
      paletteOpen: options.paletteOpen,
      libraryQueryActive: options.libraryQueryActive,
      chatActivity: options.chatActivity,
      interaction,
      celebrating,
      idle,
      blankChat: false,
    }),
    [
      options.configured,
      options.project,
      options.nav,
      options.showWorkbench,
      options.workbenchActiveModule,
      options.workbenchBusy,
      options.workbenchAnalyzing,
      options.paletteOpen,
      options.libraryQueryActive,
      options.chatActivity,
      interaction,
      celebrating,
      idle,
    ],
  );

  return { actionKey, hidden };
}

export type LuluProjectState = LuluProjectLike;
export type LuluAction = LuluActionKey;
export type LuluActivity = LuluChatActivity;
