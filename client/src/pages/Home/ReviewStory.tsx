import type { ReactNode } from "react";
import { Image } from "@client/src/components/ui/image";
import { Icon } from "@/icons";
import type {
  CharacterBibleItem,
  Clip,
  DialogueLine,
  Project,
  ScriptScene,
  StrategyOption,
  StoryboardShot,
} from "@/types/workshop";
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';

const formatSeconds = (value?: number): string => {
  if (!value || value <= 0) return "";
  const total = Math.round(value);
  if (total < 60) return `${total} 秒`;
  const rest = total % 60;
  return rest ? `${Math.floor(total / 60)} 分 ${rest} 秒` : `${Math.floor(total / 60)} 分`;
};

const dialogueText = (value?: string | DialogueLine[]): string => {
  if (!value) return "";
  if (typeof value === "string") return value.trim();
  return value
    .map((line: DialogueLine) => [line.speaker, line.line].filter(Boolean).join("："))
    .join(" / ")
    .trim();
};

const pad = (index: number): string => String(index + 1).padStart(2, "0");

interface StoryStepProps {
  index: number;
  title: string;
  hint: string;
  summary: string;
  done: boolean;
  children: ReactNode;
}

function StoryStep({ index, title, hint, summary, done, children }: StoryStepProps) {
  return (
    <li className={`rvs-step ${done ? "is-done" : "is-empty"}`}>
      <span className="rvs-rail" aria-hidden="true">
        <span className="rvs-dot">{pad(index)}</span>
      </span>
      <div className="rvs-body">
        <header className="rvs-step-head">
          <div>
            <h3>{title}</h3>
            <p>{hint}</p>
          </div>
          <span className="rvs-badge">{done ? summary : "未产出"}</span>
        </header>
        <div className="rvs-content">{children}</div>
      </div>
    </li>
  );
}

interface ReviewStoryProps {
  project: Project;
}

