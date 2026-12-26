import { useEffect, useMemo, useRef, useState } from "react";
import {
  GEO_CONNECTION_STATE_LABELS,
  type GeoQuestionReconfirm,
} from "@shared/geo";
import {
  QUESTION_SOURCE_LABELS,
  selectedQuestions,
  type PreparationQuestion,
  type PreparationState,
} from "@shared/preparation";
import type {
  PatientInsightQuestion,
  PatientInsightResult,
} from "@shared/patient-insight";
import { Icon } from "@/icons";
import { Modal } from "@/pages/Home/Modal";
import type { PreparationMeta } from "./api";

interface WizardStepTwoProps {
  prep: PreparationState;
  meta: PreparationMeta | null;
  geoMessage: string;
  busyKey: string;
  savingQuestions: boolean;
  questionsDirty: boolean;
  questionsSaveError: string;
  reconfirmNotice: GeoQuestionReconfirm | null;
  onChange: (next: PreparationQuestion[]) => void;
  onFetchGeo: (refresh?: boolean) => void;
  onRecommend: () => Promise<PatientInsightResult | null>;
  onSuggestQuestions: () => Promise<boolean>;
  onDismissReconfirm: () => void;
  onBack: () => void;
  onNext: () => void;
}

const BATCH_SIZE = 5;
const PAGE_SIZE = 8;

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

