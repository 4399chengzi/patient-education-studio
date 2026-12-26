import {
  FINDING_CATEGORY_LABELS,
  FINDING_LEVEL_LABELS,
  PRECHECK_STATUS_LABELS,
  REFERENCE_KIND_LABELS,
  type PreparationFinding,
  type PreparationReference,
  type PreparationState,
  type PreparationSourceCheck,
} from "@shared/preparation";
import type {
  MaterialComplianceIssue,
  MaterialIssueResolutionAction,
} from "@shared/material-compliance";
import { Icon } from "@/icons";
import { MaterialCompliancePanel } from "./MaterialCompliancePanel";
import { PrecheckProgress } from "./PrecheckProgress";

interface PrecheckSectionProps {
  prep: PreparationState;
  busy: boolean;
  locked: boolean;
  onRun: () => void;
  onResolveIssue?: (
    issueId: string,
    action: MaterialIssueResolutionAction,
    note?: string,
  ) => Promise<boolean>;
  onApplySuggestion?: (issueId: string) => Promise<boolean>;
  onLocateIssue?: (
    issue: MaterialComplianceIssue,
    action: "locate" | "supplement" | "edit",
  ) => void;
}

export function PrecheckSection({
  prep,
  busy,
  locked,
  onRun,
  onResolveIssue,
  onApplySuggestion,
  onLocateIssue,
}: PrecheckSectionProps) {
  const summary = prep.precheck;
  const ran = Boolean(summary.ranAt);
  const job = prep.precheckJob;
  const running = job?.status === "running";
  const failed = job?.status === "failed";
  const engineLabel =
    summary.engine === "rules+ai"
      ? "确定性规则 + AI 语义审核"
      : summary.engine === "ai"
        ? "AI 语义审核"
        : "确定性规则审核";
  return (
    <section className="prep-section" id="prep-precheck" aria-labelledby="prep-precheck-title">
      <header className="prep-section-head">
        <div>
          <span className="prep-index">00.4</span>
          <h3 id="prep-precheck-title">资料合规预审</h3>
          <p>逐份核验资料来源、医学依据与合规风险，并检查内部资料授权有效性；通过后才能确认创作需求。</p>
        </div>
        <div className="prep-section-actions">
          <button
            type="button"
            className="prep-btn prep-btn-primary"
            onClick={onRun}
            disabled={locked || busy || running || !prep.references.length}
            aria-busy={running || busy}
            title={!prep.references.length ? "请先添加至少一份参考资料" : undefined}
          >
            {running
              ? "资料预审中…"
              : failed
                ? "重试资料合规预审"
                : ran
                  ? "重新运行合规预审"
                  : "开始资料合规预审"}
          </button>
        </div>
      </header>

      {job && job.status !== "completed" ? (
        <PrecheckProgress job={job} onRetry={onRun} retryDisabled={locked || busy} />
      ) : null}

      {running ? null : ran ? (
        <div className="prep-precheck-summary">
          <div className="prep-precheck-stat">
            <span>已检查</span>
            <strong>{summary.checked}</strong>
          </div>
          <div className="prep-precheck-stat is-ok">
            <span>已通过</span>
            <strong>{summary.passed}</strong>
          </div>
          <div className="prep-precheck-stat is-warn">
            <span>有提醒</span>
            <strong>{summary.warning}</strong>
          </div>
          <div className="prep-precheck-stat is-danger">
            <span>需处理</span>
            <strong>{summary.blocked}</strong>
          </div>
          <p className="prep-precheck-engine">
            {summary.ranAt ? new Date(summary.ranAt).toLocaleString("zh-CN") : ""} · {engineLabel}
            {summary.llmNote ? ` · ${summary.llmNote}` : ""}
          </p>
        </div>
      ) : (
        <div className="prep-empty">
          <strong>尚未运行资料合规预审</strong>
          <p>添加参考资料后点击「开始资料合规预审」，系统会按真实审核阶段核验来源、医学依据、合规表达与授权边界。</p>
        </div>
      )}

      {running ? null : (
        <MaterialCompliancePanel
          assessment={prep.materialCompliance}
          references={prep.references}
          coreMessagePoints={prep.coreInfo.coreMessagePoints}
          busy={busy || locked}
          onResolveIssue={locked ? undefined : onResolveIssue}
          onApplySuggestion={locked ? undefined : onApplySuggestion}
          onRerunPrecheck={locked ? undefined : onRun}
          onLocateIssue={locked ? undefined : onLocateIssue}
        />
      )}

      <div className="prep-precheck-list">
        {prep.references.map((reference: PreparationReference) => (
          <article
            key={reference.id}
            className={`prep-precheck-card is-${reference.precheck.status}`}
            data-reference-id={reference.id}
          >
            <header className="prep-precheck-card-head">
              <div>
                <strong>{reference.title}</strong>
                <span className="prep-reference-meta">
                  {REFERENCE_KIND_LABELS[reference.kind]}
                  {reference.included ? " · 纳入策略依据" : " · 未纳入策略依据"}
                </span>
              </div>
              <span className={`prep-chip prep-status-${reference.precheck.status}`}>
                {PRECHECK_STATUS_LABELS[reference.precheck.status]}
              </span>
            </header>
            {reference.precheck.sourceChecks.length ? (
              <ul className="prep-check-list" aria-label="来源与授权核验项">
                {reference.precheck.sourceChecks.map((check: PreparationSourceCheck) => (
                  <li key={check.key} className={check.passed ? "is-pass" : "is-fail"}>
                    <span aria-hidden="true">{check.passed ? <Icon name="check" size={12} /> : "!"}</span>
                    <span>
                      {check.label}
                      {check.note ? `：${check.note}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {reference.precheck.findings.length ? (
              <ul className="prep-finding-list">
                {reference.precheck.findings.map((finding: PreparationFinding) => (
                  <li key={finding.id} className={`prep-finding is-${finding.level}`}>
                    <div className="prep-finding-head">
                      <span className={`prep-chip prep-level-${finding.level}`}>
                        {FINDING_LEVEL_LABELS[finding.level]}
                      </span>
                      <span className="prep-chip is-muted">
                        {FINDING_CATEGORY_LABELS[finding.category]}
                      </span>
                      <span className="prep-finding-source">
                        {finding.source === "llm" ? "AI 语义复核" : "规则检查"}
                      </span>
                    </div>
                    <p className="prep-finding-message">{finding.message}</p>
                    {finding.quote ? <blockquote>{finding.quote}</blockquote> : null}
                    {finding.suggestion ? (
                      <p className="prep-finding-suggestion">建议：{finding.suggestion}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : reference.precheck.status !== "pending" ? (
              <p className="prep-reference-summary is-ok">未发现需要处理的问题</p>
            ) : null}
            {reference.precheck.status === "pending" ? (
              <p className="prep-reference-meta">等待运行预审</p>
            ) : null}
          </article>
        ))}
      </div>
    </section>
  );
}
