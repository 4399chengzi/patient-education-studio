import { memo, useEffect, useRef, useState } from "react";
import {
  CREATION_TYPE_LABELS,
  DELIVERY_CHANNEL_OPTIONS,
  EDUCATION_PURPOSE_OPTIONS,
  PATIENT_EDUCATION_STATUS_LABELS,
  PREPARATION_CREATION_TYPES,
  PROHIBITED_CONTENT_OPTIONS,
  TARGET_AUDIENCE_OPTIONS,
  type PreparationAiPrefillState,
  type PreparationExtractionConflict,
  type PreparationExtractionResult,
  type PreparationFieldKey,
  type PreparationMergeSuggestion,
  type PreparationMessageOptimization,
  type PreparationPatientExpressionResult,
  type PreparationProduct,
  type PreparationReference,
  type PreparationCreationType,
  type PatientEducationStatus,
} from "@shared/preparation";
import { Icon } from "@/icons";
import { preparationApi, type PreparationMeta } from "./api";
import { CoreMessagePointsEditor } from "./CoreMessagePointsEditor";
import { CorePillMultiSelect } from "./CorePillMultiSelect";
import { CoreProductPicker } from "./CoreProductPicker";
import {
  markFieldAi,
  markFieldManual,
  patchDraftField,
  type CoreInfoDraft,
  type CoreMessagePointDraft,
} from "./core-model";

interface WorkbenchCoreModuleProps {
  draft: CoreInfoDraft;
  onChange: (draft: CoreInfoDraft) => void;
  onAnalyze: () => void;
  onSelectProduct: (product: PreparationProduct) => void;
  onOptimizeMessage: (point: CoreMessagePointDraft) => Promise<PreparationMessageOptimization | null>;
  onCheckDuplicates: (points: CoreMessagePointDraft[]) => Promise<PreparationMergeSuggestion[]>;
  onGeneratePatientExpression: () => Promise<PreparationPatientExpressionResult | null>;
  onResolveConflict: (conflict: PreparationExtractionConflict, mode: "keep" | "adopt") => void;
  extraction: PreparationExtractionResult | null;
  meta: PreparationMeta | null;
  references: PreparationReference[];
  busyKey: string;
  canAnalyze: boolean;
  aiPrefill?: PreparationAiPrefillState;
}

interface FieldLabelProps {
  title: string;
  required?: boolean;
  field?: PreparationFieldKey;
  aiFields: Set<PreparationFieldKey>;
  hint?: string;
}

function FieldLabel({ title, required = false, field, aiFields, hint }: FieldLabelProps) {
  return (
    <span className="wb-field-label">
      <span>
        {title}
        {required ? (
          <span className="wb-req" aria-hidden="true">
            {" "}
            *
          </span>
        ) : null}
      </span>
      {field && aiFields.has(field) ? (
        <span className="wb-ai-badge">
          <Icon name="spark" size={11} />
          AI提取
        </span>
      ) : null}
      {hint ? <em className="wb-field-label-hint">{hint}</em> : null}
    </span>
  );
}

const patientStatusTone = (status: PatientEducationStatus): string => {
  if (status === "confirmed") return "ok";
  if (status === "not_allowed") return "danger";
  if (status === "suggested" || status === "needs_confirmation" || status === "draft") {
    return "warn";
  }
  return "";
};

const patientStatusIcon = (status: PatientEducationStatus): string => {
  if (status === "confirmed") return "checkMark";
  if (status === "not_allowed") return "alert";
  return "clock";
};

