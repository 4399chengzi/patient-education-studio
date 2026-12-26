import type {
  DialogueLine,
  Project,
  StrategyOption,
  StoryboardShot,
} from "@/types/workshop";
import {
  REVIEW_SHEET_SCOPE_OPTIONS,
  buildReviewSheetSummaryRows,
  formatReviewSheetDuration,
  selectedReviewSheetSections,
  type ReviewSheetExportOptions,
  type ReviewSheetScopes,
  type ReviewSheetSummaryItem,
} from "@shared/review-sheet";

export interface ReviewSheetPreviewSection {
  key: string;
  label: string;
  hint: string;
  order: number;
}

export interface ReviewSheetPreviewPreparation {
  title: string;
  lines: string[];
  restrictedNotice?: string;
}

export interface ReviewSheetPreviewStrategy {
  name: string;
  bullets: string[];
}

export interface ReviewSheetPreviewScene {
  index: number;
  title: string;
  duration: string;
  setting: string;
  characters: string;
  speech: string;
  visualHint: string;
}

export interface ReviewSheetPreviewScript {
  title: string;
  scenes: ReviewSheetPreviewScene[];
  total: number;
}

export interface ReviewSheetPreviewStoryboardRow {
  index: number;
  title: string;
  duration: string;
  visual: string;
  engineering: string[];
  narration: string;
  evidence: string;
}

export interface ReviewSheetPreviewStoryboard {
  rows: ReviewSheetPreviewStoryboardRow[];
  total: number;
  productionNotes: string[];
}

export interface ReviewSheetPreviewEvidence {
  sources: string[];
  total: number;
  highlights: string[];
}

export interface ReviewSheetPreviewThumbnail {
  index: number;
  title: string;
  image?: string;
  note: string;
}

export interface ReviewSheetPreviewModel {
  projectName: string;
  version: number;
  formatLabel: string;
  exportedAt: string;
  summary: ReviewSheetSummaryItem[];
  sections: ReviewSheetPreviewSection[];
  preparation: ReviewSheetPreviewPreparation | null;
  strategy: ReviewSheetPreviewStrategy | null;
  script: ReviewSheetPreviewScript | null;
  storyboard: ReviewSheetPreviewStoryboard | null;
  evidence: ReviewSheetPreviewEvidence | null;
  thumbnails: ReviewSheetPreviewThumbnail[] | null;
}

const textOf = (value: unknown): string => String(value ?? "").trim();

const lineOf = (value: unknown): string => textOf(value).replace(/\s+/gu, " ");

const linesOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : []).map(lineOf).filter(Boolean);

const pad = (index: number): string => String(index + 1).padStart(2, "0");

const secondsLabel = (seconds?: number | null): string => {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return "—";
  return `${Math.round(value)} 秒`;
};

