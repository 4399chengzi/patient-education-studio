import type { SVGProps } from "react";
import { Image } from '@client/src/components/ui/image';
import { LULU_ACTION_ASSETS } from "@/pages/Home/lulu-assets";
import { LULU_ACTION_META, isLuluActionKey, type LuluActionKey } from "@/lib/lulu-state";

const paths: Record<string, string> = {
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  film: "M3 4h18v16H3z M7 4v16 M17 4v16 M3 9h4 M3 15h4 M17 9h4 M17 15h4",
  folder: "M3 7V5h6l2 2h10v13H3z",
  check: "M9 12l2 2 4-4 M12 3l8 4v6c0 4-8 8-8 8s-8-4-8-8V7z",
  checkMark: "M5 12.5l4.5 4.5L19 7",
  settings:
    "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2",
  plus: "M12 5v14 M5 12h14",
  search: "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14 M15 15l6 6",
  close: "M5 5l14 14 M5 19L19 5",
  play: "M8 4l13 8-13 8z",
  spark: "M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z",
  alert: "M12 3l9.5 17h-19z M12 9v5 M12 17h.01",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l3 2",
  file: "M5 3h9l5 5v13H5z M14 3v6h5 M8 13h8 M8 17h6",
  image: "M3 3h18v18H3z M3 17l6-6 5 5 3-3 4 4 M16 7h.01",
  pause: "M8 5v14 M16 5v14",
  download: "M12 3v12 M7 10l5 5 5-5 M4 17v4h16v-4",
  back: "M15 5l-7 7 7 7",
  link: "M9 15l6-6 M8 16l-1 1a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0 M16 8l1-1a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0",
  chat: "M3 4h18v14H9l-6 4z M7 9h10 M7 13h7",
  refresh: "M20 7a9 9 0 1 0 1 9 M20 2v6h-6",
  edit: "M14 4l6 6 M3 21l5-1L21 7l-6-6L2 14z",
  monitor: "M3 3h18v13H3z M12 16v5 M7 21h10",
  chevron: "M9 5l7 7-7 7",
  voice:
    "M9 4a3 3 0 0 1 6 0v8a3 3 0 0 1-6 0z M5 10v2a7 7 0 0 0 14 0v-2 M12 19v3",
  menu: "M4 7h16 M4 12h16 M4 17h16",
  mic: "M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3 M5 11v1a7 7 0 0 0 14 0v-1 M12 19v2",
  volume: "M4 9v6h4l5 4V5L8 9H4z M16 8a5 5 0 0 1 0 8 M18.5 5.5a9 9 0 0 1 0 13",
  volumeX: "M4 9v6h4l5 4V5L8 9H4z M16 9l6 6 M22 9l-6 6",
  arrowUp: "M12 19V5 M6 11l6-6 6 6",
  arrowDown: "M12 5v14 M6 13l6 6 6-6",
  grip: "M9 6h.01 M15 6h.01 M9 12h.01 M15 12h.01 M9 18h.01 M15 18h.01",
  lock: "M6 10h12v10H6z M8 10V7a4 4 0 0 1 8 0v3",
  heart: "M12 20s-7-4.5-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 4.5-7 9-7 9z",
  smile:
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M8.5 10h.01 M15.5 10h.01 M8 14c1 2 2.4 3 4 3s3-1 4-3",
  reply: "M10 7l-6 5 6 5v-3h3c3.5 0 5.8 1.2 7 4-.2-5.5-2.9-8-7-8h-3z",
  more: "M5 12h.01 M12 12h.01 M19 12h.01",
  copy: "M8 8h12v12H8z M4 16H3V4h12v1",
  trash: "M4 7h16 M9 7V4h6v3 M7 7l1 14h8l1-14 M10 11v6 M14 11v6",
  sliders: "M4 7h6 M14 7h6 M10 4v6 M4 17h10 M18 17h2 M16 14v6",
  chart: "M3 3v18h18 M18 17V9 M13 17V5 M8 17v-3",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75",
};

export interface IconProps extends SVGProps<SVGSVGElement> {
  name: string;
  size?: number;
}

export function Icon({ name, size = 20, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d={paths[name] || paths.film} />
    </svg>
  );
}

export interface BrandAvatarProps {
  size?: number;
  actionKey?: LuluActionKey;
}

export function BrandAvatar({ size = 40, actionKey = "greet" }: BrandAvatarProps) {
  const resolved: LuluActionKey = isLuluActionKey(actionKey) ? actionKey : "greet";
  return (
    <Image
      src={LULU_ACTION_ASSETS[resolved]}
      width={size}
      height={size}
      alt={LULU_ACTION_META[resolved].alt}
      className="lulu-brand-avatar"
      data-lulu-action={resolved}
      loading="eager"
      decoding="async"
      style={{ objectFit: "contain", display: "block", backgroundImage: "none" }}
    />
  );
}
