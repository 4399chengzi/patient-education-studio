import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/icons";
import { useVoiceInput } from "@/lib/voice-input";

interface WorkbenchComposerProps {
  value: string;
  onChange: (value: string) => void;
  files: File[];
  onAddFiles: (files: File[]) => void;
  onRemoveFile: (index: number) => void;
  onSubmit: () => void;
  busy: boolean;
  busyLabel?: string;
  resetKey?: string | number;
}

const ACCEPT =
  ".zip,.pdf,.doc,.docx,.md,.txt,.csv,.json,.png,.jpg,.jpeg,.webp,.mp4,.mov,.mp3,.wav,.m4a,.aac";

const fileSize = (bytes: number): string =>
  bytes > 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.ceil(bytes / 1024))} KB`;

export function WorkbenchComposer({
  value,
  onChange,
  files,
  onAddFiles,
  onRemoveFile,
  onSubmit,
  busy,
  busyLabel = "处理中…",
  resetKey,
}: WorkbenchComposerProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [voiceError, setVoiceError] = useState("");
  const voice = useVoiceInput({
    onText: (text: string) => {
      setVoiceError("");
      onChange(value ? `${value} ${text}` : text);
    },
    onError: (message: string) => setVoiceError(message),
  });

  const cancelVoiceRef = useRef(voice.cancel);
  cancelVoiceRef.current = voice.cancel;

  useEffect(() => {
    setVoiceError("");
    cancelVoiceRef.current();
  }, [resetKey]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(120, Math.max(24, input.scrollHeight))}px`;
  }, [value]);

  const hasText = Boolean(value.trim());
  const showSend = hasText && voice.state === "idle";

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (busy || !hasText) return;
    onSubmit();
  };

  return (
    <form className="wb-composer" onSubmit={submit}>
      <label htmlFor="wb-composer-input" className="sr-only">
        补充创作需求
      </label>
      {files.length > 0 ? (
        <div className="wb-composer-files" aria-label="待上传的资料">
          {files.map((file, index) => (
            <span key={`${file.name}-${file.size}-${file.lastModified}-${index}`} className="wb-composer-file">
              <Icon name="file" size={14} />
              <span className="wb-composer-file-copy">
                <b>{file.name}</b>
                <small>{fileSize(file.size)}</small>
              </span>
              <button
                type="button"
                className="wb-composer-file-remove"
                onClick={() => onRemoveFile(index)}
                aria-label={`移除 ${file.name}`}
                disabled={busy}
              >
                <Icon name="close" size={12} />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <input
        ref={fileRef}
        type="file"
        hidden
        multiple
        accept={ACCEPT}
        onChange={(event) => {
          const next = Array.from(event.target.files || []);
          event.target.value = "";
          if (next.length) onAddFiles(next.slice(0, 20));
        }}
      />
      <div className="wb-composer-field">
        <button
          type="button"
          className="wb-composer-icon wb-composer-upload"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          aria-label="上传本地资料"
          title="上传本地资料"
        >
          <Icon name="plus" size={18} />
        </button>
        <textarea
          ref={inputRef}
          id="wb-composer-input"
          className="wb-composer-input"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          rows={1}
          maxLength={12000}
          placeholder="补充创作需求，或直接上传资料…"
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              event.keyCode !== 229
            ) {
              event.preventDefault();
              if (!busy && hasText) onSubmit();
            }
          }}
        />
        {voice.state !== "idle" ? (
          <button
            type="button"
            className={`wb-composer-mic is-${voice.state}`}
            onClick={() => (voice.state === "recording" ? voice.stop() : undefined)}
            disabled={voice.state === "transcribing"}
            aria-label={voice.state === "recording" ? "停止录音并识别" : "正在识别语音"}
            aria-busy={voice.state === "transcribing"}
            title={voice.state === "recording" ? "点击停止录音" : "正在识别语音"}
          >
            {voice.state === "recording" ? (
              <>
                <span className="wb-voice-dot" aria-hidden="true" />
                <span>{Math.floor(voice.seconds / 60)}:{String(voice.seconds % 60).padStart(2, "0")}</span>
              </>
            ) : (
              <span className="wb-voice-transcribing">识别中…</span>
            )}
          </button>
        ) : (
          <>
            <button
              type="button"
              className={`wb-composer-icon wb-composer-mic ${showSend ? "is-shifted" : ""}`}
              onClick={() => {
                setVoiceError("");
                voice.toggle();
              }}
              disabled={busy}
              aria-label="语音输入一条消息"
              title="语音输入一条消息"
              tabIndex={showSend ? -1 : 0}
            >
              <Icon name="mic" size={18} />
            </button>
            <button
              type="submit"
              className={`wb-composer-icon wb-composer-send ${showSend ? "is-visible" : ""}`}
              disabled={busy || !hasText}
              aria-label={busy ? busyLabel : "保存需求并解析"}
              title={busy ? busyLabel : "保存需求并让 AI 解析"}
              tabIndex={showSend ? 0 : -1}
            >
              {busy ? (
                <span className="wb-composer-busy" aria-hidden="true" />
              ) : (
                <Icon name="arrowUp" size={18} />
              )}
            </button>
          </>
        )}
      </div>
      {voiceError ? (
        <p className="wb-composer-error" role="alert">
          {voiceError}
        </p>
      ) : null}
    </form>
  );
}
