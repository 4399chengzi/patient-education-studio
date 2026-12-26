import { useMemo, useState } from "react";
import {
  DELIVERY_CHANNEL_OPTIONS,
  EDUCATION_PURPOSE_OPTIONS,
  TARGET_AUDIENCE_OPTIONS,
  includedReferences,
  preparationReadiness,
  selectedQuestions,
  type PreparationCoreMessagePoint,
  type PreparationMessagePriority,
  type PreparationProduct,
  type PreparationQuestion,
  type PreparationReference,
  type PreparationState,
} from "@shared/preparation";
import {
  materialComplianceMetrics,
  unresolvedMaterialComplianceIssues,
  type MaterialComplianceIssue,
  type MaterialIssueResolutionAction,
  type MaterialPrecheckStage,
} from "@shared/material-compliance";
import type { Project } from "@/types/workshop";
import { Icon } from "@/icons";
import type { PreparationMeta } from "./api";
import { CorePillMultiSelect } from "./CorePillMultiSelect";
import { CoreProductPicker } from "./CoreProductPicker";
import { MaterialCompliancePanel } from "./MaterialCompliancePanel";
import { PrecheckProgress } from "./PrecheckProgress";
import { WizardCompliance, isComplianceConfirmed } from "./WizardCompliance";
import {
  newMessagePoint,
  patchDraftField,
  type CoreInfoDraft,
  type CoreMessagePointDraft,
} from "./core-model";

type SummaryKey =
  | "product"
  | "audience"
  | "purpose"
  | "messages"
  | "questions"
  | "channels"
  | "references";

interface WizardStepThreeProps {
  prep: PreparationState;
  draft: CoreInfoDraft;
  meta: PreparationMeta | null;
  project: Project | null;
  busyKey: string;
  coreDirty: boolean;
  questionsDirty: boolean;
  generateBusy: boolean;
  onBack: () => void;
  onEditStep: (step: 1 | 2) => void;
  onPatchCore: (next: CoreInfoDraft, saveNow?: boolean) => void;
  onSelectProduct: (product: PreparationProduct) => void;
  onSelectGeneric: () => void;
  onQuestionsChange: (next: PreparationQuestion[]) => void;
  onRemoveReference: (referenceId: string) => void;
  onToggleIncludedReference: (reference: PreparationReference, included: boolean) => void;
  onRunPrecheck: () => void;
  onResolveIssue: (
    issueId: string,
    action: MaterialIssueResolutionAction,
    note?: string,
  ) => Promise<boolean>;
  onApplySuggestion: (issueId: string) => Promise<boolean>;
  onApplySuggestions: (issueIds: string[]) => Promise<boolean>;
  onLocateIssue: (
    issue: MaterialComplianceIssue,
    action: "locate" | "supplement" | "edit",
  ) => void;
  onConfirmCompliance: (payload: {
    confirmedSourceAuthenticity: boolean;
    confirmedUsagePermission: boolean;
    confirmedInternalScenario?: boolean;
  }) => Promise<void>;
  onGenerate: () => void;
  generateLabel: string;
}

const STAGE_DISPLAY: Record<MaterialPrecheckStage, string> = {
  parse: "正在解析参考资料…",
  source: "正在核验资料来源…",
  core: "正在匹配医学依据…",
  evidence: "正在匹配医学依据…",
  authorization: "正在检查合规风险…",
  report: "正在整理创作方案…",
};

const AUDIENCE_FOLLOW_UPS = ["普通患者", "中老年人", "患者家属", "其他"] as const;
const CHANNEL_FOLLOW_UPS: Array<{ label: string; value: string }> = [
  { label: "企业微信", value: "企业微信" },
  { label: "线下患教", value: "线下患教活动" },
  { label: "医院候诊屏", value: "医院候诊屏" },
  { label: "内部培训", value: "企业内部培训" },
  { label: "其他", value: "其他" },
];

