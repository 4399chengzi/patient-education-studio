import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "@/pages/Home/Modal";
import { Icon } from "@/icons";
import type { Project } from "@/types/workshop";
import {
  DEFAULT_REVIEW_SHEET_SCOPES,
  REVIEW_SHEET_FORMATS,
  REVIEW_SHEET_FORMAT_HINTS,
  REVIEW_SHEET_FORMAT_LABELS,
  REVIEW_SHEET_LEAN_HINT,
  REVIEW_SHEET_LEAN_LABEL,
  REVIEW_SHEET_SCOPE_OPTIONS,
  countSelectedReviewSheetScopes,
  hasReviewSheetSelection,
  reviewSheetFileName,
  type ReviewSheetExportOptions,
  type ReviewSheetFormat,
  type ReviewSheetScopeKey,
  type ReviewSheetScopes,
} from "@shared/review-sheet";
import { exportReviewSheet, triggerBlobDownload } from "./api";
import { buildReviewSheetPreview } from "./preview";
import { ReviewSheetPreview } from "./ReviewSheetPreview";

export interface ReviewSheetExportDialogProps {
  project: Project;
  creatorName: string;
  onClose: () => void;
  notify: (message: string, kind?: "success" | "error") => void;
}

const FORMAT_SHORT: Record<ReviewSheetFormat, string> = {
  pdf: "PDF",
  docx: "Word",
};

const STAGES = ["准备内容", "排版文档", "生成文件", "准备下载"] as const;
const PROGRESS_LIMIT = 90;

const stageIndexOf = (value: number): number => {
  if (value >= 85) return 3;
  if (value >= 55) return 2;
  if (value >= 25) return 1;
  return 0;
};

