import type { PreparationAiPrefillState } from "@shared/preparation";

export interface CoreInfoDraft {
  productName: string;
  coreMessagesText: string;
  targetPatients: string;
  educationPurpose: string;
  medicalBoundariesText: string;
}

interface CoreInfoSectionProps {
  draft: CoreInfoDraft;
  baseline: CoreInfoDraft;
  onChange: (next: CoreInfoDraft) => void;
  onSave: () => void;
  saving: boolean;
  analyzing: boolean;
  locked: boolean;
  aiPrefill?: PreparationAiPrefillState;
  onAnalyze: () => void;
}

export function CoreInfoSection({
  draft,
  baseline,
  onChange,
  onSave,
  saving,
  analyzing,
  locked,
  aiPrefill,
  onAnalyze,
}: CoreInfoSectionProps) {
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  const patch = (key: keyof CoreInfoDraft, value: string): void => {
    onChange({ ...draft, [key]: value });
  };
  return (
    <section className="prep-section" id="prep-core" aria-labelledby="prep-core-title">
      <header className="prep-section-head">
        <div>
          <span className="prep-index">00.1</span>
          <h3 id="prep-core-title">核心信息点</h3>
          <p>明确这个产品希望向患者传递的核心传播信息、目标患者与患教目的。</p>
        </div>
        <div className="prep-section-actions">
          <button
            type="button"
            className="prep-btn prep-btn-ghost"
            onClick={onAnalyze}
            disabled={locked || saving || analyzing}
            aria-busy={analyzing}
          >
            {analyzing ? "解析中…" : "AI 解析并预填"}
          </button>
          <button
            type="button"
            className="prep-btn prep-btn-primary"
            onClick={onSave}
            disabled={locked || saving || !dirty}
            aria-busy={saving}
          >
            {saving ? "保存中…" : "保存核心信息"}
          </button>
        </div>
      </header>
      {aiPrefill ? (
        <p className="prep-prefill-note">
          <span className={`prep-chip ${aiPrefill.engine === "llm" ? "is-ok" : "is-warn"}`}>
            {aiPrefill.engine === "llm" ? "AI 预填" : "规则预填"}
          </span>
          {aiPrefill.note || "已自动解析输入与资料并预填，可直接修改后保存。"}
        </p>
      ) : (
        <p className="prep-prefill-note is-muted">
          可先输入创作需求或上传资料，再点击「AI 解析并预填」自动整理核心信息。
        </p>
      )}
      <div className="prep-form-grid">
        <label className="prep-field">
          <span>产品 / 项目名称</span>
          <input
            value={draft.productName}
            onChange={(event) => patch("productName", event.target.value)}
            placeholder="例如：XX 口服溶液"
            maxLength={120}
            disabled={locked}
          />
        </label>
        <label className="prep-field">
          <span>目标患者人群</span>
          <input
            value={draft.targetPatients}
            onChange={(event) => patch("targetPatients", event.target.value)}
            placeholder="例如：反复咳嗽的儿童家长"
            maxLength={500}
            disabled={locked}
          />
        </label>
        <label className="prep-field prep-field-full">
          <span>核心传播信息（每行一条）</span>
          <textarea
            value={draft.coreMessagesText}
            onChange={(event) => patch("coreMessagesText", event.target.value)}
            placeholder={"例如：咳嗽持续不缓解应及时就医评估\n按医嘱规范用药，不自行停药或换药"}
            rows={4}
            maxLength={4000}
            disabled={locked}
          />
        </label>
        <label className="prep-field prep-field-full">
          <span>患教目的</span>
          <textarea
            value={draft.educationPurpose}
            onChange={(event) => patch("educationPurpose", event.target.value)}
            placeholder="例如：帮助家长识别需要就医的信号，理解规范用药的重要性"
            rows={2}
            maxLength={1000}
            disabled={locked}
          />
        </label>
        <label className="prep-field prep-field-full">
          <span>医学边界 / 禁用表述（每行一条，供下游继承）</span>
          <textarea
            value={draft.medicalBoundariesText}
            onChange={(event) => patch("medicalBoundariesText", event.target.value)}
            placeholder={"例如：不承诺根治或疗效\n不替代医生诊疗，不引导自行停药换药"}
            rows={3}
            maxLength={3000}
            disabled={locked}
          />
        </label>
      </div>
      {dirty && !locked ? <p className="prep-dirty-hint">核心信息有未保存修改</p> : null}
    </section>
  );
}