export function WizardStepThree({
  prep,
  draft,
  meta,
  project,
  busyKey,
  coreDirty,
  questionsDirty,
  generateBusy,
  onBack,
  onEditStep,
  onPatchCore,
  onSelectProduct,
  onSelectGeneric,
  onQuestionsChange,
  onRemoveReference,
  onToggleIncludedReference,
  onRunPrecheck,
  onResolveIssue,
  onApplySuggestion,
  onApplySuggestions,
  onLocateIssue,
  onConfirmCompliance,
  onGenerate,
  generateLabel,
}: WizardStepThreeProps) {
  const [editing, setEditing] = useState<SummaryKey | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [questionsExpanded, setQuestionsExpanded] = useState(false);
  const [otherAudience, setOtherAudience] = useState(false);
  const [otherAudienceText, setOtherAudienceText] = useState("");
  const [otherChannel, setOtherChannel] = useState(false);
  const [otherChannelText, setOtherChannelText] = useState("");
  const [applyingIssueId, setApplyingIssueId] = useState("");

  const busy = Boolean(busyKey);
  const selectedQs = useMemo(() => selectedQuestions(prep), [prep]);
  const included = useMemo(() => includedReferences(prep), [prep]);
  const points = useMemo(
    () => draft.coreMessagePoints.filter((point) => point.content.trim().length > 0),
    [draft.coreMessagePoints],
  );
  const readiness = useMemo(() => preparationReadiness(prep), [prep]);
  const metrics = useMemo(
    () =>
      materialComplianceMetrics(
        prep.materialCompliance,
        prep.references,
        prep.coreInfo.coreMessagePoints,
      ),
    [prep.materialCompliance, prep.references, prep.coreInfo.coreMessagePoints],
  );
  const unresolvedIssues = useMemo(
    () =>
      prep.materialCompliance
        ? unresolvedMaterialComplianceIssues(prep.materialCompliance, prep.references)
        : [],
    [prep.materialCompliance, prep.references],
  );
  const blockingIssues = useMemo(
    () => unresolvedIssues.filter((issue) => issue.severity === "BLOCKING"),
    [unresolvedIssues],
  );
  const warningIssues = useMemo(
    () => unresolvedIssues.filter((issue) => issue.severity === "WARNING"),
    [unresolvedIssues],
  );
  const complianceConfirmed = isComplianceConfirmed(prep);
  const job = prep.precheckJob;
  const precheckRunning = job?.status === "running" || busyKey === "precheck";
  const precheckError =
    prep.materialCompliance?.status === "ERROR" ||
    prep.materialCompliance?.status === "UNVERIFIED";
  const precheckFailed = (job?.status === "failed" || precheckError) && !precheckRunning;
  const hasBlocked =
    prep.precheck.blocked > 0 ||
    prep.materialCompliance?.status === "BLOCKED" ||
    blockingIssues.length > 0;
  const passed =
    !precheckRunning &&
    !precheckFailed &&
    prep.materialCompliance?.status !== "ERROR" &&
    prep.materialCompliance?.status !== "UNVERIFIED" &&
    Boolean(prep.precheck.ranAt) &&
    readiness.ready &&
    !hasBlocked &&
    !prep.recheck?.required;
  const stageText = precheckRunning
    ? job?.stage
      ? STAGE_DISPLAY[job.stage]
      : "正在准备资料预审…"
    : "";
  const missingAudience = draft.targetAudiences.length === 0;
  const missingChannels = draft.channels.length === 0;
  const pendingCount =
    readiness.blockers.length + unresolvedIssues.length + (passed ? 0 : readiness.blockers.length ? 0 : 1);
  const showConfirmPrompt = prep.references.length > 0 && !complianceConfirmed;

  const patch = (next: CoreInfoDraft, saveNow = false): void => {
    onPatchCore(next, saveNow);
  };

  const handleSelectProduct = (product: PreparationProduct): void => {
    onSelectProduct(product);
    setEditing(null);
  };

  const handleSelectGeneric = (): void => {
    onSelectGeneric();
    setEditing(null);
  };

  const addAudience = (label: string): void => {
    if (label === "其他") {
      setOtherAudience(true);
      return;
    }
    const next = draft.targetAudiences.includes(label)
      ? draft.targetAudiences
      : [...draft.targetAudiences, label];
    patch(patchDraftField(draft, "targetAudiences", next, "targetAudiences"), true);
  };

  const addOtherAudience = (): void => {
    const value = otherAudienceText.trim().slice(0, 60);
    if (!value) return;
    const next = draft.targetAudiences.includes(value)
      ? draft.targetAudiences
      : [...draft.targetAudiences, value];
    patch(patchDraftField(draft, "targetAudiences", next, "targetAudiences"), true);
    setOtherAudienceText("");
    setOtherAudience(false);
  };

  const addChannel = (value: string): void => {
    if (value === "其他") {
      setOtherChannel(true);
      const next = draft.channels.includes("其他") ? draft.channels : [...draft.channels, "其他"];
      patch(patchDraftField(draft, "channels", next, "channels"), true);
      return;
    }
    const next = draft.channels.includes(value) ? draft.channels : [...draft.channels, value];
    patch(patchDraftField(draft, "channels", next, "channels"), true);
  };

  const saveOtherChannel = (): void => {
    const value = otherChannelText.trim().slice(0, 200);
    if (!value) return;
    let next = draft.channels.includes("其他") ? draft.channels : [...draft.channels, "其他"];
    next = next.filter((item: string) => item !== "其他").concat("其他");
    const withChannel = patchDraftField(draft, "channels", next, "channels");
    patch(patchDraftField(withChannel, "channelOther", value, "channelOther"), true);
    setOtherChannelText("");
    setOtherChannel(false);
  };

  const updatePoint = (id: string, patchValue: Partial<CoreMessagePointDraft>): void => {
    const nextPoints = draft.coreMessagePoints.map((point) =>
      point.id === id ? { ...point, ...patchValue } : point,
    );
    patch(patchDraftField(draft, "coreMessagePoints", nextPoints, "coreMessagePoints"));
  };

  const removePoint = (id: string): void => {
    const nextPoints = draft.coreMessagePoints.filter((point) => point.id !== id);
    patch(patchDraftField(draft, "coreMessagePoints", nextPoints, "coreMessagePoints"));
  };

  const addPoint = (): void => {
    if (points.length >= 5) return;
    const nextPoints = [...draft.coreMessagePoints, newMessagePoint()];
    patch(patchDraftField(draft, "coreMessagePoints", nextPoints, "coreMessagePoints"));
  };

  const applyIssueSuggestion = async (issue: MaterialComplianceIssue): Promise<void> => {
    if (applyingIssueId) return;
    setApplyingIssueId(issue.issueId);
    try {
      const ok = await onApplySuggestion(issue.issueId);
      if (!ok) setDetailsOpen(true);
    } finally {
      setApplyingIssueId("");
    }
  };

  const genericSelected = draft.creationType === "disease" && !draft.productId.trim();
  const productDisplay = genericSelected
    ? `通用疾病科普${draft.diseaseArea ? ` · ${draft.diseaseArea}` : ""}`
    : draft.productName.trim()
      ? `${draft.productName}${draft.diseaseArea ? ` · ${draft.diseaseArea}` : ""}`
      : "待选择";
  const audienceDisplay = draft.targetAudiences.length
    ? `${draft.targetAudiences.join("、")}${draft.targetAudienceDetail ? ` · ${draft.targetAudienceDetail}` : ""}`
    : "待确认";
  const purposeDisplay = draft.educationPurposes.length
    ? `${draft.educationPurposes.join("、")}${draft.educationPurposeOther ? ` · ${draft.educationPurposeOther}` : ""}`
    : "待确认";
  const channelDisplay = draft.channels.length
    ? `${draft.channels
        .filter((channel: string) => channel !== "其他")
        .concat(draft.channelOther ? [draft.channelOther] : draft.channels.includes("其他") ? ["其他"] : [])
        .join("、")}`
    : "待确认";
  const referenceDisplay = prep.references.length
    ? `${prep.references.length} 份 · ${prep.references
        .slice(0, 3)
        .map((reference: PreparationReference) => reference.title || "未命名资料")
        .join(" / ")}${prep.references.length > 3 ? " 等" : ""}${
        included.length < prep.references.length
          ? `（${included.length} 份已纳入策略依据）`
          : ""
      }`
    : "待添加";
  const generateDisabled =
    busy ||
    generateBusy ||
    precheckRunning ||
    !passed ||
    coreDirty ||
    questionsDirty ||
    missingChannels;
  const generateButtonLabel = generateBusy
    ? "正在生成…"
    : precheckRunning
      ? "正在进行资料预审…"
      : hasBlocked
        ? "请先处理资料风险"
        : coreDirty || questionsDirty
          ? "正在保存创作信息…"
          : missingChannels
            ? "请先确认投放渠道"
            : !passed
              ? "请先完成资料预审"
              : generateLabel;

  const editButton = (key: SummaryKey, label: string): React.ReactNode => (
    <button
      type="button"
      className="wz-summary-edit"
      onClick={() => setEditing((current) => (current === key ? null : key))}
      aria-label={`编辑${label}`}
      aria-expanded={editing === key}
      title={`编辑${label}`}
    >
      <Icon name="edit" size={14} />
    </button>
  );

  return (
    <div className="wz-step wz-step-three">
      <header className="wz-step-head">
        <h1>确认创作方案</h1>
        <p>噜噜已为你整理创作信息，请确认后生成患教策略。</p>
      </header>

      <section className="wz-summary" aria-label="创作摘要">
        <div className="wz-summary-card">
          <div className="wz-summary-row">
            <span className="wz-summary-label">关联产品</span>
            <span className="wz-summary-value">{productDisplay}</span>
            {editButton("product", "关联产品")}
          </div>
          {editing === "product" ? (
            <div className="wz-summary-editor">
              <CoreProductPicker
                selectedId={genericSelected ? "" : draft.productId}
                selectedName={genericSelected ? "通用疾病科普" : draft.productName}
                selectedDiseaseArea={draft.diseaseArea}
                disabled={busy}
                busy={busyKey === "product"}
                onSelect={handleSelectProduct}
                allowGeneric
                genericSelected={genericSelected}
                onSelectGeneric={handleSelectGeneric}
                placeholder="选择关联产品或通用科普"
                hideManualProductId
              />
            </div>
          ) : null}
        </div>

        <div className="wz-summary-card">
          <div className="wz-summary-row">
            <span className="wz-summary-label">目标人群</span>
            <span className={`wz-summary-value ${draft.targetAudiences.length ? "" : "is-missing"}`}>
              {audienceDisplay}
            </span>
            {editButton("audience", "目标人群")}
          </div>
          {editing === "audience" ? (
            <div className="wz-summary-editor">
              <CorePillMultiSelect
                options={TARGET_AUDIENCE_OPTIONS}
                value={draft.targetAudiences}
                onChange={(next) =>
                  patch(patchDraftField(draft, "targetAudiences", next, "targetAudiences"))
                }
                disabled={busy}
                allowCustom
                customPlaceholder="添加自定义人群"
                ariaLabel="目标人群"
              />
              <input
                className="wz-inline-input"
                value={draft.targetAudienceDetail}
                onChange={(event) =>
                  patch(
                    patchDraftField(
                      draft,
                      "targetAudienceDetail",
                      event.target.value,
                      "targetAudienceDetail",
                    ),
                  )
                }
                placeholder="补充目标人群特征（可选）"
                maxLength={500}
                disabled={busy}
              />
              <div className="wz-editor-foot">
                <button type="button" className="wz-link-btn" onClick={() => setEditing(null)}>
                  完成
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div className="wz-summary-card">
          <div className="wz-summary-row">
            <span className="wz-summary-label">患教目的</span>
            <span className={`wz-summary-value ${draft.educationPurposes.length ? "" : "is-missing"}`}>
              {purposeDisplay}
            </span>
            {editButton("purpose", "患教目的")}
          </div>
          {editing === "purpose" ? (
            <div className="wz-summary-editor">
              <CorePillMultiSelect
                options={EDUCATION_PURPOSE_OPTIONS}
                value={draft.educationPurposes}
                onChange={(next) =>
                  patch(patchDraftField(draft, "educationPurposes", next, "educationPurposes"))
                }
                disabled={busy}
                ariaLabel="患教目的"
              />
              {draft.educationPurposes.includes("其他") ? (
                <input
                  className="wz-inline-input"
                  value={draft.educationPurposeOther}
                  onChange={(event) =>
                    patch(
                      patchDraftField(
                        draft,
                        "educationPurposeOther",
                        event.target.value,
                        "educationPurposeOther",
                      ),
                    )
                  }
                  placeholder="补充其他患教目的"
                  maxLength={500}
                  disabled={busy}
                />
              ) : null}
              <div className="wz-editor-foot">
                <button type="button" className="wz-link-btn" onClick={() => setEditing(null)}>
                  完成
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div className="wz-summary-card">
          <div className="wz-summary-row">
            <span className="wz-summary-label">核心信息点</span>
            <span className="wz-summary-value">
              {points.length ? `${points.length} 条` : "待整理"}
            </span>
            {editButton("messages", "核心信息点")}
          </div>
          {points.length ? (
            <ol className="wz-summary-messages">
              {points.map((point, index) => (
                <li key={point.id}>
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  {point.content}
                </li>
              ))}
            </ol>
          ) : null}
          {editing === "messages" ? (
            <div className="wz-summary-editor">
              {draft.coreMessagePoints.map((point, index) => (
                <div key={point.id} className="wz-message-edit">
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <textarea
                    value={point.content}
                    onChange={(event) => updatePoint(point.id, { content: event.target.value })}
                    rows={2}
                    maxLength={300}
                    aria-label={`编辑核心信息点 ${index + 1}`}
                    disabled={busy}
                  />
                  <select
                    value={point.priority}
                    onChange={(event) =>
                      updatePoint(point.id, {
                        priority: event.target.value as PreparationMessagePriority,
                      })
                    }
                    aria-label={`核心信息点 ${index + 1} 优先级`}
                    disabled={busy}
                  >
                    <option value="must">必须</option>
                    <option value="key">重点</option>
                    <option value="suggest">建议</option>
                  </select>
                  <button
                    type="button"
                    className="wz-icon-btn"
                    onClick={() => removePoint(point.id)}
                    aria-label={`删除核心信息点 ${index + 1}`}
                    disabled={busy}
                  >
                    <Icon name="close" size={13} />
                  </button>
                </div>
              ))}
              {points.length < 5 ? (
                <button type="button" className="wz-link-btn" onClick={addPoint} disabled={busy}>
                  <Icon name="plus" size={13} />
                  添加一条信息点
                </button>
              ) : null}
              <div className="wz-editor-foot">
                <button type="button" className="wz-link-btn" onClick={() => setEditing(null)}>
                  完成
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div className="wz-summary-card">
          <div className="wz-summary-row">
            <span className="wz-summary-label">患者关注问题</span>
            <span className={`wz-summary-value ${selectedQs.length ? "" : "is-missing"}`}>
              {selectedQs.length ? `已选择 ${selectedQs.length} 条` : "待选择"}
            </span>
            {editButton("questions", "患者关注问题")}
          </div>
          {selectedQs.length ? (
            <div className="wz-summary-questions">
              {(questionsExpanded ? selectedQs : selectedQs.slice(0, 3)).map(
                (question: PreparationQuestion) => (
                  <span key={question.id} className="wz-summary-chip">
                    {question.text}
                  </span>
                ),
              )}
              {selectedQs.length > 3 ? (
                <button
                  type="button"
                  className="wz-link-btn"
                  onClick={() => setQuestionsExpanded((value) => !value)}
                >
                  {questionsExpanded ? "收起" : `展开全部 ${selectedQs.length} 条`}
                </button>
              ) : null}
            </div>
          ) : null}
          {editing === "questions" ? (
            <div className="wz-summary-editor">
              <div className="wz-question-inline-list">
                {prep.questions.map((question: PreparationQuestion) => (
                  <label key={question.id} className="wz-question-inline">
                    <input
                      type="checkbox"
                      checked={question.selected}
                      onChange={() =>
                        onQuestionsChange(
                          prep.questions.map((item: PreparationQuestion) =>
                            item.id === question.id
                              ? { ...item, selected: !item.selected }
                              : item,
                          ),
                        )
                      }
                      disabled={busy}
                    />
                    <span>{question.text}</span>
                  </label>
                ))}
              </div>
              <div className="wz-editor-foot">
                <button
                  type="button"
                  className="wz-link-btn"
                  onClick={() => {
                    setEditing(null);
                    onEditStep(2);
                  }}
                >
                  去第二步查看推荐
                </button>
                <button type="button" className="wz-link-btn" onClick={() => setEditing(null)}>
                  完成
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div className="wz-summary-card">
          <div className="wz-summary-row">
            <span className="wz-summary-label">投放渠道</span>
            <span className={`wz-summary-value ${draft.channels.length ? "" : "is-missing"}`}>
              {channelDisplay}
            </span>
            {editButton("channels", "投放渠道")}
          </div>
          {editing === "channels" ? (
            <div className="wz-summary-editor">
              <CorePillMultiSelect
                options={DELIVERY_CHANNEL_OPTIONS}
                value={draft.channels}
                onChange={(next) =>
                  patch(patchDraftField(draft, "channels", next, "channels"))
                }
                disabled={busy}
                ariaLabel="投放渠道"
              />
              {draft.channels.includes("其他") ? (
                <input
                  className="wz-inline-input"
                  value={draft.channelOther}
                  onChange={(event) =>
                    patch(
                      patchDraftField(draft, "channelOther", event.target.value, "channelOther"),
                    )
                  }
                  placeholder="补充其他投放渠道"
                  maxLength={200}
                  disabled={busy}
                />
              ) : null}
              <div className="wz-editor-foot">
                <button type="button" className="wz-link-btn" onClick={() => setEditing(null)}>
                  完成
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div className="wz-summary-card">
          <div className="wz-summary-row">
            <span className="wz-summary-label">参考资料</span>
            <span className={`wz-summary-value ${prep.references.length ? "" : "is-missing"}`}>
              {referenceDisplay}
            </span>
            {editButton("references", "参考资料")}
          </div>
          {editing === "references" ? (
            <div className="wz-summary-editor">
              {prep.references.length ? (
                <div className="wz-ref-inline-list">
                  {prep.references.map((reference: PreparationReference) => (
                    <div key={reference.id} className="wz-ref-inline">
                      <span>{reference.title || "未命名资料"}</span>
                      <div>
                        <button
                          type="button"
                          className="wz-link-btn"
                          onClick={() => onToggleIncludedReference(reference, !reference.included)}
                          disabled={busy || reference.sourceType === "USER_INPUT"}
                          title={
                            reference.sourceType === "USER_INPUT"
                              ? "用户粘贴的原文仅作参考资料，补充来源核验后才可纳入策略依据"
                              : undefined
                          }
                        >
                          {reference.sourceType === "USER_INPUT"
                            ? "用户原文仅作参考"
                            : reference.included
                              ? "移出策略依据"
                              : "纳入策略依据"}
                        </button>
                        <button
                          type="button"
                          className="wz-link-btn is-danger"
                          onClick={() => onRemoveReference(reference.id)}
                          disabled={busy}
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wz-empty-note">还没有参考资料。</p>
              )}
              <div className="wz-editor-foot">
                <button
                  type="button"
                  className="wz-link-btn"
                  onClick={() => {
                    setEditing(null);
                    onEditStep(1);
                  }}
                >
                  去第一步添加资料
                </button>
                <button type="button" className="wz-link-btn" onClick={() => setEditing(null)}>
                  完成
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      <section className="wz-precheck-card" aria-label="资料合规预审">
        {precheckRunning ? (
          <div className="wz-precheck-status is-running" role="status" aria-live="polite">
            <span className="wz-precheck-icon">
              <Icon name="refresh" size={20} className="wb-spin" />
            </span>
            <div className="wz-precheck-copy">
              <h2>正在进行资料预审…</h2>
              <p>{stageText}</p>
              <small>系统会按真实审核阶段展示进度，不会跳过来源、依据与合规检查。</small>
            </div>
            {job ? (
              <button
                type="button"
                className="wz-link-btn"
                onClick={() => setDetailsOpen((value) => !value)}
                aria-expanded={detailsOpen}
              >
                {detailsOpen ? "收起进度" : "查看进度"}
              </button>
            ) : null}
          </div>
        ) : precheckFailed ? (
          <div className="wz-precheck-status is-blocked" role="alert">
            <span className="wz-precheck-icon">
              <Icon name="alert" size={20} />
            </span>
            <div className="wz-precheck-copy">
              <h2>{precheckError ? "资料预审出现异常，暂不能判定为通过" : "资料预审未能完成"}</h2>
              <p>
                {job?.error ||
                  prep.materialCompliance?.summary ||
                  "预审失败或无法完成事实核验，请重试资料预审。"}
              </p>
            </div>
            <button
              type="button"
              className="wz-btn wz-btn-secondary"
              onClick={onRunPrecheck}
              disabled={busy || precheckRunning}
            >
              重试资料预审
            </button>
          </div>
        ) : passed ? (
          <div className="wz-precheck-status is-passed" role="status">
            <span className="wz-precheck-icon">
              <Icon name="checkMark" size={20} />
            </span>
            <div className="wz-precheck-copy">
              <h2>资料预审通过</h2>
              <p>
                已核验 {metrics.checkedMaterials} 份资料，提取 {metrics.usableEvidence} 条有效依据。
              </p>
            </div>
            <button
              type="button"
              className="wz-link-btn"
              onClick={() => setDetailsOpen((value) => !value)}
              aria-expanded={detailsOpen}
            >
              {detailsOpen ? "收起详情" : "查看详情"}
            </button>
          </div>
        ) : (
          <div className={`wz-precheck-status ${hasBlocked ? "is-blocked" : "is-pending"}`} role="status">
            <span className="wz-precheck-icon">
              <Icon name={hasBlocked ? "alert" : "clock"} size={20} />
            </span>
            <div className="wz-precheck-copy">
              <h2>
                {hasBlocked
                  ? "存在需要处理的资料风险。"
                  : `还有 ${Math.max(1, pendingCount)} 项内容需要确认。`}
              </h2>
              <p>
                {prep.references.length === 0
                  ? "请先添加参考资料。"
                  : !complianceConfirmed
                    ? "请先完成资料使用确认，确认后会自动开始预审。"
                    : readiness.blockers[0] ||
                      "噜噜会自动检查来源、医学依据与合规边界。"}
              </p>
            </div>
            {prep.precheck.ranAt ? (
              <button
                type="button"
                className="wz-link-btn"
                onClick={() => setDetailsOpen((value) => !value)}
                aria-expanded={detailsOpen}
              >
                {detailsOpen ? "收起详情" : "查看详情"}
              </button>
            ) : null}
          </div>
        )}

        {!passed && !precheckRunning && !precheckFailed ? (
          <div className="wz-precheck-needs">
            {prep.references.length === 0 ? (
              <div className="wz-need-card">
                <span>缺少参考资料</span>
                <button type="button" className="wz-link-btn" onClick={() => onEditStep(1)}>
                  去添加资料
                </button>
              </div>
            ) : null}
            {showConfirmPrompt ? (
              <WizardCompliance
                prep={prep}
                busy={busy}
                onConfirm={onConfirmCompliance}
                hideReminder
              />
            ) : null}
            {missingAudience ? (
              <div className="wz-follow-up">
                <strong>这条患教内容主要给谁看？</strong>
                <div className="wz-follow-up-options">
                  {AUDIENCE_FOLLOW_UPS.map((item: string) => (
                    <button
                      key={item}
                      type="button"
                      className="wz-option-chip"
                      onClick={() => addAudience(item)}
                      disabled={busy}
                    >
                      {item}
                    </button>
                  ))}
                </div>
                {otherAudience ? (
                  <div className="wz-follow-up-input">
                    <input
                      value={otherAudienceText}
                      onChange={(event) => setOtherAudienceText(event.target.value)}
                      placeholder="输入目标人群"
                      maxLength={60}
                      disabled={busy}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                          event.preventDefault();
                          addOtherAudience();
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="wz-btn wz-btn-secondary"
                      onClick={addOtherAudience}
                      disabled={!otherAudienceText.trim() || busy}
                    >
                      确定
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            {missingChannels ? (
              <div className="wz-follow-up">
                <strong>这条内容准备在哪里使用？</strong>
                <div className="wz-follow-up-options">
                  {CHANNEL_FOLLOW_UPS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={`wz-option-chip ${draft.channels.includes(item.value) ? "is-active" : ""}`}
                      onClick={() => addChannel(item.value)}
                      disabled={busy}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                {otherChannel ? (
                  <div className="wz-follow-up-input">
                    <input
                      value={otherChannelText}
                      onChange={(event) => setOtherChannelText(event.target.value)}
                      placeholder="输入具体使用场景"
                      maxLength={200}
                      disabled={busy}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                          event.preventDefault();
                          saveOtherChannel();
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="wz-btn wz-btn-secondary"
                      onClick={saveOtherChannel}
                      disabled={!otherChannelText.trim() || busy}
                    >
                      确定
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            {blockingIssues.length ? (
              <div className="wz-risk-list">
                {blockingIssues.slice(0, 2).map((issue: MaterialComplianceIssue) => (
                  <div key={issue.issueId} className="wz-risk-item is-blocking">
                    {issue.originalText ? <blockquote>{issue.originalText}</blockquote> : null}
                    <p>
                      <b>问题原因：</b>
                      {issue.reason}
                    </p>
                    {issue.suggestion || issue.suggestedText ? (
                      <p>
                        <b>修改建议：</b>
                        {issue.suggestion || issue.suggestedText}
                      </p>
                    ) : null}
                    <div className="wz-risk-actions">
                      {issue.suggestedText ? (
                        <button
                          type="button"
                          className="wz-btn wz-btn-secondary"
                          onClick={() => {
                            void applyIssueSuggestion(issue);
                          }}
                          disabled={busy || applyingIssueId === issue.issueId}
                          aria-busy={applyingIssueId === issue.issueId}
                        >
                          {applyingIssueId === issue.issueId ? "处理中…" : "采用修改建议"}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="wz-btn wz-btn-ghost"
                        onClick={() => setDetailsOpen(true)}
                      >
                        立即处理
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : warningIssues.length ? (
              <div className="wz-risk-list">
                {warningIssues.slice(0, 2).map((issue: MaterialComplianceIssue) => (
                  <div key={issue.issueId} className="wz-risk-item is-warning">
                    <p>{issue.reason}</p>
                    <div className="wz-risk-actions">
                      {issue.suggestedText ? (
                        <button
                          type="button"
                          className="wz-btn wz-btn-secondary"
                          onClick={() => {
                            void applyIssueSuggestion(issue);
                          }}
                          disabled={busy || applyingIssueId === issue.issueId}
                        >
                          {applyingIssueId === issue.issueId ? "处理中…" : "采用修改建议"}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="wz-link-btn"
                        onClick={() => setDetailsOpen(true)}
                      >
                        查看并处理
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {detailsOpen ? (
          <div className="wz-precheck-details">
            {job && (precheckRunning || precheckFailed) ? (
              <PrecheckProgress
                job={job}
                onRetry={onRunPrecheck}
                retryDisabled={busy || precheckRunning}
              />
            ) : null}
            {prep.materialCompliance ? (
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
            ) : readiness.blockers.length || readiness.warnings.length ? (
              <div className="wz-blocker-list">
                {readiness.blockers.map((item: string) => (
                  <p key={item} className="is-blocker">
                    {item}
                  </p>
                ))}
                {readiness.warnings.map((item: string) => (
                  <p key={item} className="is-warning">
                    {item}
                  </p>
                ))}
              </div>
            ) : (
              <p className="wz-empty-note">暂无更多预审明细。</p>
            )}
          </div>
        ) : null}
      </section>

      <footer className="wz-actions wz-actions-split wz-actions-final">
        <button
          type="button"
          className="wz-btn wz-btn-ghost wz-back-btn"
          onClick={onBack}
          disabled={busy || generateBusy}
        >
          <Icon name="chevron" size={16} className="wz-chevron-back" />
          上一步
        </button>
        <div className="wz-actions-right">
          <span className="wz-actions-hint" title={readiness.blockers.join("；")}>
            {passed
              ? "创作信息已完整，可生成患教策略"
              : precheckRunning
                ? stageText
                : readiness.blockers[0] || readiness.warnings[0] || ""}
          </span>
          <button
            type="button"
            className="wz-btn wz-btn-primary wz-next-btn"
            onClick={onGenerate}
            disabled={generateDisabled}
            aria-busy={generateBusy}
            title={
              !passed && readiness.blockers.length
                ? readiness.blockers.join("；")
                : missingChannels
                  ? "请先确认投放渠道"
                  : undefined
            }
          >
            {generateButtonLabel}
            {generateBusy ? null : <Icon name="chevron" size={16} />}
          </button>
        </div>
      </footer>
    </div>
  );
}
