import { useMemo } from "react";
import { buildReferenceBreakdown } from "@shared/reference-breakdown";
import type {
  ReferenceBreakdown,
  ReferenceCitation,
  ReferenceEvidenceCard,
  ReferenceExtractedInfo,
} from "@shared/reference-breakdown";
import type {
  PreparationCoreMessagePoint,
  PreparationReference,
  PreparationState,
} from "@shared/preparation";
import { UniversalLink } from "@lark-apaas/client-toolkit/components/UniversalLink";
import { Icon } from "@/icons";
import "./evidence-buckets.css";

const SOURCE_KIND_LABELS: Record<ReferenceEvidenceCard["source"], string> = {
  rule: "规则匹配（rule）",
  ai: "AI 语义提取（ai）",
  fallback: "原文摘录（fallback）",
};

const sourceKindLabel = (kind: ReferenceEvidenceCard["source"]): string =>
  SOURCE_KIND_LABELS[kind] || "规则匹配（rule）";

const toneOf = (card: ReferenceEvidenceCard): string => {
  if (card.verified) return "ok";
  if (card.status === "PARTIAL" || card.status === "SUPPORTED") return "warn";
  return "idle";
};

const citationSourceLabel = (citation: ReferenceCitation): string => {
  if (citation.locator) return citation.locator;
  return citation.source === "metadata" ? "页面题录" : "正文参考文献";
};

const coreMessageLabels = (ids: string[], mapping: Map<string, string>): string[] => {
  const labels: string[] = [];
  for (const raw of ids) {
    const value = String(raw || "").trim();
    if (!value) continue;
    const label = mapping.get(value) || value;
    if (!labels.includes(label)) labels.push(label);
  }
  return labels;
};

interface EvidenceCardProps {
  card: ReferenceEvidenceCard;
  corePointMapping: Map<string, string>;
}

