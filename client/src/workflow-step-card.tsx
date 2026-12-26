import type { ReactNode } from "react";
import { Icon } from "@/icons";
import { InfoTip } from "@client/src/components/workbench/InfoTip";
import type { WorkflowStepModel } from "@/workflow-steps";

export interface WorkflowStepCardProps {
  step: WorkflowStepModel;
  kicker: string;
  heading: string;
  description?: string;
  notice?: string;
  meta?: string;
  showStatus?: boolean;
  className?: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  actions?: ReactNode;
  children: ReactNode;
}

export function WorkflowStepCard({
  step,
  kicker,
  heading,
  description = "",
  notice,
  meta,
  showStatus = true,
  className = "",
  collapsed,
  onToggleCollapse,
  actions,
  children,
}: WorkflowStepCardProps) {
  const bodyId = `workflow-step-body-${step.key}`;
  const cardClass = ["workflow-step-card", className, collapsed ? "is-collapsed" : "is-expanded"]
    .filter(Boolean)
    .join(" ");
  const statusClass = ["strategy-status", "workflow-step-status", step.statusTone]
    .filter(Boolean)
    .join(" ");
  const statusLine = notice?.trim() ?? "";
  const descriptionText = description?.trim() ?? "";
  const metaText = meta?.trim();

  return (
    <section
      id={`workflow-step-${step.key}`}
      data-workflow-step={step.key}
      data-step-state={step.state}
      className={cardClass}
      aria-label={step.ariaLabel}
    >
      {collapsed ? (
        <div className="workflow-step-summary">
          <span className="workflow-step-summary-number" aria-hidden="true">{step.number}</span>
          <strong className="workflow-step-summary-title">{step.label}</strong>
          <span className={statusClass}>{step.statusLabel}</span>
          <span className="workflow-step-summary-text" title={step.summary}>{step.summary}</span>
          <button
            type="button"
            className="workflow-step-toggle"
            onClick={onToggleCollapse}
            aria-expanded={false}
            aria-controls={bodyId}
            aria-label={`展开${step.label}`}
            title={`展开${step.label}`}
          >
            <span className="workflow-step-toggle-label">展开</span>
            <Icon name="chevron" size={16} />
          </button>
        </div>
      ) : (
        <div className="strategy-head workflow-step-head">
          <div className="workflow-step-heading">
            <span className="strategy-kicker workflow-step-eyebrow">{kicker}</span>
            <h2>{heading}</h2>
            {descriptionText ? (
              <InfoTip
                text={descriptionText}
                label={`查看${step.label}说明`}
                className="workflow-step-info"
              />
            ) : null}
            {metaText ? <span className="workflow-step-meta">{metaText}</span> : null}
            {statusLine ? <p className="workflow-step-subtitle" title={statusLine}>{statusLine}</p> : null}
          </div>
          <div className="strategy-head-actions workflow-step-head-actions">
            {showStatus ? <span className={statusClass}>{step.statusLabel}</span> : null}
            {actions}
            <button
              type="button"
              className="workflow-step-toggle"
              onClick={onToggleCollapse}
              aria-expanded={true}
              aria-controls={bodyId}
              aria-label={`收起${step.label}`}
              title={`收起${step.label}`}
            >
              <span className="workflow-step-toggle-label">收起</span>
              <Icon name="chevron" size={16} />
            </button>
          </div>
        </div>
      )}
      <div id={bodyId} className="workflow-step-body" hidden={collapsed}>
        {children}
      </div>
    </section>
  );
}
