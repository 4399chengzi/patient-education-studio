import { useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/icons";
import { Skeleton } from "@client/src/components/ui/skeleton";
import {
  PRECHECK_CATEGORY_LABELS,
  precheckStatusText,
  summarizePrecheck,
  type PrecheckFinding,
  type PrecheckReport,
} from "@shared/compliance-precheck";

export interface PrecheckDrawerProps {
  open: boolean;
  report: PrecheckReport | null;
  loading: boolean;
  error: string;
  fixedIds: Set<string>;
  actionId: string;
  submitting: boolean;
  onClose: () => void;
  onRerun: () => void;
  onLocate: (finding: PrecheckFinding) => void;
  onFix: (finding: PrecheckFinding) => void;
  onContinueSubmit: () => void;
}

interface FindingGroup {
  key: string;
  label: string;
  findings: PrecheckFinding[];
}

const timeLabel = (value?: string): string => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
};

function groupFindings(findings: PrecheckFinding[]): FindingGroup[] {
  const map = new Map<string, FindingGroup>();
  for (const finding of findings) {
    let key = "";
    if (finding.stage === "script") {
      if (finding.field === "verification") key = "script:verification";
      else if (finding.sceneIndex !== undefined) key = `script:scene:${finding.sceneIndex}`;
      else key = "script:top";
    } else {
      key =
        finding.shotIndex !== undefined
          ? `storyboard:shot:${finding.shotIndex}`
          : "storyboard:top";
    }
    const existing = map.get(key);
    if (existing) {
      existing.findings.push(finding);
    } else {
      map.set(key, {
        key,
        label: finding.locationLabel || "全局",
        findings: [finding],
      });
    }
  }
  return Array.from(map.values());
}

function renderOriginal(finding: PrecheckFinding): ReactNode {
  const match = finding.match && finding.original.includes(finding.match) ? finding.match : "";
  if (!match) return finding.original;
  const index = finding.original.indexOf(match);
  return (
    <>
      {finding.original.slice(0, index)}
      <mark className="precheck-match">{match}</mark>
      {finding.original.slice(index + match.length)}
    </>
  );
}

