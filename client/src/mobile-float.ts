const FLOAT_TEXT = /妙搭\s*生成|Miaoda\s*AI/;
const DESKTOP_AVOID_TARGETS = ".main-composer-actions, .s0-bottom-actions";

function fixedBadgeOf(node: Node): HTMLElement | null {
  let el = node.parentElement;
  const candidates: HTMLElement[] = [];
  while (el && el !== document.body && el !== document.documentElement) {
    const style = window.getComputedStyle(el);
    if (style.position === "fixed" && style.display !== "none" && style.visibility !== "hidden") {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) candidates.push(el);
    }
    el = el.parentElement;
  }
  if (!candidates.length) return null;
  let best = candidates[0];
  let bestArea = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const rect = candidate.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (rect.width <= 260 && rect.height <= 100 && area < bestArea) {
      best = candidate;
      bestArea = area;
    }
  }
  const rect = best.getBoundingClientRect();
  if (rect.right < window.innerWidth - 220 || rect.bottom < window.innerHeight * 0.5) return null;
  return best;
}

function findPlatformFloat(): HTMLElement | null {
  if (!document.body) return null;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.nodeValue || !FLOAT_TEXT.test(node.nodeValue)) continue;
    const badge = fixedBadgeOf(node);
    if (badge) return badge;
  }
  return null;
}

function desktopAvoidFor(floatRect: DOMRect): number {
  const root = document.documentElement;
  const applied = Number.parseFloat(root.style.getPropertyValue("--desktop-float-avoid")) || 0;
  const targets = document.querySelectorAll<HTMLElement>(DESKTOP_AVOID_TARGETS);
  let avoid = 0;
  targets.forEach((target) => {
    if (!target.isConnected) return;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const top = rect.top + applied;
    const bottom = rect.bottom + applied;
    const horizontally = rect.left < floatRect.right + 8 && rect.right > floatRect.left - 8;
    const vertically = top < floatRect.bottom + 8 && bottom > floatRect.top - 8;
    if (!horizontally || !vertically) return;
    avoid = Math.max(avoid, Math.ceil(bottom - floatRect.top + 8));
  });
  return Math.max(0, avoid);
}

export function watchPlatformFloat(): () => void {
  if (typeof window === "undefined" || !document.body) return () => {};
  const root = document.documentElement;
  const mobileQuery = window.matchMedia("(max-width: 760px)");
  let current: HTMLElement | null = null;
  let timer = 0;
  let missingTimer = 0;
  let missingUntil = 0;

  const clearAll = () => {
    root.style.removeProperty("--m-float-clear");
    root.style.removeProperty("--desktop-float-avoid");
    delete root.dataset.desktopFloatAvoid;
  };

  const apply = (rect: DOMRect) => {
    if (mobileQuery.matches) {
      root.style.removeProperty("--desktop-float-avoid");
      delete root.dataset.desktopFloatAvoid;
      const clear = Math.max(0, Math.round(window.innerHeight - rect.top + 8));
      root.style.setProperty("--m-float-clear", `${clear}px`);
      return;
    }
    root.style.removeProperty("--m-float-clear");
    const avoid = desktopAvoidFor(rect);
    if (avoid > 0) {
      root.style.setProperty("--desktop-float-avoid", `${avoid}px`);
      root.dataset.desktopFloatAvoid = "true";
    } else {
      root.style.removeProperty("--desktop-float-avoid");
      delete root.dataset.desktopFloatAvoid;
    }
  };

  const measure = () => {
    const currentRect = current && current.isConnected ? current.getBoundingClientRect() : null;
    if (currentRect && currentRect.width > 0 && currentRect.height > 0) {
      missingUntil = 0;
      if (missingTimer) {
        window.clearTimeout(missingTimer);
        missingTimer = 0;
      }
      apply(currentRect);
      return;
    }
    if (!current && (missingTimer || Date.now() < missingUntil)) return;
    current = findPlatformFloat();
    if (current) {
      missingUntil = 0;
      if (missingTimer) {
        window.clearTimeout(missingTimer);
        missingTimer = 0;
      }
      apply(current.getBoundingClientRect());
      return;
    }
    if (missingTimer) return;
    missingTimer = window.setTimeout(() => {
      missingTimer = 0;
      const again = findPlatformFloat();
      if (again) {
        current = again;
        missingUntil = 0;
        apply(again.getBoundingClientRect());
        return;
      }
      current = null;
      missingUntil = Date.now() + 3000;
      clearAll();
    }, 220);
  };

  const schedule = () => {
    if (timer) return;
    timer = window.setTimeout(() => {
      timer = 0;
      measure();
    }, 200);
  };

  measure();
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
  });
  document.addEventListener("scroll", schedule, true);
  window.addEventListener("resize", schedule);
  window.addEventListener("orientationchange", schedule);
  if (mobileQuery.addEventListener) mobileQuery.addEventListener("change", schedule);

  return () => {
    observer.disconnect();
    document.removeEventListener("scroll", schedule, true);
    window.removeEventListener("resize", schedule);
    window.removeEventListener("orientationchange", schedule);
    if (mobileQuery.removeEventListener) mobileQuery.removeEventListener("change", schedule);
    if (timer) window.clearTimeout(timer);
    if (missingTimer) window.clearTimeout(missingTimer);
    clearAll();
  };
}