export function ReviewSheetExportDialog({
  project,
  creatorName,
  onClose,
  notify,
}: ReviewSheetExportDialogProps) {
  const [format, setFormat] = useState<ReviewSheetFormat>("pdf");
  const [scopes, setScopes] = useState<ReviewSheetScopes>(() => ({
    ...DEFAULT_REVIEW_SHEET_SCOPES,
  }));
  const [leanMode, setLeanMode] = useState(true);
  const [exportedAt] = useState(() => new Date().toISOString());
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [exportedFile, setExportedFile] = useState("");

  const exportLock = useRef(false);
  const mounted = useRef(true);
  const progressTimer = useRef<number | null>(null);

  const stopProgressTimer = useCallback((): void => {
    if (progressTimer.current !== null) {
      window.clearInterval(progressTimer.current);
      progressTimer.current = null;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopProgressTimer();
    };
  }, [stopProgressTimer]);

  const options = useMemo<ReviewSheetExportOptions>(
    () => ({ format, scopes: { ...scopes }, leanMode }),
    [format, scopes, leanMode],
  );

  const preview = useMemo(
    () => buildReviewSheetPreview(project, options, creatorName, exportedAt),
    [project, options, creatorName, exportedAt],
  );

  const hasSelection = hasReviewSheetSelection(scopes);
  const selectedCount = countSelectedReviewSheetScopes(scopes);
  const stageIndex = stageIndexOf(progress);

  const startProgressTimer = (): void => {
    stopProgressTimer();
    progressTimer.current = window.setInterval(() => {
      setProgress((current) => {
        if (current >= PROGRESS_LIMIT) return current;
        const step = Math.max(1, Math.ceil((PROGRESS_LIMIT - current) * 0.12));
        return Math.min(PROGRESS_LIMIT, current + step);
      });
    }, 180);
  };

  const handleExport = async (): Promise<void> => {
    if (exportLock.current || exporting) return;
    if (!hasReviewSheetSelection(scopes)) {
      setError("请至少选择一项导出范围");
      return;
    }
    if (!project.id) {
      setError("项目尚未保存，暂时无法导出审稿单");
      return;
    }
    exportLock.current = true;
    setExporting(true);
    setError("");
    setExportedFile("");
    setProgress(6);
    startProgressTimer();
    try {
      const fallbackName = reviewSheetFileName(
        preview.projectName,
        preview.version,
        options.format,
      );
      const result = await exportReviewSheet(project.id, options, fallbackName);
      stopProgressTimer();
      if (!mounted.current) return;
      setProgress(100);
      triggerBlobDownload(result.blob, result.filename);
      setExportedFile(result.filename);
      notify(`已导出医学审稿单：${result.filename}`, "success");
    } catch (exportError) {
      stopProgressTimer();
      if (!mounted.current) return;
      setProgress(0);
      setError(
        exportError instanceof Error && exportError.message
          ? exportError.message
          : "审稿单生成失败，请稍后重试",
      );
    } finally {
      stopProgressTimer();
      exportLock.current = false;
      if (mounted.current) setExporting(false);
    }
  };

  const toggleScope = (key: ReviewSheetScopeKey, checked: boolean): void => {
    setExportedFile("");
    setError("");
    setScopes((current) => ({ ...current, [key]: checked }));
  };

  const selectFormat = (key: ReviewSheetFormat): void => {
    setExportedFile("");
    setError("");
    setFormat(key);
  };

  const toggleLeanMode = (checked: boolean): void => {
    setExportedFile("");
    setError("");
    setLeanMode(checked);
  };

  return (
    <Modal
      wide
      className="review-sheet-dialog"
      title="导出结构化医学审稿单"
      subtitle="配置导出范围与格式，右侧实时预览 A4 版式；可直接打印或发送给医学专家审阅。"
      onClose={onClose}
      busy={exporting}
    >
      <div className="rs-layout">
        <section className="rs-config" aria-label="导出配置">
          <div className="rs-config-body">
            <fieldset className="rs-fieldset" disabled={exporting}>
              <legend className="rs-legend">导出格式</legend>
              <div className="rs-radio-list">
                {REVIEW_SHEET_FORMATS.map((key) => (
                  <label
                    key={key}
                    className={`rs-radio-card ${format === key ? "is-active" : ""}`}
                  >
                    <input
                      type="radio"
                      name="rs-format"
                      value={key}
                      checked={format === key}
                      onChange={() => selectFormat(key)}
                    />
                    <span className="rs-option-text">
                      <strong>{REVIEW_SHEET_FORMAT_LABELS[key]}</strong>
                      <em>{REVIEW_SHEET_FORMAT_HINTS[key]}</em>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="rs-fieldset" disabled={exporting}>
              <legend className="rs-legend">导出范围</legend>
              <div className="rs-check-list">
                {REVIEW_SHEET_SCOPE_OPTIONS.map((item) => (
                  <label
                    key={item.key}
                    className={`rs-check-card ${scopes[item.key] ? "is-active" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={scopes[item.key]}
                      onChange={(event) => toggleScope(item.key, event.target.checked)}
                    />
                    <span className="rs-option-text">
                      <strong>{item.label}</strong>
                      <em>{item.hint}</em>
                    </span>
                  </label>
                ))}
              </div>
              {!hasSelection ? (
                <p className="rs-warning" role="alert">
                  请至少选择一项导出范围
                </p>
              ) : null}
            </fieldset>

            <fieldset className="rs-fieldset" disabled={exporting}>
              <legend className="rs-legend">医审模式</legend>
              <label className={`rs-lean-card ${leanMode ? "is-active" : ""}`}>
                <input
                  type="checkbox"
                  checked={leanMode}
                  onChange={(event) => toggleLeanMode(event.target.checked)}
                />
                <span className="rs-option-text">
                  <strong>{REVIEW_SHEET_LEAN_LABEL}</strong>
                  <em>{REVIEW_SHEET_LEAN_HINT}</em>
                </span>
              </label>
            </fieldset>
          </div>

          <div className="rs-config-foot">
            {exporting ? (
              <div className="rs-progress">
                <div className="rs-progress-head">
                  <span>正在生成审稿单 · {STAGES[stageIndex]}</span>
                  <span>{progress}%</span>
                </div>
                <div
                  className="rs-progress-track"
                  role="progressbar"
                  aria-label="审稿单生成进度"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress}
                >
                  <span className="rs-progress-fill" style={{ width: `${progress}%` }} />
                </div>
                <div className="rs-stages" aria-hidden="true">
                  {STAGES.map((label, index) => (
                    <span
                      key={label}
                      className={`rs-stage ${index === stageIndex ? "is-active" : index < stageIndex ? "is-done" : ""}`}
                    >
                      {label}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
            {error ? (
              <p className="rs-error" role="alert">
                {error}
              </p>
            ) : null}
            {!error && exportedFile ? (
              <div className="rs-success" role="status">
                <Icon name="checkMark" size={16} />
                <span>已导出医学审稿单：{exportedFile}</span>
                <button
                  type="button"
                  className="rs-link-btn"
                  onClick={() => {
                    void handleExport();
                  }}
                  disabled={exporting}
                >
                  再次导出
                </button>
              </div>
            ) : null}
            {!exporting && !error && !exportedFile ? (
              <p className={`rs-hint ${hasSelection ? "" : "is-warn"}`}>
                {hasSelection
                  ? `已选 ${selectedCount} / ${REVIEW_SHEET_SCOPE_OPTIONS.length} 项范围 · ${leanMode ? "医审精简模式" : "完整模式"}`
                  : "请至少选择一项导出范围"}
              </p>
            ) : null}
            <div className="rs-actions">
              <button
                type="button"
                className="rs-btn rs-btn-primary"
                onClick={() => {
                  void handleExport();
                }}
                disabled={exporting || !hasSelection}
                aria-busy={exporting}
              >
                {exporting ? "正在生成…" : `导出 ${FORMAT_SHORT[format]} 审稿单`}
              </button>
              <button
                type="button"
                className="rs-btn"
                onClick={onClose}
                disabled={exporting}
              >
                取消
              </button>
            </div>
          </div>
        </section>

        <div className="rs-preview-pane" role="region" aria-label="审稿单版式预览">
          <ReviewSheetPreview preview={preview} options={options} />
        </div>
      </div>
    </Modal>
  );
}

export default ReviewSheetExportDialog;
