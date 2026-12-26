import { useEffect, useRef, useState } from "react";
import { Icon } from "@/icons";

export type Step00IssueTone = "info" | "success" | "warning" | "danger" | "error";

export interface Step00Issue {
  id: string;
  tone: Step00IssueTone;
  title: string;
  detail?: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: "alert" | "refresh" | "spark" | "checkMark";
}

const iconOf = (issue: Step00Issue): string => {
  if (issue.icon) return issue.icon;
  if (issue.tone === "success") return "checkMark";
  if (issue.tone === "info") return "spark";
  if (issue.actionLabel?.startsWith("重新尝试")) return "refresh";
  return "alert";
};

export function Step00FeedbackBar({
  issues,
  hidden = false,
}: {
  issues: Step00Issue[];
  hidden?: boolean;
}) {
  const issueKey = issues
    .map((issue) => `${issue.id}:${issue.title}:${issue.detail || ""}:${issue.actionLabel || ""}`)
    .join("|");
  const issuesRef = useRef(issues);
  issuesRef.current = issues;
  const [rendered, setRendered] = useState<Step00Issue[]>(issues);
  const [open, setOpen] = useState(issues.length > 0 && !hidden);
  const [expanded, setExpanded] = useState(false);
  const primaryId = issues[0]?.id || "";

  useEffect(() => {
    if (hidden || !issuesRef.current.length) {
      setOpen(false);
      const timer = window.setTimeout(() => setRendered([]), 180);
      return () => window.clearTimeout(timer);
    }
    setRendered([...issuesRef.current]);
    setOpen(true);
    return undefined;
  }, [issueKey, hidden]);

  useEffect(() => {
    setExpanded(false);
  }, [primaryId]);

  const primary = rendered[0] || null;
  const extra = rendered.slice(1);

  return (
    <div
      className={`s0-feedback-slot${open ? " is-open" : ""}`}
      aria-live="polite"
    >
      <div className="s0-feedback-inner">
        <div className="s0-feedback-pad">
        {primary ? (
          <>
            <div
              className={`s0-feedback-strip tone-${primary.tone}`}
              role={primary.tone === "danger" || primary.tone === "error" ? "alert" : "status"}
            >
              <span className="s0-feedback-icon" aria-hidden="true">
                <Icon name={iconOf(primary)} size={16} />
              </span>
              <div className="s0-feedback-copy">
                <strong>{primary.title}</strong>
                {primary.detail ? <span>{primary.detail}</span> : null}
              </div>
              <div className="s0-feedback-actions">
                {primary.actionLabel && primary.onAction ? (
                  <button type="button" className="s0-feedback-action" onClick={primary.onAction}>
                    {primary.actionLabel}
                  </button>
                ) : null}
                {extra.length ? (
                  <button
                    type="button"
                    className="s0-feedback-more"
                    onClick={() => setExpanded((value) => !value)}
                    aria-expanded={expanded}
                  >
                    {expanded ? "收起" : `查看其他 ${extra.length} 项`}
                  </button>
                ) : null}
              </div>
            </div>
            {expanded && extra.length ? (
              <ul className="s0-feedback-extra" aria-label="其他需要处理的问题">
                {extra.map((issue) => (
                  <li key={issue.id} className={`tone-${issue.tone}`}>
                    <span>{issue.title}</span>
                    {issue.actionLabel && issue.onAction ? (
                      <button type="button" className="s0-feedback-action" onClick={issue.onAction}>
                        {issue.actionLabel}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
        </div>
      </div>
    </div>
  );
}

export function Step00Toast({ message }: { message: string }) {
  const [rendered, setRendered] = useState(message);
  const [open, setOpen] = useState(Boolean(message));

  useEffect(() => {
    if (message) {
      setRendered(message);
      setOpen(true);
      return undefined;
    }
    setOpen(false);
    const timer = window.setTimeout(() => setRendered(""), 180);
    return () => window.clearTimeout(timer);
  }, [message]);

  if (!rendered) return null;
  return (
    <div className={`s0-toast${open ? " is-open" : ""}`} role="status" aria-live="polite">
      {rendered}
    </div>
  );
}
