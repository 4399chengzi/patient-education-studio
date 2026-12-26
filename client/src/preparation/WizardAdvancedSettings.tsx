import { useMemo, useState } from "react";
import {
  ENTERPRISE_MANDATORY_PROHIBITIONS,
  PATIENT_EDUCATION_STATUS_LABELS,
  PROHIBITED_CONTENT_OPTIONS,
  type PreparationFieldKey,
  type PreparationPatientExpressionResult,
} from "@shared/preparation";
import { Icon } from "@/icons";
import { CorePillMultiSelect } from "./CorePillMultiSelect";
import { patchDraftField, type CoreInfoDraft } from "./core-model";

interface WizardAdvancedSettingsProps {
  draft: CoreInfoDraft;
  busyKey: string;
  onChange: (next: CoreInfoDraft) => void;
  onGeneratePatientExpression: () => Promise<PreparationPatientExpressionResult | null>;
}

export function WizardAdvancedSettings({
  draft,
  busyKey,
  onChange,
  onGeneratePatientExpression,
}: WizardAdvancedSettingsProps) {
  const [patientProposal, setPatientProposal] =
    useState<PreparationPatientExpressionResult | null>(null);
  const [proposalBusy, setProposalBusy] = useState(false);
  const busy = Boolean(busyKey);
  const mandatory = draft.mandatoryProhibitions?.length
    ? draft.mandatoryProhibitions
    : [...ENTERPRISE_MANDATORY_PROHIBITIONS];
  const mandatorySet = useMemo(() => new Set(mandatory), [mandatory]);
  const optionalProhibited = useMemo(
    () => PROHIBITED_CONTENT_OPTIONS.filter((item: string) => !mandatorySet.has(item)),
    [mandatorySet],
  );
  const optionalSelected = draft.prohibitedContents.filter(
    (item: string) => !mandatorySet.has(item),
  );

  const patch = <K extends keyof CoreInfoDraft>(
    key: K,
    value: CoreInfoDraft[K],
    field: PreparationFieldKey,
  ): void => {
    onChange(patchDraftField(draft, key, value, field));
  };

  const badge = (field: PreparationFieldKey) => {
    const detail = draft.fieldMeta.details?.[field];
    if (!detail) return null;
    if (detail.requiresConfirmation) {
      return <em className="wz-field-badge is-pending">AI提取 · 待确认</em>;
    }
    if (detail.source === "ai") return <em className="wz-field-badge">AI提取</em>;
    if (detail.source === "geo") return <em className="wz-field-badge">GEO带出</em>;
    if (detail.source === "material") return <em className="wz-field-badge">资料提取</em>;
    if (detail.userEdited) return <em className="wz-field-badge is-user">已修改</em>;
    return null;
  };

  const requestPatientExpression = async (): Promise<void> => {
    if (proposalBusy || busy) return;
    setProposalBusy(true);
    try {
      const result = await onGeneratePatientExpression();
      if (result) setPatientProposal(result);
    } finally {
      setProposalBusy(false);
    }
  };

  const adoptProposal = (): void => {
    if (!patientProposal?.message) return;
    let next = patchDraftField(
      draft,
      "patientEducationMessage",
      patientProposal.message,
      "patientEducationMessage",
    );
    next = { ...next, patientEducationStatus: "confirmed" };
    onChange(next);
    setPatientProposal(null);
  };

  const keepPatientMessage = (): void => {
    onChange({ ...draft, patientEducationStatus: draft.patientEducationMessage.trim() ? "confirmed" : "empty" });
    setPatientProposal(null);
  };

  return (
    <details className="wz-advanced">
      <summary className="wz-advanced-summary">
        <span>
          <Icon name="settings" size={15} />
          高级设置
        </span>
        <small>疾病领域、患者行动、禁止内容、传播诉求等 · 默认由AI预填，可展开修改</small>
        <Icon name="chevron" size={15} className="wz-advanced-chevron" />
      </summary>

      <div className="wz-advanced-body">
        <div className="wz-advanced-grid">
          <label className="wz-field">
            <span className="wz-field-label">
              疾病领域 {badge("diseaseArea")}
            </span>
            <input
              value={draft.diseaseArea}
              onChange={(event) =>
                patch("diseaseArea", event.target.value, "diseaseArea")
              }
              placeholder="例如：高血压"
              maxLength={120}
              disabled={busy}
            />
          </label>

          <label className="wz-field wz-field-full">
            <span className="wz-field-label">
              希望患者采取的行动 {badge("patientAction")}
            </span>
            <textarea
              value={draft.patientAction}
              onChange={(event) => patch("patientAction", event.target.value, "patientAction")}
              rows={2}
              maxLength={2000}
              placeholder="例如：主动记录症状，并在需要时寻求专业帮助"
              disabled={busy}
            />
          </label>

          <div className="wz-field wz-field-full">
            <span className="wz-field-label">禁止涉及内容 {badge("prohibitedContents")}</span>
            <div className="wz-mandatory-box">
              <span className="wz-mandatory-title">
                <Icon name="lock" size={12} />
                企业强制限制（不可删除）
              </span>
              <div className="wz-mandatory-pills">
                {mandatory.map((item: string) => (
                  <span key={item} className="wz-pill is-locked">
                    <Icon name="lock" size={11} />
                    {item}
                  </span>
                ))}
              </div>
            </div>
            <CorePillMultiSelect
              options={optionalProhibited}
              value={optionalSelected}
              onChange={(next) =>
                patch("prohibitedContents", [...mandatory, ...next], "prohibitedContents")
              }
              disabled={busy}
              allowCustom
              customPlaceholder="添加自定义限制"
              ariaLabel="禁止涉及内容"
            />
          </div>

          <div className="wz-field wz-field-full">
            <span className="wz-field-label">适用场景 {badge("applicableScenarios")}</span>
            <CorePillMultiSelect
              options={[]}
              value={draft.applicableScenarios}
              onChange={(next) => patch("applicableScenarios", next, "applicableScenarios")}
              disabled={busy}
              allowCustom
              customPlaceholder="添加适用场景，例如：门诊候诊、家庭护理、线上科普"
              ariaLabel="适用场景"
            />
          </div>

          <label className="wz-field wz-field-full">
            <span className="wz-field-label">
              内部传播诉求 {badge("internalCommunicationGoal")}
            </span>
            <textarea
              value={draft.internalCommunicationGoal}
              onChange={(event) =>
                patch("internalCommunicationGoal", event.target.value, "internalCommunicationGoal")
              }
              rows={2}
              maxLength={2000}
              placeholder="仅用于理解业务目标，不会直接视为医学事实或对外传播"
              disabled={busy}
            />
          </label>

          <div className="wz-field wz-field-full">
            <span className="wz-field-label">
              面向患者的表达 {badge("patientEducationMessage")}
              {draft.patientEducationStatus !== "empty" ? (
                <em className={`wz-field-badge status-${draft.patientEducationStatus}`}>
                  {PATIENT_EDUCATION_STATUS_LABELS[draft.patientEducationStatus]}
                </em>
              ) : null}
            </span>
            <textarea
              value={draft.patientEducationMessage}
              onChange={(event) => {
                const next = patchDraftField(
                  draft,
                  "patientEducationMessage",
                  event.target.value,
                  "patientEducationMessage",
                );
                onChange({
                  ...next,
                  patientEducationStatus: event.target.value.trim() ? "draft" : "empty",
                });
              }}
              rows={2}
              maxLength={2000}
              placeholder="由内部诉求转化为面向患者的通俗表达；需经确认后才能使用"
              disabled={busy}
            />
            <div className="wz-expression-actions">
              <button
                type="button"
                className="wz-btn wz-btn-ghost"
                onClick={() => {
                  void requestPatientExpression();
                }}
                disabled={busy || proposalBusy}
                aria-busy={proposalBusy}
              >
                <Icon name="spark" size={14} />
                {proposalBusy ? "生成中…" : "AI生成建议表达"}
              </button>
              {draft.patientEducationNote ? (
                <span className="wz-input-hint">{draft.patientEducationNote}</span>
              ) : null}
            </div>
            {patientProposal ? (
              <div className="wz-proposal">
                {patientProposal.status === "not_allowed" ? (
                  <>
                    <p>{patientProposal.note || "该诉求无法转化为合规的患者表达。"}</p>
                    <button
                      type="button"
                      className="wz-btn wz-btn-ghost"
                      onClick={() => setPatientProposal(null)}
                    >
                      知道了
                    </button>
                  </>
                ) : (
                  <>
                    <strong>AI建议表达</strong>
                    <p>{patientProposal.message}</p>
                    <small>{patientProposal.note}</small>
                    <div className="wz-proposal-actions">
                      <button
                        type="button"
                        className="wz-btn wz-btn-ghost"
                        onClick={keepPatientMessage}
                      >
                        保留当前表达
                      </button>
                      <button
                        type="button"
                        className="wz-btn wz-btn-secondary"
                        onClick={adoptProposal}
                        disabled={!patientProposal.message}
                      >
                        采用并确认
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : null}
          </div>

        </div>

        <p className="wz-advanced-note">
          视频风格和视频时长请在后续六步工作流的剧本、分镜步骤中设置；企业强制限制始终保留且不可删除，医学事实、使用授权和投放范围不会被自动猜测填充，需在确认创作方案前由你明确确认。
        </p>
      </div>
    </details>
  );
}