/** 制作过程：把六阶段产出按人话展开，供审核逐段对照。 */
export function ReviewStory({ project }: ReviewStoryProps) {
  const clips: Clip[] = project.clips ?? [];
  const strategy = project.strategyPlan ?? null;
  const script = project.scriptPlan ?? null;
  const storyboard = project.storyboardPlan ?? null;
  const artifact = project.artifact ?? null;
  const options: StrategyOption[] = strategy?.options ?? [];
  const selected: StrategyOption | null = options.find(
    (item: StrategyOption) => item.id === strategy?.selectedId,
  ) ?? options.find((item: StrategyOption) => item.id === strategy?.recommendedId)
    ?? options[0]
    ?? null;
  const others: StrategyOption[] = options.filter((item: StrategyOption) => item !== selected);
  const shots: StoryboardShot[] = storyboard?.shots?.length
    ? storyboard.shots
    : clips.map((clip: Clip) => ({
      id: clip.id,
      title: clip.title,
      visual: clip.visual,
      dialogue: clip.dialogue,
      evidence: clip.evidence,
    }));
  const images: Clip[] = clips.filter((clip: Clip) => Boolean(clip.image));
  const videos: Clip[] = clips.filter((clip: Clip) => Boolean(clip.video));
  const scenes: ScriptScene[] = script?.scenes ?? [];
  const cast: CharacterBibleItem[] = script?.characterBible ?? [];
  const guards: string[] = [
    ...(script?.verificationItems ?? []),
    ...(script?.medicalBoundaries ?? []),
  ];
  const doneCount: number = [
    Boolean(project.brief),
    Boolean(selected),
    Boolean(scenes.length),
    Boolean(shots.length),
    Boolean(images.length),
    Boolean(videos.length),
    Boolean(artifact),
  ].filter(Boolean).length;

  return (
    <section className="rvs" aria-label="制作过程">
      <div className="rvs-head">
        <div>
          <div className="eyebrow">PRODUCTION LOG</div>
          <h2>制作过程</h2>
          <p>从创作简报走到成片的每一步产出，审核时可逐段对照。</p>
        </div>
        <span className="rvs-count">{doneCount} / 7 步已有产出</span>
      </div>
      <ol className="rvs-steps">
        <StoryStep
          index={0}
          title="创作起点"
          hint="这条片子为谁而做、要多长、用什么调性"
          summary={project.style ? `${project.style} · ${project.ratio || "16:9"}` : "已填写简报"}
          done={Boolean(project.brief)}
        >
          <p className="rvs-lead">{project.brief || "还没有填写创作简报。"}</p>
          <div className="rvs-chips">
            {project.audience ? <span>受众 · {project.audience}</span> : null}
            {project.style ? <span>风格 · {project.style}</span> : null}
            {project.ratio ? <span>画幅 · {project.ratio}</span> : null}
            {project.duration ? <span>目标时长 · {formatSeconds(project.duration)}</span> : null}
            <span>{clips.length} 个分镜</span>
          </div>
        </StoryStep>

        <StoryStep
          index={1}
          title="选题策略"
          hint="为什么选这个角度讲，依据与表达边界是什么"
          summary={selected?.name || "已选定角度"}
          done={Boolean(selected)}
        >
          {selected ? (
            <>
              <div className="rvs-quote">
                <strong>{selected.name}</strong>
                {selected.tagline ? <p>{selected.tagline}</p> : null}
              </div>
              <dl className="rvs-facts">
                {selected.coreMessage ? (
                  <>
                    <dt>核心信息</dt>
                    <dd>{selected.coreMessage}</dd>
                  </>
                ) : null}
                {selected.insight ? (
                  <>
                    <dt>观众洞察</dt>
                    <dd>{selected.insight}</dd>
                  </>
                ) : null}
                {selected.structure?.length ? (
                  <>
                    <dt>叙事结构</dt>
                    <dd>{selected.structure.join(" → ")}</dd>
                  </>
                ) : null}
                {selected.boundaries?.length ? (
                  <>
                    <dt>表达边界</dt>
                    <dd>{selected.boundaries.join("；")}</dd>
                  </>
                ) : null}
              </dl>
              {selected.facts?.length ? (
                <div className="rvs-guard">
                  <strong>医学依据</strong>
                  <ul>
                    {selected.facts.map((fact: string) => (
                      <li key={fact}>{fact}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {others.length ? (
                <details className="rvs-more">
                  <summary>同批还有 {others.length} 个备选角度</summary>
                  <ul>
                    {others.map((item: StrategyOption) => (
                      <li key={item.id}>
                        <strong>{item.name}</strong>
                        {item.tagline ? <span>{item.tagline}</span> : null}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </>
          ) : (
            <p className="rvs-muted">还没有生成选题策略。</p>
          )}
        </StoryStep>

        <StoryStep
          index={2}
          title="剧本"
          hint="故事怎么讲、谁在说、每场传达什么"
          summary={`${scenes.length} 场 · ${cast.length} 个角色`}
          done={Boolean(scenes.length)}
        >
          {script?.logline ? <p className="rvs-lead">{script.logline}</p> : null}
          {script?.synopsis ? <p className="rvs-text">{script.synopsis}</p> : null}
          {!scenes.length && project.raw?.script ? (
            <pre className="rvs-raw">{project.raw.script}</pre>
          ) : null}
          {cast.length ? (
            <ul className="rvs-cast">
              {cast.map((person: CharacterBibleItem) => (
                <li key={person.id || person.name}>
                  <span className="rvs-cast-name">{person.name}</span>
                  {person.role ? <em>{person.role}</em> : null}
                  {person.profile ? <p>{person.profile}</p> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {scenes.length ? (
            <ol className="rvs-scenes">
              {scenes.map((scene: ScriptScene, index: number) => (
                <li key={scene.id || index}>
                  <span className="rvs-scene-no">{pad(index)}</span>
                  <div className="rvs-scene-body">
                    <strong>{scene.title || `第 ${index + 1} 场`}</strong>
                    {scene.setting ? <p className="rvs-fact">场景 · {scene.setting}</p> : null}
                    {scene.action ? <p>{scene.action}</p> : null}
                    {scene.narration ? <p className="rvs-line">旁白 · {scene.narration}</p> : null}
                    {scene.dialogue?.length ? (
                      <ul className="rvs-lines">
                        {scene.dialogue.map((line: DialogueLine, lineIndex: number) => (
                          <li key={`${line.speaker}-${lineIndex}`}>
                            <em>{line.speaker}</em>
                            <span>{line.line}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {scene.factRefs?.length ? (
                      <p className="rvs-evidence">依据 · {scene.factRefs.join("、")}</p>
                    ) : null}
                    {scene.duration ? (
                      <p className="rvs-fact">计划时长 · {formatSeconds(scene.duration)}</p>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          ) : null}
          {guards.length ? (
            <div className="rvs-guard">
              <strong>核对要点</strong>
              <ul>
                {guards.map((item: string) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </StoryStep>

        <StoryStep
          index={3}
          title="分镜设计"
          hint="每个镜头拍什么、说什么、依据是什么"
          summary={`${shots.length} 个镜头`}
          done={Boolean(shots.length)}
        >
          {storyboard?.visualStyle || storyboard?.continuityGuide ? (
            <div className="rvs-chips">
              {storyboard.visualStyle ? <span>画面风格 · {storyboard.visualStyle}</span> : null}
              {storyboard.duration ? (
                <span>总时长 · {formatSeconds(storyboard.duration)}</span>
              ) : null}
            </div>
          ) : null}
          {shots.length ? (
            <ol className="rvs-shots">
              {shots.map((shot: StoryboardShot, index: number) => {
                const line = dialogueText(shot.dialogue);
                return (
                  <li key={shot.id || index}>
                    <span className="rvs-shot-no">{pad(index)}</span>
                    <div className="rvs-shot-body">
                      <strong>{shot.title || `镜头 ${index + 1}`}</strong>
                      {shot.visual ? <p>{shot.visual}</p> : null}
                      {line ? <p className="rvs-line">{line}</p> : null}
                      {shot.evidence ? (
                        <p className="rvs-evidence">依据 · {shot.evidence}</p>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="rvs-muted">还没有生成分镜。</p>
          )}
        </StoryStep>

        <StoryStep
          index={4}
          title="分镜画面"
          hint="AI 按分镜绘画的静帧，可对照文字描述"
          summary={`${images.length} 张静帧`}
          done={Boolean(images.length)}
        >
          {images.length ? (
            <div className="rvs-media-grid">
              {images.map((clip: Clip, index: number) => (
                <figure key={clip.id}>
                  <Image src={String(clip.image)} alt={`${clip.title || `镜头 ${index + 1}`}分镜图`} />
                  <figcaption>
                    <em>{pad(clips.indexOf(clip))}</em>
                    {clip.title || `镜头 ${index + 1}`}
                  </figcaption>
                </figure>
              ))}
            </div>
          ) : (
            <p className="rvs-muted">画面尚未生成。</p>
          )}
        </StoryStep>

        <StoryStep
          index={5}
          title="配音视频"
          hint="带口播的片段，听一遍可以核对读音与节奏"
          summary={`${videos.length} 段视频`}
          done={Boolean(videos.length)}
        >
          {videos.length ? (
            <div className="rvs-media-grid is-video">
              {videos.map((clip: Clip, index: number) => (
                <figure key={clip.id}>
                  <video
                    controls
                    preload="none"
                    src={clip.video}
                    poster={clip.image || undefined}
                  />
                  <figcaption>
                    <em>{pad(clips.indexOf(clip))}</em>
                    {clip.title || `镜头 ${index + 1}`}
                    {clip.duration ? <span>{formatSeconds(clip.duration)}</span> : null}
                  </figcaption>
                </figure>
              ))}
            </div>
          ) : (
            <p className="rvs-muted">视频尚未生成。</p>
          )}
        </StoryStep>

        <StoryStep
          index={6}
          title="成片"
          hint="合成后的完整片子，也是本次审核的对象"
          summary={artifact ? `成片 v${artifact.version}` : "待合成"}
          done={Boolean(artifact)}
        >
          {artifact ? (
            <>
              <div className="rvs-chips">
                <span>成片 v{artifact.version}</span>
                <span>{videos.length} 段视频合成</span>
                <span>内容版本 v{project.contentVersion ?? 1}</span>
              </div>
              <p className="rvs-text">
                成片由 {videos.length} 段配音视频按分镜顺序拼接，字幕已随成片烧录，
                审核结论会绑定到 v{artifact.version}。
              </p>
              {artifact.subtitle ? (
                <UniversalLink
                  className="rvs-link"
                  to={artifact.subtitle}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Icon name="file" size={15} />
                  查看计划字幕文件
                </UniversalLink>
              ) : null}
            </>
          ) : (
            <p className="rvs-muted">这个项目还没有合成成片。</p>
          )}
        </StoryStep>
      </ol>
    </section>
  );
}