export function WizardStepTwo({
  prep,
  meta,
  geoMessage,
  busyKey,
  savingQuestions,
  questionsDirty,
  questionsSaveError,
  reconfirmNotice,
  onChange,
  onFetchGeo,
  onRecommend,
  onSuggestQuestions,
  onDismissReconfirm,
  onBack,
  onNext,
}: WizardStepTwoProps) {
  const [batchIndex, setBatchIndex] = useState(0);
  const [expandedReasonId, setExpandedReasonId] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customText, setCustomText] = useState("");
  const [customError, setCustomError] = useState("");
  const [allOpen, setAllOpen] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [category, setCategory] = useState("");
  const [productFilter, setProductFilter] = useState("");
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [recommendError, setRecommendError] = useState("");
  const customInputRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(() => selectedQuestions(prep), [prep]);
  const selectedCount = selected.length;
  const geo = prep.geo;
  const geoState =
    geo.status ||
    meta?.geo.status ||
    (geo.connected || meta?.geo.connected ? "connected" : "unconfigured");
  const geoConnected = Boolean(geo.connected || meta?.geo.connected);
  const conversations = prep.questions;
  const geoQuestions = useMemo(
    () => conversations.filter((question: PreparationQuestion) => question.source === "geo"),
    [conversations],
  );
  const insight = prep.patientInsight;
  const recommendedItems = useMemo(() => {
    const map = new Map<string, PreparationQuestion>();
    conversations.forEach((question: PreparationQuestion) => map.set(question.id, question));
    const items: Array<{ question: PreparationQuestion; item: PatientInsightQuestion }> = [];
    const seen = new Set<string>();
    (insight?.recommendedQuestions || []).forEach((item: PatientInsightQuestion) => {
      const question = map.get(item.questionId);
      if (!question || seen.has(question.id)) return;
      seen.add(question.id);
      items.push({ question, item });
    });
    return items.slice(0, 5);
  }, [conversations, insight]);
  const recommendedById = useMemo(() => {
    const map = new Map<string, PatientInsightQuestion>();
    recommendedItems.forEach(({ question, item }) => map.set(question.id, item));
    return map;
  }, [recommendedItems]);
  const recommendedIds = useMemo(
    () => recommendedItems.map(({ question }) => question.id),
    [recommendedItems],
  );
  const recommendedSet = useMemo(() => new Set(recommendedIds), [recommendedIds]);

  const rotatedPool = useMemo(() => {
    const recommendedQuestions = conversations.filter((question: PreparationQuestion) =>
      recommendedSet.has(question.id),
    );
    const others = conversations.filter(
      (question: PreparationQuestion) => !recommendedSet.has(question.id),
    );
    return [...others, ...recommendedQuestions];
  }, [conversations, recommendedSet]);
  const rotatedBatches = Math.max(1, Math.ceil(rotatedPool.length / BATCH_SIZE));
  const displayedQuestions = useMemo(() => {
    if (batchIndex === 0 && recommendedItems.length) {
      return recommendedItems.map(({ question }) => question);
    }
    if (!rotatedPool.length) return [];
    const normalized = ((batchIndex - (recommendedItems.length ? 1 : 0)) % rotatedBatches + rotatedBatches) % rotatedBatches;
    const start = normalized * BATCH_SIZE;
    return rotatedPool.slice(start, start + BATCH_SIZE);
  }, [batchIndex, recommendedItems, rotatedBatches, rotatedPool]);

  const categories = useMemo(
    () =>
      uniqueStrings([
        ...conversations.map((question: PreparationQuestion) => question.category || "其他"),
        ...(prep.geo.categories || []),
      ]).slice(0, 30),
    [conversations, prep.geo.categories],
  );
  const products = useMemo(
    () =>
      uniqueStrings([
        ...(prep.coreInfo.productName ? [prep.coreInfo.productName] : []),
        ...conversations.map((question: PreparationQuestion) => question.productName || ""),
      ]),
    [conversations, prep.coreInfo.productName],
  );
  const filteredAll = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    return conversations.filter((question: PreparationQuestion) => {
      if (category && (question.category || "其他") !== category) return false;
      if (productFilter && (question.productName || "") !== productFilter) return false;
      if (needle && !`${question.text} ${question.category || ""}`.toLowerCase().includes(needle)) {
        return false;
      }
      return true;
    });
  }, [category, conversations, keyword, productFilter]);
  const totalPages = Math.max(1, Math.ceil(filteredAll.length / PAGE_SIZE));
  useEffect(() => {
    setPage(1);
  }, [keyword, category, productFilter, allOpen]);
  const pageSafe = Math.min(page, totalPages);
  const pageItems = filteredAll.slice((pageSafe - 1) * PAGE_SIZE, pageSafe * PAGE_SIZE);
  const detailQuestion = detailId
    ? conversations.find((question: PreparationQuestion) => question.id === detailId) || null
    : null;
  const detailRecommendation = detailQuestion ? recommendedById.get(detailQuestion.id) || null : null;

  const toggle = (id: string): void => {
    onChange(
      conversations.map((question: PreparationQuestion) =>
        question.id === id ? { ...question, selected: !question.selected } : question,
      ),
    );
  };

  const adoptRecommendations = (): void => {
    const ids = recommendedIds.length
      ? recommendedIds
      : displayedQuestions.slice(0, BATCH_SIZE).map((question: PreparationQuestion) => question.id);
    if (!ids.length) return;
    const idSet = new Set(ids);
    onChange(
      conversations.map((question: PreparationQuestion) =>
        idSet.has(question.id) ? { ...question, selected: true } : question,
      ),
    );
  };

  const addCustom = (): void => {
    const text = customText.trim().slice(0, 300);
    if (!text) return;
    if (conversations.some((question: PreparationQuestion) => question.text.trim() === text)) {
      setCustomError("这个问题已经在列表里了");
      return;
    }
    setCustomError("");
    const productId = prep.coreInfo.productId.trim();
    const question: PreparationQuestion = {
      id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      text,
      questionText: text,
      source: "manual",
      dataSource: "manual",
      selected: true,
      category: "其他",
      ...(productId ? { productId } : {}),
      ...(prep.coreInfo.productName.trim() ? { productName: prep.coreInfo.productName.trim() } : {}),
      ...(prep.coreInfo.diseaseArea.trim() ? { diseaseArea: prep.coreInfo.diseaseArea.trim() } : {}),
    };
    onChange([...conversations, question]);
    setCustomText("");
    setCustomOpen(false);
  };

  const generateAiSuggestions = async (): Promise<void> => {
    if (suggesting || busyKey) return;
    setSuggesting(true);
    setRecommendError("");
    try {
      const ok = await onSuggestQuestions();
      if (!ok) setRecommendError("AI建议问题生成失败，请稍后重试或手动添加问题");
    } finally {
      setSuggesting(false);
    }
  };

  const handleRecommend = async (): Promise<void> => {
    if (busyKey) return;
    setRecommendError("");
    try {
      const result = await onRecommend();
      if (!result) setRecommendError("AI推荐暂不可用，请稍后重试或直接选择问题");
      else if (!result.recommendedQuestions.length && result.note) setRecommendError(result.note);
    } catch (error) {
      setRecommendError(error instanceof Error ? error.message : "AI推荐暂不可用");
    }
  };

  const cycleBatch = (): void => {
    if (rotatedBatches <= 1 && recommendedItems.length === 0) {
      void handleRecommend();
      return;
    }
    setExpandedReasonId(null);
    setBatchIndex((value) => value + 1);
    if (rotatedBatches <= 1) void handleRecommend();
  };

  const selectPage = (checked: boolean): void => {
    const pageIds = new Set(pageItems.map((question: PreparationQuestion) => question.id));
    onChange(
      conversations.map((question: PreparationQuestion) =>
        pageIds.has(question.id) ? { ...question, selected: checked } : question,
      ),
    );
  };

  const hasGeo = geoQuestions.length > 0;
  const busy = Boolean(busyKey) || savingQuestions;
  const recommending = busyKey === "recommend" || (Boolean(insight) === false && busyKey === "recommend");
  const aiBusy = suggesting || busyKey === "suggest";
  const allRecommendedSelected =
    recommendedIds.length > 0 && recommendedIds.every((id: string) => {
      const question = conversations.find((item: PreparationQuestion) => item.id === id);
      return question?.selected === true;
    });
  const statusLabel =
    GEO_CONNECTION_STATE_LABELS[geoState] || (geoConnected ? "连接正常" : "未配置");

  return (
    <div className="wz-step wz-step-two">
      <header className="wz-step-head">
        <h1>患者关心什么？</h1>
        <p>噜噜已根据你的创作需求推荐相关问题，选择本次视频希望回答的问题。</p>
      </header>

      {!hasGeo ? (
        <div className="wz-geo-hint" role="status">
          <div className="wz-geo-hint-copy">
            <strong>暂未获取到GEO问题，噜噜可以根据创作需求提供参考问题。</strong>
            <span>
              {geoMessage ||
                geo.message ||
                meta?.geo.message ||
                (prep.coreInfo.productId
                  ? `GEO 监测系统${statusLabel}，可重试获取或使用 AI 建议问题。`
                  : "选择具体产品后会自动读取 GEO 问题库；也可以使用 AI 建议或手动添加。")}
            </span>
          </div>
          <div className="wz-geo-hint-actions">
            <button
              type="button"
              className="wz-btn wz-btn-secondary"
              onClick={() => {
                void generateAiSuggestions();
              }}
              disabled={busy || aiBusy}
              aria-busy={aiBusy}
            >
              <Icon name="spark" size={14} />
              {aiBusy ? "生成中…" : "AI生成建议问题"}
            </button>
            <button
              type="button"
              className="wz-btn wz-btn-ghost"
              onClick={() => {
                setCustomOpen(true);
                window.setTimeout(() => customInputRef.current?.focus(), 30);
              }}
              disabled={busy}
            >
              手动添加问题
            </button>
            <button
              type="button"
              className="wz-btn wz-btn-ghost"
              onClick={() => onFetchGeo(true)}
              disabled={busy || busyKey === "geo"}
              aria-busy={busyKey === "geo"}
            >
              <Icon name="refresh" size={14} />
              {busyKey === "geo" ? "获取中…" : "重试获取GEO问题"}
            </button>
          </div>
        </div>
      ) : (
        <div className="wz-geo-line">
          <span className="wz-geo-dot" aria-hidden="true" />
          <span>
            GEO问题库已加载 {geoQuestions.length} 条
            {geo.lastSyncAt
              ? ` · 更新于 ${new Date(geo.lastSyncAt).toLocaleDateString("zh-CN")}`
              : ""}
            ，噜噜会从中推荐最相关的问题。
          </span>
        </div>
      )}

      {recommendError ? (
        <p className="wz-field-error" role="alert">
          {recommendError}
        </p>
      ) : null}
      {questionsSaveError ? (
        <p className="wz-field-error" role="alert">
          {questionsSaveError}
        </p>
      ) : null}

      {!conversations.length && !busy ? (
        <div className="wz-question-empty">
          <p>还没有可推荐的患者问题。</p>
          <button
            type="button"
            className="wz-btn wz-btn-secondary"
            onClick={() => {
              void generateAiSuggestions();
            }}
            disabled={aiBusy}
            aria-busy={aiBusy}
          >
            <Icon name="spark" size={14} />
            {aiBusy ? "正在生成…" : "让噜噜生成参考问题"}
          </button>
        </div>
      ) : null}

      {recommending && !conversations.length ? (
        <div className="wz-q-skeleton" aria-label="正在分析并推荐患者问题" aria-busy="true">
          {[0, 1, 2].map((item) => (
            <div key={item} className="wz-q-skeleton-card">
              <span />
              <span />
            </div>
          ))}
        </div>
      ) : null}

      {displayedQuestions.length ? (
        <div className="wz-q-list" role="group" aria-label="推荐患者问题">
          {displayedQuestions.map((question: PreparationQuestion) => {
            const recommendation = recommendedById.get(question.id);
            const recommended = Boolean(recommendation);
            const reasonOpen = expandedReasonId === question.id;
            return (
              <div
                key={question.id}
                className={`wz-q-card ${question.selected ? "is-selected" : ""}`}
              >
                <div className="wz-q-card-row">
                  <button
                    type="button"
                    className="wz-q-card-main"
                    onClick={() => toggle(question.id)}
                    aria-pressed={question.selected}
                    aria-label={`${question.selected ? "取消选择" : "选择"}患者问题：${question.text}`}
                    disabled={savingQuestions}
                  >
                    <span className="wz-q-check" aria-hidden="true">
                      {question.selected ? <Icon name="checkMark" size={13} /> : null}
                    </span>
                    <span className="wz-q-text">{question.text}</span>
                    <span className="wz-q-badges">
                      {recommended ? (
                        <span className="wz-q-badge is-ai">AI推荐</span>
                      ) : null}
                      <span className={`wz-q-badge source-${question.source}`}>
                        {QUESTION_SOURCE_LABELS[question.source]}
                      </span>
                    </span>
                  </button>
                  {recommendation ? (
                    <button
                      type="button"
                      className="wz-q-reason-toggle"
                      onClick={() =>
                        setExpandedReasonId((current) =>
                          current === question.id ? null : question.id,
                        )
                      }
                      aria-expanded={reasonOpen}
                      aria-label={`${reasonOpen ? "收起" : "查看"}推荐理由`}
                      title="查看推荐理由"
                    >
                      <Icon name="chevron" size={14} className={reasonOpen ? "is-open" : ""} />
                    </button>
                  ) : null}
                </div>
                {reasonOpen && recommendation ? (
                  <div className="wz-q-reason">
                    <p>
                      <b>推荐理由：</b>
                      {recommendation.recommendationReason}
                    </p>
                    {recommendation.patientIntent ? (
                      <p>
                        <b>患者潜在需求：</b>
                        {recommendation.patientIntent}
                      </p>
                    ) : null}
                    {recommendation.knowledgeGap ? (
                      <p>
                        <b>认知缺口：</b>
                        {recommendation.knowledgeGap}
                      </p>
                    ) : null}
                    {recommendation.suggestedAngle ? (
                      <p>
                        <b>患教切入点：</b>
                        {recommendation.suggestedAngle}
                      </p>
                    ) : null}
                    {recommendation.requiresAdditionalEvidence ? (
                      <p className="is-warn">需补充医学资料后再作为正式医学依据。</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {recommending && conversations.length > 0 && !insight ? (
        <div className="wz-q-skeleton" aria-label="正在分析并推荐患者问题" aria-busy="true">
          {[0, 1].map((item) => (
            <div key={item} className="wz-q-skeleton-card">
              <span />
              <span />
            </div>
          ))}
        </div>
      ) : null}

      <div className="wz-q-tools">
        <button
          type="button"
          className="wz-link-btn"
          onClick={cycleBatch}
          disabled={busy}
        >
          <Icon name="refresh" size={13} />
          换一批
        </button>
        <button
          type="button"
          className="wz-link-btn"
          onClick={() => setAllOpen(true)}
          disabled={!conversations.length}
        >
          <Icon name="file" size={13} />
          查看全部问题{conversations.length ? `（${conversations.length}）` : ""}
        </button>
        <button
          type="button"
          className="wz-link-btn"
          onClick={() => {
            setCustomOpen((value) => !value);
            window.setTimeout(() => customInputRef.current?.focus(), 30);
          }}
        >
          <Icon name="plus" size={13} />
          添加自定义问题
        </button>
        {recommendedIds.length ? (
          <button
            type="button"
            className="wz-link-btn wz-adopt-btn"
            onClick={adoptRecommendations}
            disabled={busy || allRecommendedSelected}
          >
            <Icon name="checkMark" size={13} />
            {allRecommendedSelected ? "已采用推荐" : "采用推荐"}
          </button>
        ) : null}
      </div>

      {customOpen ? (
        <div className="wz-custom-form">
          <input
            ref={customInputRef}
            value={customText}
            onChange={(event) => {
              setCustomText(event.target.value);
              if (customError) setCustomError("");
            }}
            placeholder="输入患者关心的问题，例如：长期用药需要注意什么？"
            maxLength={300}
            disabled={savingQuestions}
            aria-label="自定义患者问题"
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                addCustom();
              }
            }}
          />
          <button
            type="button"
            className="wz-btn wz-btn-secondary"
            onClick={addCustom}
            disabled={!customText.trim() || savingQuestions}
          >
            添加
          </button>
        </div>
      ) : null}
      {customError ? (
        <p className="wz-field-error" role="alert">
          {customError}
        </p>
      ) : null}

      <footer className="wz-actions wz-actions-split">
        <button
          type="button"
          className="wz-btn wz-btn-ghost wz-back-btn"
          onClick={onBack}
          disabled={busy}
        >
          <Icon name="chevron" size={16} className="wz-chevron-back" />
          上一步
        </button>
        <div className="wz-actions-right">
          <span className="wz-selected-count" aria-live="polite">
            {savingQuestions
              ? "正在保存选择…"
              : questionsDirty
                ? `已选择 ${selectedCount} 条问题 · 保存中`
                : `已选择 ${selectedCount} 条问题`}
            {selectedCount > 0 && selectedCount <= 1 ? "（建议 1～5 条）" : ""}
          </span>
          <button
            type="button"
            className="wz-btn wz-btn-primary wz-next-btn"
            onClick={onNext}
            disabled={selectedCount === 0 || busy}
            title={selectedCount === 0 ? "请至少选择或添加 1 条患者问题" : undefined}
          >
            下一步
            <Icon name="chevron" size={16} />
          </button>
        </div>
      </footer>

      {allOpen ? (
        <Modal
          title="全部患者问题"
          onClose={() => setAllOpen(false)}
          className="wz-all-questions-dialog"
        >
          <div className="wz-all-q">
            <div className="wz-all-q-filters">
              <label className="wz-input-wrap">
                <span className="sr-only">搜索患者问题</span>
                <input
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder="搜索患者问题"
                  maxLength={100}
                />
              </label>
              <select
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                aria-label="按分类筛选"
              >
                <option value="">全部分类</option>
                {categories.map((item: string) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
              <select
                value={productFilter}
                onChange={(event) => setProductFilter(event.target.value)}
                aria-label="按产品筛选"
              >
                <option value="">全部产品</option>
                {products.map((item: string) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
            <div className="wz-all-q-batch">
              <span>共 {filteredAll.length} 条</span>
              <div>
                <button
                  type="button"
                  className="wz-link-btn"
                  onClick={() => selectPage(true)}
                  disabled={!pageItems.length}
                >
                  选择本页
                </button>
                <button
                  type="button"
                  className="wz-link-btn"
                  onClick={() => selectPage(false)}
                  disabled={!pageItems.length}
                >
                  取消本页
                </button>
              </div>
            </div>
            <div className="wz-all-q-list">
              {pageItems.length ? (
                pageItems.map((question: PreparationQuestion) => (
                  <div key={question.id} className="wz-all-q-item">
                    <label className="wz-all-q-row">
                      <input
                        type="checkbox"
                        checked={question.selected}
                        onChange={() => toggle(question.id)}
                        aria-label={`选择患者问题：${question.text}`}
                      />
                      <span className="wz-all-q-copy">
                        <strong>{question.text}</strong>
                        <span>
                          <em className={`wz-q-badge source-${question.source}`}>
                            {QUESTION_SOURCE_LABELS[question.source]}
                          </em>
                          {question.category ? <i>{question.category}</i> : null}
                        </span>
                      </span>
                    </label>
                    <button
                      type="button"
                      className="wz-link-btn"
                      onClick={() =>
                        setDetailId((current) => (current === question.id ? null : question.id))
                      }
                      aria-expanded={detailId === question.id}
                    >
                      {detailId === question.id ? "收起" : "详情"}
                    </button>
                  </div>
                ))
              ) : (
                <p className="wz-empty-note">没有符合条件的问题，试试调整搜索或筛选条件。</p>
              )}
            </div>
            {detailQuestion ? (
              <div className="wz-all-q-detail">
                <strong>{detailQuestion.text}</strong>
                <dl>
                  <div>
                    <dt>问题来源</dt>
                    <dd>{QUESTION_SOURCE_LABELS[detailQuestion.source]}</dd>
                  </div>
                  <div>
                    <dt>关联产品</dt>
                    <dd>{detailQuestion.productName || prep.coreInfo.productName || "—"}</dd>
                  </div>
                  <div>
                    <dt>问题分类</dt>
                    <dd>{detailQuestion.category || "其他"}</dd>
                  </div>
                  {detailQuestion.geoQuestionId ? (
                    <div>
                      <dt>GEO 问题 ID</dt>
                      <dd>{detailQuestion.geoQuestionId}</dd>
                    </div>
                  ) : null}
                  {detailQuestion.source === "geo" && typeof detailQuestion.covered === "boolean" ? (
                    <div>
                      <dt>GEO 覆盖情况</dt>
                      <dd>{detailQuestion.covered ? "已在 GEO 回答中覆盖" : "尚未覆盖"}</dd>
                    </div>
                  ) : null}
                </dl>
                {detailRecommendation ? (
                  <p>
                    <b>推荐理由：</b>
                    {detailRecommendation.recommendationReason}
                  </p>
                ) : null}
                <p className="wz-detail-note">
                  GEO 患者问题仅用于了解患者关切，不能直接作为医学证据；AI 建议和自定义问题均与 GEO 真实问题明确区分。
                </p>
                <button
                  type="button"
                  className="wz-link-btn"
                  onClick={() => setDetailId(null)}
                >
                  关闭详情
                </button>
              </div>
            ) : null}
            <div className="wz-all-q-pager">
              <button
                type="button"
                className="wz-btn wz-btn-ghost"
                onClick={() => setPage((value) => Math.max(1, value - 1))}
                disabled={pageSafe <= 1}
              >
                上一页
              </button>
              <span>
                第 {pageSafe} / {totalPages} 页
              </span>
              <button
                type="button"
                className="wz-btn wz-btn-ghost"
                onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
                disabled={pageSafe >= totalPages}
              >
                下一页
              </button>
            </div>
            <div className="wz-dialog-actions">
              <span>已选择 {selectedCount} 条问题</span>
              <button
                type="button"
                className="wz-btn wz-btn-secondary"
                onClick={() => setAllOpen(false)}
              >
                完成
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {reconfirmNotice ? (
        <Modal
          title="请重新确认患者关注问题"
          onClose={onDismissReconfirm}
          className="wz-reconfirm-dialog"
        >
          <div className="wz-confirm-dialog">
            <p>{reconfirmNotice.message}</p>
            {reconfirmNotice.removed.length ? (
              <ul>
                {reconfirmNotice.removed.map((item) => (
                  <li key={item.id}>
                    <em className={`wz-q-badge source-${item.source}`}>
                      {QUESTION_SOURCE_LABELS[item.source]}
                    </em>
                    <span>{item.text}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="wz-detail-note">
              不同产品的患者问题不会静默混用；请根据当前关联产品重新选择。
            </p>
            <div className="wz-dialog-actions">
              <button
                type="button"
                className="wz-btn wz-btn-secondary"
                onClick={onDismissReconfirm}
              >
                知道了，重新选择
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
