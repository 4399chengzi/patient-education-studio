import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  KB_ENTRY_STATUS_LABELS,
  kbCountsSummary,
  kbIsSystem,
  kbMatchesProduct,
  kbStatusLabel,
  type ProductKnowledgeBase,
} from "@shared/knowledge-base";
import type { PreparationState } from "@shared/preparation";
import { Icon } from "@/icons";
import "./step00-kb.css";
import { Modal } from "@/pages/Home/Modal";

interface ProductKnowledgeBaseSectionProps {
  prep: PreparationState;
  items: ProductKnowledgeBase[];
  loading: boolean;
  error: string;
  disabled?: boolean;
  onRefresh: () => void;
}

const DETAIL_ENTRY_LIMIT = 200;

const statusTone = (status: ProductKnowledgeBase["status"]): string => {
  if (status === "ready") return "ok";
  if (status === "failed") return "danger";
  return "idle";
};

const formatKbTime = (value: string): string => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number): string => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

export function ProductKnowledgeBaseSection({
  prep,
  items,
  loading,
  error,
  disabled = false,
  onRefresh,
}: ProductKnowledgeBaseSectionProps): ReactNode {
  const [detailId, setDetailId] = useState<string | null>(null);

  const productId = prep.coreInfo.productId.trim();
  const productName = prep.coreInfo.productName.trim();
  const hasProduct = Boolean(productId || productName);
  const aliases = prep.geo.productIdentity?.aliases;

  const matchedSystemItems = useMemo(
    () =>
      items.filter(
        (kb) =>
          kbIsSystem(kb) &&
          kbMatchesProduct(kb, {
            productId: prep.coreInfo.productId,
            productName: prep.coreInfo.productName,
            aliases,
            diseaseArea: prep.coreInfo.diseaseArea,
          }),
      ),
    [
      items,
      prep.coreInfo.productId,
      prep.coreInfo.productName,
      prep.coreInfo.diseaseArea,
      aliases,
    ],
  );

  const detailKb = useMemo(
    () => (detailId ? items.find((kb) => kb.id === detailId) || null : null),
    [detailId, items],
  );
  const detailEntries = useMemo(
    () => (detailKb ? detailKb.entries.slice(0, DETAIL_ENTRY_LIMIT) : []),
    [detailKb],
  );
  const detailRestCount =
    detailKb && detailKb.entries.length > DETAIL_ENTRY_LIMIT
      ? detailKb.entries.length - DETAIL_ENTRY_LIMIT
      : 0;

  return (
    <section className="s0-kb" aria-label="产品知识库">
      <div className="s0-kb-head">
        <div className="s0-kb-heading">
          <h3>产品知识库</h3>
        </div>
        <button
          type="button"
          className="s0-icon-btn"
          onClick={onRefresh}
          disabled={disabled || loading}
          aria-label="刷新产品知识库"
          title="刷新产品知识库"
        >
          <Icon name="refresh" size={15} className={loading ? "wb-spin" : undefined} />
        </button>
      </div>

      {error ? (
        <div className="s0-kb-error" role="alert">
          <span>{error}</span>
          <button type="button" className="s0-link-btn" onClick={onRefresh}>
            重新加载
          </button>
        </div>
      ) : null}

      {loading && !matchedSystemItems.length ? (
        <div className="s0-kb-skeleton" aria-hidden="true">
          <div />
        </div>
      ) : null}

      {matchedSystemItems.length ? (
        <div className="s0-kb-system" aria-label="系统内置产品知识库">
          {matchedSystemItems.map((kb) => (
            <div key={kb.id} className="s0-kb-system-row">
              <span className="s0-kb-system-copy">
                已内置产品知识库：{kb.productName || kb.fileName}（共 {kb.indexedCount} 份权威资料，自动可用）
              </span>
              <button
                type="button"
                className="s0-link-btn"
                onClick={() => setDetailId(kb.id)}
                aria-label={`查看明细：${kb.fileName}`}
              >
                查看明细
              </button>
            </div>
          ))}
        </div>
      ) : !loading && !error ? (
        <p className="s0-hint">
          {hasProduct
            ? "该产品暂未预置产品知识库，可直接用上方文章与资料创作"
            : "选择关联产品后自动接入内置产品知识库"}
        </p>
      ) : null}

      {detailKb ? (
        <Modal
          title={`知识库明细 · ${detailKb.fileName}`}
          onClose={() => setDetailId(null)}
          className="s0-kb-detail-dialog"
        >
          <div className="s0-kb-detail">
            <div className="s0-kb-detail-head">
              <span className={`s0-status tone-${statusTone(detailKb.status)}`}>
                {kbStatusLabel(detailKb)}
              </span>
              <span>{detailKb.productName || "未关联产品"}</span>
              <span>更新于 {formatKbTime(detailKb.updatedAt) || "—"}</span>
            </div>
            <p className="s0-kb-detail-stats">{kbCountsSummary(detailKb)}</p>
            {detailKb.error ? (
              <p className="s0-error" role="alert">
                解析失败原因：{detailKb.error}
              </p>
            ) : null}
            {detailEntries.length ? (
              <ul className="s0-kb-entries" aria-label="知识库条目明细">
                {detailEntries.map((entry) => (
                  <li key={entry.id} className={`s0-kb-entry is-${entry.status}`}>
                    <div className="s0-kb-entry-head">
                      <span className="s0-kb-entry-path" title={entry.path}>
                        {entry.path}
                      </span>
                      <span className={`s0-kb-entry-status is-${entry.status}`}>
                        {KB_ENTRY_STATUS_LABELS[entry.status] || entry.status}
                      </span>
                    </div>
                    <div className="s0-kb-entry-meta">
                      <span>已存 {entry.storedChars} 字</span>
                      {entry.reason ? (
                        <span className="s0-kb-entry-reason">{entry.reason}</span>
                      ) : entry.status !== "indexed" ? (
                        <span className="s0-kb-entry-reason">未提供具体原因</span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="s0-hint">还没有条目明细，解析完成后会显示在这里。</p>
            )}
            {detailRestCount > 0 ? (
              <p className="s0-hint">其余 {detailRestCount} 项见解析统计</p>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
