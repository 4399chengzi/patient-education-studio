import { Icon } from "@/icons";
import type { ScriptPlan } from "@/types/workshop";

export interface ScriptReaderProps {
  plan: ScriptPlan;
  activeSceneIndex: number;
  showAllScenes: boolean;
  confirmingIndex: number | null;
  saving: boolean;
  onSelectScene: (index: number) => void;
  onToggleAllScenes: () => void;
  onConfirmVerification: (index: number) => void;
}

export function ScriptReader({
  plan,
  activeSceneIndex,
  showAllScenes,
  confirmingIndex,
  saving,
  onSelectScene,
  onToggleAllScenes,
  onConfirmVerification,
}: ScriptReaderProps) {
  const scenes = plan.scenes || [];
  const safeIndex = Math.min(Math.max(activeSceneIndex, 0), Math.max(scenes.length - 1, 0));
  const visibleScenes = showAllScenes
    ? scenes.map((scene, index) => ({ scene, index }))
    : scenes[safeIndex]
      ? [{ scene: scenes[safeIndex], index: safeIndex }]
      : [];
  const characters = plan.characterBible || [];
  const medicalBoundaries = plan.medicalBoundaries || [];
  const verificationItems = plan.verificationItems || [];
  const pendingVerification = verificationItems.filter((_, index) => !plan.verificationConfirmed?.[index]).length;

  return (
    <article className="script-result">
      {plan.logline ? <p className="script-logline">{plan.logline}</p> : null}

      {plan.synopsis ? (
        <section className="script-summary" aria-label="故事梗概">
          <span className="script-section-label">故事梗概</span>
          <p>{plan.synopsis}</p>
        </section>
      ) : null}

      {characters.length > 0 && (
        <section className="script-characters-section" aria-label="人物设定">
          <header className="script-section-head">
            <h3>人物设定</h3>
            <span>{characters.length} 位角色</span>
          </header>
          <div className="script-characters">
            {characters.map((character, index) => (
              <article className="script-character-card" key={character.id || `${character.name}-${index}`}>
                <header>
                  <strong>{character.name}</strong>
                  {character.role ? <span>{character.role}</span> : null}
                </header>
                {character.profile ? <p>{character.profile}</p> : null}
                {character.voice ? (
                  <div className="script-character-voice">
                    <Icon name="mic" size={14} />
                    <span>{character.voice}</span>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        </section>
      )}

      {scenes.length > 0 && (
        <section className="script-scenes-section" aria-label="分场剧本">
          <div className="script-scene-tabs">
            <div className="script-scene-tab-scroll" role="tablist" aria-label="分场切换">
              {scenes.map((scene, index) => {
                const active = !showAllScenes && safeIndex === index;
                return (
                  <button
                    key={scene.id || `${scene.title}-${index}`}
                    type="button"
                    role="tab"
                    id={`script-scene-tab-${index}`}
                    aria-selected={active}
                    aria-controls={`script-scene-panel-${index}`}
                    className={`script-scene-tab ${active ? "is-active" : ""}`}
                    onClick={() => onSelectScene(index)}
                  >
                    <span className="script-scene-tab-no">{String(index + 1).padStart(2, "0")}</span>
                    <span className="script-scene-tab-title">{scene.title}</span>
                    <em>{scene.duration ? `· ${scene.duration}s` : "· 时长待定"}</em>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className={`script-scenes-toggle ${showAllScenes ? "is-active" : ""}`}
              aria-pressed={showAllScenes}
              onClick={onToggleAllScenes}
            >
              {showAllScenes ? "收起全部场次" : "展开全部场次"}
            </button>
          </div>

          <div className="script-scene-panels">
            {visibleScenes.map(({ scene, index }) => {
              const dialogue = scene.dialogue || [];
              return (
                <section
                  key={scene.id || `${scene.title}-${index}`}
                  id={`script-scene-panel-${index}`}
                  role="tabpanel"
                  aria-labelledby={`script-scene-tab-${index}`}
                  className="script-scene-panel"
                  data-annotation-shot={`script:${index}`}
                >
                  <header className="script-scene-panel-head">
                    <span className="script-scene-panel-no">{String(index + 1).padStart(2, "0")}</span>
                    <h3>{scene.title}</h3>
                    <em>{scene.duration ? `${scene.duration} 秒` : "时长待定"}</em>
                  </header>
                  <div className="scene-body">
                    {(scene.setting || scene.action) && (
                      <div className="scene-stage-notes">
                        {scene.setting ? (
                          <p><span className="scene-note-label">场景</span>{scene.setting}</p>
                        ) : null}
                        {scene.action ? (
                          <p><span className="scene-note-label">情节</span>{scene.action}</p>
                        ) : null}
                      </div>
                    )}

                    {dialogue.length > 0 && (
                      <div className="scene-dialogue" aria-label="本场对白">
                        {dialogue.map((line, lineIndex) => (
                          <div className="scene-dialogue-row" key={`${line.speaker}-${lineIndex}`}>
                            <div className="scene-dialogue-speaker">
                              <strong>{line.speaker || "画外音"}</strong>
                              {line.emotion ? <span className="scene-emotion">{line.emotion}</span> : null}
                            </div>
                            <p className="scene-dialogue-line">{line.line}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    {scene.narration ? (
                      <div className="scene-narration-block">
                        <span>旁白</span>
                        <p>{scene.narration}</p>
                      </div>
                    ) : null}

                    {((scene.factRefs || []).length > 0 || medicalBoundaries.length > 0) && (
                      <div className="scene-footer">
                        {(scene.factRefs || []).length > 0 && (
                          <div className="scene-footer-row">
                            <span className="scene-footer-label">医学依据</span>
                            <div className="scene-footer-chips">
                              {(scene.factRefs || []).map((ref, refIndex) => (
                                <span className="scene-evidence-chip" key={`${ref}-${refIndex}`} title={ref}>{ref}</span>
                              ))}
                            </div>
                          </div>
                        )}
                        {medicalBoundaries.length > 0 && (
                          <div className="scene-footer-row">
                            <span className="scene-footer-label">医学边界</span>
                            <div className="scene-footer-chips">
                              <span className="scene-boundary-chip" title={medicalBoundaries.join("\n")}>
                                {medicalBoundaries[0]}
                              </span>
                              {medicalBoundaries.length > 1 && (
                                <span className="scene-boundary-more" title={medicalBoundaries.join("\n")}>
                                  +{medicalBoundaries.length - 1}
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </section>
      )}

      {(medicalBoundaries.length > 0 || verificationItems.length > 0) && (
        <section className="script-safety" aria-label="医学边界与待核实项">
          <header className="script-safety-head">
            <div>
              <span className="script-section-label">COMPLIANCE</span>
              <h3>医学边界与待核实项</h3>
            </div>
            <span className={`script-safety-count ${pendingVerification === 0 ? "is-clear" : ""}`}>
              {pendingVerification === 0 ? "已全部核实" : `${pendingVerification} 项待核实`}
            </span>
          </header>

          {medicalBoundaries.length > 0 && (
            <div className="script-safety-group">
              <h4>医学边界</h4>
              <ul className="script-boundary-list">
                {medicalBoundaries.map((item, index) => (
                  <li key={`${item}-${index}`}>
                    <span className="script-boundary-dot" aria-hidden="true" />
                    <p>{item}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {verificationItems.length > 0 && (
            <div className="script-safety-group">
              <h4>待核实项</h4>
              <ul className="verification-list">
                {verificationItems.map((item, index) => {
                  const confirmed = Boolean(plan.verificationConfirmed?.[index]);
                  return (
                    <li
                      key={`${item}-${index}`}
                      className={`verification-item ${confirmed ? "verified" : "pending"}`}
                      data-precheck-anchor={`script:verification:${index}`}
                    >
                      <span className={`verification-dot ${confirmed ? "verified" : "pending"}`} aria-hidden="true">
                        {confirmed ? <Icon name="checkMark" size={12} /> : null}
                      </span>
                      <span className="verification-text">{item}</span>
                      {confirmed ? (
                        <span className="verification-badge verified">
                          <Icon name="checkMark" size={13} />
                          已核实
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="verification-confirm-btn"
                          onClick={() => onConfirmVerification(index)}
                          disabled={confirmingIndex !== null || saving}
                          aria-busy={confirmingIndex === index}
                        >
                          {confirmingIndex === index ? "确认中…" : "标记已核实"}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>
      )}
    </article>
  );
}

export default ScriptReader;