function EvidenceCard({ card, corePointMapping }: EvidenceCardProps) {
  const labels = coreMessageLabels(card.relatedMessages, corePointMapping);
  const tone = toneOf(card);
  const verifyNote = card.verified
    ? `已核实：原文摘录可逐字定位，核实状态「${card.statusLabel}」，来源已核验。`
    : card.note || `待核实：当前状态「${card.statusLabel}」，尚未同时满足原文定位与来源核实。`;
  return (
    <li className={`eb-card is-${tone}`}>
      <div className="eb-card-head">
        <span className={`eb-flag is-${tone}`}>{card.statusLabel}</span>
        <span className="eb-source-kind">{sourceKindLabel(card.source)}</span>
        <span className="eb-card-id">{card.evidenceId}</span>
      </div>
      {card.claim ? (
        <div className="eb-card-block">
          <span className="eb-label">支持的医学信息</span>
          <p className="eb-claim">{card.claim}</p>
        </div>
      ) : null}
      {card.quote ? (
        <div className="eb-card-block">
          <span className="eb-label">原文摘录</span>
          <blockquote className="eb-quote">{card.quote}</blockquote>
        </div>
      ) : null}
      {card.sourceTitle || card.publisher || card.locationLabel || card.url ? (
        <div className="eb-card-source">
          {card.sourceTitle ? <span className="eb-source-title">{card.sourceTitle}</span> : null}
          {card.publisher ? <span>{card.publisher}</span> : null}
          {card.locationLabel ? <span>{card.locationLabel}</span> : null}
          {card.url ? (
            <UniversalLink
              to={card.url}
              target="_blank"
              rel="noreferrer noopener"
              className="eb-url"
            >
              {card.url}
            </UniversalLink>
          ) : null}
        </div>
      ) : null}
      {labels.length ? (
        <p className="eb-related">
          关联核心信息：
          {labels.map((label: string) => (
            <span key={label} className="eb-core-tag">
              {label}
            </span>
          ))}
        </p>
      ) : null}
      {card.note ? <p className="eb-item-note">{card.note}</p> : null}
      <details className="eb-details">
        <summary>出处详情</summary>
        <dl className="eb-detail-list">
          {card.sourceTitle ? (
            <div>
              <dt>来源标题</dt>
              <dd>{card.sourceTitle}</dd>
            </div>
          ) : null}
          {card.publisher ? (
            <div>
              <dt>发布机构</dt>
              <dd>{card.publisher}</dd>
            </div>
          ) : null}
          {card.url ? (
            <div>
              <dt>原文链接</dt>
              <dd>
                <UniversalLink
                  to={card.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="eb-url"
                >
                  {card.url}
                </UniversalLink>
              </dd>
            </div>
          ) : null}
          {card.locationLabel ? (
            <div>
              <dt>位置 / 页码</dt>
              <dd>{card.locationLabel}</dd>
            </div>
          ) : null}
          {card.quote ? (
            <div>
              <dt>原文摘录</dt>
              <dd>
                <blockquote className="eb-quote">{card.quote}</blockquote>
              </dd>
            </div>
          ) : null}
          <div>
            <dt>提取方式</dt>
            <dd>{sourceKindLabel(card.source)}</dd>
          </div>
          <div>
            <dt>核实状态</dt>
            <dd>{verifyNote}</dd>
          </div>
        </dl>
      </details>
    </li>
  );
}

export function EvidenceBuckets({
  reference,
  prep,
  className,
}: {
  reference: PreparationReference;
  prep?: PreparationState;
  className?: string;
}) {
  const breakdown: ReferenceBreakdown = useMemo(
    () => buildReferenceBreakdown(reference, prep),
    [reference, prep],
  );
  const corePointMapping: Map<string, string> = useMemo(() => {
    const mapping = new Map<string, string>();
    const points: PreparationCoreMessagePoint[] = prep ? prep.coreInfo.coreMessagePoints : [];
    points.forEach((point: PreparationCoreMessagePoint, index: number) => {
      const code = `M${String(index + 1).padStart(2, "0")}`;
      mapping.set(point.id, code);
      mapping.set(code, code);
      mapping.set(code.toLowerCase(), code);
      mapping.set(`M${index + 1}`, code);
    });
    return mapping;
  }, [prep]);
  const { counts, extracted, citations, verified, pending } = breakdown;
  return (
    <section
      className={`eb-root${className ? ` ${className}` : ""}`}
      aria-label={`资料依据分层 · ${reference.title || "未命名资料"}`}
    >
      <div className="eb-counts" aria-label="依据分层计数">
        <span className="eb-count is-extracted">
          已提取信息 <strong>{counts.extracted}</strong>
        </span>
        <span className="eb-count is-citations">
          文献题录 <strong>{counts.citations}</strong>
        </span>
        <span className="eb-count is-verified">
          已核实依据 <strong>{counts.verified}</strong>
        </span>
        <span className="eb-count is-pending">
          待核实信息 <strong>{counts.pending}</strong>
        </span>
      </div>

      <p className="eb-notice">
        <Icon name="alert" size={13} className="eb-notice-icon" />
        <span>
          识别不等于核实：以下「已提取信息」「文献题录」只是识别结果，只有能在原文逐字定位且来源已核实的摘录才计入「已核实依据」。
        </span>
      </p>

      {breakdown.sourceStatusNote ? (
        <p className="eb-source-note">
          <Icon name="clock" size={13} className="eb-notice-icon" />
          <span>{breakdown.sourceStatusNote}</span>
        </p>
      ) : null}

      {!breakdown.hasContent ? (
        <p className="eb-empty">尚未读取到正文</p>
      ) : (
        <>
          <section className="eb-section" aria-label="已提取信息">
            <h5 className="eb-section-title">
              已提取信息 <span className="eb-section-count">{counts.extracted}</span>
            </h5>
            {extracted.length ? (
              <ul className="eb-list">
                {extracted.map((item: ReferenceExtractedInfo) => (
                  <li key={item.id} className="eb-item">
                    <div className="eb-item-head">
                      <span className={`eb-kind is-${item.kind}`}>
                        {item.kind === "claim" ? "信息点（claim）" : "原文摘录（excerpt）"}
                      </span>
                      {item.locationLabel ? (
                        <span className="eb-location">{item.locationLabel}</span>
                      ) : null}
                    </div>
                    <p className="eb-item-text">{item.text}</p>
                    {item.note ? <p className="eb-item-note">{item.note}</p> : null}
                    <details className="eb-details">
                      <summary>出处详情</summary>
                      <dl className="eb-detail-list">
                        <div>
                          <dt>资料标题</dt>
                          <dd>{reference.title || "未命名资料"}</dd>
                        </div>
                        {item.locationLabel ? (
                          <div>
                            <dt>位置</dt>
                            <dd>{item.locationLabel}</dd>
                          </div>
                        ) : null}
                        <div>
                          <dt>提取类型</dt>
                          <dd>
                            {item.kind === "claim" ? "信息点（claim）" : "原文摘录（excerpt）"}
                          </dd>
                        </div>
                        {reference.url ? (
                          <div>
                            <dt>原文链接</dt>
                            <dd>
                              <UniversalLink
                                to={reference.url}
                                target="_blank"
                                rel="noreferrer noopener"
                                className="eb-url"
                              >
                                {reference.url}
                              </UniversalLink>
                            </dd>
                          </div>
                        ) : null}
                        {reference.sourceVerification.doi || reference.sourceVerification.pmid ? (
                          <div>
                            <dt>文献标识</dt>
                            <dd>
                              {[
                                reference.sourceVerification.doi
                                  ? `DOI：${reference.sourceVerification.doi}`
                                  : "",
                                reference.sourceVerification.pmid
                                  ? `PMID：${reference.sourceVerification.pmid}`
                                  : "",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </dd>
                          </div>
                        ) : null}
                        <div>
                          <dt>核实状态</dt>
                          <dd>{item.note || "已从正文提取，尚未核实原文"}</dd>
                        </div>
                      </dl>
                    </details>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="eb-section-empty">暂未从这份资料中提取到信息。</p>
            )}
          </section>

          <section className="eb-section" aria-label="文献题录">
            <h5 className="eb-section-title">
              文献题录 <span className="eb-section-count">{counts.citations}</span>
            </h5>
            {citations.length ? (
              <ul className="eb-list">
                {citations.map((citation: ReferenceCitation) => (
                  <li
                    key={citation.id}
                    className={`eb-item is-citation${citation.verified ? " is-verified" : ""}`}
                  >
                    <div className="eb-item-head">
                      <span className="eb-kind is-citation">{citationSourceLabel(citation)}</span>
                      <span className={`eb-flag ${citation.verified ? "is-ok" : "is-idle"}`}>
                        {citation.verified ? "已核实" : "未核实"}
                      </span>
                    </div>
                    <p className="eb-citation-label">{citation.label}</p>
                    {citation.authors || citation.year || citation.title ? (
                      <dl className="eb-citation-meta">
                        {citation.authors ? (
                          <div>
                            <dt>作者</dt>
                            <dd>{citation.authors}</dd>
                          </div>
                        ) : null}
                        {citation.year ? (
                          <div>
                            <dt>年份</dt>
                            <dd>{citation.year}</dd>
                          </div>
                        ) : null}
                        {citation.title ? (
                          <div>
                            <dt>标题</dt>
                            <dd>{citation.title}</dd>
                          </div>
                        ) : null}
                      </dl>
                    ) : null}
                    {citation.verified ? (
                      <p className="eb-item-note">来源已核验，题录与来源标识匹配</p>
                    ) : citation.note ? (
                      <p className="eb-item-note">{citation.note}</p>
                    ) : null}
                    <details className="eb-details">
                      <summary>出处详情</summary>
                      <dl className="eb-detail-list">
                        <div>
                          <dt>题录原文</dt>
                          <dd>{citation.label}</dd>
                        </div>
                        <div>
                          <dt>识别位置</dt>
                          <dd>{citationSourceLabel(citation)}</dd>
                        </div>
                        <div>
                          <dt>资料标题</dt>
                          <dd>{reference.title || "未命名资料"}</dd>
                        </div>
                        {reference.url ? (
                          <div>
                            <dt>原文链接</dt>
                            <dd>
                              <UniversalLink
                                to={reference.url}
                                target="_blank"
                                rel="noreferrer noopener"
                                className="eb-url"
                              >
                                {reference.url}
                              </UniversalLink>
                            </dd>
                          </div>
                        ) : null}
                        {reference.sourceVerification.doi || reference.sourceVerification.pmid ? (
                          <div>
                            <dt>文献标识</dt>
                            <dd>
                              {[
                                reference.sourceVerification.doi
                                  ? `DOI：${reference.sourceVerification.doi}`
                                  : "",
                                reference.sourceVerification.pmid
                                  ? `PMID：${reference.sourceVerification.pmid}`
                                  : "",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </dd>
                          </div>
                        ) : null}
                        <div>
                          <dt>核实状态</dt>
                          <dd>
                            {citation.verified
                              ? "已核实：题录与来源标识匹配"
                              : citation.note || "未核实：仅识别到题录，尚未核实原文"}
                          </dd>
                        </div>
                      </dl>
                    </details>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="eb-section-empty">未在页面题录或正文参考文献中识别到题录。</p>
            )}
          </section>

          <section className="eb-section" aria-label="已核实依据">
            <h5 className="eb-section-title">
              已核实依据 <span className="eb-section-count">{counts.verified}</span>
            </h5>
            {verified.length ? (
              <ul className="eb-list">
                {verified.map((card: ReferenceEvidenceCard) => (
                  <EvidenceCard key={card.id} card={card} corePointMapping={corePointMapping} />
                ))}
              </ul>
            ) : (
              <div className="eb-section-empty">
                <strong>暂未核实到原文支持的直接依据</strong>
                <span>
                  识别到的内容尚不满足「原文可逐字定位且来源已核实」，未计入已核实依据。
                </span>
              </div>
            )}
          </section>

          <section className="eb-section" aria-label="待核实信息">
            <h5 className="eb-section-title">
              待核实信息 <span className="eb-section-count">{counts.pending}</span>
            </h5>
            {pending.length ? (
              <ul className="eb-list">
                {pending.map((card: ReferenceEvidenceCard) => (
                  <EvidenceCard key={card.id} card={card} corePointMapping={corePointMapping} />
                ))}
              </ul>
            ) : (
              <p className="eb-section-empty">没有待核实项</p>
            )}
          </section>
        </>
      )}
    </section>
  );
}
