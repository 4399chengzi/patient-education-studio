import luluGreet from "@/assets/placeholder.svg";
import luluThink from "@/assets/placeholder.svg";
import luluRead from "@/assets/placeholder.svg";
import luluWrite from "@/assets/placeholder.svg";
import luluDraw from "@/assets/placeholder.svg";
import luluFilm from "@/assets/placeholder.svg";
import luluCelebrate from "@/assets/placeholder.svg";
import luluCheck from "@/assets/placeholder.svg";
import luluRest from "@/assets/placeholder.svg";
import type { LuluActionKey } from "@/lib/lulu-state";

export const LULU_ACTION_ASSETS: Record<LuluActionKey, string> = {
  greet: luluGreet,
  think: luluThink,
  read: luluRead,
  write: luluWrite,
  draw: luluDraw,
  film: luluFilm,
  celebrate: luluCelebrate,
  check: luluCheck,
  rest: luluRest,
};

if (typeof window !== "undefined") {
  for (const url of Object.values(LULU_ACTION_ASSETS)) {
    const preload = new window.Image();
    preload.decoding = "async";
    preload.src = url;
  }
}
