import { Modal } from "./Modal";

export interface ApprovedGuardRequest {
  /** 本次被拦截的操作名称，如「重新出片」 */
  label: string;
  run: () => void;
}

export interface ApprovedGuardProps {
  request: ApprovedGuardRequest | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * 已获批作品的修改保护：修改会创建新草稿版本，旧获批成片与审核记录保留。
 * 只有服务端确实保留旧版本（invalidate 归档 + 不覆盖成片文件）时才使用这些文案。
 */
export function ApprovedGuard({ request, onCancel, onConfirm }: ApprovedGuardProps) {
  if (!request) return null;
  return (
    <Modal
      variant="confirm"
      title="当前作品已通过医学审核"
      onClose={onCancel}
      className="approved-guard-dialog"
    >
      <p className="confirm-body">
        继续修改将创建新的草稿版本，已获批成片将保留。新版本完成后需要重新提交医学审核。
      </p>
      <p className="confirm-body approved-guard-target">本次操作：{request.label}</p>
      <div className="confirm-actions">
        <button type="button" className="confirm-btn" onClick={onCancel} autoFocus>
          取消
        </button>
        <button type="button" className="confirm-btn primary" onClick={onConfirm}>
          创建新版本并继续
        </button>
      </div>
    </Modal>
  );
}
