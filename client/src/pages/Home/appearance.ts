// oxlint-disable-next-line import-js/no-unresolved
import lightThemeUrl from "@/theme-light.css?url";

export type AppearanceMode = "light" | "dark";

export interface AppearanceState {
  mode: AppearanceMode;
}

const LEGACY_KEY = "workshop-appearance";
const LIGHT_LINK_ID = "workshop-light-theme";
const DEFAULT_MODE: AppearanceMode = "light";

const keyOf = (userId: string | null): string =>
  userId ? `${LEGACY_KEY}:${userId}` : LEGACY_KEY;

const isMode = (value: unknown): value is AppearanceMode =>
  value === "light" || value === "dark";

const systemTheme = (): AppearanceMode =>
  window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";

const readRaw = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

/**
 * 解析已存偏好。历史值 `system` 按当前实际生效的系统主题迁移成固定 light/dark，
 * 之后不再跟随系统变化。
 */
const parseMode = (raw: string | null): AppearanceMode | null => {
  try {
    const saved = JSON.parse(raw || "null") as { mode?: unknown } | null;
    if (isMode(saved?.mode)) return saved.mode;
    if (saved?.mode === "system") return systemTheme();
  } catch {
    // 解析失败按无偏好处理
  }
  return null;
};

const anyPersistedMode = (): AppearanceMode | null => {
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(`${LEGACY_KEY}:`)) continue;
      const mode = parseMode(localStorage.getItem(key));
      if (mode) return mode;
    }
  } catch {
    // 本地存储不可用
  }
  return null;
};

export function applyAppearance(mode: AppearanceMode): void {
  const root = document.documentElement;
  root.dataset.theme = mode;
  root.style.removeProperty("--user-accent");
  const link = document.getElementById(LIGHT_LINK_ID) as HTMLLinkElement | null;
  if (mode === "light") {
    if (link) return;
    const created = document.createElement("link");
    created.id = LIGHT_LINK_ID;
    created.rel = "stylesheet";
    created.href = lightThemeUrl;
    document.head.appendChild(created);
    return;
  }
  link?.remove();
}

/**
 * 外观偏好按账号分开存：同一台电脑上换账号登录互不影响。
 * 首次按账号读取时继承一次旧的全局偏好，之后各账号各自独立。
 */
export function readAppearance(userId: string | null): AppearanceState {
  const mode =
    parseMode(readRaw(keyOf(userId))) ??
    (userId ? parseMode(readRaw(LEGACY_KEY)) : null);
  if (mode) {
    writeAppearance(userId, { mode });
    return { mode };
  }
  return { mode: DEFAULT_MODE };
}

export function writeAppearance(userId: string | null, state: AppearanceState): void {
  try {
    localStorage.setItem(keyOf(userId), JSON.stringify(state));
  } catch {
    // 写入失败不阻断界面
  }
}

/** 首屏渲染前先按已保存偏好定下主题，避免加载瞬间闪一下深色 */
export function bootAppearance(): void {
  const mode =
    parseMode(readRaw(LEGACY_KEY)) ?? anyPersistedMode() ?? DEFAULT_MODE;
  applyAppearance(mode);
}

bootAppearance();
