import { Icon } from "@/icons";
import type { StrategyPlan } from "@/types/workshop";
import type { PreparationState } from "@shared/preparation";
import {
  buildStrategyStatsInput,
  computeStrategyOptionStats,
} from "@shared/strategy-input";

export type StrategyDetailKind =
  | "facts"
  | "boundaries"
  | "evidence"
  | "coverage"
  | "questions";

export interface StrategyComparisonProps {
  plan: StrategyPlan;
  preparation?: PreparationState | null;
  selectedId?: string;
  running: boolean;
  locked?: boolean;
  lockReasonId?: string;
  onChoose: (strategyId: string) => void;
  onOpenDetail: (optionId: string, detail: StrategyDetailKind) => void;
}

export function StrategyComparison({
  plan,
  preparation = null,
  selectedId,
  running,
  locked = false,
  lockReasonId,
  onChoose,
  onOpenDetail,
}: StrategyComparisonProps) {
  const statsInput = buildStrategyStatsInput(plan, preparation);
  return (
    <div className="strategy-options" aria-label="三套患教策略对比">
      {plan.options.map((option, index) => {
        const active = selectedId === option.id;
        const recommended = plan.recommendedId === option.id;
        const stats = computeStrategyOptionStats(option, statsInput);
        const evidenceLabel = stats.evidenceCount > 0
          ? `查看事实、边界与 ${stats.evidenceCount} 条依据`
          : "查看事实与边界";
        const questionPrimary =
          stats.questions[0]?.text || option.patientQuestionFocus || "未关联患者问题";
        const boundarySummary =
          stats.boundaries[0] ||
          stats.restrictions[0]?.text ||
          "查看当前策略需要遵循的合规使用限制";
        return (
          <article
            key={option.id}
            className={`strategy-card ${active ? "selected" : ""}`}
            data-strategy-id={option.id}
            aria-current={active ? "true" : undefined}
          >
            <div className="strategy-card-top">
              <span className="strategy-card-index">{String(index + 1).padStart(2, "0")}</span>
              {recommended && <span className="strategy-recommend-badge">推荐</span>}
              {active && (
                <span className="strategy-chosen-badge">
                  <Icon name="checkMark" size={12} />
                  已选择
                </span>
              )}
            </div>
            <h3>{option.name}</h3>
            {option.tagline ? <p className="strategy-tagline">{option.tagline}</p> : null}
            {option.coreMessage ? (
              <blockquote className="strategy-quote">{option.coreMessage}</blockquote>
            ) : null}
            <div className="strategy-metrics" aria-label="策略关联与覆盖信息">
              <button
                type="button"
                className="strategy-metric is-wide is-question"
                data-strategy-metric="questions"
                aria-label={`查看患者问题详情：${option.name}`}
                onClick={() => onOpenDetail(option.id, "questions")}
              >
                <span className="strategy-metric-label">患者问题</span>
                <strong className="strategy-metric-value">{questionPrimary}</strong>
                <small>
                  {stats.questions.length
                    ? `主要回答 ${stats.questions.length} 个患者问题`
                    : "点击查看关联详情"}
                </small>
              </button>
              <button
                type="button"
                className="strategy-metric"
                data-strategy-metric="coverage"
                aria-label={`查看核心信息覆盖详情：${option.name}`}
                onClick={() => onOpenDetail(option.id, "coverage")}
              >
                <span className="strategy-metric-label">核心信息覆盖</span>
                <strong className="strategy-metric-value">
                  已覆盖 {stats.coreCoveredCount}/{stats.coreTotalCount} 条核心信息
                </strong>
                <small>查看原始信息与策略表达对应关系</small>
              </button>
              <button
                type="button"
                className="strategy-metric"
                data-strategy-metric="geo"
                aria-label={`查看 GEO 问题关联详情：${option.name}`}
                onClick={() => onOpenDetail(option.id, "questions")}
              >
                <span className="strategy-metric-label">GEO问题关联</span>
                <strong className="strategy-metric-value">
                  已关联 {stats.geoQuestions.length} 条GEO患者问题
                </strong>
                <small>来源 GEO 的患者问题</small>
              </button>
              <button
                type="button"
                className="strategy-metric"
                data-strategy-metric="evidence"
                aria-label={`查看医学依据详情：${option.name}`}
                onClick={() => onOpenDetail(option.id, "evidence")}
              >
                <span className="strategy-metric-label">资料依据</span>
                <strong className="strategy-metric-value">
                  已参考 {stats.evidenceCount} 条资料依据
                </strong>
                <small>
                  {stats.referenceCount > 0 ? `已纳入 ${stats.referenceCount} 份上传资料 · ` : ""}
                  打开原文与追溯
                </small>
              </button>
              <button
                type="button"
                className="strategy-metric"
                data-strategy-metric="boundaries"
                aria-label={`查看医学边界详情：${option.name}`}
                onClick={() => onOpenDetail(option.id, "boundaries")}
              >
                <span className="strategy-metric-label">医学边界</span>
                <strong className="strategy-metric-value">
                  {stats.boundaries.length
                    ? `${stats.boundaries.length} 项边界与限制`
                    : "查看合规使用限制"}
                </strong>
                <small className="strategy-metric-clamp">{boundarySummary}</small>
              </button>
            </div>
            {(option.storyScene || option.takeaway) ? (
              <div className="strategy-trace-lines">
                {option.storyScene ? (
                  <p><span>故事 / 场景</span>{option.storyScene}</p>
                ) : null}
                {option.takeaway ? (
                  <p><span>希望记住</span>{option.takeaway}</p>
                ) : null}
              </div>
            ) : null}
            <div className="strategy-fields">
              <div className="strategy-field">
                <span className="strategy-field-label">核心洞察</span>
                <p>{option.insight || "—"}</p>
              </div>
              <div className="strategy-field">
                <span className="strategy-field-label">教育目标</span>
                <p>{option.objective || "—"}</p>
              </div>
            </div>
            <div className="strategy-card-bottom">
              <p className="strategy-best-for" title={option.bestFor || option.audience || ""}>
                <span>适合人群 / 场景</span>
                {option.bestFor || option.audience || "—"}
              </p>
              <button
                type="button"
                className="strategy-evidence-link"
                onClick={() => onOpenDetail(option.id, "facts")}
                aria-label={`${evidenceLabel}：${option.name}`}
              >
                <span>{evidenceLabel}</span>
                <span aria-hidden="true">↗</span>
              </button>
              <button
                type="button"
                className={`strategy-choose-btn ${active ? "is-selected" : ""} ${locked && !active ? "is-locked" : ""}`}
                disabled={active || running || locked}
                title={!active && locked ? "已有后续内容，暂不可切换患教策略" : undefined}
                aria-describedby={!active && locked ? lockReasonId : undefined}
                onClick={() => onChoose(option.id)}
              >
                {active ? (
                  <>
                    <Icon name="checkMark" size={15} />
                    已作为后续创作基准
                  </>
                ) : locked ? (
                  "已有后续内容，暂不可切换"
                ) : (
                  "选择这套策略"
                )}
              </button>
            </div>
          </article>
        );
      })}
    </div>
  );
}

export default StrategyComparison;
