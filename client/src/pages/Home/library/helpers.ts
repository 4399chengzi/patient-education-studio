import type { LibraryAssetType, LibraryItem } from "@/types/workshop";

export type LibraryTabValue = "all" | LibraryAssetType;
export type LibrarySort = "newest" | "oldest";

export const ASSET_TYPE_LABELS: Record<LibraryAssetType, string> = {
  image: "图片",
  video: "视频",
  reference: "参考资料",
};

export const ASSET_TYPE_ICONS: Record<LibraryAssetType, string> = {
  image: "image",
  video: "film",
  reference: "file",
};

export const isImageAsset = (item: LibraryItem): boolean =>
  item.type === "image" ||
  (item.type === "reference" && String(item.mime || "").startsWith("image/"));

export const authorKeyOf = (item: LibraryItem): string => item.ownerId || "__unassigned__";

export const formatAssetDate = (iso?: string | null): string => {
  const parsed = new Date(iso ?? "");
  if (Number.isNaN(parsed.getTime())) return "时间未记录";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(parsed);
};

export const formatDuration = (seconds?: number | null): string => {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return "—";
  const total = Math.round(value);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
};

export const formatResolution = (
  width?: number | null,
  height?: number | null,
): string => {
  if (!width || !height || width <= 0 || height <= 0) return "";
  return `${Math.round(width)} × ${Math.round(height)}`;
};

export const assetDuration = (item: LibraryItem, measured?: number | null): number | null => {
  const value = Number(measured ?? item.duration);
  return Number.isFinite(value) && value > 0 ? value : null;
};

export const assetCoverSrc = (item: LibraryItem): string => {
  if (isImageAsset(item)) return item.url;
  if (item.type === "video") return item.poster || "";
  return "";
};

export const itemSubtype = (item: LibraryItem): string =>
  item.subtype || item.source || ASSET_TYPE_LABELS[item.type];

export const itemExtension = (item: LibraryItem): string => {
  const source = item.fileName || item.title || "";
  const match = source.match(/\.[a-zA-Z0-9]{1,8}$/u);
  if (match) return match[0].toLowerCase();
  const mime = String(item.mime || "");
  if (mime.includes("png")) return ".png";
  if (mime.includes("jpeg") || mime.includes("jpg")) return ".jpg";
  if (mime.includes("webp")) return ".webp";
  if (mime.includes("pdf")) return ".pdf";
  if (mime.includes("video")) return ".mp4";
  return "";
};
