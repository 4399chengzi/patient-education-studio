import type { ReactNode } from "react";
import { Icon } from "@/icons";
import type { PrepModuleStatus } from "./workbench-model";

interface WorkbenchModuleProps {
  id: string;
  index: string;
  title: string;
  summary?: string;
  status: PrepModuleStatus;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}

export function WorkbenchModule({
  id,
  index,
  title,
  summary = "",
  status,
  expanded,
  onToggle,
  children,
}: WorkbenchModuleProps) {
  const bodyId = `${id}-body`;
  const headingId = `${id}-heading`;
  return (
    <section
      id={id}
      className={`wb-module ${expanded ? "is-open" : ""}`}
      aria-labelledby={headingId}
      data-module={id}
    >
      <button
        type="button"
        id={headingId}
        className="wb-module-head"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={bodyId}
      >
        <span className="wb-module-index" aria-hidden="true">
          {index}
        </span>
        <span className="wb-module-title">{title}</span>
        {summary ? (
          <span className="wb-module-summary" title={summary}>
            {summary}
          </span>
        ) : null}
        <span className={`wb-module-status tone-${status.tone}`}>
          <Icon
            name={status.icon}
            size={14}
            className={status.tone === "busy" ? "wb-spin" : undefined}
          />
          <span>{status.label}</span>
        </span>
        <span className="wb-module-chevron" aria-hidden="true">
          <Icon name="chevron" size={16} />
        </span>
      </button>
      <div id={bodyId} className={`wb-module-body ${expanded ? "is-open" : ""}`} aria-hidden={!expanded}>
        <div className="wb-module-body-inner">
          <div className="wb-module-content">{children}</div>
        </div>
      </div>
    </section>
  );
}
