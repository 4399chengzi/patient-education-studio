import type { StrategyPlan } from "@/types/workshop";
import type { PreparationState } from "@shared/preparation";
import { CORE_MESSAGE_PRIORITY_LABELS } from "@shared/preparation";
import {
  buildStrategyStatsInput,
  computeStrategyOptionStats,
} from "@shared/strategy-input";
import { Modal } from "@/pages/Home/Modal";
import { Icon } from "@/icons";

export type StrategyLinkedDetailKind = "coverage" | "questions";

export interface StrategyDetailRequest {
  kind: StrategyLinkedDetailKind;
  optionId: string;
}

interface StrategyDetailDialogProps {
  request: StrategyDetailRequest | null;
  plan: StrategyPlan;
  preparation?: PreparationState | null;
  onClose: () => void;
}

export function StrategyDetailDialog({
  request,
  plan,
  preparation = null,
  onClose,
}: StrategyDetailDialogProps) {
  if (!request) return null;
  const option = plan.options.find((item) => item.id === request.optionId);
  if (!option) return null;
  const statsInput = buildStrategyStatsInput(plan, preparation);
  const stats = computeStrategyOptionStats(option, statsInput);
  const isCoverage = request.kind === "coverage";
  const total = stats.coreTotalCount;
  const covered = stats.coreCoveredCount;
  const uncovered = total - covered;
  return (
    <Modal
      title={isCoverage ? `核心信息覆盖 · ${option.name}` : `患者问题 · ${option.name}`}
      subtitle={
        isCoverage
          ? `已覆盖 ${covered}/${total} 条核心信息 · 按已确认原始传播信息与本方案表达实际对应关系统计`
          : `主要回答 ${stats.questions.length} 个患者问题 · 其中 GEO 患者问题 ${stats.geoQuestions.length} 条`
      }
      className="strategy-detail-dialog"
      onClose={onClose}
    >
      <div className="strategy-detail-body">
        {isCoverage ? (
          <>
            <p className="strategy-detail-note">
              统计由系统根据 STEP 00 已确认的核心传播信息与本方案实际表达对应关系动态计算，不采用模型自报的覆盖率。
            </p>
            {stats.coreMessages.length ? (
              <ul className="strategy-coverage-list">
                {stats.coreMessages.map((item) => (
                  <li
                    key={item.messageId}
                    className={`strategy-coverage-item ${item.covered ? "is-covered" : "is-uncovered"}`}
                  >
                    <div className="strategy-coverage-head">
                      <span className="strategy-detail-code">{item.code}</span>
                      <span className="strategy-detail-priority">
                        {CORE_MESSAGE_PRIORITY_LABELS[item.priority]}
                      </span>
                      <span className={`strategy-coverage-status ${item.covered ? "is-ok" : "is-warn"}`}>
                        {item.covered ? "已覆盖" : "未覆盖"}
                      </span>
                    </div>
                    <div className="strategy-detail-field">
                      <span>原始传播信息</span>
                      <p>{item.content}</p>
                    </div>
                    {item.covered ? (
                      <div className="strategy-detail-field">
                        <span>当前策略表达</span>
                        <p>{item.expression || "—"}</p>
                      </div>
                    ) : (
                      <div className="strategy-detail-field">
                        <span>未覆盖原因</span>
                        <p>{item.reason || "未说明原因，请补充依据或调整策略表达。"}</p>
                      </div>
                    )}
                    {item.evidenceIds.length ? (
                      <p className="strategy-detail-linked">
                        关联证据：{item.evidenceIds.join("、")}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="strategy-detail-empty">STEP 00 尚未确认核心传播信息点。</p>
            )}
            {uncovered > 0 ? (
              <p className="strategy-detail-warn">
                仍有 {uncovered} 条核心信息未在当前策略中表达；必须传递的信息点如无法覆盖，请按未覆盖原因调整策略后再使用。
              </p>
            ) : null}
          </>
        ) : (
          <>
            {(option.patientQuestionFocus || option.whyAnswer || option.knowledgeGap) ? (
              <section className="strategy-question-trace">
                {option.patientQuestionFocus ? (
                  <div><span>患者在问什么</span><p>{option.patientQuestionFocus}</p></div>
                ) : null}
                {option.whyAnswer ? (
                  <div><span>为什么值得回答</span><p>{option.whyAnswer}</p></div>
                ) : null}
                {option.knowledgeGap ? (
                  <div><span>患者认知缺口</span><p>{option.knowledgeGap}</p></div>
                ) : null}
              </section>
            ) : null}
            {stats.questions.length ? (
              <ul className="strategy-question-list">
                {stats.questions.map((question) => {
                  const isGeo = question.source === "geo" || Boolean(question.geoQuestionId);
                  return (
                    <li key={question.id} className="strategy-question-item">
                      <div className="strategy-question-head">
                        <span className="strategy-question-text">{question.text}</span>
                        <span className={`strategy-question-source ${isGeo ? "is-geo" : "is-manual"}`}>
                          {isGeo ? "GEO 患者问题" : "自定义（非 GEO）"}
                        </span>
                      </div>
                      <div className="strategy-question-meta">
                        {question.category ? <span>分类：{question.category}</span> : null}
                        {question.geoQuestionId ? <span>GEO 问题 ID：{question.geoQuestionId}</span> : null}
                        {question.productName ? <span>关联产品：{question.productName}</span> : null}
                        {question.sourceUpdatedAt ? <span>来源更新时间：{question.sourceUpdatedAt.slice(0, 10)}</span> : null}
                        {question.selectedAt ? <span>选择时间：{question.selectedAt.slice(0, 10)}</span> : null}
                      </div>
                      {question.patientIntent || question.knowledgeGap || question.decisionStage || question.suggestedAngle ? (
                        <dl className="strategy-question-insight">
                          {question.patientIntent ? (
                            <div><dt>患者潜在需求</dt><dd>{question.patientIntent}</dd></div>
                          ) : null}
                          {question.knowledgeGap ? (
                            <div><dt>认知缺口</dt><dd>{question.knowledgeGap}</dd></div>
                          ) : null}
                          {question.decisionStage ? (
                            <div><dt>决策阶段</dt><dd>{question.decisionStage}</dd></div>
                          ) : null}
                          {question.suggestedAngle ? (
                            <div><dt>建议切入角度</dt><dd>{question.suggestedAngle}</dd></div>
                          ) : null}
                        </dl>
                      ) : (
                        <p className="strategy-detail-empty">
                          暂无患者需求分析；可回到 STEP 00 查看该问题的来源与需求说明。
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="strategy-detail-empty">
                本方案未关联已选择的患者问题，请重新生成策略或确认关联关系。
              </p>
            )}
          </>
        )}
        <p className="strategy-detail-foot">
          <Icon name="info" size={13} />
          以上关联、覆盖与证据统计均由系统按实际关联关系动态计算。
        </p>
      </div>
    </Modal>
  );
}

export default StrategyDetailDialog;
