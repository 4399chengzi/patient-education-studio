import {
  FINDING_CATEGORY_LABELS,
  FINDING_LEVEL_LABELS,
  PRECHECK_STATUS_LABELS,
  REFERENCE_KIND_LABELS,
  preparationReadiness,
  type PreparationFinding,
  type PreparationReference,
  type PreparationSourceCheck,
  type PreparationState,
} from "@shared/preparation";
import { memo, useMemo } from "react";
import { REFERENCE_SOURCE_TYPE_SHORT_LABELS } from "@shared/reference-governance";
import type {
  MaterialComplianceIssue,
  MaterialIssueResolutionAction,
} from "@shared/material-compliance";
import { Icon } from "@/icons";
import { MaterialCompliancePanel } from "./MaterialCompliancePanel";
import { PrecheckProgress } from "./PrecheckProgress";

interface WorkbenchPrecheckModuleProps {
  prep: PreparationState;
  busyKey: string;
  coreDirty?: boolean;
  onRunPrecheck?: () => void;
  onResolveIssue?: (
    issueId: string,
    action: MaterialIssueResolutionAction,
    note?: string,
  ) => Promise<boolean>;
  onApplySuggestion?: (issueId: string) => Promise<boolean>;
  onApplySuggestions?: (issueIds: string[]) => Promise<boolean>;
  onLocateIssue?: (
    issue: MaterialComplianceIssue,
    action: "locate" | "supplement" | "edit",
  ) => void;
}

const findingIcon = (level: string): string =>
  level === "high" ? "alert" : level === "medium" ? "alert" : "clock";

