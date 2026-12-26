import {
  PRECHECK_CATEGORY_LABELS,
  type PrecheckFinding,
} from "@shared/compliance-precheck";
import { Modal } from "@/pages/Home/Modal";

export interface PrecheckIgnoreDialogProps {
  findings: PrecheckFinding[];
  reason: string;
  onReasonChange: (value: string) => void;
  error?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function PrecheckIgnoreDialog({
  findings,
  reason,
  onReasonChange,
  error = "",
  busy = false,
  onCancel,
  onConfirm,
}: PrecheckIgnoreDialogProps) {
  const ready = reason.trim().length >= 2 && !busy;
  return (
    <Modal
      variant="confirm"
      title="仍有高风险项未处理"
      className="precheck-ignore-dialog"
      onClose={onCancel}
      busy={busy}
    >
      <p className="confirm-body precheck-ignore-lead">
        本次提交仍有 <strong>{findings.length}</strong> 项高风险未处理。继续提交将把这些风险原句与忽略原因一并记录，供审核人参考。
      </p>
      <ul className="precheck-ignore-list" aria-label="未处理的高风险项">
        {findings.map((finding) => (
          <li key={finding.id}>
            <span className="precheck-ignore-tag">
              {PRECHECK_CATEGORY_LABELS[finding.category] || "合规风险"}
            </span>
            <p className="precheck-ignore-original">{finding.original}</p>
            <p className="precheck-ignore-reason">{finding.reason}</p>
          </li>
        ))}
      </ul>
      <label className="precheck-ignore-field">
        忽略原因（必填）
        <textarea
          value={reason}
          onChange={(event) => onReasonChange(event.target.value)}
          rows={3}
          maxLength={1000}
          placeholder="请说明为何仍需提交审核，例如：已由科室主任线下核实，会在字幕中补充免责声明"
          disabled={busy}
        />
      </label>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="confirm-actions precheck-ignore-actions">
        <button type="button" className="confirm-btn" onClick={onCancel} disabled={busy}>
          返回处理
        </button>
        <button
          type="button"
          className="confirm-btn primary"
          onClick={onConfirm}
          disabled={!ready}
          aria-busy={busy}
        >
          {busy ? "提交中…" : "仍要提交并记录原因"}
        </button>
      </div>
    </Modal>
  );
}