const dialogueText = (value: StoryboardShot["dialogue"]): string => {
  if (Array.isArray(value)) {
    return value
      .map((item: DialogueLine) => {
        const speaker = lineOf(item?.speaker);
        const line = lineOf(item?.line);
        return [speaker, line].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .join("\n");
  }
  return textOf(value)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
};

const pickStrategy = (project: Project): StrategyOption | null => {
  const options = Array.isArray(project.strategyPlan?.options)
    ? project.strategyPlan.options.filter(Boolean)
    : [];
  const selectedId =
    project.selectedStrategyId ||
    project.strategyPlan?.selectedId ||
    project.strategyPlan?.recommendedId ||
    "";
  return options.find((option) => option.id === selectedId) || options[0] || null;
};

const buildPreparationPreview = (
  project: Project,
  selected: StrategyOption | null,
): ReviewSheetPreviewPreparation => {
  const prep = project.preparation;
  if (!prep) {
    return {
      title: "历史工作流 · 未包含新版创作准备信息",
      lines: ["历史项目未包含新版创作准备与资料预审记录，不生成任何虚假通过记录。"],
    };
  }
  const core = prep.coreInfo;
  const points = core.coreMessagePoints?.length
    ? core.coreMessagePoints
    : (core.coreMessages || []).map((content) => ({ content }));
  const questions = (prep.questions || []).filter((item) => item.selected);
  const refs = (prep.references || []).filter((item) => item.included !== false);
  const assessment = prep.materialCompliance;
  const evidence = (assessment?.evidence || []).filter(
    (item) => item.status === "SUPPORTED" || item.status === "PARTIAL",
  );
  const reviews = (prep.materialReviewTasks || []).filter(
    (task) => Boolean(task.decision) && task.status !== "pending",
  );
  const restricted = refs.filter(
    (ref) =>
      ref.kind === "internal" &&
      (ref.usageScope === "restricted" ||
        ref.usageScope === "expired" ||
        ref.usageScope === "internal_training" ||
        ref.usageScope === "internal_reference" ||
        ref.licenseStatus !== "authorized" ||
        ref.allowPatientEducation === false ||
        ref.allowExternalModel === false ||
        ref.allowAIProcessing === false),
  );
  const lines: string[] = [
    `准备版本：STEP 00 v${prep.preparationVersion || 1}`,
    `当前策略版本：${selected ? `策略「${lineOf(selected.name)}」` : "未生成或未选择策略"}`,
    `目标患者：${[...(core.targetAudiences || []), lineOf(core.targetAudienceDetail)].filter(Boolean).join("；") || core.targetPatients || "未填写"}`,
    `投放渠道：${[...(core.channels || []), lineOf(core.channelOther)].filter(Boolean).join("、") || "未填写"}`,
    `核心传播信息：${points.map((point) => lineOf(point.content)).filter(Boolean).join("；") || "未填写"}`,
    `患者问题：${questions.map((item) => `${item.text}（${item.source === "geo" ? "来源 GEO" : "自定义（非 GEO）"}）`).join("；") || "未记录"}`,
    `参考资料：${refs.map((ref) => `${ref.title} v${ref.materialVersion || 1}`).join("；") || "未记录"}`,
    `医学证据：${evidence.length ? evidence.slice(0, 3).map((item) => `${item.evidenceId} ${item.claim}（${item.sourceTitle || "来源未标注"} · ${item.positionLabel || "位置未标注"}）`).join("；") : "暂无"}`,
    `AI 预审：${assessment?.status || prep.precheck?.complianceStatus || "未预审"}${assessment?.assessmentId ? ` · ${assessment.assessmentId}` : ""}`,
  ];
  if (reviews.length) {
    lines.push(
      `人工复核：${reviews.map((task) => `${task.materialTitle} · ${task.decision}`).join("；")}`,
    );
  }
  return {
    title: `STEP 00 v${prep.preparationVersion || 1} · ${core.productName || core.diseaseArea || "创作准备"}`,
    lines,
    ...(restricted.length
      ? {
          restrictedNotice: `以下受限内部资料仅导出元信息与版本，不导出原文：${restricted.map((item) => item.title).join("、")}`,
        }
      : {}),
  };
};

const buildStrategyPreview = (selected: StrategyOption | null): ReviewSheetPreviewStrategy => {
  if (!selected) return { name: "患教策略", bullets: ["尚未生成或选择患教策略"] };
  const bullets: string[] = [];
  const push = (label: string, value: unknown): void => {
    const text = lineOf(value);
    if (text) bullets.push(`${label}：${text}`);
  };
  push("核心洞察", selected.insight);
  push("教育目标", selected.objective);
  push("一句话主张", selected.coreMessage);
  push("适合人群", selected.bestFor || selected.audience);
  linesOf(selected.structure).forEach((item, index) => {
    bullets.push(`内容结构 ${index + 1}：${item}`);
  });
  linesOf(selected.facts).forEach((item) => bullets.push(`必须讲清：${item}`));
  linesOf(selected.boundaries).forEach((item) => bullets.push(`医学边界：${item}`));
  if (!bullets.length) bullets.push("患教策略内容为空");
  return { name: lineOf(selected.name) || "患教策略", bullets };
};

const buildScriptPreview = (project: Project): ReviewSheetPreviewScript => {
  const plan = project.scriptPlan;
  if (!plan) return { title: "科普剧本", scenes: [], total: 0 };
  const scenes = (Array.isArray(plan.scenes) ? plan.scenes : []).map((scene, index) => {
    const lines = (Array.isArray(scene.dialogue) ? scene.dialogue : [])
      .map((line) => ({
        speaker: lineOf(line?.speaker),
        line: lineOf(line?.line),
      }))
      .filter((line) => line.speaker || line.line);
    const speakers = Array.from(new Set(lines.map((line) => line.speaker).filter(Boolean)));
    const characters = speakers.length
      ? speakers
          .map((speaker) => {
            const role = lineOf(
              (plan.characterBible || []).find((item) => lineOf(item.name) === speaker)?.role,
            );
            return role ? `${speaker}（${role}）` : speaker;
          })
          .join("、")
      : linesOf((plan.characterBible || []).map((item) => item.name)).slice(0, 3).join("、") ||
        "未标注";
    const speech = [
      lines.length ? `台词：${lines.map((line) => (line.speaker ? `${line.speaker}：${line.line}` : line.line)).join(" / ")}` : "",
      lineOf(scene.narration) ? `旁白：${lineOf(scene.narration)}` : "",
    ]
      .filter(Boolean)
      .join("；");
    return {
      index,
      title: lineOf(scene.title) || `场景 ${pad(index)}`,
      duration: secondsLabel(scene.duration),
      setting: lineOf(scene.setting) || "—",
      characters,
      speech: speech || "—",
      visualHint: lineOf(scene.action) || "—",
    };
  });
  return {
    title: lineOf(plan.title) || "科普剧本",
    scenes,
    total: scenes.length,
  };
};

const buildStoryboardPreview = (
  project: Project,
  leanMode: boolean,
): ReviewSheetPreviewStoryboard => {
  const plan = project.storyboardPlan;
  if (!plan) return { rows: [], total: 0, productionNotes: [] };
  const fallback = Number(plan.shotDuration) > 0 ? Number(plan.shotDuration) : 10;
  const rows = (Array.isArray(plan.shots) ? plan.shots : []).map((shot, index) => {
    const shotWithDuration: StoryboardShot & { duration?: number } = shot;
    return {
      index,
      title: lineOf(shot.title) || `镜头 ${pad(index)}`,
      duration: secondsLabel(
        Number(shotWithDuration.duration) > 0 ? Number(shotWithDuration.duration) : fallback,
      ),
      visual: [lineOf(shot.scenePurpose) ? `目的：${lineOf(shot.scenePurpose)}` : "", lineOf(shot.visual) ? `画面：${lineOf(shot.visual)}` : ""]
        .filter(Boolean)
        .join("；") || "—",
      engineering: leanMode
        ? []
        : [
            lineOf(shot.imagePrompt) ? `AI 图片提示词：${lineOf(shot.imagePrompt)}` : "",
            lineOf(shot.videoPrompt) ? `AI 视频提示词：${lineOf(shot.videoPrompt)}` : "",
          ].filter(Boolean),
      narration: dialogueText(shot.dialogue) || "—",
      evidence: lineOf(shot.evidence) || "—",
    };
  });
  const productionNotes = leanMode
    ? []
    : [
        lineOf(plan.characterPrompt) ? `角色一致性提示词：${lineOf(plan.characterPrompt)}` : "",
        lineOf(plan.continuityGuide) ? `连续性提示词：${lineOf(plan.continuityGuide)}` : "",
      ].filter(Boolean);
  return {
    rows,
    total: rows.length,
    productionNotes,
  };
};

const buildEvidencePreview = (project: Project, selected: StrategyOption | null): ReviewSheetPreviewEvidence => {
  const sources = (project.sources || [])
    .map((source) => lineOf(source?.name))
    .filter(Boolean);
  const highlights: string[] = [];
  if (lineOf(project.strategyPlan?.sourceSummary)) {
    highlights.push(`资料理解：${lineOf(project.strategyPlan?.sourceSummary)}`);
  }
  (selected?.evidence || []).forEach((item) => {
    const claim = lineOf(item?.claim) || lineOf(item?.quote);
    if (claim) highlights.push(`策略依据：${claim}${lineOf(item?.source) ? `（${lineOf(item?.source)}）` : ""}`);
  });
  (project.scriptPlan?.scenes || []).forEach((scene, index) => {
    const refs = linesOf(scene.factRefs);
    if (refs.length) highlights.push(`第 ${pad(index)} 场事实：${refs.join("；")}`);
  });
  (project.storyboardPlan?.shots || []).forEach((shot, index) => {
    const evidence = lineOf(shot.evidence);
    if (evidence) highlights.push(`镜头 ${pad(index)} 依据：${evidence}`);
  });
  const boundaries = Array.from(
    new Set([
      ...linesOf(selected?.boundaries),
      ...linesOf(project.scriptPlan?.medicalBoundaries),
    ]),
  );
  boundaries.forEach((item) => highlights.push(`医学边界：${item}`));
  const verificationItems = linesOf(project.scriptPlan?.verificationItems);
  const confirmed = project.scriptPlan?.verificationConfirmed || [];
  verificationItems.forEach((item, index) => {
    highlights.push(`${confirmed[index] === true ? "【已核实】" : "【待核实】"}${item}`);
  });
  const total =
    sources.length +
    highlights.length +
    linesOf(project.strategyPlan?.gaps).length;
  return { sources, total, highlights };
};

const buildThumbnailsPreview = (project: Project): ReviewSheetPreviewThumbnail[] => {
  const clips = project.clips || [];
  const shots = project.storyboardPlan?.shots || [];
  const count = Math.max(clips.length, shots.length);
  return Array.from({ length: count }, (_, index) => {
    const clip = clips[index] || clips.find((item) => item.id === shots[index]?.id);
    const title =
      lineOf(shots[index]?.title) || lineOf(clip?.title) || `镜头 ${pad(index)}`;
    const image = typeof clip?.image === "string" && clip.image.trim() ? clip.image : undefined;
    return {
      index,
      title,
      image,
      note: image ? "" : "尚未生成参考图",
    };
  });
};

export function buildReviewSheetPreview(
  project: Project,
  options: ReviewSheetExportOptions,
  creatorName: string,
  exportedAt: string,
): ReviewSheetPreviewModel {
  const selected = pickStrategy(project);
  const projectName =
    lineOf(project.displayTitle) || lineOf(project.title) || "未命名项目";
  const version = Number(project.contentVersion) > 0 ? Number(project.contentVersion) : 1;
  const sceneTotal = (project.scriptPlan?.scenes || []).reduce(
    (sum, scene) => sum + (Number(scene?.duration) || 0),
    0,
  );
  const durationSeconds =
    sceneTotal > 0
      ? sceneTotal
      : Number(project.storyboardPlan?.duration) > 0
        ? Number(project.storyboardPlan?.duration)
        : Number(project.duration) > 0
          ? Number(project.duration)
          : null;
  const audience =
    lineOf(project.audience) || lineOf(selected?.audience) || lineOf(selected?.bestFor);
  const goal =
    lineOf(selected?.objective) || lineOf(selected?.coreMessage) || lineOf(project.brief);
  const summary = buildReviewSheetSummaryRows({
    projectName,
    version,
    audience,
    goal,
    durationSeconds,
    creator: lineOf(project.ownerName) || creatorName || "未记录",
    exportedAt,
    preparationVersion: project.preparation?.preparationVersion || null,
    strategyVersion: selected
      ? `策略「${lineOf(selected.name)}」${
          project.strategyPlan?.generatedWithPreparationVersion
            ? ` · 基于 STEP 00 v${project.strategyPlan.generatedWithPreparationVersion}`
            : ""
        }`
      : "未生成或未选择策略",
  });
  const selectedSections = selectedReviewSheetSections(options.scopes);
  const sections: ReviewSheetPreviewSection[] = selectedSections.map((section) => {
    const meta = REVIEW_SHEET_SCOPE_OPTIONS.find((item) => item.key === section.key);
    return {
      key: section.key,
      label: section.label,
      hint: meta?.hint || "",
      order: section.order,
    };
  });
  const scopes: ReviewSheetScopes = options.scopes;
  return {
    projectName,
    version,
    formatLabel: options.format === "docx" ? "Word (.docx)" : "PDF (.pdf)",
    exportedAt,
    summary,
    sections,
    preparation: scopes.preparation ? buildPreparationPreview(project, selected) : null,
    strategy: scopes.strategy ? buildStrategyPreview(selected) : null,
    script: scopes.script ? buildScriptPreview(project) : null,
    storyboard: scopes.storyboard ? buildStoryboardPreview(project, options.leanMode) : null,
    evidence: scopes.evidence ? buildEvidencePreview(project, selected) : null,
    thumbnails: scopes.thumbnails ? buildThumbnailsPreview(project) : null,
  };
}

export const previewDurationHint = (seconds?: number | null): string =>
  formatReviewSheetDuration(seconds);