function WorkbenchPrecheckModuleInner({
  prep,
  busyKey,
  coreDirty = false,
  onRunPrecheck,
  onResolveIssue,
  onApplySuggestion,
  onApplySuggestions,
  onLocateIssue,
}: WorkbenchPrecheckModuleProps) {
  const summary = prep.precheck;
  const ran = Boolean(summary.ranAt);
  const busy = Boolean(busyKey);
  const job = prep.precheckJob;
  const running = job?.status === "running";
  const failed = job?.status === "failed";
  const readiness = useMemo(() => preparationReadiness(prep), [prep]);
  const engineLabel =
    summary.engine === "rules+ai"
      ? "确定性规则 + AI 语义审核"
      : summary.engine === "ai"
        ? "AI 语义审核"
        : "确定性规则审核";

  if (running) {
    return (
      <div className="wb-precheck">
        {job ? <PrecheckProgress job={job} onRetry={onRunPrecheck} retryDisabled={busy} /> : null}
        <div className="wb-skeleton-lines" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      </div>
    );
  }

  if (!ran) {
    return (
      <div className="wb-precheck">
        {failed && job ? (
          <PrecheckProgress job={job} onRetry={onRunPrecheck} retryDisabled={busy} />
        ) : null}
        <div className="wb-empty">
          <span className="wb-empty-icon">
            <Icon name="check" size={20} />
          </span>
          <div>
            <strong>尚未运行资料合规预审</strong>
            <p>
              添加参考资料后，点击页面底部「开始资料预审」，系统会按真实审核阶段检查来源、医学依据、合规表达与授权边界。
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="wb-precheck">
      {failed && job ? (
        <PrecheckProgress job={job} onRetry={onRunPrecheck} retryDisabled={busy} />
      ) : null}
      <div className="wb-precheck-summary" aria-label="合规预审结果汇总">
        <div className="wb-stat">
          <span>已检查</span>
          <strong>{summary.checked}</strong>
        </div>
        <div className="wb-stat">
          <span>已通过</span>
          <strong>{summary.passed}</strong>
        </div>
        <div className="wb-stat">
          <span>有提醒</span>
          <strong>{summary.warning}</strong>
        </div>
        <div className="wb-stat">
          <span>重点提醒</span>
          <strong>{summary.blocked}</strong>
        </div>
      </div>
      <p className="wb-precheck-engine">
        {summary.ranAt ? new Date(summary.ranAt).toLocaleString("zh-CN") : ""} · {engineLabel}
        {summary.llmNote ? ` · ${summary.llmNote}` : ""}
      </p>
      <MaterialCompliancePanel
        assessment={prep.materialCompliance}
        references={prep.references}
        coreMessagePoints={prep.coreInfo.coreMessagePoints}
        busy={busy}
        coreDirty={coreDirty}
        onResolveIssue={onResolveIssue}
        onApplySuggestion={onApplySuggestion}
        onApplySuggestions={onApplySuggestions}
        onRerunPrecheck={onRunPrecheck}
        onLocateIssue={onLocateIssue}
      />
      {readiness.ready ? (
        <div className="wb-precheck-pass" role="status">
          <Icon name="checkMark" size={15} />
          {summary.blocked > 0 || summary.warning > 0
            ? "资料已就绪，预审提醒仅作参考，不影响继续生成，可直接在页面底部生成患教策略。"
            : "资料合规预审未发现明显提醒，可以直接生成患教策略。"}
        </div>
      ) : summary.blocked > 0 || (prep.materialCompliance?.status === "BLOCKED" && !readiness.ready) ? (
        <div className="wb-precheck-risk" role="status">
          <Icon name="alert" size={15} />
          有重点提醒：仅作参考提醒，不影响继续生成；可按需查看风险卡片调整资料，最终以成片审核为准。
        </div>
      ) : null}
      <div className="wb-check-list">
        {prep.references.map((reference: PreparationReference) => (
          <article
            key={reference.id}
            className={`wb-check-card is-${reference.precheck.status}`}
            data-reference-id={reference.id}
          >
            <header className="wb-check-head">
              <div className="wb-check-title">
                <strong>{reference.title}</strong>
                <span>
                  {REFERENCE_SOURCE_TYPE_SHORT_LABELS[reference.sourceType] || REFERENCE_KIND_LABELS[reference.kind]}
                  {reference.included ? " · 纳入策略依据" : " · 未纳入策略依据"}
                </span>
              </div>
              <span className={`wb-status-chip tone-${reference.precheck.status === "passed" ? "ok" : reference.precheck.status === "blocked" ? "danger" : reference.precheck.status === "warning" ? "warn" : "idle"}`}>
                {PRECHECK_STATUS_LABELS[reference.precheck.status]}
              </span>
            </header>
            {reference.precheck.sourceChecks.length ? (
              <ul className="wb-source-checks" aria-label="来源与授权核验项">
                {reference.precheck.sourceChecks.map((check: PreparationSourceCheck) => (
                  <li key={check.key} className={check.passed ? "is-pass" : "is-fail"}>
                    <Icon name={check.passed ? "checkMark" : "close"} size={13} />
                    <span>
                      {check.label}
                      {check.note ? `：${check.note}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {reference.precheck.findings.length ? (
              <ul className="wb-finding-list">
                {reference.precheck.findings.map((finding: PreparationFinding) => (
                  <li key={finding.id} className={`wb-finding is-${finding.level}`}>
                    <div className="wb-finding-head">
                      <Icon name={findingIcon(finding.level)} size={13} />
                      <span className={`wb-finding-level is-${finding.level}`}>
                        {FINDING_LEVEL_LABELS[finding.level]}
                      </span>
                      <span className="wb-tag">{FINDING_CATEGORY_LABELS[finding.category]}</span>
                      <span className="wb-finding-source">
                        {finding.source === "llm" ? "AI 语义复核" : "规则检查"}
                      </span>
                    </div>
                    <p>{finding.message}</p>
                    {finding.quote ? <blockquote>{finding.quote}</blockquote> : null}
                    {finding.suggestion ? <small>建议：{finding.suggestion}</small> : null}
                  </li>
                ))}
              </ul>
            ) : reference.precheck.status !== "pending" ? (
              <p className="wb-check-ok">未发现需要处理的问题</p>
            ) : (
              <p className="wb-check-pending">等待运行预审</p>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

export const WorkbenchPrecheckModule = memo(WorkbenchPrecheckModuleInner);
