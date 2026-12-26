import { useEffect, useRef, useState } from "react";
import { Modal } from "@/pages/Home/Modal";

export type MediaRequestKind = "images" | "videos" | "all";

export interface MediaRequest {
  kind: MediaRequestKind;
  detail?: string;
  clipId?: string | null;
  instruction?: string;
  regenerate?: boolean;
}

interface MediaConfirmCopy {
  title: string;
  description: string;
  confirm: string;
}

const copy: Record<MediaRequestKind, MediaConfirmCopy> = {
  images: {
    title: "生成参考图？",
    description: "确认后将调用 Seedream 5.5 生成图片，并可能产生模型费用。",
    confirm: "确认生成",
  },
  videos: {
    title: "生成有声视频？",
    description: "确认后将结合分镜参考图和视频提示词调用 Seedance 2.0 Fast，并可能产生模型费用。",
    confirm: "确认生成",
  },
  all: {
    title: "开始全流程制作？",
    description: "流程将调用 Seedream 生成参考图，并调用 Seedance 生成有声视频，可能产生模型费用。",
    confirm: "开始制作",
  },
};

export interface MediaConfirmDialogProps {
  request: MediaRequest | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function MediaConfirmDialog({ request, onCancel, onConfirm }: MediaConfirmDialogProps) {
  const lock = useRef<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const content = request ? copy[request.kind] || copy.videos : null;

  useEffect(() => {
    if (request) return;
    lock.current = false;
    setBusy(false);
  }, [request]);

  const handleConfirm = () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    onConfirm();
  };

  if (!content) return null;

  return (
    <Modal
      variant="confirm"
      title={content.title}
      onClose={onCancel}
      busy={busy}
      className="media-confirm-dialog"
    >
      <p className="confirm-body">{content.description}</p>
      {request?.detail ? <p className="confirm-body media-confirm-detail">{request.detail}</p> : null}
      <div className="confirm-actions media-confirm-actions">
        <button type="button" className="confirm-btn" disabled={busy} onClick={onCancel}>
          取消
        </button>
        <button
          type="button"
          className="confirm-btn primary"
          disabled={busy}
          aria-busy={busy}
          autoFocus
          onClick={handleConfirm}
        >
          {busy ? "处理中…" : content.confirm}
        </button>
      </div>
    </Modal>
  );
}
