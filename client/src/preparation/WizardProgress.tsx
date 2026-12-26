import type { PreparationWizardStep } from "@shared/preparation";

interface WizardProgressProps {
  step: PreparationWizardStep;
  saveState: "saving" | "saved" | "error";
  saveError?: string;
  onRetrySave?: () => void;
}

const STEP_TOTAL = 3;

export function WizardProgress({
  step,
  saveState,
  saveError,
  onRetrySave,
}: WizardProgressProps) {
  const label =
    saveState === "saving"
      ? "自动保存中…"
      : saveState === "error"
        ? "保存失败，重试"
        : "已保存";
  return (
    <div className="wz-progress-wrap">
      <header className="wz-progress-head">
        <span className="wz-progress-title">创作准备</span>
        <div className="wz-progress-right">
          {saveState === "error" ? (
            <button
              type="button"
              className="wz-save-state is-error"
              onClick={() => onRetrySave?.()}
              title={saveError || "点击重试保存"}
            >
              {label}
            </button>
          ) : (
            <span
              className={`wz-save-state ${saveState === "saving" ? "is-saving" : "is-saved"}`}
              aria-live="polite"
            >
              {label}
            </span>
          )}
          <span
            className="wz-progress-count"
            aria-label={`STEP 00 创作准备第 ${step} 步，共 ${STEP_TOTAL} 步`}
          >
            <span key={step} className="wz-step-current">
              {String(step).padStart(2, "0")}
            </span>
            <span className="wz-step-total"> / {String(STEP_TOTAL).padStart(2, "0")}</span>
          </span>
        </div>
      </header>
      <div
        className="wz-progress-track"
        role="progressbar"
        aria-label="STEP 00 创作准备进度"
        aria-valuemin={1}
        aria-valuemax={STEP_TOTAL}
        aria-valuenow={step}
      >
        <span
          className="wz-progress-fill"
          style={{ transform: `scaleX(${step / STEP_TOTAL})` }}
        />
      </div>
    </div>
  );
}
