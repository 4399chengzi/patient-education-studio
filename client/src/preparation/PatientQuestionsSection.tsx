import { useState } from "react";
import {
  QUESTION_SOURCE_LABELS,
  type PreparationQuestion,
  type PreparationState,
} from "@shared/preparation";
import type { PreparationMeta } from "./api";

interface PatientQuestionsSectionProps {
  prep: PreparationState;
  meta: PreparationMeta | null;
  busy: boolean;
  locked: boolean;
  onChange: (next: PreparationQuestion[]) => void;
  onFetchGeo: () => void;
  geoMessage?: string;
}

export function PatientQuestionsSection({
  prep,
  meta,
  busy,
  locked,
  onChange,
  onFetchGeo,
  geoMessage,
}: PatientQuestionsSectionProps) {
  const [manualText, setManualText] = useState("");
  const geo = prep.geo;
  const connected = Boolean(meta?.geo.connected ?? geo.connected);
  const selectedCount = prep.questions.filter((item: PreparationQuestion) => item.selected).length;

  const toggle = (id: string, selected: boolean): void => {
    onChange(
      prep.questions.map((item: PreparationQuestion) =>
        item.id === id ? { ...item, selected } : item,
      ),
    );
  };

  const addManual = (): void => {
    const text = manualText.trim().slice(0, 300);
    if (!text) return;
    if (prep.questions.some((item: PreparationQuestion) => item.text === text)) {
      setManualText("");
      return;
    }
    const next: PreparationQuestion = {
      id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      text,
      source: "manual",
      selected: true,
    };
    onChange([...prep.questions, next]);
    setManualText("");
  };

  const removeManual = (id: string): void => {
    onChange(prep.questions.filter((item: PreparationQuestion) => item.id !== id));
  };

  return (
    <section className="prep-section" id="prep-questions" aria-labelledby="prep-questions-title">
      <header className="prep-section-head">
        <div>
          <span className="prep-index">00.2</span>
          <h3 id="prep-questions-title">患者关注问题</h3>
          <p>从公司 GEO 监测系统获取产品相关患者问题，勾选本次患教要优先回答的真实关切。</p>
        </div>
        <div className="prep-section-actions">
          <button
            type="button"
            className="prep-btn prep-btn-primary"
            onClick={onFetchGeo}
            disabled={locked || busy}
            aria-busy={busy}
          >
            {busy ? "获取中…" : connected ? "从 GEO 获取患者问题" : "检查 GEO 连接"}
          </button>
        </div>
      </header>
      <div className={`prep-geo-status ${connected ? "is-connected" : "is-offline"}`} role="status">
        <span className="prep-dot" aria-hidden="true" />
        <div>
          <strong>{connected ? `GEO 监测系统已连接 · ${meta?.geo.provider || geo.provider || ""}` : "GEO 监测系统未连接"}</strong>
          <p>
            {geoMessage ||
              geo.message ||
              meta?.geo.message ||
              "配置环境变量后即可获取真实患者问题；未连接时不会虚构 GEO 数据，可先手动补充患者问题。"}
          </p>
          {!connected ? (
            <code className="prep-env-hint">
              环境变量：{meta?.geo.env.url || "WORKSHOP_GEO_API_URL"}、{meta?.geo.env.apiKey || "WORKSHOP_GEO_API_KEY"}
            </code>
          ) : null}
        </div>
      </div>
      <div className="prep-question-list" role="group" aria-label="患者关注问题列表">
        {prep.questions.length ? (
          prep.questions.map((question: PreparationQuestion) => (
            <label key={question.id} className={`prep-question ${question.selected ? "is-selected" : ""}`}>
              <input
                type="checkbox"
                checked={question.selected}
                onChange={(event) => toggle(question.id, event.target.checked)}
                disabled={locked || busy}
                aria-label={`选择患者问题：${question.text}`}
              />
              <span className="prep-question-body">
                <span className="prep-question-text">{question.text}</span>
                <span className="prep-question-meta">
                  <span className={`prep-chip ${question.source === "geo" ? "is-info" : "is-muted"}`}>
                    {QUESTION_SOURCE_LABELS[question.source]}
                  </span>
                  {question.category ? <span>{question.category}</span> : null}
                  {typeof question.count === "number" ? <span>提及 {question.count}</span> : null}
                  {question.trend ? <span>趋势 {question.trend}</span> : null}
                </span>
              </span>
              {question.source === "manual" && !locked ? (
                <button
                  type="button"
                  className="prep-icon-btn"
                  aria-label={`移除手动问题：${question.text}`}
                  onClick={(event) => {
                    event.preventDefault();
                    removeManual(question.id);
                  }}
                  disabled={busy}
                >
                  ×
                </button>
              ) : null}
            </label>
          ))
        ) : (
          <div className="prep-empty">
            <strong>还没有患者关注问题</strong>
            <p>连接 GEO 后点击上方按钮获取，或先手动补充患者最关心的问题。</p>
          </div>
        )}
      </div>
      <div className="prep-manual-row">
        <label className="prep-field prep-field-inline">
          <span className="sr-only">手动补充患者问题</span>
          <input
            value={manualText}
            onChange={(event) => setManualText(event.target.value)}
            placeholder="手动补充一个患者关注问题，例如：孩子咳嗽多久需要去医院？"
            maxLength={300}
            disabled={locked || busy}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                addManual();
              }
            }}
          />
        </label>
        <button
          type="button"
          className="prep-btn prep-btn-ghost"
          onClick={addManual}
          disabled={locked || busy || !manualText.trim()}
        >
          补充问题
        </button>
      </div>
      <p className="prep-count-line">已选择 {selectedCount} 个患者问题（至少选择或补充 1 个）</p>
    </section>
  );
}
