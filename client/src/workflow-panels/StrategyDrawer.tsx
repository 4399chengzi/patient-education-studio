import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/icons";
import { lockPageScroll, unlockPageScroll } from "@/pages/Home/Modal";
import type { ProjectSource, StrategyPlan } from "@/types/workshop";
import type { PreparationState } from "@shared/preparation";
import {
  buildStrategyStatsInput,
  computeStrategyOptionStats,
  STRATEGY_RESTRICTION_TYPE_LABELS,
} from "@shared/strategy-input";
import { EvidenceTraceList } from "@/preparation/EvidenceTrace";

export type EvidenceTab = "facts" | "boundaries" | "evidence";

export type StrategyDrawerRequest =
  | { kind: "sources" }
  | { kind: "evidence"; optionId: string; tab?: EvidenceTab };

export interface StrategyDrawerProps {
  request: StrategyDrawerRequest | null;
  plan: StrategyPlan | null;
  sources?: ProjectSource[];
  preparation?: PreparationState | null;
  onClose: () => void;
}

const EVIDENCE_TABS: Array<{ key: EvidenceTab; label: string }> = [
  { key: "facts", label: "必须讲清" },
  { key: "boundaries", label: "医学边界" },
  { key: "evidence", label: "关键依据原文" },
];

function renderList(items: string[], emptyText: string, className: string): ReactNode {
  if (!items.length) return <p className="strategy-drawer-empty">{emptyText}</p>;
  return (
    <ol className={className}>
      {items.map((item, index) => (
        <li key={`${item}-${index}`}>
          <span className="strategy-drawer-index">{String(index + 1).padStart(2, "0")}</span>
          <p>{item}</p>
        </li>
      ))}
    </ol>
  );
}

