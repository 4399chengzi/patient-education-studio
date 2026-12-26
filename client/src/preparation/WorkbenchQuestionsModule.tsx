import { memo, useMemo, useState } from "react";
import {
  GEO_CONNECTION_STATE_LABELS,
  GEO_QUESTION_CATEGORY_OPTIONS,
  type GeoQuestionReconfirm,
} from "@shared/geo";
import {
  patientInsightContextSignature,
  type PatientInsightQuestion,
  type PatientInsightResult,
} from "@shared/patient-insight";
import {
  QUESTION_SOURCE_LABELS,
  selectedQuestions,
  type PreparationCoreMessagePoint,
  type PreparationQuestion,
  type PreparationState,
} from "@shared/preparation";
import { Icon } from "@/icons";
import { Modal } from "@/pages/Home/Modal";
import type { PreparationMeta } from "./api";
import { PatientInsightPanel } from "./PatientInsightPanel";

interface WorkbenchQuestionsModuleProps {
  prep: PreparationState;
  meta: PreparationMeta | null;
  busyKey: string;
  savingQuestions?: boolean;
  questionsDirty?: boolean;
  questionsSaveError?: string;
  videoDurationSeconds: number;
  geoMessage: string;
  reconfirmNotice?: GeoQuestionReconfirm | null;
  onChange: (next: PreparationQuestion[]) => void;
  onFetchGeo: (refresh?: boolean) => void;
  onRecommend: () => Promise<PatientInsightResult | null>;
  onDismissReconfirm?: () => void;
  onNext: () => void;
}

const QUESTION_TIME_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

const formatTime = (value?: string): string => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return QUESTION_TIME_FORMAT.format(date);
};

