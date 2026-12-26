import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import {
  KB_JSON_CHUNK_BYTES,
  KB_SCOPE_LABELS,
  kbCountsSummary,
  kbStatusLabel,
  type ProductKnowledgeBase,
} from "@shared/knowledge-base";
import { ContentSkeleton } from "@/motion";
import type { Notify } from "@/types/workshop";
import { knowledgeBaseAdminApi } from "@/preparation/knowledge-base-admin-api";
import { PanelButton, PanelEmpty, errorText, stamp } from "./panel-ui";

interface KnowledgeBaseAdminPanelProps {
  notify: Notify;
}

const HEAD_SLICE_BYTES = 131072;
const CHUNK_CONCURRENCY = 3;
const CHUNK_RETRY_DELAY_MS = 600;

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });

const formatSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const decodeJsonText = (raw: string): string => {
  try {
    const parsed: unknown = JSON.parse(`"${raw}"`);
    return typeof parsed === "string" ? parsed.trim() : raw.trim();
  } catch {
    return raw.trim();
  }
};

const extractField = (head: string, field: string): string => {
  const matched = head.match(new RegExp(`"${field}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`, "u"));
  return matched?.[1] ? decodeJsonText(matched[1]) : "";
};

interface ExtractedProduct {
  productId: string;
  productName: string;
}

const extractProduct = (head: string): ExtractedProduct => ({
  productId: extractField(head, "productId"),
  productName: extractField(head, "productName"),
});

const chunkUploadWithRetry = async (
  uploadId: string,
  index: number,
  blob: Blob,
): Promise<void> => {
  try {
    await knowledgeBaseAdminApi.uploadChunk(uploadId, index, blob);
  } catch {
    await wait(CHUNK_RETRY_DELAY_MS);
    await knowledgeBaseAdminApi.uploadChunk(uploadId, index, blob);
  }
};

type UploadPhase = "idle" | "uploading" | "completing" | "error";