export function StrategyDrawer({ request, plan, sources = [], preparation = null, onClose }: StrategyDrawerProps) {
  const [activeTab, setActiveTab] = useState<EvidenceTab>("facts");
  const drawerRef = useRef<HTMLElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const open = Boolean(request);
  const requestKey = request
    ? request.kind === "sources"
      ? "sources"
      : `evidence:${request.optionId}:${request.tab || "facts"}`
    : "";

  useEffect(() => {
    if (!requestKey) return;
    setActiveTab(request && request.kind === "evidence" ? request.tab || "facts" : "facts");
  }, [requestKey]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lockPageScroll();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    document.addEventListener("keydown", onKeyDown, true);
    const timer = window.setTimeout(() => drawerRef.current?.focus({ preventScroll: true }), 30);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown, true);
      unlockPageScroll();
      previousFocusRef.current?.focus({ preventScroll: true });
    };
  }, [open]);

  if (!request || typeof document === "undefined") return null;

  const isSources = request.kind === "sources";
  const option = request.kind === "evidence"
    ? plan?.options.find((item) => item.id === request.optionId) || null
    : null;
  if (!isSources && !option) return null;
  const optionIndex = option && plan ? plan.options.findIndex((item) => item.id === option.id) : -1;
  const facts = option?.facts || [];
  const boundaries = option?.boundaries || [];
  const evidence = option?.evidence || [];
  const structure = option?.structure || [];
  const prohibited = option?.prohibitedContent || [];
  const statsInput = buildStrategyStatsInput(plan, preparation);
  const optionStats = option ? computeStrategyOptionStats(option, statsInput) : null;
  const structured = Boolean(plan?.input);
  const allTraceEvidence = preparation?.materialCompliance?.evidence || [];
  const optionTraceEvidence = structured
    ? optionStats?.evidence || []
    : allTraceEvidence.length
      ? allTraceEvidence
      : optionStats?.evidence || [];
  const traceReferences = preparation?.references || [];
  const traceCorePoints = preparation?.coreInfo.coreMessagePoints || [];
  const traceMaterials = preparation?.materialCompliance?.materials || [];
  const restrictions = plan?.input?.usageRestrictions || [];
  const counts: Record<EvidenceTab, number> = {
    facts: facts.length + structure.length,
    boundaries: boundaries.length + prohibited.length + restrictions.length,
    evidence: structured
      ? optionStats?.evidenceCount || 0
      : allTraceEvidence.length || evidence.length,
  };
  const sourceSummary = plan?.sourceSummary?.trim() || "";

  const tabBody = (): ReactNode => {
    if (!option) return null;
    if (activeTab === "facts") {
      return (
        <div className="strategy-drawer-panel" role="tabpanel" id="strategy-drawer-panel-facts">
          {structure.length > 0 && (
            <section className="strategy-drawer-section">
              <h3>内容结构</h3>
              {renderList(structure, "暂无内容结构", "strategy-drawer-list is-plain")}
            </section>
          )}
          <section className="strategy-drawer-section">
            <h3>必须讲清</h3>
            {renderList(facts, "这套策略暂无必须讲清的要点。", "strategy-drawer-list")}
          </section>
        </div>
      );
    }
    if (activeTab === "boundaries") {
      return (
        <div className="strategy-drawer-panel" role="tabpanel" id="strategy-drawer-panel-boundaries">
          {prohibited.length > 0 ? (
            <section className="strategy-drawer-section">
              <h3>本方案禁止出现</h3>
              <ul className="strategy-drawer-list is-boundaries">
                {prohibited.map((item, index) => (
                  <li key={`${item}-${index}`}>
                    <span className="strategy-drawer-boundary-dot" aria-hidden="true">
                      <Icon name="checkMark" size={12} />
                    </span>
                    <p>{item}</p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <section className="strategy-drawer-section">
            <h3>医学边界</h3>
            {boundaries.length > 0 ? (
              <ul className="strategy-drawer-list is-boundaries">
                {boundaries.map((item, index) => (
                  <li key={`${item}-${index}`}>
                    <span className="strategy-drawer-boundary-dot" aria-hidden="true">
                      <Icon name="checkMark" size={12} />
                    </span>
                    <p>{item}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="strategy-drawer-empty">这套策略暂无医学边界说明。</p>
            )}
          </section>
          {restrictions.length > 0 ? (
            <section className="strategy-drawer-section">
              <h3>STEP 00 合规使用限制</h3>
              <ul className="strategy-drawer-list is-boundaries">
                {restrictions.map((item, index) => (
                  <li key={`${item.type}-${index}`}>
                    <span className="strategy-drawer-boundary-dot" aria-hidden="true">
                      <Icon name="checkMark" size={12} />
                    </span>
                    <p>
                      <strong>{STRATEGY_RESTRICTION_TYPE_LABELS[item.type]}：</strong>
                      {item.text}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      );
    }
    return (
      <div className="strategy-drawer-panel" role="tabpanel" id="strategy-drawer-panel-evidence">
        {optionTraceEvidence.length > 0 ? (
          <section className="strategy-drawer-section">
            <h3>关键依据原文与证据追溯</h3>
            <p className="strategy-drawer-empty">
              {structured
                ? `本方案实际引用 ${optionTraceEvidence.length} 条有效医学依据（按证据 ID 关联动态计算）；原文摘录与 AI 提取的医学信息分开展示，可查看来源类型、发布机构、URL、页码或段落位置、资料版本、归属核心信息点与核验授权状态。`
                : "原文摘录与 AI 提取的医学信息分开展示；每条依据可查看来源类型、发布机构、URL、页码或段落位置、资料版本、归属核心信息点与核验授权状态。"}
            </p>
            <EvidenceTraceList
              evidence={optionTraceEvidence}
              references={traceReferences}
              coreMessagePoints={traceCorePoints}
              materials={traceMaterials}
            />
          </section>
        ) : evidence.length > 0 ? (
          <div className="strategy-drawer-evidence">
            {evidence.map((item, index) => (
              <blockquote key={`${item.source || "source"}-${index}`}>
                <span className="strategy-drawer-evidence-no">{String(index + 1).padStart(2, "0")}</span>
                {item.claim && <p className="strategy-drawer-claim">AI 提取的医学信息（非原文）：{item.claim}</p>}
                {item.quote && <p className="strategy-drawer-quote">原始摘录：{item.quote}</p>}
                {item.source && <cite>{item.source}</cite>}
              </blockquote>
            ))}
          </div>
        ) : (
          <p className="strategy-drawer-empty">这套策略暂无可追溯的关键依据原文。</p>
        )}
      </div>
    );
  };

  return createPortal(
    <div className="strategy-drawer-layer">
      <div
        className="strategy-drawer-scrim"
        aria-hidden="true"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      />
      <aside
        ref={drawerRef}
        className="strategy-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="strategy-drawer-title"
        tabIndex={-1}
      >
        <header className="strategy-drawer-head">
          <div className="strategy-drawer-head-copy">
            <span className="strategy-drawer-eyebrow">
              {isSources
                ? "SOURCE SUMMARY · 资料理解"
                : `STRATEGY EVIDENCE · 方案 ${String(Math.max(optionIndex + 1, 1)).padStart(2, "0")}`}
            </span>
            <h2 id="strategy-drawer-title">{isSources ? "资料理解" : option?.name || "策略依据"}</h2>
            {!isSources && option?.tagline ? <p>{option.tagline}</p> : null}
            {!isSources && option?.audience ? <p>适合人群：{option.audience}</p> : null}
          </div>
          <button
            type="button"
            className="strategy-drawer-close"
            aria-label={isSources ? "关闭资料理解" : "关闭策略依据"}
            title={isSources ? "关闭资料理解" : "关闭策略依据"}
            onClick={onClose}
          >
            <Icon name="close" size={18} />
          </button>
        </header>

        {isSources ? (
          <div className="strategy-drawer-body">
            {plan?.preparation ? (
              <>
                <section className="strategy-drawer-section">
                  <h3>STEP 00 已确认核心信息</h3>
                  {plan.preparation.coreInfo.productName ? (
                    <p className="strategy-drawer-summary">{plan.preparation.coreInfo.productName}</p>
                  ) : null}
                  {plan.preparation.coreInfo.coreMessages.length > 0 ? (
                    <ul className="strategy-drawer-list is-plain">
                      {plan.preparation.coreInfo.coreMessages.map((item, index) => (
                        <li key={item}><span className="strategy-drawer-index">{String(index + 1).padStart(2, "0")}</span><p>{item}</p></li>
                      ))}
                    </ul>
                  ) : null}
                  <p className="strategy-drawer-empty">
                    目标患者：{plan.preparation.coreInfo.targetPatients || "—"} · 患教目的：{plan.preparation.coreInfo.educationPurpose || "—"}
                  </p>
                </section>
                <section className="strategy-drawer-section">
                  <h3>已选择患者问题</h3>
                  {plan.preparation.patientQuestions.length > 0 ? (
                    <ul className="strategy-drawer-list is-plain">
                      {plan.preparation.patientQuestions.map((item, index) => (
                        <li key={item.id || item.text}><span className="strategy-drawer-index">{String(index + 1).padStart(2, "0")}</span><p>{item.text}</p></li>
                      ))}
                    </ul>
                  ) : (
                    <p className="strategy-drawer-empty">本次未选择患者问题。</p>
                  )}
                </section>
                <section className="strategy-drawer-section">
                  <h3>已核验参考资料</h3>
                  {plan.preparation.references.length > 0 ? (
                    <ul className="strategy-drawer-sources">
                      {plan.preparation.references.map((item) => (
                        <li key={item.id}>
                          <span className="strategy-drawer-source-icon" aria-hidden="true"><Icon name="file" size={16} /></span>
                          <div><strong>{item.title}</strong><small>{item.kind}</small></div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="strategy-drawer-empty">本次未纳入参考资料。</p>
                  )}
                </section>
                {allTraceEvidence.length > 0 ? (
                  <section className="strategy-drawer-section">
                    <h3>资料合规预审证据追溯</h3>
                    <EvidenceTraceList
                      evidence={allTraceEvidence}
                      references={traceReferences}
                      coreMessagePoints={traceCorePoints}
                      materials={traceMaterials}
                    />
                  </section>
                ) : null}
              </>
            ) : null}
            <section className="strategy-drawer-section">
              <h3>原资料摘要（AI 理解摘要，非原文引用）</h3>
              {sourceSummary ? (
                <p className="strategy-drawer-summary">{sourceSummary}</p>
              ) : (
                <p className="strategy-drawer-empty">当前资料没有生成文字摘要，可在下方查看已上传的资料文件。</p>
              )}
            </section>
            <section className="strategy-drawer-section">
              <h3>已上传资料</h3>
              {sources.length > 0 ? (
                <ul className="strategy-drawer-sources">
                  {sources.map((source) => (
                    <li key={source.id}>
                      <span className="strategy-drawer-source-icon" aria-hidden="true">
                        <Icon name="file" size={16} />
                      </span>
                      <div>
                        <strong>{source.name}</strong>
                        <small>{source.files?.length || 1} 个文件</small>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="strategy-drawer-empty">本次创作没有上传资料文件，策略依据来自创作需求本身。</p>
              )}
            </section>
          </div>
        ) : (
          <>
            <div className="strategy-drawer-tabs" role="tablist" aria-label="策略依据分类">
              {EVIDENCE_TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  id={`strategy-drawer-tab-${tab.key}`}
                  aria-selected={activeTab === tab.key}
                  aria-controls={`strategy-drawer-panel-${tab.key}`}
                  className={`strategy-drawer-tab ${activeTab === tab.key ? "is-active" : ""}`}
                  onClick={() => setActiveTab(tab.key)}
                >
                  <span>{tab.label}</span>
                  <em>{counts[tab.key]}</em>
                </button>
              ))}
            </div>
            <div className="strategy-drawer-body">{tabBody()}</div>
          </>
        )}
      </aside>
    </div>,
    document.body,
  );
}

export default StrategyDrawer;
