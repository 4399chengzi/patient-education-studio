import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Icon } from "@/icons";
import { MoreActionsMenu } from "@client/src/components/workbench/MoreActionsMenu";
import type { MoreActionItem } from "@client/src/components/workbench/MoreActionsMenu";
import type { DialogueLine, StoryboardPlan, StoryboardShot } from "@/types/workshop";
import { copyTextToClipboard } from "./clipboard";

export type StoryboardPromptField = "imagePrompt" | "videoPrompt";

export interface StoryboardDirectorBoardProps {
  plan: StoryboardPlan;
  expandedPromptIndexes: Set<number>;
  onTogglePrompt: (index: number) => void;
  onMicroEdit: (index: number, field: StoryboardPromptField) => void;
  onOpenGuide: () => void;
  onGenerateImages: () => void;
  generatingImages: boolean;
}

function shotDialogueText(value: string | DialogueLine[] | undefined): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  return value
    .map((line) => [line.speaker, line.line].filter(Boolean).join("："))
    .filter(Boolean)
    .join("\n");
}

function evidencePreview(value: string | undefined): string {
  if (!value) return "";
  return value.split("\n").map((line) => line.trim()).find(Boolean) || "";
}

function renderPromptPanel(
  index: number,
  field: StoryboardPromptField,
  label: string,
  icon: "image" | "film",
  text: string,
  copiedKey: string,
  onCopy: (key: string, content: string) => void,
  onMicroEdit: (index: number, field: StoryboardPromptField) => void,
): ReactNode {
  const copyKey = `${index}:${field}`;
  const copied = copiedKey === copyKey;
  return (
    <section className="storyboard-prompt-panel" aria-label={label}>
      <header>
        <div className="storyboard-prompt-title">
          <Icon name={icon} size={14} />
          <span>{label}</span>
        </div>
        <div className="storyboard-prompt-actions">
          <button
            type="button"
            className="storyboard-prompt-action"
            onClick={() => onCopy(copyKey, text)}
            disabled={!text}
            aria-label={`复制${label}：镜头 ${String(index + 1).padStart(2, "0")}`}
          >
            <Icon name={copied ? "checkMark" : "copy"} size={13} />
            {copied ? "已复制" : "复制"}
          </button>
          <button
            type="button"
            className="storyboard-prompt-action"
            onClick={() => onMicroEdit(index, field)}
            aria-label={`局部微调${label}：镜头 ${String(index + 1).padStart(2, "0")}`}
          >
            <Icon name="edit" size={13} />
            局部微调
          </button>
        </div>
      </header>
      <p>{text || "暂未填写，可点击「局部微调」补充。"}</p>
    </section>
  );
}

