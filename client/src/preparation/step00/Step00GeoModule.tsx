import { useEffect, useMemo, useState } from "react";
import {
  PREPARATION_SELECTED_QUESTION_LIMIT,
  QUESTION_SOURCE_LABELS,
  type PreparationProduct,
  type PreparationQuestion,
  type PreparationState,
} from "@shared/preparation";
import type { GeoQuestionReconfirm } from "@shared/geo";
import { Icon } from "@/icons";
import { CoreProductPicker } from "../CoreProductPicker";

interface Step00GeoModuleProps {
  prep: PreparationState;
  selectedProductId: string;
  selectedProductName: string;
  selectedDiseaseArea: string;
  onSelectProduct: (product: PreparationProduct) => void;
  onSelectGeneric: () => void;
  geoBusy: boolean;
  geoMessage: string;
  onFetchGeo: (refresh?: boolean) => void;
  questions: PreparationQuestion[];
  onToggleQuestion: (questionId: string, selected: boolean) => void;
  onBulkToggle: (questionIds: string[], selected: boolean) => void;
  onRecommend: () => void;
  recommendBusy: boolean;
  onApplyRecommendations: (questionIds: string[]) => void;
  onSuggestQuestions: () => void;
  suggestBusy: boolean;
  onAddCustomQuestion: (text: string, category: string) => void;
  onRemoveQuestion: (questionId: string) => void;
  questionsSaving: boolean;
  questionReconfirm: GeoQuestionReconfirm | null;
  onDismissReconfirm: () => void;
  highlighted?: boolean;
  disabled?: boolean;
  moduleOpen?: boolean;
}

type QuestionTab = "geo" | "ai" | "custom";

const PAGE_SIZE = 8;
const QUESTION_LIMIT = PREPARATION_SELECTED_QUESTION_LIMIT;

const QUESTION_TABS: Array<{ key: QuestionTab; label: string }> = [
  { key: "geo", label: "GEO 数据库问题" },
  { key: "ai", label: "AI 推荐问题" },
  { key: "custom", label: "自定义问题" },
];

