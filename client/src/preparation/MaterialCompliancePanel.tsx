import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  MATERIAL_COMPLIANCE_DIMENSION_LABELS,
  MATERIAL_COMPLIANCE_STATUS_DESCRIPTIONS,
  MATERIAL_COMPLIANCE_STATUS_LABELS,
  MATERIAL_COMPLIANCE_STATUS_TONES,
  MATERIAL_ISSUE_CATEGORY_LABELS,
  MATERIAL_ISSUE_SEVERITY_LABELS,
  MATERIAL_ISSUE_SEVERITY_TONES,
  MATERIAL_MANUAL_REVIEW_STATUS_LABELS,
  MATERIAL_MEDICAL_REVIEW_LABELS,
  MATERIAL_REVIEW_SCOPE_LABELS,
  MATERIAL_SOURCE_VERIFICATION_LABELS,
  MATERIAL_USAGE_PERMISSION_LABELS,
  canRequestMaterialManualReview,
  isMaterialIssueAuthorizationLocked,
  materialComplianceIssueStats,
  materialComplianceMetrics,
  materialComplianceSummary,
  type MaterialComplianceAssessment,
  type MaterialComplianceIssue,
  type MaterialIssueResolutionAction,
} from "@shared/material-compliance";
import { createEmptyPreparation } from "@shared/preparation";
import type { PreparationReference, PreparationState } from "@shared/preparation";
import { Icon } from "@/icons";
import { Modal } from "@/pages/Home/Modal";
import { EvidenceBuckets } from "./EvidenceBuckets";

interface MaterialCompliancePanelProps {
  assessment?: MaterialComplianceAssessment;
  references: PreparationReference[];
  coreMessagePoints?: Array<{ id: string; content: string; priority?: string }>;
  busy?: boolean;
  coreDirty?: boolean;
  onResolveIssue?: (
    issueId: string,
    action: MaterialIssueResolutionAction,
    note?: string,
  ) => Promise<boolean>;
  onApplySuggestion?: (issueId: string) => Promise<boolean>;
  onApplySuggestions?: (issueIds: string[]) => Promise<boolean>;
  onRerunPrecheck?: () => void;
  onLocateIssue?: (
    issue: MaterialComplianceIssue,
    action: "locate" | "supplement" | "edit",
  ) => void;
}

const issueIcon = (severity: string): string =>
  severity === "BLOCKING" ? "alert" : severity === "WARNING" ? "alert" : "clock";

const engineLabel = (assessment: MaterialComplianceAssessment): string =>
  assessment.engine === "rules+ai" ? "确定性规则 + AI 语义审核" : "确定性规则审核";

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "操作未完成，请稍后重试";
}

function highlightSnippet(content: string, snippet: string): ReactNode {
  if (!content) return null;
  const index = snippet ? content.indexOf(snippet) : -1;
  if (index < 0) return content;
  return (
    <>
      {content.slice(0, index)}
      <mark className="mc-source-mark">{content.slice(index, index + snippet.length)}</mark>
      {content.slice(index + snippet.length)}
    </>
  );
}

