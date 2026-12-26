export const REVIEW_SHEET_FORMATS = ["pdf", "docx"] as const;
export type ReviewSheetFormat = (typeof REVIEW_SHEET_FORMATS)[number];

export const REVIEW_SHEET_FORMAT_LABELS: Record<ReviewSheetFormat, string> = {
  pdf: "PDF (.pdf)",
  docx: "Word (.docx)",
};

export const REVIEW_SHEET_FORMAT_HINTS: Record<ReviewSheetFormat, string> = {
  pdf: "固定版式，适合直接打印或转发给专家批注",
  docx: "可编辑文档，适合专家在 Word 中填写审阅意见",
};

export const REVIEW_SHEET_SCOPE_KEYS = [
  "preparation",
  "strategy",
  "script",
  "storyboard",
  "evidence",
  "thumbnails",
] as const;
export type ReviewSheetScopeKey = (typeof REVIEW_SHEET_SCOPE_KEYS)[number];

export interface ReviewSheetScopes {
  preparation: boolean;
  strategy: boolean;
  script: boolean;
  storyboard: boolean;
  evidence: boolean;
  thumbnails: boolean;
}

export interface ReviewSheetScopeMeta {
  key: ReviewSheetScopeKey;
  label: string;
  hint: string;
}

export const REVIEW_SHEET_SCOPE_OPTIONS: ReadonlyArray<ReviewSheetScopeMeta> = [
  {
    key: "preparation",
    label: "创作准备与合规依据（STEP 00）",
    hint: "核心传播信息、目标患者、投放渠道、患者问题、GEO 来源、资料版本、医学证据定位、AI 预审与人工复核意见",
  },
  {
    key: "strategy",
    label: "患教策略（STEP 01）",
    hint: "以要点列表呈现核心洞察、教育目标与医学边界",
  },
  {
    key: "script",
    label: "科普剧本（STEP 02）",
    hint: "按场次展示场景、人物、台词/旁白与画面提示",
  },
  {
    key: "storyboard",
    label: "分镜表与画面/口播对照（STEP 03）",
    hint: "标准四列表格：分镜序号 / 画面 / 口播 / 医学依据",
  },
  {
    key: "evidence",
    label: "医学依据与参考来源",
    hint: "汇总策略依据、场次事实、分镜依据与待核实项",
  },
  {
    key: "thumbnails",
    label: "分镜参考图缩略图",
    hint: "附上已生成的分镜参考图，便于专家核对画面",
  },
];

export const REVIEW_SHEET_LEAN_LABEL = "医审精简模式";
export const REVIEW_SHEET_LEAN_HINT =
  "自动隐藏 AI 生图/生视频工程提示词，仅保留面向专家的医学与剧情内容";

export const DEFAULT_REVIEW_SHEET_SCOPES: ReviewSheetScopes = {
  preparation: true,
  strategy: true,
  script: true,
  storyboard: true,
  evidence: true,
  thumbnails: true,
};

export interface ReviewSheetExportOptions {
  format: ReviewSheetFormat;
  scopes: ReviewSheetScopes;
  leanMode: boolean;
}

export const DEFAULT_REVIEW_SHEET_OPTIONS: ReviewSheetExportOptions = {
  format: "pdf",
  scopes: { ...DEFAULT_REVIEW_SHEET_SCOPES },
  leanMode: true,
};

export const REVIEW_SHEET_DOCUMENT_TITLE = "结构化医学审稿单";
export const REVIEW_SHEET_DISCLAIMER =
  "本审稿单用于医学专家线下审阅，内容以最终获批成片与医学审核意见为准。";

export const REVIEW_SHEET_SUMMARY_LABELS = [
  "项目名称",
  "版本号",
  "目标受众",
  "核心传播目标",
  "预计总时长",
  "创作者",
  "导出时间",
  "准备版本",
  "当前策略版本",
] as const;

export const REVIEW_SHEET_STORYBOARD_COLUMNS = [
  "分镜序号",
  "时长与画面描述",
  "旁白与字幕",
  "对应医学依据",
] as const;

export const REVIEW_SHEET_SIGNATURE = {
  title: "医学专家审阅签字栏",
  opinionLabel: "审阅意见",
  opinionPlaceholder: "请填写具体修改建议、医学表述边界或需补充的依据…",
  conclusionLabel: "审阅结论",
  conclusions: ["通过", "修改后通过", "退回"] as const,
  reviewerLabel: "审阅人签字",
  dateLabel: "审阅日期",
} as const;

export interface ReviewSheetSummaryInput {
  projectName: string;
  version: number | string;
  audience?: string | null;
  goal?: string | null;
  durationSeconds?: number | null;
  creator?: string | null;
  exportedAt?: string | null;
  preparationVersion?: number | string | null;
  strategyVersion?: string | null;
}

