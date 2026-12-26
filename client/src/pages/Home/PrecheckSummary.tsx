import {
  PRECHECK_CATEGORY_LABELS,
  type PrecheckState,
} from "@shared/compliance-precheck";
import { stamp } from "./panel-ui";

export interface PrecheckSummaryProps {
  precheck?: PrecheckState | null;
}

export function PrecheckSummary({ precheck }: PrecheckSummaryProps) {
  const report = precheck?.report || null;
  const submission = precheck?.submission || null;
  if (!report && !submission) return null;
  const summary = submission
    ? { high: submission.high, medium: submission.medium, passed: submission.passed }
    : {
        high: report?.summary.high ?? 0,
        medium: report?.summary.medium ?? 0,
        passed: report?.summary.passed ?? 0,
      };
  const ignored = submission?.ignored?.length
    ? submission.ignored
    : submission
      ? []
      : precheck?.ignoredHighRisks || [];
  const ignoreReason = submission?.ignoreReason || "";
  return (
    <section className="rvd-precheck" aria-label="提交前医学合规自检">
      <header className="rvd-precheck-head">
        <div>
          <span className="rvd-precheck-kicker">COMPLIANCE PRE-CHECK</span>
          <h3>提交前医学合规自检</h3>
          <p>
            {submission
              ? `提交于 ${stamp(submission.at)} · 规则词库 + 大模型语义双层校验`
              : `最近自检于 ${stamp(report?.ranAt || undefined)}`}
          </p>
        </div>
        <span
          className={`rvd-precheck-status ${
            summary.high > 0 ? "high" : summary.medium > 0 ? "medium" : "pass"
          }`}
        >
          {summary.high > 0
            ? `高风险 ${summary.high} 项`
            : summary.medium > 0
              ? `中风险 ${summary.medium} 项`
              : "自检通过"}
        </span>
      </header>
      <div className="rvd-precheck-stats">
        <div className="rvd-precheck-stat high">
          <span>高风险</span>
          <strong>{summary.high}</strong>
        </div>
        <div className="rvd-precheck-stat medium">
          <span>中风险</span>
          <strong>{summary.medium}</strong>
        </div>
        <div className="rvd-precheck-stat pass">
          <span>通过维度</span>
          <strong>{summary.passed}/4</strong>
        </div>
      </div>
      {ignored.length > 0 ? (
        <div className="rvd-precheck-ignored">
          <strong>已记录 {ignored.length} 项高风险忽略原因，请审核时重点核对</strong>
          {ignoreReason ? (
            <p className="rvd-precheck-ignore-reason">忽略说明：{ignoreReason}</p>
          ) : null}
          <ul>
            {ignored.map((item, index) => (
              <li key={`${item.findingId}-${index}`}>
                <span className="rvd-precheck-tag">
                  {PRECHECK_CATEGORY_LABELS[item.category] || "合规风险"}
                </span>
                <p className="rvd-precheck-original">{item.original}</p>
                <p className="rvd-precheck-reason">忽略原因：{item.reason}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="rvd-precheck-ok">提交时无未处理的高风险项。</p>
      )}
      {report?.engine?.llmNote && !report.engine.llm ? (
        <p className="rvd-precheck-engine">{report.engine.llmNote}</p>
      ) : null}
    </section>
  );
}