export function PrecheckDrawer({
  open,
  report,
  loading,
  error,
  fixedIds,
  actionId,
  submitting,
  onClose,
  onRerun,
  onLocate,
  onFix,
  onContinueSubmit,
}: PrecheckDrawerProps) {
  const drawerRef = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  const submittingRef = useRef(submitting);
  closeRef.current = onClose;
  submittingRef.current = submitting;

  useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;
    const previousBody = document.body.style.overflow;
    const previousHtml = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      event.stopPropagation();
      if (!submittingRef.current) closeRef.current();
    };
    document.addEventListener("keydown", onKeyDown, true);
    const timer = window.setTimeout(() => drawerRef.current?.focus({ preventScroll: true }), 30);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown, true);
      document.body.style.overflow = previousBody;
      document.documentElement.style.overflow = previousHtml;
    };
  }, [open]);

  const summary = useMemo(
    () => summarizePrecheck(report?.findings || [], fixedIds),
    [report, fixedIds],
  );
  const groups = useMemo(() => groupFindings(report?.findings || []), [report]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="precheck-layer">
      <div
        className="precheck-scrim"
        aria-hidden="true"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !submitting) onClose();
        }}
      />
      <aside
        ref={drawerRef}
        className="precheck-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="precheck-drawer-title"
        tabIndex={-1}
        data-loading={loading ? "true" : "false"}
      >
        <header className="precheck-head">
          <div className="precheck-head-copy">
            <span className="precheck-eyebrow">MEDICAL COMPLIANCE · PRE-CHECK</span>
            <h2 id="precheck-drawer-title">医学合规前置自检</h2>
            <p>
              规则词库 + 大模型医学语义双层校验
              {report?.ranAt ? ` · 最近扫描 ${timeLabel(report.ranAt)}` : ""}
            </p>
          </div>
          <button
            type="button"
            className="precheck-close"
            aria-label="关闭医学合规自检"
            title="关闭医学合规自检"
            onClick={onClose}
            disabled={submitting}
          >
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="precheck-body" aria-live="polite" aria-busy={loading}>
          {loading && !report ? (
            <div className="precheck-skeleton" aria-label="正在扫描医学合规风险">
              <div className="precheck-stats">
                {[0, 1, 2].map((item) => (
                  <div className="precheck-stat" key={item}>
                    <Skeleton className="h-3 w-16" />
                    <Skeleton className="mt-2 h-6 w-10" />
                    <Skeleton className="mt-2 h-3 w-14" />
                  </div>
                ))}
              </div>
              <Skeleton className="mt-4 h-4 w-full" />
              {[0, 1, 2].map((item) => (
                <div className="precheck-card precheck-card-skeleton" key={item}>
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="mt-3 h-4 w-full" />
                  <Skeleton className="mt-2 h-4 w-4/5" />
                  <Skeleton className="mt-3 h-8 w-40" />
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="precheck-stats" aria-label="风险统计">
                <div className="precheck-stat high" data-active={summary.highOpen > 0 ? "true" : "false"}>
                  <span>高风险</span>
                  <strong>{summary.highOpen}</strong>
                  <em>阻断项</em>
                </div>
                <div className="precheck-stat medium" data-active={summary.mediumOpen > 0 ? "true" : "false"}>
                  <span>中风险</span>
                  <strong>{summary.mediumOpen}</strong>
                  <em>建议项</em>
                </div>
                <div className="precheck-stat pass" data-active={summary.highOpen === 0 && summary.mediumOpen === 0 ? "true" : "false"}>
                  <span>通过</span>
                  <strong>{summary.passed}/4</strong>
                  <em>检查维度</em>
                </div>
              </div>

              <div className={`precheck-status-line ${summary.highOpen > 0 ? "high" : summary.mediumOpen > 0 ? "medium" : "pass"}`}>
                <span className="precheck-status-dot" aria-hidden="true" />
                <strong>{precheckStatusText(summary)}</strong>
              </div>

              {report?.engine ? (
                <p className="precheck-engine">
                  {report.engine.rules ? "规则词库已执行" : "规则词库未执行"}
                  {report.engine.llm
                    ? " · 大模型语义复核完成"
                    : ` · ${report.engine.llmNote || "大模型语义校验未启用"}`}
                </p>
              ) : null}

              {error ? (
                <div className="precheck-error" role="alert">
                  <span>{error}</span>
                  <button type="button" className="precheck-link-btn" onClick={onRerun} disabled={loading || submitting}>
                    重试
                  </button>
                </div>
              ) : null}

              {report && report.findings.length === 0 ? (
                <div className="precheck-pass-empty" role="status">
                  <span className="precheck-pass-icon" aria-hidden="true">
                    <Icon name="check" size={22} />
                  </span>
                  <strong>医学合规自检通过</strong>
                  <p>未发现绝对化表述、待核实项、免责声明或用药边界风险，可以继续提交医学审核。</p>
                </div>
              ) : null}

              {groups.map((group) => (
                <section className="precheck-group" key={group.key} aria-label={group.label}>
                  <header className="precheck-group-head">
                    <h3>{group.label}</h3>
                    <span>{group.findings.length} 项</span>
                  </header>
                  <div className="precheck-group-list">
                    {group.findings.map((finding) => {
                      const fixed = fixedIds.has(finding.id);
                      const busyAction = actionId === finding.id;
                      const actionLabel =
                        finding.fixMode === "confirm-verification"
                          ? "一键确认已核实"
                          : "一键替换";
                      return (
                        <article
                          key={finding.id}
                          className={`precheck-card ${finding.level} ${fixed ? "is-fixed" : ""}`}
                          data-finding-id={finding.id}
                        >
                          <header className="precheck-card-head">
                            <span className={`precheck-level ${finding.level}`}>
                              {finding.level === "high" ? "高风险" : "中风险"}
                            </span>
                            <span className="precheck-category">
                              {PRECHECK_CATEGORY_LABELS[finding.category] || "合规风险"}
                            </span>
                            <span className="precheck-source">
                              {finding.source === "llm" ? "大模型语义" : "规则词库"}
                            </span>
                            {fixed ? (
                              <span className="precheck-fixed-tag">
                                <Icon name="checkMark" size={12} />
                                已修复
                              </span>
                            ) : null}
                          </header>
                          <p className="precheck-field-line">{finding.fieldLabel}</p>
                          <p className="precheck-original">
                            <span className="precheck-label">风险原句</span>
                            <span className="precheck-original-text">{renderOriginal(finding)}</span>
                          </p>
                          <p className="precheck-reason">
                            <span className="precheck-label">原因说明</span>
                            {finding.reason}
                          </p>
                          <p className="precheck-suggestion">
                            <span className="precheck-label">合规改写建议</span>
                            {finding.suggestion}
                          </p>
                          <div className="precheck-card-actions">
                            <button
                              type="button"
                              className="precheck-btn"
                              onClick={() => onLocate(finding)}
                              disabled={submitting}
                            >
                              <Icon name="search" size={14} />
                              定位到正文
                            </button>
                            <button
                              type="button"
                              className="precheck-btn primary"
                              onClick={() => onFix(finding)}
                              disabled={!finding.fixable || fixed || Boolean(actionId) || submitting}
                              aria-busy={busyAction}
                              title={
                                !finding.fixable
                                  ? "该条需手动到正文修改"
                                  : fixed
                                    ? "该条已修复"
                                    : actionLabel
                              }
                            >
                              <Icon name={fixed ? "checkMark" : "spark"} size={14} />
                              {fixed ? "已修复" : busyAction ? "处理中…" : actionLabel}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              ))}
            </>
          )}
        </div>

        <footer className="precheck-foot">
          <p className={`precheck-foot-note ${summary.highOpen > 0 ? "high" : summary.mediumOpen > 0 ? "medium" : "pass"}`}>
            {summary.highOpen > 0
              ? `仍有 ${summary.highOpen} 项高风险未处理，继续提交需填写忽略原因`
              : summary.mediumOpen > 0
                ? `还有 ${summary.mediumOpen} 项中风险建议，可继续提交医学审核`
                : "自检通过，可继续提交医学审核"}
          </p>
          <div className="precheck-foot-actions">
            <button
              type="button"
              className="precheck-btn"
              onClick={onRerun}
              disabled={loading || submitting}
              aria-busy={loading}
            >
              <Icon name="refresh" size={15} />
              {loading ? "自检中…" : "重新自检"}
            </button>
            <button
              type="button"
              className="precheck-btn primary"
              onClick={onContinueSubmit}
              disabled={loading || submitting || !report}
              aria-busy={submitting}
            >
              <Icon name="check" size={15} />
              {submitting ? "提交中…" : "继续提交医学审核"}
            </button>
          </div>
        </footer>
      </aside>
    </div>,
    document.body,
  );
}
