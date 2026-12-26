import { useEffect, useRef } from "react";
import { logger } from "@lark-apaas/client-toolkit/logger";
import { requestJson } from "./http";

/** 每次打开应用上报一次访问；同一次挂载（含开发态重复 effect）只上报一次。 */
export function useAccessVisit(accountUserId: string | null): void {
  const sent = useRef(false);
  useEffect(() => {
    if (!accountUserId || sent.current) return;
    sent.current = true;
    const device = window.matchMedia("(max-width: 760px)").matches ? "mobile" : "desktop";
    void requestJson<{ ok: boolean }>(
      "/api/access/visit",
      { method: "POST", data: { device } },
      "访问统计上报失败",
    ).catch((error: unknown) => {
      logger.warn("访问统计上报失败", error);
    });
  }, [accountUserId]);
}