export function Step00GeoModule({
  prep,
  selectedProductId,
  selectedProductName,
  selectedDiseaseArea,
  onSelectProduct,
  onSelectGeneric,
  geoBusy,
  geoMessage,
  onFetchGeo,
  questions,
  onToggleQuestion,
  onBulkToggle,
  onRecommend,
  recommendBusy,
  onApplyRecommendations,
  onSuggestQuestions,
  suggestBusy,
  onAddCustomQuestion,
  onRemoveQuestion,
  questionsSaving,
  questionReconfirm,
  onDismissReconfirm,
  highlighted = false,
  disabled = false,
  moduleOpen = false,
}: Step00GeoModuleProps) {
  const [activeTab, setActiveTab] = useState<QuestionTab>("geo");
  const [keyword, setKeyword] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  useEffect(() => {
    if (moduleOpen) setAdvancedOpen(false);
  }, [moduleOpen]);
  const [expanded, setExpanded] = useState(false);
  const [recommendOpen, setRecommendOpen] = useState(true);
  const [customText, setCustomText] = useState("");
  const [customCategory, setCustomCategory] = useState("");
  const [customError, setCustomError] = useState("");
  const productId = selectedProductId.trim();
  const genericSelected = !productId;

  const matchesProduct = (question: PreparationQuestion): boolean =>
    !productId || !question.productId || question.productId === productId;

  const geoQuestions = useMemo(() => {
    if (!productId) return [];
    return questions.filter(
      (question: PreparationQuestion) =>
        question.source === "geo" && matchesProduct(question),
    );
  }, [productId, questions]);

  const aiQuestions = useMemo(
    () =>
      questions.filter(
        (question: PreparationQuestion) =>
          (question.source === "ai" || question.source === "system") &&
          matchesProduct(question),
      ),
    [productId, questions],
  );

  const customQuestions = useMemo(
    () =>
      questions.filter(
        (question: PreparationQuestion) =>
          question.source === "manual" && matchesProduct(question),
      ),
    [productId, questions],
  );

  const activeQuestions = useMemo(() => {
    if (activeTab === "geo") return geoQuestions;
    if (activeTab === "ai") return aiQuestions;
    return customQuestions;
  }, [activeTab, aiQuestions, customQuestions, geoQuestions]);

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    if (!needle) return activeQuestions;
    return activeQuestions.filter(
      (question: PreparationQuestion) =>
        question.text.toLowerCase().includes(needle) ||
        (question.category || "").toLowerCase().includes(needle),
    );
  }, [activeQuestions, keyword]);

  const selectedCount = useMemo(
    () => questions.filter((question: PreparationQuestion) => question.selected).length,
    [questions],
  );
  const limitReached = selectedCount >= QUESTION_LIMIT;
  const visible = expanded ? filtered : filtered.slice(0, PAGE_SIZE);
  const visibleSelected = filtered.filter((question: PreparationQuestion) => question.selected).length;

  const recommendationItems = useMemo(() => {
    const byId = new Map(geoQuestions.map((question: PreparationQuestion) => [question.id, question]));
    const items: Array<{ question: PreparationQuestion; reason: string }> = [];
    for (const item of prep.patientInsight?.recommendedQuestions || []) {
      const question = byId.get(item.questionId);
      if (!question) continue;
      items.push({
        question,
        reason: item.recommendationReason || item.suggestedAngle || "与当前创作方向相关",
      });
    }
    return items.slice(0, 5);
  }, [geoQuestions, prep.patientInsight?.recommendedQuestions]);

  const recommendationIds = recommendationItems.map(({ question }) => question.id);
  const hasUnselectedRecommendation = recommendationIds.some(
    (id) => !questions.find((question: PreparationQuestion) => question.id === id)?.selected,
  );

  const changeTab = (next: QuestionTab): void => {
    setActiveTab(next);
    setKeyword("");
    setExpanded(false);
    setCustomError("");
  };

  const toggleAdvanced = (): void => {
    if (advancedOpen) setKeyword("");
    setAdvancedOpen((value) => !value);
  };

  const selectFiltered = (): void => {
    const remaining = Math.max(0, QUESTION_LIMIT - selectedCount);
    if (!remaining) return;
    const ids = filtered
      .filter((question: PreparationQuestion) => !question.selected)
      .slice(0, remaining)
      .map((question: PreparationQuestion) => question.id);
    if (ids.length) onBulkToggle(ids, true);
  };

  const submitCustomQuestion = (): void => {
    const text = customText.trim().slice(0, 300);
    if (!text) {
      setCustomError("请输入患者关心的问题");
      return;
    }
    if (
      questions.some(
        (question: PreparationQuestion) =>
          (question.text ?? "").trim().toLowerCase() === text.toLowerCase(),
      )
    ) {
      setCustomError("这个问题已经在列表里了");
      return;
    }
    setCustomError("");
    onAddCustomQuestion(text, customCategory.trim().slice(0, 40) || "其他");
    setCustomText("");
    setCustomCategory("");
  };

  return (
    <section
      id="s0-geo"
      className={`s0-module${highlighted ? " is-located" : ""}`}
      aria-label="GEO 已有产品及问题"
      tabIndex={highlighted ? -1 : undefined}
    >
      <div className="s0-geo-product-row">
        <CoreProductPicker
          selectedId={genericSelected ? "" : selectedProductId}
          selectedName={genericSelected ? "暂不选择产品" : selectedProductName}
          selectedDiseaseArea={selectedDiseaseArea}
          disabled={disabled}
          busy={geoBusy}
          onSelect={onSelectProduct}
          allowGeneric
          genericSelected={genericSelected}
          onSelectGeneric={onSelectGeneric}
          placeholder="搜索并选择 GEO 已有产品（也可以跳过）"
          hideManualProductId
        />
        {!genericSelected ? (
          <button
            type="button"
            className="s0-btn s0-btn-ghost"
            onClick={() => onFetchGeo(true)}
            disabled={geoBusy || disabled}
            aria-busy={geoBusy}
          >
            <Icon name="refresh" size={15} className={geoBusy ? "wb-spin" : undefined} />
            {geoBusy ? "获取中…" : "刷新 GEO 问题"}
          </button>
        ) : null}
      </div>

      {genericSelected ? (
        <p className="s0-hint">
          没有对应 GEO 产品时可以跳过；也可以切换到 AI 推荐问题或自定义问题继续准备。
        </p>
      ) : geoMessage ? (
        <p className="s0-geo-message" role="status">{geoMessage}</p>
      ) : null}

      {questionReconfirm ? (
        <div className="s0-inline-notice is-warn" role="status">
          <span>{questionReconfirm.message}</span>
          <button type="button" className="s0-link-btn" onClick={onDismissReconfirm}>
            知道了
          </button>
        </div>
      ) : null}

      <div className="s0-questions">
        <div className="s0-question-tabs" role="tablist" aria-label="患者问题来源">
          {QUESTION_TABS.map((tab) => {
            const count =
              tab.key === "geo"
                ? geoQuestions.length
                : tab.key === "ai"
                  ? aiQuestions.length
                  : customQuestions.length;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.key}
                className={`s0-question-tab${activeTab === tab.key ? " is-active" : ""}`}
                onClick={() => changeTab(tab.key)}
              >
                {tab.label}
                <span>{count}</span>
              </button>
            );
          })}
        </div>

        <div className="s0-questions-toolbar">
          <div className="s0-questions-meta">
            <span>已选择 {selectedCount}/{QUESTION_LIMIT} 个</span>
            {questionsSaving ? <span className="s0-saving">保存中…</span> : null}
          </div>
          <div className="s0-questions-tools">
            {activeTab === "geo" ? (
              <button
                type="button"
                className="s0-btn s0-btn-secondary s0-recommend-btn"
                onClick={onRecommend}
                disabled={disabled || recommendBusy || !geoQuestions.length}
                aria-busy={recommendBusy}
              >
                <Icon
                  name={recommendBusy ? "refresh" : "spark"}
                  size={15}
                  className={recommendBusy ? "wb-spin" : undefined}
                />
                {recommendBusy ? "正在推荐…" : "噜噜智能推荐"}
              </button>
            ) : null}
            <button
              type="button"
              className="s0-adv-toggle"
              aria-expanded={advancedOpen}
              aria-controls="s0-geo-advanced"
              onClick={toggleAdvanced}
            >
              {advancedOpen ? "收起高级选项" : "高级选项"}
              <Icon name="chevron" size={14} className="s0-adv-chevron" />
            </button>
          </div>
        </div>

        <div id="s0-geo-advanced" className="s0-geo-advanced" hidden={!advancedOpen}>
          <label className="s0-search">
            <Icon name="search" size={15} />
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜索当前来源的问题"
              maxLength={80}
              disabled={disabled}
              aria-label="搜索患者问题"
            />
          </label>
          {filtered.length ? (
            <div className="s0-questions-bulk">
              <button
                type="button"
                className="s0-link-btn"
                onClick={selectFiltered}
                disabled={disabled || limitReached || visibleSelected === filtered.length}
              >
                全选当前 {filtered.length} 条
              </button>
              <button
                type="button"
                className="s0-link-btn"
                onClick={() =>
                  onBulkToggle(
                    filtered
                      .filter((question: PreparationQuestion) => question.selected)
                      .map((question: PreparationQuestion) => question.id),
                    false,
                  )
                }
                disabled={disabled || visibleSelected === 0}
              >
                取消全选
              </button>
            </div>
          ) : null}
        </div>

        {selectedCount > QUESTION_LIMIT ? (
          <p className="s0-question-limit is-warn" role="status">
            当前已选择超过 {QUESTION_LIMIT} 个患者问题，请取消多余选项，最多保留 {QUESTION_LIMIT} 个。
          </p>
        ) : limitReached ? (
          <p className="s0-question-limit" role="status">
            最多选择 {QUESTION_LIMIT} 个患者问题；如需更换，请先取消一个已选问题。
          </p>
        ) : null}

        {activeTab === "ai" ? (
          <div className="s0-ai-tools">
            <div>
              <strong>AI 推荐问题</strong>
              <p>根据当前创作需求生成参考问题，不代表真实 GEO 数据，最多选择 {QUESTION_LIMIT} 个。</p>
            </div>
            <button
              type="button"
              className="s0-btn s0-btn-secondary"
              onClick={onSuggestQuestions}
              disabled={disabled || suggestBusy}
              aria-busy={suggestBusy}
            >
              <Icon
                name={suggestBusy ? "refresh" : "spark"}
                size={15}
                className={suggestBusy ? "wb-spin" : undefined}
              />
              {suggestBusy ? "正在生成…" : "生成 AI 推荐问题"}
            </button>
          </div>
        ) : null}

        {activeTab === "custom" ? (
          <div className="s0-custom-question">
            <div className="s0-custom-question-row">
              <input
                value={customText}
                onChange={(event) => {
                  setCustomText(event.target.value);
                  if (customError) setCustomError("");
                }}
                placeholder="输入患者关心的问题，例如：用药期间需要注意什么？"
                maxLength={300}
                disabled={disabled}
                aria-label="自定义患者问题"
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    submitCustomQuestion();
                  }
                }}
              />
              <input
                value={customCategory}
                onChange={(event) => setCustomCategory(event.target.value)}
                placeholder="分类（可选）"
                maxLength={40}
                disabled={disabled}
                aria-label="自定义问题分类"
              />
              <button
                type="button"
                className="s0-btn s0-btn-secondary"
                onClick={submitCustomQuestion}
                disabled={disabled || !customText.trim()}
              >
                添加问题
              </button>
            </div>
            {customError ? (
              <p className="s0-error" role="alert">{customError}</p>
            ) : (
              <p className="s0-hint">
                自定义问题仅作为患者关切线索，会明确标注为自定义来源。
                {limitReached ? ` 当前已选满 ${QUESTION_LIMIT} 个，新增问题会先保持未选状态。` : ""}
              </p>
            )}
          </div>
        ) : null}

        {filtered.length ? (
          <>
            {activeTab === "geo" && recommendationItems.length ? (
              <div className="s0-recommend-box">
                <div className="s0-recommend-head">
                  <strong>噜噜建议优先关注</strong>
                  <button
                    type="button"
                    className="s0-link-btn"
                    onClick={() => setRecommendOpen((value) => !value)}
                    aria-expanded={recommendOpen}
                  >
                    {recommendOpen ? "收起" : "展开"}
                  </button>
                </div>
                {recommendOpen ? (
                  <>
                    <ul className="s0-recommend-list">
                      {recommendationItems.map(({ question, reason }) => (
                        <li key={question.id}>
                          <span>{question.text}</span>
                          <small>{reason}</small>
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      className="s0-btn s0-btn-secondary"
                      onClick={() => onApplyRecommendations(recommendationIds)}
                      disabled={disabled || limitReached || !hasUnselectedRecommendation}
                    >
                      采用推荐问题
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}

            <ul className="s0-question-list" aria-label="患者问题列表">
              {visible.map((question: PreparationQuestion) => (
                <li key={question.id} className="s0-question-row">
                  <label>
                    <input
                      type="checkbox"
                      checked={question.selected}
                      onChange={(event) =>
                        onToggleQuestion(question.id, event.target.checked)
                      }
                      disabled={disabled || (limitReached && !question.selected)}
                    />
                    <span className="s0-question-text">{question.text}</span>
                  </label>
                  <div className="s0-question-tags">
                    {question.source === "geo" && question.covered === false ? (
                      <span className="s0-source-tag source-muted">GEO 未覆盖</span>
                    ) : null}
                    <span className={`s0-source-tag source-${question.source}`}>
                      {QUESTION_SOURCE_LABELS[question.source] || question.source}
                    </span>
                    {question.source === "manual" ? (
                      <button
                        type="button"
                        className="s0-link-btn"
                        onClick={() => onRemoveQuestion(question.id)}
                        disabled={disabled}
                        aria-label={`移除自定义问题：${question.text}`}
                      >
                        移除
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>

            {filtered.length > PAGE_SIZE ? (
              <button
                type="button"
                className="s0-link-btn s0-expand-btn"
                onClick={() => setExpanded((value) => !value)}
              >
                {expanded ? "收起问题列表" : `展开更多（还有 ${filtered.length - PAGE_SIZE} 条）`}
              </button>
            ) : null}
          </>
        ) : (
          <p className="s0-hint">
            {activeQuestions.length
              ? "没有找到匹配的患者问题，可以换个关键词试试。"
              : activeTab === "geo"
                ? !productId
                  ? "请先选择关联产品，系统会默认从 GEO 数据库加载该产品的患者问题；也可以切换到 AI 推荐或自定义问题。"
                  : geoBusy
                    ? "正在从 GEO 数据库获取患者问题…"
                    : geoMessage || "当前产品暂无 GEO 数据库问题，可以切换到 AI 推荐或自定义问题。"
                : activeTab === "ai"
                  ? "还没有 AI 推荐问题，点击上方「生成 AI 推荐问题」获取参考问题。"
                  : "还没有自定义问题，在上方输入患者关心的问题即可添加。"}
          </p>
        )}
      </div>
    </section>
  );
}
