import {
  MATERIAL_PRECHECK_JOB_STAGES,
  MATERIAL_PRECHECK_STAGE_LABELS,
  type MaterialPrecheckJob,
  type MaterialPrecheckStage,
} from "@shared/material-compliance";
import { Icon } from "@/icons";

interface PrecheckProgressProps {
  job: MaterialPrecheckJob;
  onRetry?: () => void;
  retryDisabled?: boolean;
}

export function PrecheckProgress({ job, onRetry, retryDisabled = false }: PrecheckProgressProps) {
  if (job.status === "completed") return null;
  const failed = job.status === "failed";
  const currentIndex = MATERIAL_PRECHECK_JOB_STAGES.indexOf(job.stage);
  return (
    <section
      className={`mc-progress${failed ? " is-failed" : ""}`}
      aria-label="资料合规预审进度"
      aria-live="polite"
    >
      <header className="mc-progress-head">
        <span className="mc-progress-title">
          <Icon
            name={failed ? "alert" : "refresh"}
            size={16}
            className={failed ? undefined : "wb-spin"}
          />
          {failed ? "资料合规预审失败" : "资料合规预审进行中"}
        </span>
        {!failed ? (
          <span className="mc-progress-current">{MATERIAL_PRECHECK_STAGE_LABELS[job.stage]}</span>
        ) : null}
      </header>
      <ol className="mc-progress-stages">
        {MATERIAL_PRECHECK_JOB_STAGES.map((stage: MaterialPrecheckStage, index: number) => {
          const done = failed ? index < currentIndex : index < currentIndex;
          const current = index === currentIndex;
          return (
            <li
              key={stage}
              className={`mc-progress-stage${done ? " is-done" : ""}${current ? " is-current" : ""}${failed && current ? " is-error" : ""}`}
              aria-current={current ? "step" : undefined}
            >
              <span className="mc-progress-mark" aria-hidden="true">
                <Icon
                  name={done ? "checkMark" : current ? (failed ? "alert" : "refresh") : "clock"}
                  size={13}
                  className={current && !failed ? "wb-spin" : undefined}
                />
              </span>
              <span>{MATERIAL_PRECHECK_STAGE_LABELS[stage]}</span>
            </li>
          );
        })}
      </ol>
      {failed ? (
        <div className="mc-progress-failure" role="alert">
          <p>
            {job.error || "资料合规预审未能完成，不能判定为通过，请重试。"}
            {job.attempt > 1 ? `（第 ${job.attempt} 次尝试）` : ""}
          </p>
          {onRetry ? (
            <button
              type="button"
              className="mc-btn"
              onClick={onRetry}
              disabled={retryDisabled}
            >
              重试资料预审
            </button>
          ) : null}
        </div>
      ) : (
        <p className="mc-progress-note">系统按真实审核阶段执行，完成后自动展示预审报告。</p>
      )}
    </section>
  );
}