export function StoryboardDirectorBoard({
  plan,
  expandedPromptIndexes,
  onTogglePrompt,
  onMicroEdit,
  onOpenGuide,
  onGenerateImages,
  generatingImages,
}: StoryboardDirectorBoardProps) {
  const [copiedKey, setCopiedKey] = useState("");
  const copyTimerRef = useRef<number | null>(null);
  const [detailOpen, setDetailOpen] = useState<Set<number>>(() => new Set<number>());
  const shots = plan.shots || [];
  const shotDuration = plan.shotDuration || 10;
  const readyShots = shots.filter((shot: StoryboardShot) =>
    Boolean(shot.title && shot.visual && shot.imagePrompt && shot.videoPrompt),
  ).length;

  useEffect(() => () => {
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
  }, []);

  const handleCopy = async (key: string, content: string): Promise<void> => {
    if (!content) return;
    const copied = await copyTextToClipboard(content);
    if (!copied) return;
    setCopiedKey(key);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedKey(""), 1800);
  };

  const toggleDetails = (index: number): void => {
    const isOpen = detailOpen.has(index) || expandedPromptIndexes.has(index);
    if (isOpen) {
      setDetailOpen((prev: Set<number>) => {
        const next = new Set(prev);
        next.delete(index);
        return next;
      });
      if (expandedPromptIndexes.has(index)) onTogglePrompt(index);
      return;
    }
    setDetailOpen((prev: Set<number>) => {
      const next = new Set(prev);
      next.add(index);
      return next;
    });
  };

  return (
    <>
      <button type="button" className="storyboard-guide-entry" onClick={onOpenGuide}>
        <span className="storyboard-guide-entry-icon" aria-hidden="true">
          <Icon name="image" size={15} />
        </span>
        <span className="storyboard-guide-entry-text">查看全片视觉总则与人物连续性设定</span>
        <span className="storyboard-guide-entry-arrow" aria-hidden="true">↗</span>
      </button>

      <div className="storyboard-shots">
        {shots.map((shot, index) => {
          const expanded = expandedPromptIndexes.has(index);
          const detailsOpen = expanded || detailOpen.has(index);
          const dialogue = shotDialogueText(shot.dialogue);
          const preview = evidencePreview(shot.evidence);
          const shotNo = String(index + 1).padStart(2, "0");
          const shotTitle = shot.title || `镜头 ${shotNo}`;
          const cardActions: MoreActionItem[] = [
            {
              key: "edit",
              label: "编辑",
              icon: <Icon name="edit" size={13} />,
              title: `编辑镜头 ${shotNo} ${shotTitle}`,
              onSelect: () => onMicroEdit(index, "imagePrompt"),
            },
          ];
          return (
            <article
              key={shot.id || `${shot.title || "shot"}-${index}`}
              className={`storyboard-shot-card ${detailsOpen ? "is-details-open" : ""} ${expanded ? "is-prompts-open" : ""}`}
              data-annotation-shot={`storyboard:${index}`}
              data-actions-host
            >
              <header className="storyboard-shot-head">
                <span className="storyboard-shot-no">{shotNo}</span>
                <h3>{shotTitle}</h3>
                <span className="storyboard-shot-duration">{shotDuration}s</span>
                <MoreActionsMenu
                  items={cardActions}
                  label={`镜头 ${shotNo} ${shotTitle} 更多操作`}
                  className="storyboard-shot-actions"
                />
                <button
                  type="button"
                  className={`storyboard-details-toggle ${detailsOpen ? "is-open" : ""}`}
                  onClick={() => toggleDetails(index)}
                  aria-expanded={detailsOpen}
                  aria-controls={`storyboard-shot-details-${index}`}
                  aria-label={`${detailsOpen ? "收起" : "展开"}镜头 ${shotNo} 的更多细节与高级选项`}
                >
                  <span>{detailsOpen ? "收起细节" : "更多细节"}</span>
                  <Icon name="chevron" size={14} />
                </button>
              </header>

              <div className="storyboard-shot-body">
                <div className="storyboard-shot-summary">
                  <span className="storyboard-shot-label">画面要点</span>
                  <p className="storyboard-shot-visual">{shot.visual || "暂未填写画面描述。"}</p>
                </div>

                {dialogue ? (
                  <div className="storyboard-dialogue-bar">
                    <span className="storyboard-dialogue-label">
                      <Icon name="chat" size={14} />
                      对白 / 旁白
                    </span>
                    <p style={{ whiteSpace: "pre-line" }}>{dialogue}</p>
                  </div>
                ) : null}
              </div>

              {detailsOpen ? (
                <div className="storyboard-shot-details" id={`storyboard-shot-details-${index}`}>
                  {shot.scenePurpose ? <p className="storyboard-shot-purpose">{shot.scenePurpose}</p> : null}
                  <div className="storyboard-shot-meta">
                    <div
                      className="storyboard-shot-transitions"
                      title={`入场转场：${shot.transitionIn || "—"}\n出场转场：${shot.transitionOut || "—"}`}
                    >
                      <span className="storyboard-transition-item">
                        <em>入场</em>
                        <span>{shot.transitionIn || "—"}</span>
                      </span>
                      <span className="storyboard-transition-arrow" aria-hidden="true">→</span>
                      <span className="storyboard-transition-item">
                        <em>出场</em>
                        <span>{shot.transitionOut || "—"}</span>
                      </span>
                    </div>
                    {shot.evidence ? (
                      <div className="storyboard-evidence-pill" title={shot.evidence}>
                        <Icon name="check" size={14} />
                        <span className="storyboard-evidence-label">医学依据与边界</span>
                        {preview ? <span className="storyboard-evidence-preview">{preview}</span> : null}
                      </div>
                    ) : null}
                  </div>
                  <div className="storyboard-shot-advanced">
                    <button
                      type="button"
                      className={`storyboard-prompt-toggle ${expanded ? "is-open" : ""}`}
                      onClick={() => onTogglePrompt(index)}
                      aria-expanded={expanded}
                      aria-controls={`storyboard-shot-prompts-${index}`}
                    >
                      <span>{expanded ? "收起 AI 提示词" : "查看/编辑 AI 提示词"}</span>
                      <Icon name="chevron" size={14} />
                    </button>
                  </div>
                  {expanded ? (
                    <div className="storyboard-prompt-area" id={`storyboard-shot-prompts-${index}`}>
                      <div className="storyboard-prompt-grid">
                        {renderPromptPanel(
                          index,
                          "imagePrompt",
                          "参考图片提示词",
                          "image",
                          shot.imagePrompt || "",
                          copiedKey,
                          (key, content) => { void handleCopy(key, content); },
                          onMicroEdit,
                        )}
                        {renderPromptPanel(
                          index,
                          "videoPrompt",
                          "视频分镜提示词",
                          "film",
                          shot.videoPrompt || "",
                          copiedKey,
                          (key, content) => { void handleCopy(key, content); },
                          onMicroEdit,
                        )}
                      </div>
                      {shot.evidence ? (
                        <div className="storyboard-expanded-evidence">
                          <span>医学依据与边界</span>
                          <p>{shot.evidence}</p>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </article>
          );
        })}
      </div>

      <footer className="storyboard-footer-cta">
        <span className="storyboard-ready-status" aria-live="polite">
          已就绪 {readyShots}/{shots.length} 个镜头
        </span>
        <button
          type="button"
          className="storyboard-cta-btn"
          onClick={onGenerateImages}
          disabled={generatingImages}
          aria-busy={generatingImages}
        >
          确认分镜，生成参考图
          <span aria-hidden="true">→</span>
        </button>
      </footer>
    </>
  );
}

export default StoryboardDirectorBoard;
