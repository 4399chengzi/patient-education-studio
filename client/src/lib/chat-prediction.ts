export type ChatPredictionMode = "main" | "aside" | string;

export interface ChatPredictionMessage {
  role: string;
  text?: string | null;
  mode?: string | null;
  generationConfirmation?: { status?: string } | null;
}

export interface ChatPredictionAttachment {
  kind: string;
  name?: string;
}

export interface ChatPredictionInput {
  conversationKey: string;
  mode: ChatPredictionMode;
  text: string;
  cursorAtEnd: boolean;
  hasSelection: boolean;
  composing: boolean;
  busy: boolean;
  hasConfirmation: boolean;
  messages: ChatPredictionMessage[];
  attachments: ChatPredictionAttachment[];
  replyingTo?: { type?: string; text?: string } | null;
}

export interface ChatPrediction {
  key: string;
  suffix: string;
  fullText: string;
}

interface PredictionContext {
  mode: ChatPredictionMode;
  lastAssistant: string;
  lastUser: string;
  optionLabel: string | null;
  asksQuestion: boolean;
  wantsContinue: boolean;
  attachmentKinds: string[];
  replyType: string;
  hasImage: boolean;
  hasVideo: boolean;
  hasDocument: boolean;
  hasArchive: boolean;
}

const MAX_CONTEXT_MESSAGES = 8;
const MAX_MESSAGE_TEXT = 220;
const MAX_PREDICTION_SUFFIX = 120;

const cleanMessageText = (value?: string | null): string =>
  typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";

const numberedListCount = (text: string): number => {
  const matches = text.match(/(?:^|\n)\s*(?:[1-3][.、)]|（[1-3]）|①|②|③)/gu);
  return matches ? matches.length : 0;
};

const optionLabelOf = (assistantText: string): string | null => {
  if (/(?:方案|选项)\s*(?:一|二|三|1|2|3)/u.test(assistantText)) {
    return /选项/u.test(assistantText) && !/方案/u.test(assistantText)
      ? "选项一"
      : "方案一";
  }
  if (numberedListCount(assistantText) >= 2) return "第一个方案";
  return null;
};

const buildContext = (input: ChatPredictionInput): PredictionContext => {
  const recent = input.messages.slice(-MAX_CONTEXT_MESSAGES);
  let lastAssistant = "";
  let lastUser = "";
  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const message = recent[index];
    const text = cleanMessageText(message.text);
    if (!text) continue;
    if (!lastAssistant && message.role === "assistant") lastAssistant = text.slice(0, 1200);
    if (!lastUser && message.role === "user") lastUser = text.slice(0, 600);
    if (lastAssistant && lastUser) break;
  }
  const attachmentKinds = [...new Set(input.attachments.map((item) => item.kind).filter(Boolean))];
  const hasImage = attachmentKinds.includes("image");
  const hasVideo = attachmentKinds.includes("video");
  const hasDocument = attachmentKinds.includes("document");
  const hasArchive = attachmentKinds.includes("archive");
  const asksQuestion = /[?？]\s*$/u.test(lastAssistant) ||
    /(?:请选择|请确认|你更倾向|你更希望|是否需要|要不要|是否继续|你想|你希望|需要我)/u.test(lastAssistant);
  const wantsContinue = /(?:可以继续|需要我|还可以|要不要我|是否需要我|如需)/u.test(lastAssistant);
  return {
    mode: input.mode,
    lastAssistant,
    lastUser,
    optionLabel: optionLabelOf(lastAssistant),
    asksQuestion,
    wantsContinue,
    attachmentKinds,
    replyType: input.replyingTo?.type || "",
    hasImage,
    hasVideo,
    hasDocument,
    hasArchive,
  };
};

const attachmentSuggestion = (context: PredictionContext): string | null => {
  if (context.replyType === "image") return "请针对这张图片继续说明";
  if (context.replyType === "video") return "请针对这段视频继续分析";
  if (context.replyType === "document") return "请针对这份资料补充重点";
  if (context.hasArchive) return "请解压并分析这份资料";
  if (context.hasImage && context.hasVideo) return "请结合图片和视频继续分析";
  if (context.hasImage && context.hasDocument) return "请结合图片和资料继续整理";
  if (context.hasVideo) return "请分析这个视频的关键内容";
  if (context.hasImage) return "请结合这张图片继续分析";
  if (context.hasDocument) return "请总结这份资料的重点";
  return null;
};

const buildEmptySuggestion = (context: PredictionContext): string => {
  if (context.optionLabel) return `我选${context.optionLabel}，请继续细化`;
  const attachment = attachmentSuggestion(context);
  if (attachment) return attachment;
  if (context.wantsContinue) return "好的，请继续";
  if (context.asksQuestion) return "好的，我来补充一下";
  if (/总结|要点|清单|步骤/u.test(context.lastAssistant)) {
    return "请把上面的内容整理成可执行清单";
  }
  if (/风险|注意|禁忌/u.test(context.lastAssistant)) {
    return "请重点说明需要注意的风险";
  }
  if (/对比|区别|优劣/u.test(context.lastAssistant)) {
    return "请把关键差异再对比清楚";
  }
  if (context.lastAssistant.length > 120) return "请再精简成 3 条要点";
  if (context.lastAssistant) {
    return context.mode === "aside"
      ? "请把刚才的内容整理成要点"
      : "请结合上面的内容继续说明";
  }
  return context.mode === "aside"
    ? "帮我记录一下刚才的想法"
    : "帮我梳理一下这个主题的核心要点";
};