export interface ReviewSheetSummaryItem {
  key: string;
  label: string;
  value: string;
}

export interface ReviewSheetSectionItem {
  key: ReviewSheetScopeKey;
  label: string;
  order: number;
}

const cleanText = (value: unknown, fallback = ""): string => {
  const text = String(value ?? "").replace(/\s+/gu, " ").trim();
  return text || fallback;
};

export function normalizeReviewSheetOptions(input: unknown): ReviewSheetExportOptions {
  const row =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const format: ReviewSheetFormat = row.format === "docx" ? "docx" : "pdf";
  const rawScopes =
    row.scopes && typeof row.scopes === "object" && !Array.isArray(row.scopes)
      ? (row.scopes as Record<string, unknown>)
      : {};
  const scopes: ReviewSheetScopes = {
    preparation: rawScopes.preparation !== false,
    strategy: rawScopes.strategy !== false,
    script: rawScopes.script !== false,
    storyboard: rawScopes.storyboard !== false,
    evidence: rawScopes.evidence !== false,
    thumbnails: rawScopes.thumbnails !== false,
  };
  return {
    format,
    scopes,
    leanMode: row.leanMode !== false,
  };
}

export function countSelectedReviewSheetScopes(scopes: ReviewSheetScopes): number {
  return REVIEW_SHEET_SCOPE_KEYS.filter((key) => scopes[key]).length;
}

export function hasReviewSheetSelection(scopes: ReviewSheetScopes): boolean {
  return countSelectedReviewSheetScopes(scopes) > 0;
}

export function selectedReviewSheetSections(
  scopes: ReviewSheetScopes,
): ReviewSheetSectionItem[] {
  return REVIEW_SHEET_SCOPE_OPTIONS.filter((item) => scopes[item.key]).map(
    (item, index) => ({
      key: item.key,
      label: item.label,
      order: index + 1,
    }),
  );
}

export function formatReviewSheetDuration(seconds?: number | null): string {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return "未确定";
  const total = Math.max(1, Math.round(value));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  const clock = `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  if (minutes > 0) {
    return `约 ${minutes} 分 ${rest} 秒（${clock}）`;
  }
  return `约 ${rest} 秒（${clock}）`;
}

export function formatReviewSheetTime(value?: string | null): string {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(date)
    .replace(/\//gu, "-");
}

export function buildReviewSheetSummaryRows(
  input: ReviewSheetSummaryInput,
): ReviewSheetSummaryItem[] {
  return [
    {
      key: "projectName",
      label: REVIEW_SHEET_SUMMARY_LABELS[0],
      value: cleanText(input.projectName, "未命名项目"),
    },
    {
      key: "version",
      label: REVIEW_SHEET_SUMMARY_LABELS[1],
      value: `v${cleanText(input.version, "1")}`,
    },
    {
      key: "audience",
      label: REVIEW_SHEET_SUMMARY_LABELS[2],
      value: cleanText(input.audience, "未填写"),
    },
    {
      key: "goal",
      label: REVIEW_SHEET_SUMMARY_LABELS[3],
      value: cleanText(input.goal, "未填写"),
    },
    {
      key: "duration",
      label: REVIEW_SHEET_SUMMARY_LABELS[4],
      value: formatReviewSheetDuration(input.durationSeconds),
    },
    {
      key: "creator",
      label: REVIEW_SHEET_SUMMARY_LABELS[5],
      value: cleanText(input.creator, "未记录"),
    },
    {
      key: "exportedAt",
      label: REVIEW_SHEET_SUMMARY_LABELS[6],
      value: formatReviewSheetTime(input.exportedAt),
    },
    {
      key: "preparationVersion",
      label: REVIEW_SHEET_SUMMARY_LABELS[7],
      value: input.preparationVersion ? `STEP 00 v${cleanText(input.preparationVersion, "1")}` : "历史工作流 · 未包含",
    },
    {
      key: "strategyVersion",
      label: REVIEW_SHEET_SUMMARY_LABELS[8],
      value: cleanText(input.strategyVersion, "未生成策略"),
    },
  ];
}

export function reviewSheetFileName(
  projectName: string,
  version: number | string,
  format: ReviewSheetFormat,
): string {
  const clean = Array.from(
    cleanText(projectName, "患教工坊项目")
      .replace(/[\\/:*?"<>|'\u0000-\u001f]/gu, "")
      .trim(),
  )
    .slice(0, 40)
    .join("")
    .trim()
    .replace(/[. ]+$/u, "");
  const base = clean || "患教工坊项目";
  return `${base}-医学审稿单-v${cleanText(version, "1")}.${format}`;
}
