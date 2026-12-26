import { Icon } from "@/icons";

export interface Step00CorePoint {
  id: string;
  content: string;
}

interface Step00CoreModuleProps {
  coreInput: string;
  onCoreInput: (value: string) => void;
  points: Step00CorePoint[];
  onPointsChange: (next: Step00CorePoint[]) => void;
  onAnalyze: () => void;
  analyzing: boolean;
  canAnalyze: boolean;
  analyzeLabel: string;
  analyzeHint: string;
  highlighted?: boolean;
  disabled?: boolean;
}

export function Step00CoreModule({
  coreInput,
  onCoreInput,
  points,
  onPointsChange,
  onAnalyze,
  analyzing,
  canAnalyze,
  analyzeLabel,
  analyzeHint,
  highlighted = false,
  disabled = false,
}: Step00CoreModuleProps) {
  const updatePoint = (id: string, content: string): void => {
    onPointsChange(
      points.map((point) => (point.id === id ? { ...point, content } : point)),
    );
  };

  const removePoint = (id: string): void => {
    onPointsChange(points.filter((point) => point.id !== id));
  };

  const addPoint = (): void => {
    onPointsChange([
      ...points,
      { id: `manual-${Date.now()}-${points.length + 1}`, content: "" },
    ]);
  };

  return (
    <section
      id="s0-core"
      className={`s0-module${highlighted ? " is-located" : ""}`}
      aria-label="核心信息点"
      tabIndex={highlighted ? -1 : undefined}
    >
      <div className="s0-core-toolbar">
        <button
          type="button"
          className="s0-btn s0-btn-secondary s0-analyze-btn"
          onClick={onAnalyze}
          disabled={!canAnalyze || analyzing || disabled}
          aria-busy={analyzing}
        >
          <Icon name={analyzing ? "refresh" : "spark"} size={16} className={analyzing ? "wb-spin" : undefined} />
          {analyzing ? "正在整理…" : analyzeLabel}
        </button>
      </div>

      <div className="s0-core-input-wrap">
        <textarea
          className="s0-core-textarea"
          value={coreInput}
          onChange={(event) => onCoreInput(event.target.value)}
          placeholder="例如：希望患者了解长期规范治疗的重要性，以及日常生活中需要注意的问题。"
          rows={5}
          maxLength={12000}
          disabled={disabled}
          aria-label="核心信息点创作想法"
        />
        {analyzeHint ? <p className="s0-hint">{analyzeHint}</p> : null}
      </div>

      {points.length ? (
        <div className="s0-points" aria-label="核心信息点列表">
          <div className="s0-points-head">
            <strong>核心信息点</strong>
            <span>可以继续修改、删除或补充</span>
          </div>
          <ul className="s0-point-list">
            {points.map((point, index) => (
              <li key={point.id} className="s0-point-row">
                <span className="s0-point-num">{index + 1}</span>
                <input
                  value={point.content}
                  onChange={(event) => updatePoint(point.id, event.target.value)}
                  placeholder="输入希望患者了解的一条核心信息"
                  maxLength={300}
                  disabled={disabled}
                  aria-label={`核心信息点 ${index + 1}`}
                />
                <button
                  type="button"
                  className="s0-icon-btn"
                  onClick={() => removePoint(point.id)}
                  disabled={disabled}
                  aria-label={`删除核心信息点 ${index + 1}`}
                  title="删除这条信息点"
                >
                  <Icon name="close" size={15} />
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="s0-link-btn"
            onClick={addPoint}
            disabled={disabled}
          >
            <Icon name="plus" size={14} />
            添加一条核心信息点
          </button>
        </div>
      ) : null}
    </section>
  );
}
