import { useState } from "react";
import {
  CORE_MESSAGE_MAX_CHARS,
  CORE_MESSAGE_PRIORITIES,
  CORE_MESSAGE_PRIORITY_LABELS,
  CORE_MESSAGE_SUGGESTED_MAX,
  REFERENCE_KIND_LABELS,
  type PreparationMergeSuggestion,
  type PreparationMessageOptimization,
  type PreparationReference,
} from "@shared/preparation";
import { Icon } from "@/icons";
import {
  newMessagePoint,
  pointIssue,
  type CoreMessagePointDraft,
} from "./core-model";

interface CoreMessagePointsEditorProps {
  points: CoreMessagePointDraft[];
  references: PreparationReference[];
  disabled: boolean;
  busyKey: string;
  onChange: (points: CoreMessagePointDraft[]) => void;
  onOptimize: (point: CoreMessagePointDraft) => Promise<PreparationMessageOptimization | null>;
  onCheckDuplicates: (points: CoreMessagePointDraft[]) => Promise<PreparationMergeSuggestion[]>;
}

interface OptimizationProposal {
  pointId: string;
  result: PreparationMessageOptimization;
}

export function CoreMessagePointsEditor({
  points,
  references,
  disabled,
  busyKey,
  onChange,
  onOptimize,
  onCheckDuplicates,
}: CoreMessagePointsEditorProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [refsOpenId, setRefsOpenId] = useState<string | null>(null);
  const [optimizingId, setOptimizingId] = useState<string | null>(null);
  const [proposal, setProposal] = useState<OptimizationProposal | null>(null);
  const [merges, setMerges] = useState<PreparationMergeSuggestion[]>([]);
  const [mergeChecked, setMergeChecked] = useState(false);
  const [mergeBusy, setMergeBusy] = useState(false);

  const busy = disabled || Boolean(busyKey);
  const validPoints = points.filter(
    (point: CoreMessagePointDraft) =>
      point.content.trim().length > 0 && !pointIssue(point),
  );

  const updatePoint = (
    id: string,
    patch: Partial<CoreMessagePointDraft>,
  ): void => {
    onChange(
      points.map((point: CoreMessagePointDraft) =>
        point.id === id ? { ...point, ...patch } : point,
      ),
    );
  };

  const removePoint = (id: string): void => {
    if (points.length <= 1) return;
    const next = points.filter((point: CoreMessagePointDraft) => point.id !== id);
    onChange(next);
    if (proposal?.pointId === id) setProposal(null);
    if (refsOpenId === id) setRefsOpenId(null);
  };

  const movePoint = (from: number, to: number): void => {
    if (from === to || to < 0 || to >= points.length) return;
    const next = [...points];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  };

  const toggleRef = (pointId: string, referenceId: string): void => {
    const point = points.find((item: CoreMessagePointDraft) => item.id === pointId);
    if (!point) return;
    const has = point.referenceIds.includes(referenceId);
    updatePoint(pointId, {
      referenceIds: has
        ? point.referenceIds.filter((id: string) => id !== referenceId)
        : [...point.referenceIds, referenceId],
    });
  };

  const runOptimize = async (point: CoreMessagePointDraft): Promise<void> => {
    if (busy || optimizingId) return;
    if (!point.content.trim() || pointIssue(point)) return;
    setOptimizingId(point.id);
    setProposal(null);
    try {
      const result = await onOptimize(point);
      if (result) setProposal({ pointId: point.id, result });
    } finally {
      setOptimizingId(null);
    }
  };

  const runMergeCheck = async (): Promise<void> => {
    if (busy || mergeBusy) return;
    if (validPoints.length < 2) return;
    setMergeBusy(true);
    setMergeChecked(false);
    try {
      const result = await onCheckDuplicates(validPoints);
      setMerges(result);
      setMergeChecked(true);
    } finally {
      setMergeBusy(false);
    }
  };

  const applyMerge = (suggestion: PreparationMergeSuggestion): void => {
    const targets = suggestion.ids
      .map((id: string) => points.find((point: CoreMessagePointDraft) => point.id === id))
      .filter((point: CoreMessagePointDraft | undefined): point is CoreMessagePointDraft => Boolean(point));
    if (targets.length < 2) return;
    const keepId = targets[0].id;
    const removeIds = new Set(targets.slice(1).map((point: CoreMessagePointDraft) => point.id));
    const mergedRefs = [
      ...new Set(
        targets.flatMap((point: CoreMessagePointDraft) => point.referenceIds),
      ),
    ];
    const next = points
      .filter((point: CoreMessagePointDraft) => !removeIds.has(point.id))
      .map((point: CoreMessagePointDraft) =>
        point.id === keepId
          ? {
              ...point,
              content: suggestion.mergedText.slice(0, CORE_MESSAGE_MAX_CHARS),
              referenceIds: mergedRefs,
            }
          : point,
      );
    onChange(next);
    setMerges((current) =>
      current.filter((item: PreparationMergeSuggestion) => item !== suggestion),
    );
    if (proposal?.pointId && removeIds.has(proposal.pointId)) setProposal(null);
  };

  return (
    <section className="wb-core-section wb-points-section" aria-labelledby="wb-points-title">
      <div className="wb-core-section-head">
        <div>
          <h3 id="wb-points-title">核心传播信息点 *</h3>
          <p>
            最少填写 1 条有效信息，建议最多 {CORE_MESSAGE_SUGGESTED_MAX} 条；每条聚焦一个明确结论，可拖拽排序、设置传播优先级并关联参考资料。
          </p>
        </div>
        <button
          type="button"
          className="wb-btn wb-btn-ghost wb-point-merge-check"
          onClick={() => {
            void runMergeCheck();
          }}
          disabled={busy || mergeBusy || validPoints.length < 2}
          aria-busy={mergeBusy}
          title={validPoints.length < 2 ? "至少填写两条有效信息点后可检查重复" : undefined}
        >
          <Icon name="spark" size={14} />
          {mergeBusy ? "检查中…" : "AI 检查重复"}
        </button>
      </div>

      <ol className="wb-point-list">
        {points.map((point: CoreMessagePointDraft, index: number) => {
          const error = pointIssue(point);
          const activeRefs = point.referenceIds.length;
          const refsOpen = refsOpenId === point.id;
          const optimizing = optimizingId === point.id;
          const currentProposal = proposal?.pointId === point.id ? proposal.result : null;
          return (
            <li
              key={point.id}
              className={`wb-point-card ${dragOverIndex === index && dragIndex !== null && dragIndex !== index ? "is-drop-target" : ""} ${dragIndex === index ? "is-dragging" : ""}`}
              draggable={!busy}
              onDragStart={(event) => {
                if (busy) return;
                setDragIndex(index);
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", String(index));
              }}
              onDragOver={(event) => {
                if (dragIndex === null || busy) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                if (dragOverIndex !== index) setDragOverIndex(index);
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragIndex === null || busy) return;
                movePoint(dragIndex, index);
                setDragIndex(null);
                setDragOverIndex(null);
              }}
              onDragEnd={() => {
                setDragIndex(null);
                setDragOverIndex(null);
              }}
              data-point-id={point.id}
            >
              <div className="wb-point-head">
                <span className="wb-point-drag" title="拖拽调整顺序" aria-hidden="true">
                  <Icon name="grip" size={16} />
                </span>
                <span className="wb-point-index" aria-hidden="true">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div
                  className="wb-priority-group"
                  role="radiogroup"
                  aria-label={`信息点 ${index + 1} 传播优先级`}
                >
                  {CORE_MESSAGE_PRIORITIES.map((priority) => {
                    const active = point.priority === priority;
                    return (
                      <button
                        key={priority}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`wb-priority-pill ${active ? "is-selected" : ""}`}
                        onClick={() => updatePoint(point.id, { priority })}
                        disabled={busy}
                      >
                        {active ? <Icon name="checkMark" size={11} /> : null}
                        {CORE_MESSAGE_PRIORITY_LABELS[priority]}
                      </button>
                    );
                  })}
                </div>
                <div className="wb-point-move">
                  <button
                    type="button"
                    className="wb-icon-btn"
                    onClick={() => movePoint(index, index - 1)}
                    disabled={busy || index === 0}
                    aria-label={`上移信息点 ${index + 1}`}
                  >
                    <Icon name="arrowUp" size={14} />
                  </button>
                  <button
                    type="button"
                    className="wb-icon-btn"
                    onClick={() => movePoint(index, index + 1)}
                    disabled={busy || index === points.length - 1}
                    aria-label={`下移信息点 ${index + 1}`}
                  >
                    <Icon name="arrowDown" size={14} />
                  </button>
                  <button
                    type="button"
                    className="wb-row-remove"
                    onClick={() => removePoint(point.id)}
                    disabled={busy || points.length <= 1}
                    aria-label={`删除信息点 ${index + 1}`}
                    title={points.length <= 1 ? "至少保留一条信息点输入区域" : "删除这条信息点"}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </div>

              <label className="wb-field wb-point-content-field">
                <span className="wb-sr-label">核心传播信息点 {index + 1}</span>
                <textarea
                  value={point.content}
                  onChange={(event) =>
                    updatePoint(point.id, {
                      content: event.target.value.slice(0, CORE_MESSAGE_MAX_CHARS),
                    })
                  }
                  rows={2}
                  placeholder="例如：规范用药可以降低急性发作风险，出现持续症状应及时就医"
                  maxLength={CORE_MESSAGE_MAX_CHARS}
                  disabled={busy}
                  aria-label={`核心传播信息点 ${index + 1}`}
                  aria-invalid={Boolean(error)}
                />
              </label>
              <div className="wb-point-foot">
                <span className={`wb-point-count ${point.content.length > 270 ? "is-near-limit" : ""}`}>
                  {point.content.length}/{CORE_MESSAGE_MAX_CHARS}
                </span>
                <div className="wb-point-actions">
                  <button
                    type="button"
                    className="wb-link-btn"
                    onClick={() => setRefsOpenId(refsOpen ? null : point.id)}
                    aria-expanded={refsOpen}
                    aria-controls={`wb-point-refs-${point.id}`}
                    disabled={busy}
                  >
                    <Icon name="link" size={12} />
                    关联参考资料{activeRefs ? ` (${activeRefs})` : ""}
                  </button>
                  <button
                    type="button"
                    className="wb-link-btn"
                    onClick={() => {
                      void runOptimize(point);
                    }}
                    disabled={busy || optimizing || !point.content.trim() || Boolean(error)}
                    aria-busy={optimizing}
                  >
                    <Icon name="spark" size={12} />
                    {optimizing ? "优化中…" : "AI优化表达"}
                  </button>
                </div>
              </div>
              {error ? (
                <p className="wb-field-error" role="alert">
                  {error}
                </p>
              ) : null}

              {refsOpen ? (
                <div className="wb-point-refs" id={`wb-point-refs-${point.id}`}>
                  {references.length ? (
                    <div className="wb-point-ref-list">
                      {references.map((reference: PreparationReference) => {
                        const checked = point.referenceIds.includes(reference.id);
                        return (
                          <label key={reference.id} className="wb-point-ref-item">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleRef(point.id, reference.id)}
                              disabled={busy}
                              aria-label={`为信息点 ${index + 1} 关联参考资料：${reference.title}`}
                            />
                            <span>
                              <strong>{reference.title}</strong>
                              <em>{REFERENCE_KIND_LABELS[reference.kind]}</em>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="wb-point-refs-empty">
                      尚未添加参考资料，可在「03 参考资料」中添加后再为信息点关联依据。
                    </p>
                  )}
                </div>
              ) : null}

              {currentProposal ? (
                <div className="wb-proposal-card" role="status">
                  <div className="wb-proposal-head">
                    <strong>
                      <Icon name="spark" size={13} />
                      AI 优化建议
                      <span className="wb-ai-engine">
                        {currentProposal.engine === "llm" ? "文案模型" : "规则处理"}
                      </span>
                    </strong>
                    <span>未自动覆盖原文，请选择是否采用</span>
                  </div>
                  <p className="wb-proposal-text">{currentProposal.text}</p>
                  {currentProposal.note ? (
                    <p className="wb-proposal-note">{currentProposal.note}</p>
                  ) : null}
                  <div className="wb-proposal-actions">
                    <button
                      type="button"
                      className="wb-btn wb-btn-ghost"
                      onClick={() => setProposal(null)}
                      disabled={busy}
                    >
                      保留原文
                    </button>
                    <button
                      type="button"
                      className="wb-btn wb-btn-secondary"
                      onClick={() => {
                        updatePoint(point.id, {
                          content: currentProposal.text.slice(0, CORE_MESSAGE_MAX_CHARS),
                        });
                        setProposal(null);
                      }}
                      disabled={busy}
                    >
                      采用优化
                    </button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>

      <div className="wb-point-add-row">
        <button
          type="button"
          className="wb-btn wb-btn-ghost wb-point-add-btn"
          onClick={() => onChange([...points, newMessagePoint()])}
          disabled={busy || points.length >= 10}
        >
          <Icon name="plus" size={14} />
          添加核心信息点
        </button>
        {points.length > CORE_MESSAGE_SUGGESTED_MAX ? (
          <span className="wb-field-hint is-warn">
            当前已超过建议的 {CORE_MESSAGE_SUGGESTED_MAX} 条，建议合并聚焦或删除非必要信息点。
          </span>
        ) : (
          <span className="wb-field-hint">
            建议最多填写 {CORE_MESSAGE_SUGGESTED_MAX} 条，当前 {points.length} 条输入区域。
          </span>
        )}
      </div>

      {mergeChecked ? (
        <div className="wb-merge-panel" role="region" aria-label="重复信息点合并建议">
          {merges.length ? (
            <>
              <div className="wb-merge-head">
                <strong>
                  <Icon name="spark" size={13} />
                  AI 建议合并以下高度重复的信息点
                </strong>
                <span>仅提供建议，不会自动删除任何内容</span>
              </div>
              {merges.map((suggestion: PreparationMergeSuggestion, index: number) => {
                const labels = suggestion.ids
                  .map((id: string) => {
                    const pointIndex = points.findIndex(
                      (point: CoreMessagePointDraft) => point.id === id,
                    );
                    return pointIndex >= 0 ? `信息点 ${pointIndex + 1}` : "";
                  })
                  .filter(Boolean);
                return (
                  <div key={`${suggestion.ids.join("-")}-${index}`} className="wb-merge-card">
                    <div className="wb-merge-targets">
                      <span className="wb-tag">{labels.join(" + ")}</span>
                      <span>{suggestion.reason}</span>
                    </div>
                    <p className="wb-proposal-text">{suggestion.mergedText}</p>
                    <div className="wb-proposal-actions">
                      <button
                        type="button"
                        className="wb-btn wb-btn-ghost"
                        onClick={() =>
                          setMerges((current) =>
                            current.filter(
                              (item: PreparationMergeSuggestion) => item !== suggestion,
                            ),
                          )
                        }
                        disabled={busy}
                      >
                        保留各自
                      </button>
                      <button
                        type="button"
                        className="wb-btn wb-btn-secondary"
                        onClick={() => applyMerge(suggestion)}
                        disabled={busy}
                      >
                        采用合并
                      </button>
                    </div>
                  </div>
                );
              })}
            </>
          ) : (
            <p className="wb-merge-empty">未发现高度重复的信息点，当前内容保持各自独立。</p>
          )}
        </div>
      ) : null}
    </section>
  );
}
