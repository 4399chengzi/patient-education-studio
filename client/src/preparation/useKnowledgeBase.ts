import { useCallback, useEffect, useRef, useState } from "react";
import type { ProductKnowledgeBase } from "@shared/knowledge-base";
import { knowledgeBaseApi } from "./knowledge-base-api";

export interface UseKnowledgeBaseResult {
  items: ProductKnowledgeBase[];
  loading: boolean;
  error: string;
  refresh: () => Promise<void>;
}

const messageOf = (error: unknown, fallback: string): string => {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
};

/** 产品知识库只读列表：系统预置知识库由服务端按产品自动匹配接入，页面不提供上传入口。 */
export function useKnowledgeBase(): UseKnowledgeBaseResult {
  const [items, setItems] = useState<ProductKnowledgeBase[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const mountedRef = useRef(true);
  const listInFlightRef = useRef<Promise<void> | null>(null);
  const listSeqRef = useRef(0);

  const refresh = useCallback(async (): Promise<void> => {
    if (listInFlightRef.current) return listInFlightRef.current;
    const seq = listSeqRef.current + 1;
    listSeqRef.current = seq;
    setLoading(true);
    const task = (async (): Promise<void> => {
      try {
        const response = await knowledgeBaseApi.list();
        if (!mountedRef.current || seq !== listSeqRef.current) return;
        setItems(Array.isArray(response.items) ? response.items : []);
        setError("");
      } catch (listError: unknown) {
        if (!mountedRef.current || seq !== listSeqRef.current) return;
        setError(messageOf(listError, "产品知识库列表暂时无法加载"));
      } finally {
        if (mountedRef.current && seq === listSeqRef.current) setLoading(false);
        listInFlightRef.current = null;
      }
    })();
    listInFlightRef.current = task;
    await task;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  return { items, loading, error, refresh };
}