export function KnowledgeBaseAdminPanel({ notify }: KnowledgeBaseAdminPanelProps) {
  const [items, setItems] = useState<ProductKnowledgeBase[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadTick, setLoadTick] = useState(0);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [extracted, setExtracted] = useState<ExtractedProduct>({ productId: "", productName: "" });
  const [productId, setProductId] = useState("");
  const [productName, setProductName] = useState("");
  const [pickError, setPickError] = useState("");
  const [phase, setPhase] = useState<UploadPhase>("idle");
  const [uploadError, setUploadError] = useState("");
  const [totalChunks, setTotalChunks] = useState(0);
  const [uploadedCount, setUploadedCount] = useState(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    knowledgeBaseAdminApi
      .list()
      .then((response) => {
        if (cancelled) return;
        setItems(Array.isArray(response.items) ? response.items : []);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(errorText(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadTick]);

  const resetUpload = useCallback((): void => {
    setFile(null);
    setExtracted({ productId: "", productName: "" });
    setProductId("");
    setProductName("");
    setPickError("");
    setPhase("idle");
    setUploadError("");
    setTotalChunks(0);
    setUploadedCount(0);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  const onPickFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const picked = event.target.files?.[0] ?? null;
    if (!picked) return;
    setPickError("");
    setUploadError("");
    setPhase("idle");
    if (!/\.json$/iu.test(picked.name)) {
      setFile(null);
      setPickError("只支持导入 .json 格式的预提取知识库文件");
      event.target.value = "";
      return;
    }
    setFile(picked);
    setTotalChunks(Math.max(1, Math.ceil(picked.size / KB_JSON_CHUNK_BYTES)));
    setUploadedCount(0);
    try {
      const head = await picked.slice(0, HEAD_SLICE_BYTES).text();
      const found = extractProduct(head);
      setExtracted(found);
      setProductId(found.productId);
      setProductName(found.productName);
    } catch {
      setExtracted({ productId: "", productName: "" });
      setProductId("");
      setProductName("");
    }
  };

  const startUpload = async (target: File): Promise<void> => {
    if (uploadingRef.current) return;
    const pid = productId.trim();
    const pname = productName.trim();
    if (!pid && !pname) {
      setUploadError("请填写产品 ID 或产品名称后再导入");
      setPhase("error");
      return;
    }
    uploadingRef.current = true;
    setPhase("uploading");
    setUploadError("");
    try {
      const session = await knowledgeBaseAdminApi.createImport({
        fileName: target.name,
        fileSize: target.size,
        ...(pid ? { productId: pid } : {}),
        ...(pname ? { productName: pname } : {}),
      });
      if (!mountedRef.current) return;
      const chunkSize = session.chunkSize > 0 ? session.chunkSize : KB_JSON_CHUNK_BYTES;
      const total =
        session.totalChunks > 0
          ? session.totalChunks
          : Math.max(1, Math.ceil(target.size / chunkSize));
      const uploaded = new Set<number>(session.uploadedChunks ?? []);
      setTotalChunks(total);
      setUploadedCount(uploaded.size);
      const queue: number[] = [];
      for (let index = 0; index < total; index += 1) {
        if (!uploaded.has(index)) queue.push(index);
      }
      let cursor = 0;
      let failedMessage = "";
      const worker = async (): Promise<void> => {
        while (!failedMessage) {
          const position = cursor;
          cursor += 1;
          if (position >= queue.length) return;
          const index = queue[position];
          const blob = target.slice(index * chunkSize, (index + 1) * chunkSize);
          try {
            await chunkUploadWithRetry(session.uploadId, index, blob);
          } catch (error: unknown) {
            if (!failedMessage) failedMessage = errorText(error);
            return;
          }
          if (uploaded.has(index)) continue;
          uploaded.add(index);
          if (!mountedRef.current) return;
          setUploadedCount(uploaded.size);
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(CHUNK_CONCURRENCY, Math.max(1, queue.length)) }, () => worker()),
      );
      if (!mountedRef.current) return;
      if (failedMessage) {
        const message = /^上传失败/u.test(failedMessage)
          ? failedMessage
          : `上传失败：${failedMessage}`;
        setPhase("error");
        setUploadError(message);
        return;
      }
      setPhase("completing");
      const completed = await knowledgeBaseAdminApi.complete(session.uploadId);
      if (!mountedRef.current) return;
      const record = completed.knowledgeBase;
      notify(`已导入系统产品知识库：${record.productName}（${record.indexedCount} 份资料）`, "success");
      resetUpload();
      setLoadTick((value) => value + 1);
    } catch (error: unknown) {
      if (!mountedRef.current) return;
      const raw = errorText(error);
      setPhase("error");
      setUploadError(/^上传失败/u.test(raw) ? raw : `上传失败：${raw}`);
    } finally {
      uploadingRef.current = false;
    }
  };

  const removeItem = async (item: ProductKnowledgeBase): Promise<void> => {
    if (deletingId) return;
    setDeletingId(item.id);
    try {
      await knowledgeBaseAdminApi.remove(item.id);
      if (!mountedRef.current) return;
      setConfirmId(null);
      setItems((prev) => prev.filter((row) => row.id !== item.id));
      notify(`已删除系统产品知识库：${item.productName || item.productId}`, "success");
    } catch (error: unknown) {
      notify(errorText(error), "error");
    } finally {
      if (mountedRef.current) setDeletingId(null);
    }
  };

  const needsManualProduct = Boolean(file) && (!extracted.productId || !extracted.productName);
  const busy = phase === "uploading" || phase === "completing";
  const uploadedPercent =
    totalChunks > 0 ? Math.min(100, Math.round((uploadedCount / totalChunks) * 100)) : 0;

  return (
    <section className="panel kba-panel">
      <div className="panel-head">
        <h2>产品知识库</h2>
        <span>导入预提取 JSON 知识库并管理系统预置知识库；仅开发者可操作</span>
      </div>

      <div className="kba-import">
        <p className="kba-hint">
          导入将覆盖同产品的旧系统知识库；全员创作时自动按产品匹配使用，无需普通用户上传。
        </p>
        <div className="kba-pick-row">
          <input
            ref={fileInputRef}
            id="kba-file-input"
            className="kba-file-input"
            type="file"
            accept=".json,application/json"
            onChange={(event) => {
              void onPickFile(event);
            }}
          />
          <PanelButton
            kind="small"
            icon="file"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
          >
            选择 .json 文件
          </PanelButton>
          {file ? (
            <span className="kba-file-meta">
              {file.name} · {formatSize(file.size)} · 预计 {totalChunks} 块
            </span>
          ) : (
            <span className="kba-file-meta">尚未选择文件</span>
          )}
        </div>
        {pickError ? (
          <p className="kba-error" role="alert">
            {pickError}
          </p>
        ) : null}
        {file && !needsManualProduct ? (
          <p className="kba-extracted">
            已从文件识别产品：{productName}（{productId}）
          </p>
        ) : null}
        {needsManualProduct ? (
          <div className="kba-fields">
            <label className="kba-field">
              <span>产品 ID</span>
              <input
                value={productId}
                disabled={busy}
                placeholder="请填写自有资源标识"
                maxLength={120}
                onChange={(event) => setProductId(event.target.value)}
              />
            </label>
            <label className="kba-field">
              <span>产品名称</span>
              <input
                value={productName}
                disabled={busy}
                placeholder="例如：示例组A · 示例成分片"
                maxLength={200}
                onChange={(event) => setProductName(event.target.value)}
              />
            </label>
          </div>
        ) : null}
        {file ? (
          <div className="kba-upload">
            {totalChunks > 0 ? (
              <>
                <div
                  className="kba-progress"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={uploadedPercent}
                >
                  <span className="kba-progress-bar" style={{ width: `${uploadedPercent}%` }} />
                </div>
                <p className="kba-progress-text">
                  已上传 {uploadedCount}/{totalChunks} 块
                  {phase === "completing" ? " · 正在完成导入…" : ""}
                </p>
              </>
            ) : null}
            {uploadError ? (
              <p className="kba-error" role="alert">
                {uploadError}
              </p>
            ) : null}
            <div className="kba-upload-actions">
              <PanelButton
                kind="primary"
                icon="plus"
                disabled={busy}
                aria-busy={busy}
                onClick={() => {
                  if (file) void startUpload(file);
                }}
              >
                {busy
                  ? phase === "completing"
                    ? "正在完成导入…"
                    : "上传中…"
                  : phase === "error"
                    ? "继续上传"
                    : "开始导入"}
              </PanelButton>
              <PanelButton kind="small" disabled={busy} onClick={resetUpload}>
                取消
              </PanelButton>
            </div>
          </div>
        ) : null}
      </div>

      <div className="kba-list-head">
        <h3>已导入的系统知识库</h3>
        <PanelButton
          kind="small"
          icon="refresh"
          disabled={loading}
          aria-busy={loading}
          onClick={() => setLoadTick((value) => value + 1)}
        >
          {loading ? "刷新中…" : "刷新"}
        </PanelButton>
      </div>

      {loading ? (
        <ContentSkeleton layout="document" count={3} />
      ) : loadError ? (
        <PanelEmpty
          icon="alert"
          tone="error"
          title="系统产品知识库暂时无法加载"
          action={
            <PanelButton kind="small" icon="refresh" onClick={() => setLoadTick((value) => value + 1)}>
              重新加载
            </PanelButton>
          }
        >
          {loadError}
        </PanelEmpty>
      ) : !items.length ? (
        <PanelEmpty icon="file" title="尚未导入系统产品知识库">
          选择预提取 JSON 知识库文件后点击「开始导入」，导入成功后会显示在这里。
        </PanelEmpty>
      ) : (
        <ul className="kba-list">
          {items.map((item) => (
            <li key={item.id} className="kba-item">
              <div className="kba-item-main">
                <div className="kba-item-head">
                  <h4>{item.productName || item.productId}</h4>
                  <span className="kba-tag">{KB_SCOPE_LABELS[item.scope ?? "system"]}</span>
                  <span className="kba-status" data-status={item.status}>
                    {kbStatusLabel(item)}
                  </span>
                </div>
                <p className="kba-item-meta">
                  <span>产品 ID：{item.productId || "—"}</span>
                  <span>{kbCountsSummary(item)}</span>
                  {item.sourceArchive ? <span>来源压缩包：{item.sourceArchive}</span> : null}
                  <span>更新于 {stamp(item.updatedAt)}</span>
                </p>
              </div>
              <div className="kba-item-actions">
                {confirmId === item.id ? (
                  <>
                    <PanelButton
                      kind="small kba-danger"
                      icon="trash"
                      disabled={deletingId === item.id}
                      aria-busy={deletingId === item.id}
                      onClick={() => {
                        void removeItem(item);
                      }}
                    >
                      {deletingId === item.id ? "删除中…" : "确认删除"}
                    </PanelButton>
                    <PanelButton
                      kind="small"
                      disabled={deletingId === item.id}
                      onClick={() => setConfirmId(null)}
                    >
                      取消
                    </PanelButton>
                  </>
                ) : (
                  <PanelButton
                    kind="small"
                    icon="trash"
                    disabled={Boolean(deletingId)}
                    onClick={() => setConfirmId(item.id)}
                  >
                    删除
                  </PanelButton>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