export function MaterialCompliancePanel({
  assessment,
  references,
  coreMessagePoints = [],
  busy = false,
  coreDirty = false,
  onResolveIssue,
  onApplySuggestion,
  onApplySuggestions,
  onRerunPrecheck,
  onLocateIssue,
}: MaterialCompliancePanelProps) {
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [resolveError, setResolveError] = useState<string>("");
  const [compareIssue, setCompareIssue] = useState<MaterialComplianceIssue | null>(null);
  const [manualIssue, setManualIssue] = useState<MaterialComplianceIssue | null>(null);
  const [manualNote, setManualNote] = useState("");
  const [sourceIssue, setSourceIssue] = useState<MaterialComplianceIssue | null>(null);
  const [issueFilter, setIssueFilter] = useState<"all" | "blocking" | "warning" | "resolved">("all");
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchApplying, setBatchApplying] = useState(false);
  const stats = useMemo(
    () => (assessment ? materialComplianceIssueStats(assessment, references) : null),
    [assessment, references],
  );
  const metrics = useMemo(
    () =>
      assessment ? materialComplianceMetrics(assessment, references, coreMessagePoints) : null,
    [assessment, references, coreMessagePoints],
  );
  const sortedIssues = useMemo(
    () => {
      if (!assessment) return [];
      const rank: Record<string, number> = { BLOCKING: 0, WARNING: 1, INFO: 2 };
      return [...assessment.issues].sort(
        (a: MaterialComplianceIssue, b: MaterialComplianceIssue) => {
          if (a.resolved !== b.resolved) return a.resolved ? 1 : -1;
          return (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3);
        },
      );
    },
    [assessment],
  );
  const blockingIssues = useMemo(
    () =>
      sortedIssues.filter(
        (issue: MaterialComplianceIssue) => !issue.resolved && issue.severity === "BLOCKING",
      ),
    [sortedIssues],
  );
  const warningIssues = useMemo(
    () =>
      sortedIssues.filter(
        (issue: MaterialComplianceIssue) => !issue.resolved && issue.severity === "WARNING",
      ),
    [sortedIssues],
  );
  const resolvedIssues = useMemo(
    () => sortedIssues.filter((issue: MaterialComplianceIssue) => issue.resolved),
    [sortedIssues],
  );
  const visibleIssues = useMemo(
    () =>
      issueFilter === "blocking"
        ? blockingIssues
        : issueFilter === "warning"
          ? warningIssues
          : issueFilter === "resolved"
            ? resolvedIssues
            : sortedIssues,
    [issueFilter, blockingIssues, warningIssues, resolvedIssues, sortedIssues],
  );
  const batchEligibleIssues = useMemo(
    () =>
      sortedIssues.filter(
        (issue: MaterialComplianceIssue) =>
          !issue.resolved &&
          issue.suggestedText !== undefined &&
          issue.manualReviewStatus !== "pending" &&
          !isMaterialIssueAuthorizationLocked(issue),
      ),
    [sortedIssues],
  );
  const includedReferences = useMemo(
    () => references.filter((reference: PreparationReference) => reference.included !== false),
    [references],
  );
  const bucketPrep = useMemo<PreparationState>(() => {
    const base = createEmptyPreparation();
    return {
      ...base,
      coreInfo: {
        ...base.coreInfo,
        coreMessagePoints: coreMessagePoints.map(
          (point: { id: string; content: string; priority?: string }) => ({
            id: point.id,
            content: point.content,
            priority:
              point.priority === "must" || point.priority === "suggest" ? point.priority : "key",
            referenceIds: [],
          }),
        ),
      },
      references,
      materialCompliance: assessment,
    };
  }, [assessment, coreMessagePoints, references]);
  if (!assessment || !stats || !metrics) return null;

  const referenceTitle = (id?: string): string => {
    if (!id) return "";
    const reference = references.find((item: PreparationReference) => item.id === id);
    if (reference) return reference.title;
    const point = coreMessagePoints.find((item) => item.id === id);
    if (point) return `核心信息点：${point.content.slice(0, 40)}`;
    return id === "project" ? "项目整体" : id;
  };
  const issueTarget = (issue: MaterialComplianceIssue): string =>
    referenceTitle(issue.materialId || issue.targetId);

  const resolveIssue = async (
    issue: MaterialComplianceIssue,
    action: MaterialIssueResolutionAction,
    note?: string,
  ): Promise<void> => {
    if (!onResolveIssue || resolvingId) return;
    setResolvingId(issue.issueId);
    setResolveError("");
    try {
      const ok = await onResolveIssue(issue.issueId, action, note);
      if (ok) setManualIssue(null);
    } catch (error) {
      setResolveError(errorMessage(error));
    } finally {
      setResolvingId(null);
    }
  };

  const applySuggestion = async (): Promise<void> => {
    if (!compareIssue || !onApplySuggestion || applyingId) return;
    setApplyingId(compareIssue.issueId);
    setResolveError("");
    try {
      const ok = await onApplySuggestion(compareIssue.issueId);
      if (ok) setCompareIssue(null);
    } catch (error) {
      setResolveError(errorMessage(error));
    } finally {
      setApplyingId(null);
    }
  };

  const applySuggestions = async (): Promise<void> => {
    if (!onApplySuggestions || batchApplying || !batchEligibleIssues.length) return;
    setBatchApplying(true);
    setResolveError("");
    try {
      const ok = await onApplySuggestions(
        batchEligibleIssues.map((issue: MaterialComplianceIssue) => issue.issueId),
      );
      if (ok) {
        setBatchOpen(false);
        setIssueFilter("all");
      }
    } catch (error) {
      setResolveError(errorMessage(error));
    } finally {
      setBatchApplying(false);
    }
  };

  const beforeTextOf = (issue: MaterialComplianceIssue): string => {
    if (issue.materialId) {
      const reference = references.find(
        (item: PreparationReference) => item.id === issue.materialId,
      );
      if (issue.suggestedScope === "snippet") return issue.originalText || "";
      return reference?.content || issue.originalText || "";
    }
    const point = coreMessagePoints.find((item) => item.id === issue.targetId);
    return point?.content || issue.originalText || "";
  };

  const sourceReference = sourceIssue ? references.find(
    (item: PreparationReference) => item.id === sourceIssue.materialId,
  ) : undefined;

  return (
    <section className="mc-panel" aria-label="资料合规预审报告">
      <header className="mc-head">
        <div className="mc-head-main">
          <span className={`mc-status tone-${MATERIAL_COMPLIANCE_STATUS_TONES[assessment.status]}`}>
            <Icon name={assessment.status === "PASS" ? "checkMark" : "alert"} size={14} />
            {MATERIAL_COMPLIANCE_STATUS_LABELS[assessment.status]}
          </span>
          <div>
            <strong>资料合规预审（MaterialComplianceAgent）</strong>
            <p>
              {MATERIAL_COMPLIANCE_STATUS_DESCRIPTIONS[assessment.status]}{" "}
              评估编号 {assessment.assessmentId} · 规范版本 {assessment.policyVersion} · {engineLabel(assessment)}
              {assessment.externalModelUsed ? " · 已使用外部模型语义审核" : ""}
              {assessment.privacyScanned ? " · 已执行本地隐私扫描" : ""}
            </p>
          </div>
        </div>
        <div className="mc-stats" aria-label="提醒统计">
          <span className="is-warn" title="重点提醒（仅作提醒）">重点提醒 {stats.blocking}</span>
          <span className="is-warn" title="普通提醒（仅作提醒）">提醒 {stats.warning}</span>
          <span className="is-ok" title="已处理">已处理 {stats.resolved}</span>
        </div>
      </header>

      <div className="mc-report" aria-label="资料合规预审总体结果">
        <div className="mc-report-head">
          <h4>资料合规预审</h4>
          <span>基于本次真实审核结果动态统计</span>
        </div>
        <div className="mc-report-metrics">
          <div className="mc-metric">
            <span>已检查资料</span>
            <strong>{metrics.checkedMaterials}<small> 份</small></strong>
          </div>
          <div className="mc-metric">
            <span>已核验来源</span>
            <strong>{metrics.verifiedSources}<small> 份</small></strong>
          </div>
          <div className="mc-metric">
            <span>可用医学依据</span>
            <strong>{metrics.usableEvidence}<small> 条</small></strong>
          </div>
          <div className="mc-metric">
            <span>核心信息点覆盖</span>
            <strong>{metrics.coveredCoreMessages}/{metrics.totalCoreMessages}</strong>
          </div>
          <div className="mc-metric is-warn">
            <span>待补充问题</span>
            <strong>{metrics.pendingSupplements}<small> 项</small></strong>
          </div>
          <div className="mc-metric is-warn">
            <span>重点提醒</span>
            <strong>{metrics.blockingRisks}<small> 项</small></strong>
          </div>
        </div>
        {metrics.pendingManualReviews > 0 ? (
          <p className="mc-note">另有 {metrics.pendingManualReviews} 项风险正在等待人工复核结论。</p>
        ) : null}
      </div>

      <p className="mc-summary">
        {materialComplianceSummary(assessment.status, assessment.issues, stats.warning)}
      </p>
      {assessment.llmNote ? <p className="mc-note">{assessment.llmNote}</p> : null}
      {resolveError ? <p className="mc-error" role="alert">{resolveError}</p> : null}

      <div className="mc-materials" aria-label="逐份资料核验结果">
        {assessment.materials.map((material) => (
          <article
            key={material.materialId}
            className={`mc-material is-${MATERIAL_COMPLIANCE_STATUS_TONES[material.status]}`}
          >
            <div className="mc-material-title">
              <strong>{referenceTitle(material.materialId)}</strong>
              <span className={`mc-chip tone-${MATERIAL_COMPLIANCE_STATUS_TONES[material.status]}`}>
                {MATERIAL_COMPLIANCE_STATUS_LABELS[material.status]}
              </span>
            </div>
            <div className="mc-material-meta">
              <span>来源：{MATERIAL_SOURCE_VERIFICATION_LABELS[material.sourceVerification]}</span>
              <span>授权：{MATERIAL_USAGE_PERMISSION_LABELS[material.usagePermission]}</span>
              <span>医学审核：{MATERIAL_MEDICAL_REVIEW_LABELS[material.medicalReview]}</span>
              {material.version ? <span>版本 v{material.version}</span> : null}
            </div>
          </article>
        ))}
      </div>

      {sortedIssues.length ? (
        <div className="mc-issues" aria-label="风险与处理">
          <div className="mc-issues-head">
            <h4>提醒详情（可选处理）</h4>
            <div className="mc-issues-tools">
              <div className="mc-filter-tabs" role="group" aria-label="筛选风险项">
                <button
                  type="button"
                  className={`mc-filter-tab ${issueFilter === "all" ? "is-active" : ""}`}
                  onClick={() => setIssueFilter("all")}
                  aria-pressed={issueFilter === "all"}
                >
                  全部 {sortedIssues.length}
                </button>
                <button
                  type="button"
                  className={`mc-filter-tab ${issueFilter === "blocking" ? "is-active" : ""}`}
                  onClick={() => setIssueFilter("blocking")}
                  aria-pressed={issueFilter === "blocking"}
                >
                  只看重点提醒 {blockingIssues.length}
                </button>
                <button
                  type="button"
                  className={`mc-filter-tab ${issueFilter === "warning" ? "is-active" : ""}`}
                  onClick={() => setIssueFilter("warning")}
                  aria-pressed={issueFilter === "warning"}
                >
                  提醒 {warningIssues.length}
                </button>
                <button
                  type="button"
                  className={`mc-filter-tab ${issueFilter === "resolved" ? "is-active" : ""}`}
                  onClick={() => setIssueFilter("resolved")}
                  aria-pressed={issueFilter === "resolved"}
                >
                  已处理 {resolvedIssues.length}
                </button>
              </div>
              {onApplySuggestions ? (
                <button
                  type="button"
                  className="mc-btn"
                  disabled={busy || batchApplying || coreDirty || batchEligibleIssues.length === 0}
                  title={
                    coreDirty
                      ? "核心信息有未保存修改，请先保存核心信息并重新预审"
                      : batchEligibleIssues.length === 0
                        ? "当前没有可直接应用的自动修复建议"
                        : `将应用 ${batchEligibleIssues.length} 条可自动修复建议并重新预审`
                  }
                  onClick={() => setBatchOpen(true)}
                >
                  {batchApplying
                    ? "批量应用中…"
                    : `一键采用可自动修复建议（${batchEligibleIssues.length}）`}
                </button>
              ) : null}
            </div>
          </div>
          {visibleIssues.length ? (
          <ul className="mc-issue-list">
            {visibleIssues.map((issue: MaterialComplianceIssue) => {
              const isBlocking = issue.severity === "BLOCKING";
              const isBusy =
                resolvingId === issue.issueId ||
                applyingId === issue.issueId ||
                batchApplying ||
                busy;
              const point = coreMessagePoints.find((item) => item.id === issue.targetId);
              const editable = Boolean(issue.materialId || point);
              const authorizationLocked = isMaterialIssueAuthorizationLocked(issue);
              const manualPending = issue.manualReviewStatus === "pending";
              const reviewEligible = canRequestMaterialManualReview(issue);
              const hasSuggestion = issue.suggestedText !== undefined;
              const suggestionDisabled = !hasSuggestion || manualPending || authorizationLocked;
              const suggestionTitle = !hasSuggestion
                ? "该风险没有可直接应用的安全修改文字，请手动修改"
                : manualPending
                  ? "该风险正在等待人工复核"
                  : authorizationLocked
                    ? "授权限制不能通过应用建议绕过"
                    : undefined;
              return (
                <li
                  key={issue.issueId}
                  className={`mc-issue is-${MATERIAL_ISSUE_SEVERITY_TONES[issue.severity]}${issue.resolved ? " is-resolved" : ""}`}
                >
                  <div className="mc-issue-head">
                    <span className={`mc-severity tone-${MATERIAL_ISSUE_SEVERITY_TONES[issue.severity]}`}>
                      <Icon name={issueIcon(issue.severity)} size={12} />
                      {MATERIAL_ISSUE_SEVERITY_LABELS[issue.severity]}
                    </span>
                    <span className="mc-tag">{MATERIAL_ISSUE_CATEGORY_LABELS[issue.category]}</span>
                    <span className="mc-tag is-muted">{MATERIAL_COMPLIANCE_DIMENSION_LABELS[issue.dimension]}</span>
                    <span className="mc-source">
                      {issue.source === "ai" ? "AI 语义审核" : issue.source === "system" ? "系统" : "确定性规则"}
                    </span>
                    {issue.resolved ? <span className="mc-resolved">已处理</span> : null}
                    {!issue.resolved && issue.manualReviewStatus ? (
                      <span className={`mc-chip tone-${issue.manualReviewStatus === "prohibited" ? "danger" : issue.manualReviewStatus === "approved" ? "ok" : "warn"}`}>
                        {MATERIAL_MANUAL_REVIEW_STATUS_LABELS[issue.manualReviewStatus]}
                      </span>
                    ) : null}
                  </div>
                  <p className="mc-issue-target">对应核心信息点或资料：{issueTarget(issue)}</p>
                  {issue.originalText ? (
                    <div className="mc-issue-block">
                      <span>原始存在问题的文字</span>
                      <blockquote>{issue.originalText}</blockquote>
                    </div>
                  ) : null}
                  <div className="mc-issue-block">
                    <span>{issue.source === "ai" ? "AI 检查原因" : "检查原因"}</span>
                    <p className="mc-issue-reason">{issue.reason}</p>
                  </div>
                  {issue.suggestion || hasSuggestion ? (
                    <div className="mc-issue-block">
                      <span>建议修改内容</span>
                      {issue.suggestion ? <p className="mc-issue-suggestion">{issue.suggestion}</p> : null}
                      {hasSuggestion && issue.suggestedText ? (
                        <p className="mc-issue-suggestion-text">
                          建议替换为：{issue.suggestedText.length > 180 ? `${issue.suggestedText.slice(0, 180)}…` : issue.suggestedText}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  {issue.resolved ? (
                    <p className="mc-issue-resolution">
                      处理结果：{issue.resolutionNote || "已记录处理"}
                      {issue.resolvedBy ? ` · ${issue.resolvedBy}` : ""}
                    </p>
                  ) : null}
                  {issue.manualReviewStatus ? (
                    <p className="mc-issue-resolution">
                      人工复核：{MATERIAL_MANUAL_REVIEW_STATUS_LABELS[issue.manualReviewStatus]}
                      {issue.manualReviewScope
                        ? ` · ${MATERIAL_REVIEW_SCOPE_LABELS[issue.manualReviewScope]}`
                        : ""}
                      {issue.manualReviewedBy ? ` · ${issue.manualReviewedBy}` : ""}
                      {issue.manualReviewedAt
                        ? ` · ${new Date(issue.manualReviewedAt).toLocaleString("zh-CN")}`
                        : ""}
                      {issue.manualReviewNote ? ` · ${issue.manualReviewNote}` : ""}
                      {issue.manualReviewMaterialVersion ? ` · 资料 v${issue.manualReviewMaterialVersion}` : ""}
                    </p>
                  ) : null}

                  {issue.severity !== "INFO" || issue.materialId ? (
                    <div className="mc-issue-actions">
                      {issue.originalText || issue.materialId || point ? (
                        <button
                          type="button"
                          className="mc-btn is-ghost"
                          disabled={isBusy}
                          onClick={() => {
                            if (issue.materialId) {
                              setSourceIssue(issue);
                            } else {
                              onLocateIssue?.(issue, "locate");
                            }
                          }}
                        >
                          定位原文
                        </button>
                      ) : null}
                      {issue.materialId && issue.category.startsWith("SOURCE_") ? (
                        <button
                          type="button"
                          className="mc-btn is-ghost"
                          disabled={isBusy || !onLocateIssue}
                          onClick={() => onLocateIssue?.(issue, "supplement")}
                        >
                          补充来源
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="mc-btn"
                        disabled={isBusy || suggestionDisabled}
                        title={suggestionTitle}
                        onClick={() => setCompareIssue(issue)}
                      >
                        采用建议
                      </button>
                      {editable ? (
                        <button
                          type="button"
                          className="mc-btn is-ghost"
                          disabled={isBusy}
                          onClick={() => onLocateIssue?.(issue, "edit")}
                        >
                          手动修改
                        </button>
                      ) : null}
                      {issue.materialId ? (
                        <button
                          type="button"
                          className="mc-btn is-ghost"
                          disabled={isBusy}
                          onClick={() => void resolveIssue(issue, "excluded")}
                        >
                          排除资料
                        </button>
                      ) : null}
                      {onRerunPrecheck ? (
                        <button
                          type="button"
                          className="mc-btn is-ghost"
                          disabled={busy}
                          onClick={onRerunPrecheck}
                        >
                          重新审核
                        </button>
                      ) : null}
                      {issue.severity !== "INFO" && !issue.resolved ? (
                        <button
                          type="button"
                          className="mc-btn is-ghost"
                          disabled={isBusy || !reviewEligible}
                          title={
                            manualPending
                              ? "已提交人工复核，正在等待复核人处理"
                              : authorizationLocked
                                ? "授权限制不能通过普通医学复核绕过"
                                : isBlocking
                                  ? "该提醒项不能通过普通确认关闭，可直接继续生成，最终以成片审核为准"
                                  : undefined
                          }
                          onClick={() => {
                            setManualNote("");
                            setManualIssue(issue);
                          }}
                        >
                          {manualPending ? "等待人工复核" : "申请人工复核"}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {isBlocking ? (
                    <span className="mc-block-hint">
                      {issue.materialId
                        ? "该提醒仅作参考，不影响继续生成；可按建议调整资料，或直接保留资料并在成片审核时把关。"
                        : "该提醒仅作参考，不影响继续生成；可按建议补充资料或调整表达，最终以成片审核为准。"}
                    </span>
                  ) : null}
                  {authorizationLocked && !isBlocking ? (
                    <span className="mc-block-hint">授权限制不能通过普通医学复核绕过，请调整资料授权或更换资料。</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
          ) : (
            <p className="mc-filter-empty">
              当前筛选条件下没有风险项。
              <button
                type="button"
                className="mc-link-btn"
                onClick={() => setIssueFilter("all")}
              >
                查看全部风险
              </button>
            </p>
          )}
        </div>
      ) : null}

      <details className="mc-evidence" open>
        <summary>
          证据追溯与依据分层（{includedReferences.length} 份已纳入资料 · {assessment.evidence.length} 条证据）
        </summary>
        {includedReferences.length ? (
          <div className="eb-groups">
            {includedReferences.map((reference: PreparationReference) => (
              <section key={reference.id} className="eb-group">
                <header className="eb-group-head">
                  <strong>{reference.title || "未命名资料"}</strong>
                  {reference.publisher ? (
                    <span className="eb-group-meta">{reference.publisher}</span>
                  ) : null}
                </header>
                <EvidenceBuckets reference={reference} prep={bucketPrep} />
              </section>
            ))}
          </div>
        ) : (
          <p className="mc-evidence-empty">当前还没有已纳入本次创作的资料。</p>
        )}
      </details>

      {batchOpen ? (
        <Modal
          title="批量采用修改建议"
          subtitle={`共 ${batchEligibleIssues.length} 条可自动修复风险`}
          className="mc-compare-dialog mc-batch-dialog"
          busy={Boolean(batchApplying)}
          onClose={() => {
            if (!batchApplying) setBatchOpen(false);
          }}
        >
          <div className="mc-compare-body">
            <p className="mc-compare-note">
              以下建议将一次性应用并作废旧预审，随后自动重新运行资料合规预审；暂不支持自动应用的提醒项可直接保留，不影响继续生成。
            </p>
            <ul className="mc-batch-list">
              {batchEligibleIssues.map((issue: MaterialComplianceIssue) => (
                <li key={issue.issueId}>
                  <div className="mc-batch-item-head">
                    <span
                      className={`mc-severity tone-${MATERIAL_ISSUE_SEVERITY_TONES[issue.severity]}`}
                    >
                      <Icon name={issueIcon(issue.severity)} size={12} />
                      {MATERIAL_ISSUE_SEVERITY_LABELS[issue.severity]}
                    </span>
                    <strong>{MATERIAL_ISSUE_CATEGORY_LABELS[issue.category]}</strong>
                    <span>{issueTarget(issue)}</span>
                  </div>
                  {issue.originalText ? (
                    <blockquote>{issue.originalText}</blockquote>
                  ) : null}
                  {issue.suggestedText ? (
                    <p className="mc-issue-suggestion-text">
                      将替换为：
                      {issue.suggestedText.length > 160
                        ? `${issue.suggestedText.slice(0, 160)}…`
                        : issue.suggestedText}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
            <div className="mc-compare-actions">
              <button
                type="button"
                className="mc-btn is-ghost"
                disabled={Boolean(batchApplying)}
                onClick={() => setBatchOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="mc-btn"
                disabled={Boolean(batchApplying) || !onApplySuggestions}
                aria-busy={Boolean(batchApplying)}
                onClick={() => void applySuggestions()}
              >
                {batchApplying
                  ? "正在应用并重新预审…"
                  : `应用 ${batchEligibleIssues.length} 条建议并重新预审`}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {compareIssue ? (
        <Modal
          title="采用建议：修改前后对比"
          subtitle={`${MATERIAL_ISSUE_CATEGORY_LABELS[compareIssue.category]} · ${issueTarget(compareIssue)}`}
          className="mc-compare-dialog"
          busy={Boolean(applyingId)}
          onClose={() => {
            if (!applyingId) setCompareIssue(null);
          }}
        >
          <div className="mc-compare-body">
            <p className="mc-compare-note">
              应用建议只会修改对应内容并作废旧预审，不会直接清除风险状态；保存后会重新检查受影响的信息。
            </p>
            <div className="mc-compare-grid">
              <section className="mc-compare-col is-before">
                <h4>修改前</h4>
                <pre>{beforeTextOf(compareIssue) || "（无原文内容）"}</pre>
              </section>
              <section className="mc-compare-col is-after">
                <h4>修改后（建议）</h4>
                <pre>{compareIssue.suggestedText ? compareIssue.suggestedText : "（将删除该片段）"}</pre>
              </section>
            </div>
            {compareIssue.suggestion ? (
              <p className="mc-compare-suggestion">建议说明：{compareIssue.suggestion}</p>
            ) : null}
            <div className="mc-compare-actions">
              <button
                type="button"
                className="mc-btn is-ghost"
                disabled={Boolean(applyingId)}
                onClick={() => setCompareIssue(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="mc-btn"
                disabled={Boolean(applyingId) || !onApplySuggestion}
                aria-busy={Boolean(applyingId)}
                onClick={() => void applySuggestion()}
              >
                {applyingId ? "正在应用并重新审核…" : "确认采用并重新审核"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {manualIssue ? (
        <Modal
          title="申请人工复核"
          subtitle={`${MATERIAL_ISSUE_SEVERITY_LABELS[manualIssue.severity]} · ${issueTarget(manualIssue)}`}
          className="mc-manual-dialog"
          busy={resolvingId === manualIssue.issueId}
          onClose={() => {
            if (resolvingId !== manualIssue.issueId) setManualIssue(null);
          }}
        >
          <div className="mc-manual-body">
            <p>
              资料复核任务将分配给审核人员；在复核完成前该风险仍保持待处理状态，审核人员可以确认可用范围、退回补充或标记禁止使用。
            </p>
            <p className="mc-note">风险原因：{manualIssue.reason}</p>
            <label className="mc-manual-field">
              <span>补充说明（可选）</span>
              <textarea
                value={manualNote}
                onChange={(event) => setManualNote(event.target.value)}
                rows={3}
                maxLength={500}
                placeholder="例如：请核对第 3 段原文是否支持该表述"
              />
            </label>
            <div className="mc-compare-actions">
              <button
                type="button"
                className="mc-btn is-ghost"
                disabled={resolvingId === manualIssue.issueId}
                onClick={() => setManualIssue(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="mc-btn"
                disabled={resolvingId === manualIssue.issueId}
                aria-busy={resolvingId === manualIssue.issueId}
                onClick={() => void resolveIssue(manualIssue, "manual_review", manualNote.trim() || undefined)}
              >
                {resolvingId === manualIssue.issueId ? "提交中…" : "提交人工复核"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {sourceIssue ? (
        <Modal
          title="原始资料位置"
          subtitle={issueTarget(sourceIssue)}
          className="mc-source-dialog"
          onClose={() => setSourceIssue(null)}
        >
          <div className="mc-source-dialog-body">
            <p className="mc-note">
              原标题：{sourceReference?.title || "未提供"} · 来源核验：{MATERIAL_SOURCE_VERIFICATION_LABELS[sourceReference?.sourceVerification.status === "verified" ? "VERIFIED" : sourceReference?.sourceVerification.status === "failed" ? "FAILED" : sourceReference?.sourceVerification.status === "unverified" ? "UNVERIFIED" : "PENDING"]}
            </p>
            {sourceReference?.content ? (
              <pre className="mc-source-content">
                {highlightSnippet(sourceReference.content, sourceIssue.originalText || "")}
              </pre>
            ) : (
              <blockquote className="mc-source-quote">
                {sourceIssue.originalText || "该资料未保存可定位的原文正文。"}
              </blockquote>
            )}
            <section className="mc-source-section is-ai">
              <h4>检查原因（非原文引用）</h4>
              <p className="mc-source-claim">{sourceIssue.reason}</p>
              {sourceIssue.suggestion ? <p className="mc-note">建议：{sourceIssue.suggestion}</p> : null}
            </section>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