const uniqueStrings = (items: string[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const value = item.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
};

function WorkbenchQuestionsModuleInner({
  prep,
  meta,
  busyKey,
  savingQuestions = false,
  questionsDirty = false,
  questionsSaveError = "",
  videoDurationSeconds,
  geoMessage,
  reconfirmNotice = null,
  onChange,
  onFetchGeo,
  onRecommend,
  onDismissReconfirm,
  onNext,
}: WorkbenchQuestionsModuleProps) {
  const [keyword, setKeyword] = useState("");
  const [category, setCategory] = useState("");
  const [manualText, setManualText] = useState("");
  const [manualCategory, setManualCategory] = useState("");
  const [duplicateHint, setDuplicateHint] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [recommending, setRecommending] = useState(false);
  const [recommendError, setRecommendError] = useState("");

  const busy = Boolean(busyKey);
  const selected = selectedQuestions(prep);
  const selectedCount = selected.length;
  const geo = prep.geo;
  const state =
    geo.status || meta?.geo.status || (geo.connected || meta?.geo.connected ? "connected" : "unconfigured");
  const stateLabel = GEO_CONNECTION_STATE_LABELS[state];
  const connected = Boolean(geo.connected || meta?.geo.connected);
  const configured = Boolean(geo.configured ?? meta?.geo.configured ?? connected);
  const provider = geo.provider || meta?.geo.provider || "";
  const updatedAt = geo.lastSyncAt || meta?.geo.updatedAt || "";
  const geoStale = geo.stale === true || meta?.geo.stale === true;
  const productName = prep.coreInfo.productName.trim();
  const productId = prep.coreInfo.productId.trim();
  const hasProduct = Boolean(productName && productId);
  const geoQuestions = useMemo(
    () => prep.questions.filter((question: PreparationQuestion) => question.source === "geo"),
    [prep.questions],
  );
  const categories = useMemo(() => {
    const actual = uniqueStrings([
      ...(prep.geo.categories || []),
      ...geoQuestions.map((question: PreparationQuestion) => question.category || ""),
      ...prep.questions.map((question: PreparationQuestion) => question.category || ""),
    ]);
    const list = actual.length ? actual : [...GEO_QUESTION_CATEGORY_OPTIONS];
    return list.slice(0, 30);
  }, [prep.questions, prep.geo.categories, geoQuestions]);
  const filteredQuestions = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    return prep.questions.filter((question: PreparationQuestion) => {
      if (category && (question.category || "其他") !== category) return false;
      if (
        needle &&
        !`${question.text} ${question.category || ""}`.toLowerCase().includes(needle)
      ) {
        return false;
      }
      return true;
    });
  }, [prep.questions, keyword, category]);
  const insight = prep.patientInsight;
  const insightStale = useMemo(() => {
    if (!insight) return false;
    const current = patientInsightContextSignature({
      coreInfo: prep.coreInfo,
      questions: prep.questions,
      references: prep.references,
      videoDurationSeconds,
    });
    return current !== insight.contextSignature;
  }, [insight, prep.coreInfo, prep.questions, prep.references, videoDurationSeconds]);
  const validRecommendedIds = useMemo(() => {
    const existing = new Set(prep.questions.map((question: PreparationQuestion) => question.id));
    return (insight?.recommendedQuestions || [])
      .map((item: PatientInsightQuestion) => item.questionId)
      .filter((id: string) => existing.has(id));
  }, [insight, prep.questions]);
  const recommendedById = useMemo(() => {
    const map = new Map<string, PatientInsightQuestion>();
    (insight?.recommendedQuestions || []).forEach((item: PatientInsightQuestion) => {
      map.set(item.questionId, item);
    });
    return map;
  }, [insight]);
  const coreMessageMap = useMemo(() => {
    const map = new Map<string, string>();
    prep.coreInfo.coreMessagePoints.forEach((point: PreparationCoreMessagePoint) => {
      map.set(point.id, point.content);
    });
    return map;
  }, [prep.coreInfo.coreMessagePoints]);
  const detailQuestion = detailId
    ? prep.questions.find((question: PreparationQuestion) => question.id === detailId) || null
    : null;
  const detailRecommendation = detailQuestion
    ? recommendedById.get(detailQuestion.id) || null
    : null;
  const detailRelatedMessages = detailRecommendation
    ? detailRecommendation.relatedMessageIds
        .map((id: string) => coreMessageMap.get(id) || "")
        .filter((content: string) => Boolean(content))
    : [];
  const statusMessage =
    geoMessage ||
    geo.message ||
    meta?.geo.message ||
    (configured
      ? "选择产品后自动加载对应的 GEO 患者问题；GEO 不可用时仍可添加自定义患者问题继续准备。"
      : "GEO 监测系统尚未配置，可先添加自定义患者问题继续准备；未配置时不会虚构 GEO 数据。");
  const statusTitle =
    state === "connected"
      ? "GEO 监测系统连接正常"
      : state === "syncing"
        ? "GEO 数据同步中"
        : state === "error"
          ? "GEO 监测系统连接异常"
          : state === "expired"
            ? "GEO 缓存数据已过期"
            : "GEO 监测系统未配置";
  const promptMessage = hasProduct ? "" : "请先选择关联产品，或添加自定义患者问题";
  const emptyGEOHint = !geoQuestions.length
    ? state === "error"
      ? "暂时无法获取GEO问题，请稍后重试"
      : state === "unconfigured"
        ? "当前产品暂无可用GEO问题（GEO 监测系统尚未配置）"
        : state === "expired"
          ? "当前产品暂无可用GEO问题（GEO 缓存数据已过期）"
          : "当前产品暂无可用GEO问题"
    : "";

  const toggle = (id: string, checked: boolean): void => {
    onChange(
      prep.questions.map((question: PreparationQuestion) =>
        question.id === id ? { ...question, selected: checked } : question,
      ),
    );
  };

  const addManual = (): void => {
    const text = manualText.trim().slice(0, 300);
    if (!text) return;
    if (prep.questions.some((question: PreparationQuestion) => question.text === text)) {
      setDuplicateHint("这个问题已经在列表里了");
      return;
    }
    setDuplicateHint("");
    onChange([
      ...prep.questions,
      {
        id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        text,
        questionText: text,
        source: "manual",
        dataSource: "manual",
        selected: true,
        category: manualCategory.trim().slice(0, 40) || "其他",
      },
    ]);
    setManualText("");
    setManualCategory("");
  };

  const removeManual = (id: string): void => {
    onChange(prep.questions.filter((question: PreparationQuestion) => question.id !== id));
    if (detailId === id) setDetailId(null);
  };

  const handleRecommend = async (): Promise<void> => {
    if (recommending || busy || !prep.questions.length) return;
    setRecommending(true);
    setRecommendError("");
    try {
      const result = await onRecommend();
      if (!result) {
        setRecommendError("AI 推荐暂不可用，请稍后重试或直接手动选择问题");
        return;
      }
      if (result.recommendedQuestions.length === 0 && result.note) {
        setRecommendError(result.note);
      }
    } finally {
      setRecommending(false);
    }
  };

  const clearFilters = (): void => {
    setKeyword("");
    setCategory("");
  };

  const hasActiveFilter = Boolean(keyword.trim() || category);

  return (
    <div className="wb-questions">
      <div className="wb-geo-toolbar">
        <div className="wb-geo-product">
          <span className="wb-geo-label">当前关联产品</span>
          <strong>{hasProduct ? productName : "未选择关联产品"}</strong>
        </div>
        <div className="wb-geo-selected" aria-live="polite">
          已选择 <strong>{selectedCount}</strong> 条
          {savingQuestions ? (
            <span className="wb-question-save-hint"> · 正在保存…</span>
          ) : questionsDirty ? (
            <span className="wb-question-save-hint"> · 待保存</span>
          ) : null}
        </div>
        <div className="wb-geo-actions">
          <button
            type="button"
            className="wb-btn wb-btn-ghost"
            onClick={() => {
              void handleRecommend();
            }}
            disabled={busy || recommending || !prep.questions.length}
            aria-busy={recommending || busyKey === "recommend"}
          >
            <Icon name="spark" size={14} />
            {recommending || busyKey === "recommend" ? "推荐中…" : "AI推荐"}
          </button>
          <button
            type="button"
            className="wb-btn wb-btn-ghost"
            onClick={() => onFetchGeo(true)}
            disabled={busy || recommending}
            aria-busy={busyKey === "geo"}
          >
            <Icon name="refresh" size={14} />
            {busyKey === "geo" ? "刷新中…" : "刷新数据"}
          </button>
        </div>
      </div>

      <p className="wb-questions-lead">
        从 GEO 患者问题库中选择本次患教内容需要回答的问题。GEO 患者问题仅用于了解患者关心什么、存在哪些认知误区和处于哪个决策阶段，不能直接作为医学证据；GEO 平台中的 AI 回答不会自动作为医学事实依据。
      </p>

      <div className={`wb-geo-status-panel state-${state}`}>
        <div className="wb-geo-status">
          <span
            className={`wb-status-dot ${state === "connected" ? "is-online" : state === "error" ? "is-error" : state === "expired" ? "is-warn" : ""}`}
            aria-hidden="true"
          />
          <div className="wb-geo-status-copy">
            <strong>
              {statusTitle}
              {provider ? ` · ${provider}` : ""}
            </strong>
            <p>{statusMessage}</p>
            <div className="wb-geo-status-meta">
              <span className={`wb-geo-state-tag state-${state}`}>
                <Icon
                  name={
                    state === "connected"
                      ? "checkMark"
                      : state === "syncing"
                        ? "refresh"
                        : state === "error"
                          ? "alert"
                          : state === "expired"
                            ? "clock"
                            : "file"
                  }
                  size={12}
                />
                {stateLabel}
              </span>
              {updatedAt ? <span>数据更新时间：{formatTime(updatedAt)}</span> : null}
              {geoStale && updatedAt ? (
                <span className="wb-geo-stale-tag">当前使用已同步缓存数据</span>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {promptMessage ? (
        <div className="wb-geo-prompt" role="status">
          <Icon name="alert" size={15} />
          <span>{promptMessage}</span>
        </div>
      ) : null}

      {recommendError ? (
        <p className="wb-field-error" role="alert">
          {recommendError}
        </p>
      ) : null}
      {questionsSaveError ? (
        <p className="wb-field-error" role="alert">
          {questionsSaveError}
        </p>
      ) : null}
      {busyKey === "recommend" ? (
        <p className="wb-insight-auto-hint" role="status" aria-busy="true">
          患者需求分析智能体正在分析当前核心信息与患者问题，请稍候…
        </p>
      ) : null}
      {insight ? (
        <PatientInsightPanel
          prep={prep}
          insight={insight}
          stale={insightStale}
          busy={busy}
          onToggleQuestion={(id: string, checked: boolean) => toggle(id, checked)}
          onOpenDetail={(id: string) => setDetailId(id)}
        />
      ) : prep.questions.length ? (
        <p className="wb-insight-auto-hint" role="status">
          完成核心信息并加载患者问题后，会自动执行一次患者需求分析；也可随时点击「AI推荐」重新分析。
        </p>
      ) : null}

      <div className="wb-question-controls">
        <label className="wb-question-search">
          <Icon name="search" size={15} />
          <span className="sr-only">搜索患者问题</span>
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索患者问题"
            maxLength={100}
          />
          {keyword ? (
            <button
              type="button"
              className="wb-search-clear"
              onClick={() => setKeyword("")}
              aria-label="清空搜索"
            >
              <Icon name="close" size={13} />
            </button>
          ) : null}
        </label>
        <div className="wb-question-cats" role="group" aria-label="问题分类筛选">
          <button
            type="button"
            className={`wb-cat-pill ${category === "" ? "is-active" : ""}`}
            onClick={() => setCategory("")}
            aria-pressed={category === ""}
          >
            全部分类
          </button>
          {categories.map((item: string) => (
            <button
              key={item}
              type="button"
              className={`wb-cat-pill ${category === item ? "is-active" : ""}`}
              onClick={() => setCategory(item)}
              aria-pressed={category === item}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      {hasProduct && !geoQuestions.length && emptyGEOHint ? (
        <div className="wb-geo-empty-inline">
          <Icon name={state === "error" ? "alert" : "users"} size={15} />
          <span>{emptyGEOHint}</span>
        </div>
      ) : null}

      {prep.questions.length ? (
        filteredQuestions.length ? (
          <div className="wb-question-list" role="group" aria-label="患者关注问题列表">
            {filteredQuestions.map((question: PreparationQuestion) => {
              const recommendedItem = recommendedById.get(question.id);
              const recommended = validRecommendedIds.includes(question.id);
              return (
                <div
                  key={question.id}
                  className={`wb-question-card ${question.selected ? "is-selected" : ""}`}
                >
                  <label className="wb-question-main">
                    <input
                      type="checkbox"
                      checked={question.selected}
                      onChange={(event) => toggle(question.id, event.target.checked)}
                      aria-label={`选择患者问题：${question.text}`}
                    />
                    <span className="wb-question-body">
                      <span className="wb-question-text">{question.text}</span>
                      <span className="wb-question-meta">
                        <span
                          className={`wb-tag ${question.source === "geo" ? "is-geo" : "is-manual"}`}
                        >
                          {QUESTION_SOURCE_LABELS[question.source]}
                        </span>
                        {question.category ? (
                          <span className="wb-meta-item">{question.category}</span>
                        ) : null}
                        {question.source === "geo" && question.covered === false ? (
                          <span className="wb-meta-item">GEO 未覆盖</span>
                        ) : null}
                        {recommended ? (
                          <span className="wb-ai-badge">
                            <Icon name="spark" size={12} />
                            AI 推荐
                          </span>
                        ) : null}
                        {recommendedItem?.requiresAdditionalEvidence ? (
                          <span className="wb-ai-badge is-warn">
                            <Icon name="alert" size={12} />
                            需补充资料
                          </span>
                        ) : null}
                        {question.source === "geo" && question.sourceChanged ? (
                          <span className="wb-source-changed">
                            GEO 原问题已更新，当前沿用选择时快照
                          </span>
                        ) : null}
                        {typeof question.count === "number" ? (
                          <span className="wb-meta-item">GEO 提及 {question.count}</span>
                        ) : null}
                        {question.trend ? (
                          <span className="wb-meta-item">GEO 趋势 {question.trend}</span>
                        ) : null}
                      </span>
                    </span>
                  </label>
                  <div className="wb-question-side">
                    <button
                      type="button"
                      className="wb-link-btn"
                      onClick={() => setDetailId(question.id)}
                    >
                      查看详情
                    </button>
                    {question.source === "manual" ? (
                      <button
                        type="button"
                        className="wb-row-remove"
                        onClick={() => removeManual(question.id)}
                        aria-label={`移除自定义问题：${question.text}`}
                      >
                        <Icon name="close" size={13} />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="wb-empty">
            <span className="wb-empty-icon">
              <Icon name="search" size={20} />
            </span>
            <div>
              <strong>没有符合筛选条件的患者问题</strong>
              <p>可以调整搜索关键词或分类，也可以查看全部问题。</p>
              <button
                type="button"
                className="wb-btn wb-btn-ghost"
                onClick={clearFilters}
              >
                清除筛选
              </button>
            </div>
          </div>
        )
      ) : (
        <div className="wb-empty">
          <span className="wb-empty-icon">
            <Icon name="users" size={20} />
          </span>
          <div>
            <strong>
              {!hasProduct
                ? "请先选择关联产品，或添加自定义患者问题"
                : state === "error"
                  ? "暂时无法获取GEO问题，请稍后重试"
                  : "当前产品暂无可用GEO问题"}
            </strong>
            <p>
              {!hasProduct
                ? "选择关联产品后会自动加载对应的 GEO 患者问题；也可以直接添加自定义患者问题。"
                : state === "error"
                  ? "可以稍后刷新重试，或先添加自定义患者问题继续创作准备；自定义问题会明确标注为非 GEO 来源。"
                  : state === "unconfigured"
                    ? "GEO 监测系统尚未配置，可先添加自定义患者问题继续准备。"
                    : "可以添加自定义患者问题继续准备；自定义问题不属于 GEO 数据，不会标记为 GEO 来源。"}
            </p>
          </div>
        </div>
      )}

      <div className="wb-custom-add">
        <div className="wb-custom-head">
          <strong>添加自定义患者问题</strong>
          <span>自定义问题仅作为患者关切线索，与 GEO 原始问题明确区分，不会标记为 GEO 真实数据。</span>
        </div>
        <div className="wb-custom-row">
          <label className="wb-inline-input wb-custom-text">
            <span className="sr-only">自定义患者问题</span>
            <input
              value={manualText}
              onChange={(event) => {
                setManualText(event.target.value);
                if (duplicateHint) setDuplicateHint("");
              }}
              placeholder="输入患者关心的问题，例如：孩子咳嗽多久需要去医院？"
              maxLength={300}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  addManual();
                }
              }}
            />
          </label>
          <label className="wb-inline-input wb-custom-cat">
            <span className="sr-only">自定义问题分类</span>
            <input
              value={manualCategory}
              onChange={(event) => setManualCategory(event.target.value)}
              placeholder="分类（可选）"
              maxLength={40}
            />
          </label>
          <button
            type="button"
            className="wb-btn wb-btn-ghost"
            onClick={addManual}
            disabled={!manualText.trim()}
          >
            <Icon name="plus" size={14} />
            添加自定义患者问题
          </button>
        </div>
        {duplicateHint ? (
          <p className="wb-field-error" role="alert">
            {duplicateHint}
          </p>
        ) : null}
      </div>

      <div className="wb-module-foot">
        <span className={`wb-foot-note ${selectedCount > 5 ? "is-warn" : ""}`}>
          {selectedCount
            ? `已关联${selectedCount}条患者问题${selectedCount > 5 ? "（建议聚焦 1～5 条核心问题）" : "（建议 1～5 条）"}`
            : "已关联0条患者问题（至少选择或添加 1 条）"}
        </span>
        <button
          type="button"
          className="wb-btn wb-btn-secondary"
          onClick={onNext}
          disabled={selectedCount === 0}
        >
          添加参考资料
          <Icon name="chevron" size={14} />
        </button>
      </div>

      {detailQuestion ? (
        <Modal
          title="患者问题详情"
          onClose={() => setDetailId(null)}
          className="wb-question-dialog"
        >
          <div className="wb-question-detail">
            <p className="wb-detail-question">{detailQuestion.text}</p>
            <dl className="wb-detail-grid">
              <div>
                <dt>问题来源</dt>
                <dd>{QUESTION_SOURCE_LABELS[detailQuestion.source]}</dd>
              </div>
              <div>
                <dt>数据来源</dt>
                <dd>
                  {detailQuestion.source === "geo" || detailQuestion.dataSource === "geo"
                    ? "GEO 监测系统"
                    : "用户自定义（非 GEO 数据）"}
                </dd>
              </div>
              {detailQuestion.geoQuestionId ? (
                <div>
                  <dt>GEO 问题 ID</dt>
                  <dd>{detailQuestion.geoQuestionId}</dd>
                </div>
              ) : null}
              <div>
                <dt>关联产品</dt>
                <dd>{detailQuestion.productName || productName || "—"}</dd>
              </div>
              <div>
                <dt>问题分类</dt>
                <dd>{detailQuestion.category || "其他"}</dd>
              </div>
              {detailQuestion.source === "geo" && typeof detailQuestion.covered === "boolean" ? (
                <div>
                  <dt>GEO 覆盖情况</dt>
                  <dd>
                    {detailQuestion.covered
                      ? "已在 GEO 回答中覆盖"
                      : "尚未覆盖，可作为患教内容补充机会"}
                  </dd>
                </div>
              ) : null}
              {detailQuestion.source === "geo" && typeof detailQuestion.validCount === "number" ? (
                <div>
                  <dt>GEO 有效样本数</dt>
                  <dd>{detailQuestion.validCount}</dd>
                </div>
              ) : null}
              {detailQuestion.sourceUpdatedAt ? (
                <div>
                  <dt>来源更新时间</dt>
                  <dd>{formatTime(detailQuestion.sourceUpdatedAt)}</dd>
                </div>
              ) : null}
              {detailQuestion.selectedAt ? (
                <div>
                  <dt>选择时间</dt>
                  <dd>{formatTime(detailQuestion.selectedAt)}</dd>
                </div>
              ) : null}
              {detailQuestion.selectedBy ? (
                <div>
                  <dt>选择人员</dt>
                  <dd>{detailQuestion.selectedBy}</dd>
                </div>
              ) : null}
            </dl>
            {detailRecommendation ? (
              <div className="wb-detail-reason wb-detail-ai">
                <strong>AI 分析（仅供参考，不会自动勾选）</strong>
                <div className="wb-detail-ai-section">
                  <span>推荐理由</span>
                  <p>{detailRecommendation.recommendationReason}</p>
                </div>
                <div className="wb-detail-ai-section">
                  <span>患者潜在需求</span>
                  <p>{detailRecommendation.patientIntent}</p>
                </div>
                <div className="wb-detail-ai-section">
                  <span>认知缺口</span>
                  <p>{detailRecommendation.knowledgeGap}</p>
                </div>
                <div className="wb-detail-ai-section">
                  <span>决策阶段</span>
                  <p>{detailRecommendation.decisionStage}</p>
                </div>
                <div className="wb-detail-ai-section">
                  <span>患教切入点</span>
                  <p>{detailRecommendation.suggestedAngle}</p>
                </div>
                <div className="wb-detail-ai-section">
                  <span>关联核心信息点</span>
                  {detailRelatedMessages.length ? (
                    <ul className="wb-detail-ai-chips">
                      {detailRelatedMessages.map((content: string, index: number) => (
                        <li
                          key={`${detailQuestion.id}-related-${index}`}
                          className="wb-detail-ai-chip"
                        >
                          {content}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>暂未关联核心信息点</p>
                  )}
                </div>
                {detailRecommendation.requiresAdditionalEvidence ? (
                  <p className="wb-detail-ai-note">
                    <Icon name="alert" size={13} />
                    需补充医学资料：当前可用医学依据尚不足以支撑该问题，建议补充参考资料并重新预审。
                  </p>
                ) : null}
              </div>
            ) : null}
            <p className="wb-detail-note">
              GEO 患者问题仅用于了解患者关切，不能直接作为医学证据；GEO 平台中的 AI 回答不会自动作为医学事实依据。
            </p>
            <div className="wb-detail-actions">
              <button
                type="button"
                className="wb-btn wb-btn-secondary"
                onClick={() => setDetailId(null)}
              >
                关闭
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {reconfirmNotice ? (
        <Modal
          title="请重新确认患者关注问题"
          onClose={() => onDismissReconfirm?.()}
          className="wb-reconfirm-dialog"
        >
          <div className="wb-reconfirm">
            <p>{reconfirmNotice.message}</p>
            {reconfirmNotice.removed.length ? (
              <ul className="wb-reconfirm-list">
                {reconfirmNotice.removed.map((item) => (
                  <li key={item.id}>
                    <span
                      className={`wb-tag ${item.source === "geo" ? "is-geo" : "is-manual"}`}
                    >
                      {QUESTION_SOURCE_LABELS[item.source]}
                    </span>
                    <span>{item.text}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="wb-detail-note">
              不同产品的 GEO 患者问题不会静默混用；请根据当前关联产品重新选择需要回答的患者问题。
            </p>
            <div className="wb-detail-actions">
              <button
                type="button"
                className="wb-btn wb-btn-secondary"
                onClick={() => onDismissReconfirm?.()}
              >
                知道了，重新选择问题
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export const WorkbenchQuestionsModule = memo(WorkbenchQuestionsModuleInner);