const buildCandidates = (context: PredictionContext): string[] => {
  const list: string[] = [];
  if (context.optionLabel) list.push(`我选${context.optionLabel}，请继续细化`);
  const attachment = attachmentSuggestion(context);
  if (attachment) list.push(attachment);
  if (context.wantsContinue) list.push("好的，请继续", "可以，请继续展开");
  if (context.asksQuestion) list.push("好的，我来补充一下", "是的，请按这个方向继续");
  if (/总结|要点|清单|步骤/u.test(context.lastAssistant)) {
    list.push("请把上面的内容整理成可执行清单");
  }
  if (/风险|注意|禁忌/u.test(context.lastAssistant)) {
    list.push("请重点说明需要注意的风险");
  }
  if (/对比|区别|优劣/u.test(context.lastAssistant)) {
    list.push("请把关键差异再对比清楚");
  }
  if (context.lastAssistant.length > 120) list.push("请再精简成 3 条要点");
  if (context.lastAssistant) {
    list.push(
      context.mode === "aside"
        ? "请把刚才的内容整理成要点"
        : "请结合上面的内容继续说明",
    );
  }
  list.push(
    ...(context.hasDocument ? ["帮我总结这份资料的重点"] : []),
    ...(context.hasImage ? ["帮我分析这张图片的重点"] : []),
    ...(context.hasVideo ? ["帮我分析这个视频的关键内容"] : []),
    "帮我把上面的内容整理成 3 条要点",
    "请结合上面的内容继续展开说明",
    ...(context.optionLabel ? [] : ["我选第一个，请继续细化"]),
    "继续展开说明具体步骤",
    "再详细一点，并给出具体示例",
    "总结一下上面的重点",
    "分析一下这个方案的关键点",
    "好的，请按这个方向继续",
    "是的，请按这个方向继续",
    "帮我梳理一下这个主题的核心要点",
  );
  return [...new Set(list)];
};

const continuationForPrefix = (base: string, context: PredictionContext): string | null => {
  if (!base) return buildEmptySuggestion(context);
  if (context.optionLabel) {
    if (base.endsWith("方案")) {
      return `${context.optionLabel.replace(/^方案/u, "")}，请继续细化`;
    }
    if (base.endsWith("选项")) {
      return `${context.optionLabel.replace(/^选项/u, "")}，请继续细化`;
    }
    if (base.endsWith("我选") || base.endsWith("选")) {
      return `${context.optionLabel}，请继续细化`;
    }
  }
  if (base.endsWith("我选") || base.endsWith("选")) return "第一个，请继续细化";
  if (base.endsWith("帮")) return "我把上面的内容整理成 3 条要点";
  if (base.endsWith("帮我")) {
    if (context.hasDocument) return "总结这份资料的重点";
    if (context.hasImage) return "分析这张图片的重点";
    if (context.hasVideo) return "分析这个视频的关键内容";
    return "把上面的内容整理成 3 条要点";
  }
  if (base.endsWith("请")) return "结合上面的内容继续展开说明";
  if (base.endsWith("把")) return "上面的内容整理成 3 条要点";
  if (base.endsWith("再")) return "详细一点，并给出具体示例";
  if (base.endsWith("继")) return "续展开说明具体步骤";
  if (base.endsWith("总")) return "结一下上面的重点";
  if (base.endsWith("分")) return "析一下这个方案的关键点";
  if (base.endsWith("好")) return "的，请按这个方向继续";
  if (base.endsWith("是")) return "的，请按这个方向继续";
  if (base.endsWith("可以")) return "，请继续展开";
  if (/[。！？!?]/u.test(base)) {
    return context.lastAssistant ? "请结合上面的内容继续展开说明" : "请补充具体细节";
  }
  if (base.length <= 24) return "，请结合上面的内容继续说明";
  return "，请补充具体细节";
};

const contextSignature = (input: ChatPredictionInput): string => {
  const messages = input.messages.slice(-MAX_CONTEXT_MESSAGES).map((message) => {
    const text = cleanMessageText(message.text).slice(0, MAX_MESSAGE_TEXT);
    const status = message.generationConfirmation?.status || "";
    return `${message.role}:${status}:${text}`;
  });
  const attachments = input.attachments.map((item) => item.kind).sort();
  return JSON.stringify([
    input.conversationKey,
    input.mode,
    messages,
    attachments,
    input.replyingTo?.type || "",
    input.replyingTo?.text ? cleanMessageText(input.replyingTo.text).slice(0, 80) : "",
  ]);
};

export function chatPredictionKey(input: ChatPredictionInput): string {
  return `${input.conversationKey}|${input.text}|${contextSignature(input)}`;
}

export function predictChatSuggestion(input: ChatPredictionInput): ChatPrediction | null {
  if (input.mode !== "main" && input.mode !== "aside") return null;
  if (input.busy || input.hasConfirmation || input.composing) return null;
  if (!input.cursorAtEnd || input.hasSelection) return null;
  if (input.text.length > 4000) return null;
  const context = buildContext(input);
  const candidates = buildCandidates(context);
  let suffix = "";
  if (!input.text.trim()) {
    suffix = buildEmptySuggestion(context);
  } else {
    const base = input.text.replace(/\s+$/u, "");
    const lowerBase = base.toLowerCase();
    const matched = candidates.find(
      (candidate) => candidate.length > base.length && candidate.toLowerCase().startsWith(lowerBase),
    );
    suffix = matched ? matched.slice(base.length) : (continuationForPrefix(base, context) || "");
  }
  suffix = suffix.slice(0, MAX_PREDICTION_SUFFIX);
  if (!suffix.trim()) return null;
  return {
    key: chatPredictionKey(input),
    suffix,
    fullText: `${input.text}${suffix}`,
  };
}
