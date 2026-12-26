import { useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  CORE_MESSAGE_MAX_CHARS,
  type PreparationExtractionConflict,
  type PreparationExtractionResult,
  type PreparationProduct,
} from "@shared/preparation";
import { Icon } from "@/icons";
import { useVoiceInput } from "@/lib/voice-input";
import { CoreProductPicker } from "./CoreProductPicker";
import { markFieldManual, type CoreInfoDraft } from "./core-model";

interface WizardStepOneProps {
  draft: CoreInfoDraft;
  coreInput: string;
  onChangeCoreInput: (value: string) => void;
  onChangeDraft: (next: CoreInfoDraft) => void;
  onSelectProduct: (product: PreparationProduct) => void;
  onSelectGeneric: () => void;
  onAnalyze: () => void;
  analyzeBusy: boolean;
  canAnalyze: boolean;
  extraction: PreparationExtractionResult | null;
  onResolveConflict: (conflict: PreparationExtractionConflict, mode: "keep" | "adopt") => void;
  busyKey: string;
  hasReferences: boolean;
  referencesSlot: ReactNode;
  advancedSlot: ReactNode;
  onNext: () => void;
  nextBusy: boolean;
  nextHint?: string;
}

export function WizardStepOne({
  draft,
  coreInput,
  onChangeCoreInput,
  onChangeDraft,
  onSelectProduct,
  onSelectGeneric,
  onAnalyze,
  analyzeBusy,
  canAnalyze,
  extraction,
  onResolveConflict,
  busyKey,
  hasReferences,
  referencesSlot,
  advancedSlot,
  onNext,
  nextBusy,
  nextHint = "",
}: WizardStepOneProps) {
  const [voiceError, setVoiceError] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const voice = useVoiceInput({
    onText: (text: string) => {
      setVoiceError("");
      const base = coreInput.trim();
      onChangeCoreInput(base ? `${base}${text.startsWith(" ") ? "" : " "}${text}` : text);
    },
    onError: (message: string) => setVoiceError(message),
  });
  const genericSelected = draft.creationType === "disease" && !draft.productId.trim();
  const points = useMemo(
    () => draft.coreMessagePoints.filter((point) => point.content.trim().length > 0),
    [draft.coreMessagePoints],
  );
  const busy = Boolean(busyKey);
  const analyzeLabel = analyzeBusy
    ? "正在整理…"
    : coreInput.trim()
      ? "AI整理信息点"
      : hasReferences
        ? "根据资料自动提取"
        : "AI整理信息点";

  const updatePoint = (id: string, content: string): void => {
    const nextPoints = draft.coreMessagePoints.map((point) =>
      point.id === id ? { ...point, content } : point,
    );
    onChangeDraft({
      ...draft,
      coreMessagePoints: nextPoints,
      fieldMeta: markFieldManual(draft.fieldMeta, "coreMessagePoints"),
    });
  };

  return (
    <div className="wz-step wz-step-one">
      <header className="wz-step-head">
        <h1>你想传递什么？</h1>
        <p>选择产品，告诉噜噜你的想法，其余信息由AI帮你整理。</p>
      </header>

      <section className="wz-section" aria-label="关联产品">
        <div className="wz-section-head">
          <h2>关联产品</h2>
          <span>选择后自动带出疾病领域、相关资料与GEO问题</span>
        </div>
        <CoreProductPicker
          selectedId={genericSelected ? "" : draft.productId}
          selectedName={genericSelected ? "通用疾病科普" : draft.productName}
          selectedDiseaseArea={draft.diseaseArea}
          disabled={busy}
          busy={busyKey === "product"}
          onSelect={onSelectProduct}
          allowGeneric
          genericSelected={genericSelected}
          onSelectGeneric={onSelectGeneric}
          placeholder="选择关联产品或通用科普"
          hideManualProductId
        />
      </section>

      <section className="wz-section" aria-label="核心信息点">
        <div className="wz-section-head">
          <h2>核心信息点</h2>
          <span>一句话、多条想法或完整文章都可以直接粘贴；完整原文会自动保存为参考资料</span>
        </div>
        <div className="wz-core-input-wrap">
          <textarea
            ref={textareaRef}
            className="wz-core-input"
            value={coreInput}
            onChange={(event) => onChangeCoreInput(event.target.value)}
            placeholder="例如：希望帮助经常反酸、烧心的人群认识疾病，纠正常见误区，通过轻松的生活场景讲解日常管理知识。"
            rows={4}
            maxLength={12000}
            aria-label="核心信息点"
            disabled={busy}
          />
          <div className="wz-core-input-tools">
            {voiceError ? (
              <span className="wz-field-error" role="alert">
                {voiceError}
              </span>
            ) : (
              <span className="wz-input-hint">{coreInput.trim().length} / 12000</span>
            )}
            {voice.state !== "idle" ? (
              <button
                type="button"
                className={`wz-voice-btn is-${voice.state}`}
                onClick={() => (voice.state === "recording" ? voice.stop() : undefined)}
                disabled={voice.state === "transcribing"}
                aria-label={voice.state === "recording" ? "停止录音并识别" : "正在识别语音"}
                aria-busy={voice.state === "transcribing"}
              >
                {voice.state === "recording" ? (
                  <>
                    <span className="wz-voice-dot" aria-hidden="true" />
                    {Math.floor(voice.seconds / 60)}:{String(voice.seconds % 60).padStart(2, "0")}
                  </>
                ) : (
                  "识别中…"
                )}
              </button>
            ) : (
              <button
                type="button"
                className="wz-voice-btn"
                onClick={() => {
                  setVoiceError("");
                  voice.toggle();
                }}
                disabled={busy}
                aria-label="语音输入核心信息点"
                title="语音输入"
              >
                <Icon name="mic" size={15} />
                语音输入
              </button>
            )}
          </div>
        </div>

        <div className="wz-core-analyze-row">
          <button
            type="button"
            className="wz-btn wz-btn-secondary wz-analyze-btn"
            onClick={onAnalyze}
            disabled={!canAnalyze || analyzeBusy || busy}
            aria-busy={analyzeBusy}
          >
            <Icon name={analyzeBusy ? "refresh" : "spark"} size={15} className={analyzeBusy ? "wb-spin" : undefined} />
            {analyzeLabel}
          </button>
          <span className="wz-input-hint">
            {points.length
              ? `已整理为 ${points.length} 条信息点，点击内容可修改`
              : canAnalyze
                ? "AI会整理成 1～5 条简洁的信息点"
                : "先输入想法或添加参考资料"}
          </span>
        </div>

        {extraction ? (
          <div className="wz-extraction" role="status">
            <p>{extraction.note}</p>
            {extraction.conflicts.length ? (
              <div className="wz-conflicts">
                {extraction.conflicts.map((conflict: PreparationExtractionConflict) => (
                  <div key={conflict.field} className="wz-conflict">
                    <strong>{conflict.label}存在不同内容</strong>
                    <div className="wz-conflict-values">
                      <span>保留原值：{conflict.currentDisplay}</span>
                      <span>AI建议：{conflict.suggestedDisplay}</span>
                    </div>
                    <div className="wz-conflict-actions">
                      <button
                        type="button"
                        className="wz-btn wz-btn-ghost"
                        onClick={() => onResolveConflict(conflict, "keep")}
                      >
                        保留原值
                      </button>
                      <button
                        type="button"
                        className="wz-btn wz-btn-secondary"
                        onClick={() => onResolveConflict(conflict, "adopt")}
                      >
                        采用新值
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {points.length ? (
          <ol className="wz-point-list" aria-label="核心信息点列表">
            {points.map((point, index) => (
              <li key={point.id} className="wz-point-item">
                <span className="wz-point-index">{String(index + 1).padStart(2, "0")}</span>
                <textarea
                  value={point.content}
                  onChange={(event) => updatePoint(point.id, event.target.value)}
                  rows={2}
                  maxLength={CORE_MESSAGE_MAX_CHARS}
                  aria-label={`核心信息点 ${index + 1}`}
                  disabled={busy}
                />
              </li>
            ))}
          </ol>
        ) : (
          <p className="wz-point-empty">
            输入你的想法后点击「AI整理信息点」，噜噜会帮你提炼 1～5 条核心信息。
          </p>
        )}
      </section>

      {referencesSlot}

      {advancedSlot}

      <footer className="wz-actions">
        <span className="wz-actions-hint" title={nextHint}>
          {nextHint}
        </span>
        <button
          type="button"
          className="wz-btn wz-btn-primary wz-next-btn"
          onClick={onNext}
          disabled={nextBusy || busy}
          aria-busy={nextBusy}
        >
          {nextBusy ? "正在整理…" : "下一步"}
          <Icon name="chevron" size={16} />
        </button>
      </footer>
    </div>
  );
}