function WorkbenchCoreModuleInner({
  draft,
  onChange,
  onAnalyze,
  onSelectProduct,
  onOptimizeMessage,
  onCheckDuplicates,
  onGeneratePatientExpression,
  onResolveConflict,
  extraction,
  meta,
  references,
  busyKey,
  canAnalyze,
  aiPrefill,
}: WorkbenchCoreModuleProps) {
  const [diseaseAreas, setDiseaseAreas] = useState<string[]>([]);
  const [diseaseOpen, setDiseaseOpen] = useState(false);
  const [patientProposal, setPatientProposal] = useState<PreparationPatientExpressionResult | null>(
    null,
  );
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    setPatientProposal(null);
  }, [draft.productId]);

  useEffect(() => {
    let cancelled = false;
    preparationApi
      .listProducts("")
      .then((catalog) => {
        if (cancelled) return;
        const areas = [
          ...new Set(
            catalog.items
              .map((item) => item.diseaseArea.trim())
              .filter(Boolean),
          ),
        ];
        setDiseaseAreas(areas);
      })
      .catch(() => {
        // 产品清单未连接时仍可手动输入疾病领域
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const busy = Boolean(busyKey);
  const aiFields = new Set<PreparationFieldKey>(draft.fieldMeta.aiFields);
  const mandatoryList = [
    ...new Set([
      ...draft.mandatoryProhibitions,
      ...(meta?.mandatoryProhibitions || []),
    ]),
  ];
  const optionalSelected = draft.prohibitedContents.filter(
    (item: string) => !mandatoryList.includes(item),
  );
  const optionalProhibitedOptions = PROHIBITED_CONTENT_OPTIONS.filter(
    (item: string) => !mandatoryList.includes(item),
  );
  const productMode = draft.creationType === "product";
  const diseaseSuggestions = diseaseAreas.filter(
    (area: string) => area && area !== draft.diseaseArea.trim(),
  );
  const patientBusy = busyKey === "patient-expression";
  const patientStatus = draft.patientEducationStatus;

  const patch = <K extends keyof CoreInfoDraft>(
    key: K,
    value: CoreInfoDraft[K],
    field?: PreparationFieldKey,
  ): void => {
    onChange(patchDraftField(draftRef.current, key, value, field));
  };

  const chooseCreationType = (type: PreparationCreationType): void => {
    setPatientProposal(null);
    patch("creationType", type, "creationType");
  };

  const changeInternalGoal = (value: string): void => {
    setPatientProposal(null);
    const current = draftRef.current;
    const next = patchDraftField(
      current,
      "internalCommunicationGoal",
      value,
      "internalCommunicationGoal",
    );
    if (current.patientEducationMessage.trim()) {
      next.patientEducationStatus = "draft";
      next.patientEducationNote = "内部产品传播诉求已调整，请重新生成或确认面向患者的患教表达。";
    }
    onChange(next);
  };

  const changePatientMessage = (value: string): void => {
    setPatientProposal(null);
    const next = patchDraftField(
      draftRef.current,
      "patientEducationMessage",
      value,
      "patientEducationMessage",
    );
    next.patientEducationStatus = value.trim() ? "draft" : "empty";
    next.patientEducationNote = "";
    onChange(next);
  };

  const confirmPatientMessage = (): void => {
    const current = draftRef.current;
    if (!current.patientEducationMessage.trim()) return;
    onChange({ ...current, patientEducationStatus: "confirmed" });
  };

  const runPatientExpression = async (): Promise<void> => {
    if (busy || patientBusy) return;
    const result = await onGeneratePatientExpression();
    if (!result) return;
    setPatientProposal(result);
  };

  const adoptPatientProposal = (): void => {
    if (!patientProposal) return;
    const latest = draftRef.current;
    if (patientProposal.status === "not_allowed") {
      setPatientProposal(null);
      return;
    }
    const next: CoreInfoDraft = {
      ...latest,
      patientEducationMessage: patientProposal.message,
      patientEducationStatus: patientProposal.status === "suggested" ? "confirmed" : "draft",
      patientEducationNote: patientProposal.note,
      fieldMeta: markFieldAi(latest.fieldMeta, "patientEducationMessage"),
    };
    setPatientProposal(null);
    onChange(next);
  };

  const keepCurrentPatientMessage = (): void => {
    setPatientProposal(null);
    const latest = draftRef.current;
    if (latest.patientEducationMessage.trim() && latest.patientEducationStatus === "needs_confirmation") {
      onChange({ ...latest, patientEducationStatus: "draft" });
    }
  };

  return (
    <>
      <div className="wb-core-top">
        <p className="wb-module-lead">
          明确本次患教面向谁、希望传递什么、希望患者采取什么行动，以及哪些内容不允许出现；这些信息将作为后续所有智能体的统一创作目标。
        </p>
        <button
          type="button"
          className="wb-btn wb-btn-secondary wb-ai-extract-btn"
          onClick={onAnalyze}
          disabled={busy || !canAnalyze}
          aria-busy={busyKey === "analyze"}
          title={
            canAnalyze
              ? "根据底部输入或上传资料，调用模型自动提取核心信息"
              : "请先在底部输入创作需求、上传资料或添加参考资料"
          }
        >
          <Icon name="spark" size={14} />
          {busyKey === "analyze" ? "正在提取…" : "AI智能提取"}
        </button>
      </div>
      {aiPrefill ? (
        <p className="wb-ai-note">
          <Icon name="spark" size={13} />
          <span>
            {aiPrefill.note || `已由${aiPrefill.engine === "llm" ? "文案模型" : "规则解析"}提取预填`}
            {extraction?.appliedFields.length
              ? ` · 本次填入 ${extraction.appliedFields.length} 项`
              : ""}
          </span>
        </p>
      ) : null}

      {extraction && extraction.conflicts.length ? (
        <section className="wb-conflict-panel" aria-label="AI提取结果与现有内容不一致">
          <div className="wb-conflict-head">
            <span className="wb-conflict-icon">
              <Icon name="alert" size={16} />
            </span>
            <div>
              <strong>AI 提取结果与现有内容不一致</strong>
              <p>
                已保留你手工填写的内容，没有被静默覆盖。请逐项选择保留原值或采用 AI 提取的新值。
              </p>
            </div>
          </div>
          <div className="wb-conflict-list">
            {extraction.conflicts.map((conflict: PreparationExtractionConflict) => (
              <div key={conflict.field} className="wb-conflict-row">
                <div className="wb-conflict-label">{conflict.label}</div>
                <div className="wb-conflict-values">
                  <div>
                    <span>当前内容</span>
                    <p>{conflict.currentDisplay}</p>
                  </div>
                  <div>
                    <span>AI 提取建议</span>
                    <p>{conflict.suggestedDisplay}</p>
                  </div>
                </div>
                <div className="wb-conflict-actions">
                  <button
                    type="button"
                    className="wb-btn wb-btn-ghost"
                    onClick={() => onResolveConflict(conflict, "keep")}
                    disabled={busy}
                  >
                    保留原值
                  </button>
                  <button
                    type="button"
                    className="wb-btn wb-btn-secondary"
                    onClick={() => onResolveConflict(conflict, "adopt")}
                    disabled={busy}
                  >
                    采用新值
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="wb-form-grid">
        <div className="wb-field wb-field-full">
          <FieldLabel
            title="创作类型"
            required
            field="creationType"
            aiFields={aiFields}
          />
          <div className="wb-choice-pills" role="radiogroup" aria-label="创作类型">
            {PREPARATION_CREATION_TYPES.map((type: PreparationCreationType) => {
              const active = draft.creationType === type;
              return (
                <button
                  key={type}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`wb-choice-pill ${active ? "is-selected" : ""}`}
                  onClick={() => chooseCreationType(type)}
                  disabled={busy}
                >
                  {active ? <Icon name="checkMark" size={14} /> : null}
                  {CREATION_TYPE_LABELS[type]}
                </button>
              );
            })}
          </div>
          <small>
            {productMode
              ? "围绕具体产品开展患教，需要关联产品并区分内部传播诉求与患者表达。"
              : draft.creationType === "disease"
                ? "围绕疾病或健康议题开展通用科普，产品关联允许为空。"
                : "请选择本次患教是产品相关患教还是通用疾病科普。"}
          </small>
        </div>

        {productMode ? (
          <>
            <div className="wb-field wb-field-full">
              <FieldLabel
                title="关联产品"
                required
                field="productName"
                aiFields={aiFields}
                hint="来自 GEO 产品清单或企业产品主数据，也可手动登记"
              />
              <CoreProductPicker
                selectedId={draft.productId}
                selectedName={draft.productName}
                selectedDiseaseArea={draft.diseaseArea}
                disabled={busy}
                busy={busyKey === "product"}
                onSelect={onSelectProduct}
                onDiseaseAreas={(areas: string[]) => setDiseaseAreas(areas)}
              />
            </div>
            <div className="wb-field wb-field-full">
              <FieldLabel
                title="疾病领域"
                required
                field="diseaseArea"
                aiFields={aiFields}
                hint="可由产品带出或推荐，也可手动修改"
              />
              <div className="wb-combobox">
                <input
                  role="combobox"
                  aria-label="疾病领域"
                  aria-expanded={diseaseOpen && diseaseSuggestions.length > 0}
                  aria-controls="wb-disease-area-list"
                  aria-autocomplete="list"
                  value={draft.diseaseArea}
                  onChange={(event) => {
                    patch("diseaseArea", event.target.value, "diseaseArea");
                    setDiseaseOpen(true);
                  }}
                  onFocus={() => setDiseaseOpen(true)}
                  onBlur={() => {
                    window.setTimeout(() => setDiseaseOpen(false), 120);
                  }}
                  placeholder="选择或输入疾病领域，例如：支气管哮喘"
                  maxLength={120}
                  disabled={busy}
                />
                {diseaseOpen && diseaseSuggestions.length ? (
                  <div
                    className="wb-combobox-menu"
                    id="wb-disease-area-list"
                    role="listbox"
                    aria-label="疾病领域建议"
                  >
                    {diseaseSuggestions.slice(0, 12).map((area: string) => (
                      <button
                        key={area}
                        type="button"
                        role="option"
                        aria-selected={draft.diseaseArea === area}
                        onMouseDown={(event) => {
                          event.preventDefault();
                          patch("diseaseArea", area, "diseaseArea");
                          setDiseaseOpen(false);
                        }}
                      >
                        {area}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            <section className="wb-expression-block wb-field-full" aria-label="传播诉求与患者表达">
              <div className="wb-expression-head">
                <div>
                  <h3>传播诉求与患者表达分离</h3>
                  <p>
                    内部传播诉求只用于理解业务目标，不能视为已核实医学事实，也不能直接作为对外文案；面向患者的表达需要结合目标人群、投放渠道和可用证据确认。
                  </p>
                </div>
              </div>
              <div className="wb-form-grid">
                <label className="wb-field wb-field-full">
                  <FieldLabel
                    title="内部产品传播诉求"
                    required
                    field="internalCommunicationGoal"
                    aiFields={aiFields}
                  />
                  <textarea
                    value={draft.internalCommunicationGoal}
                    onChange={(event) => changeInternalGoal(event.target.value)}
                    rows={2}
                    maxLength={2000}
                    placeholder="例如：强调产品在长期管理中的价值，突出用药便利性（仅内部理解业务目标，不直接对外）"
                    disabled={busy}
                  />
                  <small>仅用于理解业务目标，不会自动成为对外文案或已核实医学依据。</small>
                </label>
                <label className="wb-field wb-field-full">
                  <FieldLabel
                    title="面向患者的患教表达"
                    required
                    field="patientEducationMessage"
                    aiFields={aiFields}
                  />
                  <textarea
                    value={draft.patientEducationMessage}
                    onChange={(event) => changePatientMessage(event.target.value)}
                    rows={3}
                    maxLength={2000}
                    placeholder="例如：按医生指导规律用药，并记录症状变化，复诊时与医生沟通"
                    disabled={busy}
                  />
                  <div className="wb-patient-status-row">
                    <span className={`wb-status-chip tone-${patientStatusTone(patientStatus)}`}>
                      <Icon name={patientStatusIcon(patientStatus)} size={12} />
                      {PATIENT_EDUCATION_STATUS_LABELS[patientStatus]}
                    </span>
                    {draft.patientEducationMessage.trim() &&
                    patientStatus !== "confirmed" &&
                    patientStatus !== "not_allowed" ? (
                      <button
                        type="button"
                        className="wb-link-btn"
                        onClick={confirmPatientMessage}
                        disabled={busy}
                      >
                        确认使用当前表达
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="wb-btn wb-btn-ghost wb-patient-ai-btn"
                      onClick={() => {
                        void runPatientExpression();
                      }}
                      disabled={busy || patientBusy || !draft.internalCommunicationGoal.trim()}
                      aria-busy={patientBusy}
                      title={
                        draft.internalCommunicationGoal.trim()
                          ? undefined
                          : "请先填写内部产品传播诉求"
                      }
                    >
                      <Icon name="spark" size={13} />
                      {patientBusy ? "生成中…" : "AI 生成建议表达"}
                    </button>
                  </div>
                  {draft.patientEducationNote ? (
                    <p
                      className={`wb-expression-note ${patientStatus === "not_allowed" ? "is-danger" : ""}`}
                    >
                      {draft.patientEducationNote}
                    </p>
                  ) : null}
                </label>
              </div>
              {patientProposal ? (
                <div className="wb-proposal-card" role="status">
                  <div className="wb-proposal-head">
                    <strong>
                      <Icon name="spark" size={13} />
                      AI 建议表达
                      <span className="wb-ai-engine">
                        {patientProposal.engine === "llm" ? "文案模型" : "规则生成"}
                      </span>
                    </strong>
                    <span>
                      {patientProposal.status === "not_allowed"
                        ? "不允许使用"
                        : patientProposal.status === "needs_confirmation"
                          ? "待确认"
                          : "未自动覆盖当前表达"}
                    </span>
                  </div>
                  {patientProposal.message ? (
                    <p className="wb-proposal-text">{patientProposal.message}</p>
                  ) : null}
                  <p className="wb-proposal-note">{patientProposal.note}</p>
                  <div className="wb-proposal-actions">
                    {patientProposal.status === "not_allowed" ? (
                      <button
                        type="button"
                        className="wb-btn wb-btn-ghost"
                        onClick={() => setPatientProposal(null)}
                        disabled={busy}
                      >
                        知道了
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="wb-btn wb-btn-ghost"
                          onClick={keepCurrentPatientMessage}
                          disabled={busy}
                        >
                          保留当前表达
                        </button>
                        <button
                          type="button"
                          className="wb-btn wb-btn-secondary"
                          onClick={adoptPatientProposal}
                          disabled={busy || !patientProposal.message}
                        >
                          {patientProposal.status === "suggested"
                            ? "采用并确认"
                            : "采用建议并继续编辑"}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : null}
            </section>
          </>
        ) : (
          <label className="wb-field wb-field-full">
            <FieldLabel title="疾病领域" required field="diseaseArea" aiFields={aiFields} />
            <div className="wb-combobox">
              <input
                role="combobox"
                aria-label="疾病领域"
                aria-expanded={diseaseOpen && diseaseSuggestions.length > 0}
                aria-controls="wb-disease-area-list"
                aria-autocomplete="list"
                value={draft.diseaseArea}
                onChange={(event) => {
                  patch("diseaseArea", event.target.value, "diseaseArea");
                  setDiseaseOpen(true);
                }}
                onFocus={() => setDiseaseOpen(true)}
                onBlur={() => {
                  window.setTimeout(() => setDiseaseOpen(false), 120);
                }}
                placeholder="选择或输入疾病领域，例如：高血压"
                maxLength={120}
                disabled={busy}
              />
              {diseaseOpen && diseaseSuggestions.length ? (
                <div
                  className="wb-combobox-menu"
                  id="wb-disease-area-list"
                  role="listbox"
                  aria-label="疾病领域建议"
                >
                  {diseaseSuggestions.slice(0, 12).map((area: string) => (
                    <button
                      key={area}
                      type="button"
                      role="option"
                      aria-selected={draft.diseaseArea === area}
                      onMouseDown={(event) => {
                        event.preventDefault();
                        patch("diseaseArea", area, "diseaseArea");
                        setDiseaseOpen(false);
                      }}
                    >
                      {area}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </label>
        )}

        <div className="wb-field wb-field-full">
          <FieldLabel title="目标人群" required field="targetAudiences" aiFields={aiFields} />
          <CorePillMultiSelect
            options={TARGET_AUDIENCE_OPTIONS}
            value={draft.targetAudiences}
            onChange={(next) => patch("targetAudiences", next, "targetAudiences")}
            disabled={busy}
            allowCustom
            customPlaceholder="添加自定义人群，例如：哮喘患儿的家长"
            ariaLabel="目标人群"
          />
          <input
            value={draft.targetAudienceDetail}
            onChange={(event) =>
              patch("targetAudienceDetail", event.target.value, "targetAudienceDetail")
            }
            placeholder="补充目标人群特征描述（可选），例如：反复咳嗽的学龄前儿童家长，对用药安全较敏感"
            maxLength={500}
            disabled={busy}
            aria-label="目标人群特征描述"
            className="wb-plain-input"
          />
          <small>支持多选标签并补充自定义人群与特征描述，帮助智能体统一表达口吻与理解门槛。</small>
        </div>

        <div className="wb-field wb-field-full">
          <FieldLabel title="患教目的" required field="educationPurposes" aiFields={aiFields} />
          <CorePillMultiSelect
            options={EDUCATION_PURPOSE_OPTIONS}
            value={draft.educationPurposes}
            onChange={(next) => patch("educationPurposes", next, "educationPurposes")}
            disabled={busy}
            ariaLabel="患教目的"
          />
          {draft.educationPurposes.includes("其他") ? (
            <input
              value={draft.educationPurposeOther}
              onChange={(event) =>
                patch("educationPurposeOther", event.target.value, "educationPurposeOther")
              }
              placeholder="补充其他患教目的（可选）"
              maxLength={500}
              disabled={busy}
              aria-label="补充其他患教目的"
              className="wb-plain-input"
            />
          ) : null}
          <small>至少选择 1 项；可选择多个目的，帮助策略覆盖患者真正需要理解的内容。</small>
        </div>
      </div>

      <CoreMessagePointsEditor
        points={draft.coreMessagePoints}
        references={references}
        disabled={busy}
        busyKey={busyKey}
        onChange={(next: CoreMessagePointDraft[]) =>
          patch("coreMessagePoints", next, "coreMessagePoints")
        }
        onOptimize={onOptimizeMessage}
        onCheckDuplicates={onCheckDuplicates}
      />

      <div className="wb-form-grid wb-core-lower">
        <label className="wb-field wb-field-full">
          <FieldLabel title="希望患者采取的行动" field="patientAction" aiFields={aiFields} />
          <textarea
            value={draft.patientAction}
            onChange={(event) => patch("patientAction", event.target.value, "patientAction")}
            rows={2}
            maxLength={2000}
            placeholder="例如：希望患者能够主动了解疾病知识，记录自身症状，并在需要时寻求专业帮助。"
            disabled={busy}
          />
          <small>建议填写；将帮助剧本把知识转化为患者可执行的行动。</small>
        </label>

        <div className="wb-field wb-field-full">
          <FieldLabel title="禁止涉及内容" field="prohibitedContents" aiFields={aiFields} />
          <div className="wb-mandatory-box">
            <span className="wb-mandatory-title">
              <Icon name="lock" size={12} />
              企业强制限制（不可删除）
            </span>
            <div className="wb-pills">
              {mandatoryList.map((item: string) => (
                <span key={item} className="wb-pill is-locked" aria-label={`强制限制：${item}`}>
                  <Icon name="lock" size={11} />
                  {item}
                </span>
              ))}
            </div>
          </div>
          <CorePillMultiSelect
            options={optionalProhibitedOptions}
            value={optionalSelected}
            onChange={(next) => patch("prohibitedContents", next, "prohibitedContents")}
            disabled={busy}
            allowCustom
            customPlaceholder="添加自定义限制，例如：不出现产品包装"
            ariaLabel="禁止涉及内容"
          />
          <small>企业预设的强制限制始终生效且不可删除；可按需选择常用限制或添加自定义限制。</small>
        </div>

        <div className="wb-field wb-field-full">
          <FieldLabel title="投放渠道" field="channels" aiFields={aiFields} />
          <CorePillMultiSelect
            options={DELIVERY_CHANNEL_OPTIONS}
            value={draft.channels}
            onChange={(next) => patch("channels", next, "channels")}
            disabled={busy}
            ariaLabel="投放渠道"
          />
          {draft.channels.includes("其他") ? (
            <input
              value={draft.channelOther}
              onChange={(event) => patch("channelOther", event.target.value, "channelOther")}
              placeholder="补充其他投放渠道说明（可选）"
              maxLength={120}
              disabled={busy}
              aria-label="补充其他投放渠道说明"
              className="wb-plain-input"
            />
          ) : null}
          <small>投放渠道将参与后续资料授权检查与合规预审。</small>
        </div>

        <div className="wb-field wb-field-full">
          <FieldLabel
            title="适用场景"
            field="applicableScenarios"
            aiFields={aiFields}
            hint="AI 提取结果，可编辑"
          />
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

      </div>

    </>
  );
}

export const WorkbenchCoreModule = memo(WorkbenchCoreModuleInner);

export const AUTO_WORKBENCH_VIDEO_STYLE = "自动选择" as const;
export const WORKBENCH_VIDEO_STYLES = [
  AUTO_WORKBENCH_VIDEO_STYLE,
  "写实短剧",
  "卡通剧情",
  "长叙事",
] as const;
export type WorkbenchVideoStyle = (typeof WORKBENCH_VIDEO_STYLES)[number];
export const WORKBENCH_VIDEO_STYLE_LABELS: Record<WorkbenchVideoStyle, string> = {
  自动选择: "AI 自动选",
  写实短剧: "写实短剧",
  卡通剧情: "卡通剧情",
  长叙事: "长叙事",
};
export const isWorkbenchVideoStyle = (value: unknown): value is WorkbenchVideoStyle =>
  typeof value === "string" && (WORKBENCH_VIDEO_STYLES as readonly string[]).includes(value);

interface WorkbenchBriefPreviewProps {
  brief?: string;
  projectStyle?: string;
  projectRatio?: string;
  projectDuration?: number;
  onStyleChange?: (style: WorkbenchVideoStyle) => void;
  styleSaving?: boolean;
  styleDisabled?: boolean;
}

export const WorkbenchBriefPreview = memo(function WorkbenchBriefPreview({
  brief = "",
  projectStyle,
  projectRatio,
  projectDuration,
  onStyleChange,
  styleSaving = false,
  styleDisabled = false,
}: WorkbenchBriefPreviewProps) {
  const activeStyle: WorkbenchVideoStyle = isWorkbenchVideoStyle(projectStyle)
    ? projectStyle
    : AUTO_WORKBENCH_VIDEO_STYLE;
  return (
    <section className="wb-supplement-card wb-field-full" aria-label="补充创作需求">
      <div className="wb-supplement-head">
        <div>
          <h3>补充创作需求</h3>
          <p>选择视频风格；AI 自动选会在自动模式下由大模型按内容挑选，选择具体风格即手动锁定。</p>
        </div>
        <div className="wb-supplement-params">
          <div className="wb-style-field">
            <span className="wb-param-label">视频风格</span>
            <div
              className="wb-style-switch"
              role="group"
              aria-label="视频风格"
              aria-busy={styleSaving}
            >
              {WORKBENCH_VIDEO_STYLES.map((option) => {
                const active = activeStyle === option;
                return (
                  <button
                    key={option}
                    type="button"
                    className={`wb-style-pill${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    disabled={styleDisabled || styleSaving}
                    onClick={() => onStyleChange?.(option)}
                  >
                    {WORKBENCH_VIDEO_STYLE_LABELS[option]}
                  </button>
                );
              })}
            </div>
          </div>
          <span className="wb-tag">画面比例：{projectRatio || "16:9"}</span>
          <span className="wb-tag">
            目标时长：{projectDuration ? `${projectDuration} 秒` : "按分镜设置"}
          </span>
        </div>
      </div>
      {brief.trim() ? (
        <p className={`wb-supplement-brief`}>{brief}</p>
      ) : null}
    </section>
  );
});
