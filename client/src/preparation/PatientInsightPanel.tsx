import { useMemo, useState } from "react";
import type {
  PatientInsightDuplicateGroup,
  PatientInsightQuestion,
  PatientInsightResult,
} from "@shared/patient-insight";
import type {
  PreparationCoreMessagePoint,
  PreparationQuestion,
  PreparationState,
} from "@shared/preparation";
import { Icon } from "@/icons";

interface PatientInsightPanelProps {
  prep: PreparationState;
  insight: PatientInsightResult;
  stale: boolean;
  busy: boolean;
  onToggleQuestion: (id: string, checked: boolean) => void;
  onOpenDetail: (id: string) => void;
}

interface InsightRow {
  question: PreparationQuestion;
  item: PatientInsightQuestion;
  relatedMessages: string[];
}

interface DuplicateGroupRow {
  key: string;
  questions: PreparationQuestion[];
  reason: string;
}

export function PatientInsightPanel({
  prep,
  insight,
  stale,
  busy,
  onToggleQuestion,
  onOpenDetail,
}: PatientInsightPanelProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set<string>());

  const messageContentById = useMemo(() => {
    const map = new Map<string, string>();
    prep.coreInfo.coreMessagePoints.forEach((point: PreparationCoreMessagePoint) => {
      const content = point.content.trim();
      if (content) map.set(point.id, content);
    });
    return map;
  }, [prep.coreInfo.coreMessagePoints]);

  const questionById = useMemo(() => {
    const map = new Map<string, PreparationQuestion>();
    prep.questions.forEach((question: PreparationQuestion) => {
      map.set(question.id, question);
    });
    return map;
  }, [prep.questions]);

  const rows = useMemo<InsightRow[]>(() => {
    const result: InsightRow[] = [];
    insight.recommendedQuestions.forEach((item: PatientInsightQuestion) => {
      const question = questionById.get(item.questionId);
      if (!question) return;
      const relatedMessages = item.relatedMessageIds
        .map((id: string) => messageContentById.get(id) || "")
        .filter((content: string) => Boolean(content));
      result.push({ question, item, relatedMessages });
    });
    return result;
  }, [insight.recommendedQuestions, questionById, messageContentById]);

  const duplicateGroups = useMemo<DuplicateGroupRow[]>(() => {
    const result: DuplicateGroupRow[] = [];
    insight.duplicateGroups.forEach((group: PatientInsightDuplicateGroup, index: number) => {
      const questions: PreparationQuestion[] = [];
      group.questionIds.forEach((id: string) => {
        const question = questionById.get(id);
        if (question) questions.push(question);
      });
      if (!questions.length) return;
      result.push({
        key: `${index}-${group.questionIds.join("|")}`,
        questions,
        reason: group.reason,
      });
    });
    return result;
  }, [insight.duplicateGroups, questionById]);

  const unmatchedMessages = useMemo<string[]>(
    () =>
      insight.unmatchedCoreMessages
        .map((id: string) => messageContentById.get(id) || "")
        .filter((content: string) => Boolean(content)),
    [insight.unmatchedCoreMessages, messageContentById],
  );

  const toggleExpanded = (id: string): void => {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const engineLabel = insight.engine === "llm" ? "AI 分析" : "规则推荐";

  return (
    <section className="wb-insight-panel" aria-label="患者需求分析智能体 · AI 推荐">
      <div className="wb-insight-head">
        <div className="wb-insight-title">
          <Icon name="spark" size={15} />
          <span>患者需求分析智能体 · AI 推荐</span>
        </div>
        <div className="wb-insight-badges">
          <span className={`wb-insight-badge ${insight.engine === "llm" ? "is-ai" : ""}`}>
            {engineLabel}
          </span>
          <span className="wb-insight-badge">推荐 {rows.length} 条</span>
          <span className="wb-insight-badge">仅参考</span>
        </div>
      </div>

      <p className="wb-insight-auto-hint">
        以上内容仅作为选题参考，不会自动勾选或取消任何患者问题；请根据需要自行勾选。
      </p>

      {stale ? (
        <div className="wb-insight-stale" role="status">
          <Icon name="alert" size={14} />
          <span>创作信息已变化，当前展示的是上一次分析结果，建议重新点击 AI推荐</span>
        </div>
      ) : null}

      {insight.summary ? <p className="wb-insight-summary">{insight.summary}</p> : null}
      {insight.note ? <p className="wb-insight-note">{insight.note}</p> : null}

      {rows.length ? (
        <div className="wb-insight-list">
          {rows.map(({ question, item, relatedMessages }: InsightRow) => {
            const expanded = expandedIds.has(question.id);
            return (
              <article key={question.id} className="wb-insight-card">
                <div className="wb-insight-card-head">
                  <label className="wb-insight-card-main">
                    <input
                      type="checkbox"
                      checked={question.selected}
                      onChange={(event) => onToggleQuestion(question.id, event.target.checked)}
                      disabled={busy}
                      aria-label={`选择 AI 推荐问题：${question.text}`}
                    />
                    <span className="wb-insight-question">{question.text}</span>
                  </label>
                  <div className="wb-insight-badges">
                    <span className="wb-insight-badge is-ai">
                      <Icon name="spark" size={12} />
                      AI 推荐
                    </span>
                    {item.requiresAdditionalEvidence ? (
                      <span className="wb-insight-badge is-warn">
                        <Icon name="alert" size={12} />
                        需补充医学资料
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="wb-insight-card-meta">
                  <span>推荐理由：{item.recommendationReason}</span>
                  <span>决策阶段：{item.decisionStage}</span>
                  <span>
                    关联核心信息点：
                    {relatedMessages.length ? relatedMessages.join("；") : "暂未关联核心信息点"}
                  </span>
                </div>

                <div className="wb-insight-card-actions">
                  <button
                    type="button"
                    className="wb-link-btn"
                    aria-expanded={expanded}
                    onClick={() => toggleExpanded(question.id)}
                  >
                    {expanded ? "收起分析" : "查看 AI 分析"}
                  </button>
                  <button
                    type="button"
                    className="wb-link-btn"
                    onClick={() => onOpenDetail(question.id)}
                  >
                    查看详情
                  </button>
                </div>

                {expanded ? (
                  <div className="wb-insight-detail">
                    <div className="wb-insight-section">
                      <span>患者潜在需求</span>
                      <p>{item.patientIntent}</p>
                    </div>
                    <div className="wb-insight-section">
                      <span>认知缺口</span>
                      <p>{item.knowledgeGap}</p>
                    </div>
                    <div className="wb-insight-section">
                      <span>患教切入点</span>
                      <p>{item.suggestedAngle}</p>
                    </div>
                    <div className="wb-insight-section">
                      <span>关联核心信息点</span>
                      {relatedMessages.length ? (
                        <ul className="wb-insight-chips">
                          {relatedMessages.map((content: string, index: number) => (
                            <li
                              key={`${question.id}-related-${index}`}
                              className="wb-insight-chip"
                            >
                              {content}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p>暂未关联核心信息点</p>
                      )}
                    </div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : (
        <p className="wb-insight-empty">
          当前没有可展示的 AI 推荐问题，可继续手动选择或补充患者问题后重新点击「AI推荐」。
        </p>
      )}

      {duplicateGroups.length ? (
        <div className="wb-insight-section">
          <strong>语义相近的问题</strong>
          <p>以下问题表述相近，仅供参考，系统不会自动合并或取消勾选。</p>
          {duplicateGroups.map((group: DuplicateGroupRow) => (
            <div key={group.key} className="wb-insight-group">
              <ul className="wb-insight-chips">
                {group.questions.map((question: PreparationQuestion) => (
                  <li key={`${group.key}-${question.id}`} className="wb-insight-chip">
                    {question.text}
                  </li>
                ))}
              </ul>
              <span className="wb-insight-card-meta">相近原因：{group.reason}</span>
            </div>
          ))}
        </div>
      ) : null}

      {unmatchedMessages.length ? (
        <div className="wb-insight-section">
          <strong>暂未匹配到患者问题的核心信息点</strong>
          <p>
            这些核心信息点暂未对应到患者问题，可补充患者问题或在患教策略中说明；系统不会自动修改问题选择。
          </p>
          <ul className="wb-insight-chips">
            {unmatchedMessages.map((content: string, index: number) => (
              <li key={`unmatched-${index}`} className="wb-insight-chip">
                {content}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
