import type { ChatMessage, MaterialSource } from './workshop.types';

export interface ResolvedProposalConfirmation {
  type: 'image' | 'video';
  prompt: string;
  subject: string;
  ratio: string;
  referenceNames: string[];
  duration?: number;
  source: 'affirmation' | 'proposal_reference';
}

export interface ResolvedDirectCreation {
  type: 'image';
  instruction: string;
  referenceNames: string[];
  ratio: string;
}

export interface ResolvedFollowUpRequest {
  type: 'image';
  instruction: string;
  referenceNames: string[];
}

export const MAX_CHECK_REFERENCE_IMAGES = 4;

const ASPECT_RATIOS = ['21:9', '16:9', '9:16', '4:3', '3:4', '1:1', '2:3', '3:2'];

function mediaNameFromUrl(url: string): string {
  const clean = String(url || '').split(/[?#]/u)[0];
  const parts = clean.split('/').filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 1] : '';
}

function secondsFromText(text: string): number | undefined {
  const match = /(\d{1,3})\s*(?:秒|s\b)/iu.exec(text);
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isFinite(value) && value >= 1 ? value : undefined;
}

export function isAffirmationReply(text: string): boolean {
  const normalized = String(text || '')
    .replace(/[\s，,。.!！~～、；;]+/gu, '')
    .toLowerCase();
  if (!normalized || normalized.length > 20) return false;
  if (
    /^(?:确认|确定|可以|好的|好|行|没问题|同意|就这样|确认方案|确认这个方案|按这个来|按这个方案来|按这个方案生成|按上面的来|生成吧|开始吧|开始生成|确认生成|ok|okay|yes|嗯|嗯嗯|对|对的|是的|是)$/u.test(
      normalized,
    )
  ) {
    return true;
  }
  if (
    /^(?:确认|可以|没问题|同意|好的|好|行|那就).{0,8}(?:按这个|按上面|就这样|生成|开始|来吧|确认)/u.test(
      normalized,
    )
  ) {
    return true;
  }
  return /^(?:按这个|按上面|就按这个|就按上面).{0,6}(?:方案|来|生成|开始)/u.test(
    normalized,
  );
}

export function isProposalReferenceRequest(text: string): boolean {
  const normalized = String(text || '').replace(/\s+/gu, '');
  if (!normalized || normalized.length > 100) return false;
  return /(?:按|按照|照着|根据)(?:刚才|刚刚|上面|上一轮|之前|前面|这个|刚才那个).{0,8}(?:方案|计划|方案来|方案生成)/u.test(
    normalized,
  ) || /就按(?:刚才|上面|这个|刚才那个)/u.test(normalized) || /(?:刚才|上面|上一轮|之前|前面).{0,6}(?:方案|融合方案).{0,8}(?:生成|重新生成|再来|出图|做)/u.test(
    normalized,
  );
}

export function isGenerationProposalText(text: string): boolean {
  const content = String(text || '').trim();
  if (content.length < 30) return false;
  if (/(?:已生成|生成好了|正在生成|准备生成图片|准备生成视频)/u.test(content)) {
    return false;
  }
  const hasPlan =
    /(?:融合方案|生成方案|创作方案|图片方案|视频方案|提示词|画面描述|分镜方案)/u.test(
      content,
    ) &&
    /(?:风格|画风|主体|构图|场景|镜头|元素|画面|配色|光线|文字|比例|人物|背景)/u.test(
      content,
    );
  const hasGenerate = /(?:生成|创作|绘制|画|制作|融合|做一张|做一段)/u.test(content);
  const asksConfirmation = /(?:确认后|确认一下|你确认|确认之后|可以生成|就能生成|就开始|帮你生成|为你生成|需要我|要我|是否|要不要|可以帮你|我可以|确认)/u.test(
    content,
  );
  return hasPlan && hasGenerate && asksConfirmation;
}

export function mentionsReferenceImages(text: string): boolean {
  return /(?:参考图|原图|上传的?图|这两张|那两张|两张(?:图片|图|照片)?|这几张|多张图|这张图|那张图|第一张|第二张|图[1-4一二三四]|融合|合并|合成一张|拼在一起|保留.{0,12}(?:人物|角色|画风|风格|背景|主体)|按.{0,8}图)/u.test(
    text,
  );
}

export function isImageSource(source: MaterialSource): boolean {
  if (/^image\//iu.test(String(source.mime || ''))) return true;
  return /\.(?:png|jpe?g|webp|gif|bmp)$/iu.test(String(source.storedAs || ''));
}

export function recentImageReferences(
  messages: ChatMessage[],
  sources: MaterialSource[],
  beforeIndex: number = messages.length,
  limit: number = MAX_CHECK_REFERENCE_IMAGES,
): string[] {
  const names: string[] = [];
  const add = (name: string): void => {
    const value = String(name || '').trim();
    if (value && !names.includes(value)) names.push(value);
  };
  const end = Math.max(0, Math.min(beforeIndex, messages.length));
  const start = Math.max(0, end - 12);
  const userIndexes: number[] = [];
  for (let index = start; index < end; index += 1) {
    if (messages[index].role === 'user') userIndexes.push(index);
  }
  for (const index of userIndexes.slice(-6)) {
    for (const attachment of messages[index].attachments || []) {
      if (attachment.kind !== 'image' && !/^image\//iu.test(attachment.mime || '')) {
        continue;
      }
      const source = attachment.sourceId
        ? sources.find((item: MaterialSource) => item.id === attachment.sourceId)
        : undefined;
      add(source?.storedAs || mediaNameFromUrl(attachment.url || ''));
    }
  }
  if (!names.length) {
    for (let index = start; index < end; index += 1) {
      const asset = messages[index].asset;
      if (asset?.type === 'image' && asset.url) {
        add(mediaNameFromUrl(asset.url));
      }
    }
  }
  if (!names.length) {
    const fallback = sources.filter(isImageSource).slice(-2);
    for (const source of fallback) add(source.storedAs);
  }
  return names.slice(-limit);
}

function detectProposalType(proposal: string, userText: string): 'image' | 'video' {
  const combined = `${proposal}\n${userText}`;
  const videoIntent =
    /(?:视频方案|视频生成|生成.{0,4}视频|做一段.{0,4}视频|有声视频)/u.test(combined) ||
    (/(?:视频|短片|动画)/u.test(combined) &&
      !/(?:图片|图像|照片|插画|海报|画风|Q版)/u.test(combined));
  return videoIntent ? 'video' : 'image';
}

function extractRatio(text: string, type: 'image' | 'video'): string {
  const matches: { index: number; ratio: string }[] = [];
  const pattern = new RegExp(`(${ASPECT_RATIOS.join('|')})`, 'gu');
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    matches.push({ index: match.index, ratio: match[1] });
  }
  if (matches.length) {
    matches.sort((left, right) => left.index - right.index);
    return matches[0].ratio;
  }
  if (/(?:竖版|竖屏)/u.test(text)) return '9:16';
  if (/(?:方形|正方形)/u.test(text)) return '1:1';
  if (/(?:横版|横屏)/u.test(text)) return '16:9';
  return type === 'image' ? 'auto' : 'adaptive';
}

function cleanHeading(line: string): string {
  return line
    .replace(/^#+\s*/u, '')
    .replace(/^(?:[一二三四五六七八九十]+|\d+)[、.．]\s*/u, '')
    .trim();
}

const PLAN_HEADING =
  /^(?:#{1,6}\s*)?(?:(?:[一二三四五六七八九十]+|\d+)[、.．]\s*)?(?:融合方案|生成方案|创作方案|图片方案|视频方案|方案)(?:[：:].*)?$/u;
const CONFIRM_HEADING =
  /^(?:#{1,6}\s*)?(?:(?:[一二三四五六七八九十]+|\d+)[、.．]\s*)?(?:需要你确认|需要您确认|待您确认|待确认|确认事项|可选后续)/u;

function extractPlanBody(text: string): string {
  let lines = String(text || '')
    .replace(/\r/gu, '')
    .split('\n')
    .map((line: string) => line.trim())
    .filter(Boolean);
  if (
    lines.length &&
    /^(?:可以|好的|没问题|当然)/u.test(lines[0]) &&
    /(?:方案|生成)/u.test(lines[0])
  ) {
    lines.shift();
  }
  if (
    lines.length &&
    /^(?:如果需要|如需|如果希望|需要我).{0,40}(?:调整|修改|告诉我|继续)/u.test(
      lines[lines.length - 1],
    )
  ) {
    lines.pop();
  }
  const planStart = lines.findIndex(
    (line: string, index: number) => index > 0 && PLAN_HEADING.test(line),
  );
  if (planStart > 0) lines = lines.slice(planStart);
  const confirmStart = lines.findIndex(
    (line: string, index: number) => index > 0 && CONFIRM_HEADING.test(line),
  );
  if (confirmStart > 0) lines = lines.slice(0, confirmStart);
  return lines.join('\n').trim() || String(text || '').trim();
}

function subjectFromPlan(planBody: string, type: 'image' | 'video'): string {
  const lines = planBody
    .split('\n')
    .map((line: string) => line.trim())
    .filter(Boolean);
  const heading = lines.find((line: string) => PLAN_HEADING.test(line));
  const first = cleanHeading(heading || lines[0] || '');
  const subject = first.replace(/[：:]\s*$/u, '').slice(0, 60);
  return subject || (type === 'image' ? '图片生成' : '视频生成');
}

function composeConfirmedPrompt(input: {
  type: 'image' | 'video';
  planBody: string;
  userText: string;
  referenceNames: string[];
  extraInstruction?: string;
}): string {
  const count = input.referenceNames.length;
  const referenceNote = count
    ? `（参考图共 ${count} 张，按顺序对应图1、图2${count > 2 ? '……' : ''}）`
    : '';
  const intro =
    input.type === 'video'
      ? count
        ? `请参考提供的参考图${referenceNote}，按以下已确认方案生成视频：`
        : '请按以下已确认方案生成视频：'
      : count > 1
        ? `请将提供的 ${count} 张参考图${referenceNote}融合创作成一张新图片，严格遵循以下已确认方案：`
        : count === 1
          ? '请参考提供的图片，按以下已确认方案生成一张新图片：'
          : '请按以下已确认方案生成一张新图片：';
  const parts = [intro, input.planBody];
  const requirement = input.userText.trim();
  if (requirement && !input.planBody.includes(requirement)) {
    parts.push(`用户原始需求：${requirement.slice(0, 600)}`);
  }
  const extra = String(input.extraInstruction || '').trim();
  if (extra) parts.push(`本轮补充要求：${extra.slice(0, 300)}`);
  return parts.join('\n\n').slice(0, 4000);
}

export function resolveProposalConfirmation(
  messages: ChatMessage[],
  sources: MaterialSource[],
  replyText: string,
): ResolvedProposalConfirmation | null {
  const text = String(replyText || '').trim();
  const affirmation = isAffirmationReply(text);
  const proposalReference = !affirmation && isProposalReferenceRequest(text);
  if (!affirmation && !proposalReference) return null;
  if (!messages.length) return null;

  let targetIndex = -1;
  if (affirmation) {
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'assistant') return null;
    if (last.generationConfirmation || last.asset || last.workflowEntry) return null;
    if (!isGenerationProposalText(last.text || '')) return null;
    targetIndex = messages.length - 1;
  } else {
    const start = Math.max(0, messages.length - 10);
    for (let index = messages.length - 1; index >= start; index -= 1) {
      const message = messages[index];
      if (message.role !== 'assistant') continue;
      if (message.generationConfirmation || message.asset || message.workflowEntry) {
        continue;
      }
      if (isGenerationProposalText(message.text || '')) {
        targetIndex = index;
        break;
      }
    }
  }
  if (targetIndex < 0) return null;

  let userIndex = -1;
  for (let index = targetIndex - 1; index >= 0; index -= 1) {
    if (messages[index].role === 'user' && String(messages[index].text || '').trim()) {
      userIndex = index;
      break;
    }
  }
  if (userIndex < 0) return null;

  const proposal = String(messages[targetIndex].text || '').trim();
  const userText = String(messages[userIndex].text || '').trim();
  const combined = `${userText}\n${proposal}`;
  const type = detectProposalType(proposal, userText);
  const referenceNames = mentionsReferenceImages(combined)
    ? recentImageReferences(messages, sources, targetIndex)
    : [];
  const planBody = extractPlanBody(proposal);
  const prompt = composeConfirmedPrompt({
    type,
    planBody,
    userText,
    referenceNames,
    extraInstruction: proposalReference ? text : undefined,
  });
  const duration =
    type === 'video'
      ? secondsFromText(text) ?? secondsFromText(userText) ?? secondsFromText(proposal)
      : undefined;
  return {
    type,
    prompt,
    subject: subjectFromPlan(planBody, type),
    ratio: extractRatio(combined, type),
    referenceNames,
    ...(duration ? { duration } : {}),
    source: affirmation ? 'affirmation' : 'proposal_reference',
  };
}

function dedupeNames(names: string[], limit = MAX_CHECK_REFERENCE_IMAGES): string[] {
  return Array.from(
    new Set(names.map((name: string) => String(name || '').trim()).filter(Boolean)),
  ).slice(-limit);
}

export function imageSourceNames(
  sources: MaterialSource[],
  sourceIds: string[] = [],
  limit: number = MAX_CHECK_REFERENCE_IMAGES,
): string[] {
  const byId = new Map(sources.map((source: MaterialSource) => [source.id, source]));
  const picked = sourceIds.length
    ? sourceIds
        .map((id: string) => byId.get(id))
        .filter((source: MaterialSource | undefined): source is MaterialSource => Boolean(source))
    : sources;
  return picked
    .filter(isImageSource)
    .map((source: MaterialSource) => source.storedAs)
    .filter(Boolean)
    .slice(-limit);
}

function availableReferenceNames(
  messages: ChatMessage[],
  sources: MaterialSource[],
  attachmentSourceIds: string[] = [],
): string[] {
  const current = imageSourceNames(sources, attachmentSourceIds);
  if (current.length >= 2) return current;
  const recent = recentImageReferences(messages, sources, messages.length);
  const merged = [
    ...recent.filter((name: string) => !current.includes(name)),
    ...current,
  ];
  return dedupeNames(merged);
}

const NEGATED_CREATION_REQUEST =
  /(?:先别|不要|别|不用|无需|不需要).{0,8}(?:生成|出图|创作|画|制作|做)|(?:只|仅)(?:给|要|输出|看|做).{0,8}(?:方案|提示词|建议|分析)/u;

const MULTI_IMAGE_CREATION =
  /(?:融合|合成|合并|拼在一起|组合成|创作|生成|做一张|做张|画一张|画张|绘制|P成|改造成|变成一张|放在一起|结合成)/u;
const MULTI_IMAGE_REFERENCE =
  /(?:这两张|那两张|两张(?:图片|图|照片)?|这几张|多张|所有(?:的)?图|全部(?:的)?图|这些图|图片.{0,10}(?:融合|合成|合并)|(?:融合|合成|合并).{0,10}(?:图片|图)|图[1-4一二三四].{0,10}(?:融合|合成|合并|组合))/u;

export function isMultiImageCreationRequest(text: string): boolean {
  const content = String(text || '').trim();
  if (!content || NEGATED_CREATION_REQUEST.test(content)) return false;
  return MULTI_IMAGE_CREATION.test(content) && MULTI_IMAGE_REFERENCE.test(content);
}

export function ratioOfMediaText(text: string, type: 'image' | 'video' = 'image'): string {
  return extractRatio(String(text || ''), type);
}

export function directImageCreationRequest(
  messages: ChatMessage[],
  sources: MaterialSource[],
  text: string,
  attachmentSourceIds: string[] = [],
): ResolvedDirectCreation | null {
  const instruction = String(text || '').trim();
  if (!isMultiImageCreationRequest(instruction)) return null;
  const referenceNames = availableReferenceNames(messages, sources, attachmentSourceIds);
  if (referenceNames.length < 2) return null;
  return {
    type: 'image',
    instruction,
    referenceNames,
    ratio: extractRatio(instruction, 'image'),
  };
}

export function isUploadCorrectionReply(text: string): boolean {
  const normalized = String(text || '').replace(/\s+/gu, '');
  if (!normalized || normalized.length > 60) return false;
  return /(?:我(?:已经)?(?:传|发|上传|给)|传给你|发给你|给你.{0,6}(?:张|图片)|两张都|都传了|都发了|已经传了|已经发了|你看不到|没收到|收到.{0,4}(?:吗|没)|就是这(?:两|几)张|用这(?:两|几)张|刚才那(?:两|几)张|重新看|再看一下|看下这?两张)/u.test(
    normalized,
  );
}

export function resolveFollowUpMediaRequest(
  messages: ChatMessage[],
  sources: MaterialSource[],
  replyText: string,
  attachmentSourceIds: string[] = [],
): ResolvedFollowUpRequest | null {
  const text = String(replyText || '').trim();
  if (!isUploadCorrectionReply(text) || !messages.length) return null;
  const last = messages[messages.length - 1];
  if (last?.role !== 'assistant') return null;
  const referenceNames = availableReferenceNames(messages, sources, attachmentSourceIds);
  if (referenceNames.length < 2) return null;

  let instruction = '';
  const start = Math.max(0, messages.length - 10);
  for (let index = messages.length - 1; index >= start; index -= 1) {
    const message = messages[index];
    if (message.role !== 'user') continue;
    const candidate = String(message.text || '').trim();
    if (!candidate || isUploadCorrectionReply(candidate)) continue;
    if (NEGATED_CREATION_REQUEST.test(candidate)) continue;
    if (!/(?:融合|合成|合并|创作|生成|做一张|画|修改|改成|编辑|P图|处理|组合)/u.test(candidate)) {
      continue;
    }
    instruction = candidate;
    break;
  }
  if (!instruction) return null;
  const wantsVideo =
    /(?:视频|短片|动画)/u.test(instruction) &&
    !/(?:图片|图像|照片|图)/u.test(instruction);
  if (wantsVideo) return null;
  return { type: 'image', instruction, referenceNames };
}
