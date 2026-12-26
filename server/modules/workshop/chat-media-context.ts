import type {
  MediaContinuationResult,
  MediaOperation,
  MediaReferenceRole,
} from '../../../shared/chat-intent';
import type {
  ChatMessage,
  ChatMessageAttachment,
  MaterialSource,
  WorkshopProjectBody,
} from './workshop.types';

export type TurnAttachmentKind = 'image' | 'video' | 'document';

export interface TurnAttachment {
  sourceId: string;
  name: string;
  displayName: string;
  mime: string;
  kind: TurnAttachmentKind;
  size?: number;
  storedAs: string;
  order: number;
  url: string;
}

export interface TurnAttachmentResolution {
  attachments: TurnAttachment[];
  images: TurnAttachment[];
  videos: TurnAttachment[];
  documents: TurnAttachment[];
  missingSourceIds: string[];
}

export interface MediaCandidate {
  name: string;
  sourceId?: string;
  displayName: string;
  origin: 'current' | 'pending_request' | 'last_request' | 'recent_upload' | 'generated_asset';
}

export interface ChatMediaPendingRequest {
  id: string;
  type: 'image' | 'video';
  operation: MediaOperation;
  originalText: string;
  ratio?: string;
  requiredReferenceCount: number;
  referenceNames: string[];
  referenceSourceIds: string[];
  referenceRoles: MediaReferenceRole[];
  createdAt: string;
  status:
    | 'awaiting_clarification'
    | 'awaiting_confirmation'
    | 'generating'
    | 'failed'
    | 'completed'
    | 'cancelled';
  clarificationQuestion?: string;
  confirmationId?: string;
  userText?: string;
}

export interface ChatMediaConversationState {
  pendingRequest?: ChatMediaPendingRequest | null;
  lastRequest?: ChatMediaPendingRequest | null;
  lastTurn?: {
    at: string;
    sourceIds: string[];
    imageNames: string[];
    imageCount: number;
  } | null;
}

export interface ReferencePlanInput {
  projectId: string;
  sources: MaterialSource[];
  messages: ChatMessage[];
  state: ChatMediaConversationState;
  currentAttachments: TurnAttachment[];
  text: string;
  operation: MediaOperation;
  semantic?: Pick<
    MediaContinuationResult,
    'referenceNames' | 'referenceRoles' | 'requiredReferenceCount' | 'instruction'
  > | null;
  explicitNames?: string[];
  explicitRoles?: MediaReferenceRole[];
  requiredReferenceCountHint?: number;
  maxReferences?: number;
}

export interface ReferencePlanResult {
  operation: MediaOperation;
  referenceNames: string[];
  referenceSourceIds: string[];
  referenceRoles: MediaReferenceRole[];
  requiredReferenceCount: number;
  missingCount: number;
  notice?: string;
}

export const MAX_MEDIA_REFERENCE_IMAGES = 14;

const IMAGE_EXT = /\.(?:png|jpe?g|webp|gif|bmp|tiff?)$/iu;
const VIDEO_EXT = /\.(?:mp4|mov|m4v|webm)$/iu;

function cleanString(value: unknown, max = 2000): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function mediaNameFromUrl(url: string): string {
  const clean = String(url || '').split(/[?#]/u)[0];
  const parts = clean.split('/').filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 1] : '';
}

function fileTypeOf(source: MaterialSource): string {
  const fileType = (source.files || [])
    .map((file) => String(file.type || '').toLowerCase())
    .find(Boolean);
  if (fileType) return fileType;
  const mime = String(source.mime || '').toLowerCase();
  if (mime.includes('/')) return mime.split('/')[1].split(';')[0];
  return String(source.storedAs || source.name || '').toLowerCase().split('.').pop() || '';
}

export function kindOfSource(source: MaterialSource): TurnAttachmentKind {
  const mime = String(source.mime || '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  const type = fileTypeOf(source);
  if (IMAGE_EXT.test(`.${type}`) || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(type)) {
    return 'image';
  }
  if (VIDEO_EXT.test(`.${type}`) || ['mp4', 'mov', 'm4v', 'webm'].includes(type)) {
    return 'video';
  }
  if (IMAGE_EXT.test(String(source.storedAs || ''))) return 'image';
  if (VIDEO_EXT.test(String(source.storedAs || ''))) return 'video';
  return 'document';
}

export function resolveTurnAttachments(
  projectId: string,
  sources: MaterialSource[],
  attachmentSourceIds: string[],
): TurnAttachmentResolution {
  const byId = new Map<string, MaterialSource>();
  for (const source of sources || []) {
    if (source?.id) byId.set(source.id, source);
  }
  const seen = new Set<string>();
  const attachments: TurnAttachment[] = [];
  const missingSourceIds: string[] = [];
  for (const rawId of attachmentSourceIds || []) {
    const sourceId = String(rawId || '').trim();
    if (!sourceId || seen.has(sourceId)) continue;
    seen.add(sourceId);
    const source = byId.get(sourceId);
    if (!source || !source.storedAs) {
      missingSourceIds.push(sourceId);
      continue;
    }
    const kind = kindOfSource(source);
    const mime =
      String(source.mime || '').trim() ||
      (kind === 'image' ? 'image/png' : kind === 'video' ? 'video/mp4' : 'application/octet-stream');
    attachments.push({
      sourceId: source.id,
      name: source.storedAs,
      displayName: source.name || source.storedAs,
      mime,
      kind,
      size: source.size,
      storedAs: source.storedAs,
      order: attachments.length + 1,
      url: `/api/media/${projectId}/${source.storedAs}`,
    });
  }
  return {
    attachments,
    images: attachments.filter((item) => item.kind === 'image'),
    videos: attachments.filter((item) => item.kind === 'video'),
    documents: attachments.filter((item) => item.kind === 'document'),
    missingSourceIds,
  };
}

function normalizeRoleList(value: unknown): MediaReferenceRole[] {
  if (!Array.isArray(value)) return [];
  const roles: MediaReferenceRole[] = [];
  const seen = new Set<number>();
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const source = item as Record<string, unknown>;
    const index = Number(source.index);
    const role = cleanString(source.role, 30);
    if (!Number.isInteger(index) || index < 1 || index > MAX_MEDIA_REFERENCE_IMAGES || !role) continue;
    if (seen.has(index)) continue;
    seen.add(index);
    roles.push({ index, role });
  }
  return roles.sort((left, right) => left.index - right.index);
}

function normalizePendingRequest(value: unknown): ChatMediaPendingRequest | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const type = source.type === 'video' ? 'video' : source.type === 'image' ? 'image' : null;
  const operation = (
    ['none', 'generate', 'fuse', 'edit', 'compose'] as readonly string[]
  ).includes(String(source.operation || ''))
    ? (source.operation as MediaOperation)
    : 'generate';
  const statuses = [
    'awaiting_clarification',
    'awaiting_confirmation',
    'generating',
    'failed',
    'completed',
    'cancelled',
  ];
  if (!type) return null;
  const status = statuses.includes(String(source.status || ''))
    ? (source.status as ChatMediaPendingRequest['status'])
    : 'awaiting_clarification';
  const referenceNames = Array.isArray(source.referenceNames)
    ? Array.from(
        new Set(
          source.referenceNames
            .map((item) => cleanString(item, 200))
            .filter(Boolean),
        ),
      ).slice(0, MAX_MEDIA_REFERENCE_IMAGES)
    : [];
  const referenceSourceIds = Array.isArray(source.referenceSourceIds)
    ? Array.from(
        new Set(
          source.referenceSourceIds
            .map((item) => cleanString(item, 120))
            .filter(Boolean),
        ),
      )
    : [];
  const rawCount = Number(source.requiredReferenceCount);
  return {
    id: cleanString(source.id, 100) || `media-${Date.now()}`,
    type,
    operation,
    originalText: cleanString(source.originalText, 4000),
    ...(cleanString(source.ratio, 20) ? { ratio: cleanString(source.ratio, 20) } : {}),
    requiredReferenceCount: Number.isFinite(rawCount)
      ? Math.min(MAX_MEDIA_REFERENCE_IMAGES, Math.max(0, Math.round(rawCount)))
      : 0,
    referenceNames,
    referenceSourceIds,
    referenceRoles: normalizeRoleList(source.referenceRoles),
    createdAt: cleanString(source.createdAt, 60) || new Date().toISOString(),
    status,
    ...(cleanString(source.clarificationQuestion, 500)
      ? { clarificationQuestion: cleanString(source.clarificationQuestion, 500) }
      : {}),
    ...(cleanString(source.confirmationId, 100)
      ? { confirmationId: cleanString(source.confirmationId, 100) }
      : {}),
    ...(cleanString(source.userText, 2000) ? { userText: cleanString(source.userText, 2000) } : {}),
  };
}

export function normalizeChatMediaState(value: unknown): ChatMediaConversationState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const source = value as Record<string, unknown>;
  const pending = normalizePendingRequest(source.pendingRequest);
  const last = normalizePendingRequest(source.lastRequest);
  const rawTurn = source.lastTurn;
  let lastTurn: ChatMediaConversationState['lastTurn'] = null;
  if (rawTurn && typeof rawTurn === 'object' && !Array.isArray(rawTurn)) {
    const turn = rawTurn as Record<string, unknown>;
    lastTurn = {
      at: cleanString(turn.at, 60) || new Date().toISOString(),
      sourceIds: Array.isArray(turn.sourceIds)
        ? turn.sourceIds.map((item) => cleanString(item, 120)).filter(Boolean)
        : [],
      imageNames: Array.isArray(turn.imageNames)
        ? turn.imageNames.map((item) => cleanString(item, 200)).filter(Boolean)
        : [],
      imageCount: Number.isFinite(Number(turn.imageCount))
        ? Math.max(0, Math.round(Number(turn.imageCount)))
        : 0,
    };
  }
  return {
    ...(pending ? { pendingRequest: pending } : {}),
    ...(last ? { lastRequest: last } : {}),
    ...(lastTurn ? { lastTurn } : {}),
  };
}

export function mediaCandidatesFromMessages(
  messages: ChatMessage[],
  sources: MaterialSource[],
  state: ChatMediaConversationState,
  currentImages: TurnAttachment[],
): MediaCandidate[] {
  const result: MediaCandidate[] = [];
  const seen = new Set<string>();
  const add = (candidate: MediaCandidate): void => {
    if (!candidate.name || seen.has(candidate.name)) return;
    seen.add(candidate.name);
    result.push(candidate);
  };
  for (const image of currentImages) {
    add({
      name: image.storedAs,
      sourceId: image.sourceId,
      displayName: image.displayName,
      origin: 'current',
    });
  }
  const byStoredAs = new Map<string, MaterialSource>();
  const bySourceId = new Map<string, MaterialSource>();
  for (const source of sources || []) {
    if (source.storedAs) byStoredAs.set(source.storedAs, source);
    if (source.id) bySourceId.set(source.id, source);
  }
  const addNamed = (
    name: string,
    origin: MediaCandidate['origin'],
    sourceId?: string,
    displayName?: string,
  ): void => {
    const cleanName = cleanString(name, 200);
    if (!cleanName) return;
    const source = byStoredAs.get(cleanName) || (sourceId ? bySourceId.get(sourceId) : undefined);
    add({
      name: cleanName,
      ...(sourceId || source?.id ? { sourceId: sourceId || source?.id } : {}),
      displayName: displayName || source?.name || cleanName,
      origin,
    });
  };
  for (const request of [state.pendingRequest, state.lastRequest]) {
    if (!request) continue;
    const origin = request === state.pendingRequest ? 'pending_request' : 'last_request';
    request.referenceNames.forEach((name, index) => {
      addNamed(name, origin, request.referenceSourceIds[index]);
    });
  }
  const userMessages = (messages || []).filter((message) => message.role === 'user');
  let scanned = 0;
  for (let index = userMessages.length - 1; index >= 0 && scanned < 3; index -= 1) {
    const attachments = (userMessages[index].attachments || []).filter(
      (attachment: ChatMessageAttachment) =>
        attachment.kind === 'image' || /^image\//iu.test(attachment.mime || ''),
    );
    if (!attachments.length) continue;
    scanned += 1;
    for (const attachment of attachments) {
      const source = attachment.sourceId ? bySourceId.get(attachment.sourceId) : undefined;
      addNamed(
        source?.storedAs || mediaNameFromUrl(attachment.url || ''),
        'recent_upload',
        attachment.sourceId,
        attachment.name,
      );
    }
  }
  const generated: MediaCandidate[] = [];
  for (let index = messages.length - 1; index >= 0 && generated.length < 2; index -= 1) {
    const asset = messages[index].asset;
    if (asset?.type !== 'image' || !asset.url) continue;
    const name = mediaNameFromUrl(asset.url);
    if (!name) continue;
    generated.push({
      name,
      displayName: asset.name || name,
      origin: 'generated_asset',
    });
  }
  for (const item of generated.reverse()) add(item);
  return result.slice(0, MAX_MEDIA_REFERENCE_IMAGES);
}

function chineseNumber(value: string): number | null {
  const text = String(value || '').trim();
  if (/^\d+$/u.test(text)) {
    const parsed = Number(text);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  const digits: Record<string, number> = {
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10,
  };
  if (text === '十') return 10;
  if (text.length === 2 && text.startsWith('十')) {
    return 10 + (digits[text[1]] || 0);
  }
  if (text.length === 2 && text.endsWith('十')) {
    return (digits[text[0]] || 0) * 10;
  }
  if (text.length === 3 && text[1] === '十') {
    return (digits[text[0]] || 0) * 10 + (digits[text[2]] || 0);
  }
  return digits[text] ?? null;
}

export function mentionsPriorReferences(text: string): boolean {
  return /(?:刚才|刚刚|上面|之前|前面|已(?:经)?(?:传|发|上传)|传给你|发给你|这两张|那两张|这几张|第一张|第二张|第三张|图\s*[1-4一二三四]|上一张|刚才那|前面的图|上面的图)/u.test(
    String(text || ''),
  );
}

export function deriveReferenceRoles(text: string, count: number): MediaReferenceRole[] {
  const roles: MediaReferenceRole[] = [];
  const seen = new Set<number>();
  const patterns = [
    /第([一二两三四五六七八九十\d]+)张(?:图片|图|照片)?(?:的|里的|中的)?(人物|角色|主体|背景|场景|画风|风格|配色|颜色|构图|文字|元素|服装|表情)/gu,
    /图\s*(\d+)(?:的|里的|中的)?(人物|角色|主体|背景|场景|画风|风格|配色|颜色|构图|文字|元素|服装|表情)/gu,
  ];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const index = chineseNumber(match[1]);
      const role = match[2];
      if (!index || index < 1 || index > count || index > MAX_MEDIA_REFERENCE_IMAGES || seen.has(index)) {
        continue;
      }
      seen.add(index);
      roles.push({ index, role });
    }
  }
  return roles.sort((left, right) => left.index - right.index);
}

export function deriveRequiredReferenceCount(
  text: string,
  operation: MediaOperation,
  selectedCount: number,
  currentImageCount: number,
): number {
  const content = String(text || '');
  let hinted = 0;
  const countPatterns = [
    /(?:这|那|上面那|刚才那|融合|合并|合成|参考|用|把)([一二两三四五六七八九十\d]+)张/gu,
    /([一二两三四五六七八九十\d]+)张(?:图片|图|照片)?(?:融合|合成|合并|一起|共同|放到)/gu,
  ];
  for (const pattern of countPatterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(content)) !== null) {
      const parsed = chineseNumber(match[1]);
      if (parsed && parsed > hinted) hinted = parsed;
    }
  }
  let maxOrdinal = 0;
  const ordinalPattern = /(?:第([一二两三四五六七八九十\d]+)张|图\s*(\d+))/gu;
  let ordinalMatch: RegExpExecArray | null;
  while ((ordinalMatch = ordinalPattern.exec(content)) !== null) {
    const parsed = chineseNumber(ordinalMatch[1] || ordinalMatch[2]);
    if (parsed && parsed > maxOrdinal) maxOrdinal = parsed;
  }
  let required = Math.max(hinted, maxOrdinal);
  if (/(?:这几张|这些图|所有(?:的)?图|全部(?:的)?图)/u.test(content)) {
    required = Math.max(required, currentImageCount > 0 ? currentImageCount : selectedCount || 2);
  }
  if (operation === 'fuse' || operation === 'compose') {
    required = Math.max(2, required);
  } else if (operation === 'edit') {
    required = Math.max(1, required);
  } else if (operation === 'generate') {
    if (currentImageCount > 0 && (required > 0 || /(?:参考|根据|用这|用图|这两张|这几张|这张图|原图)/u.test(content))) {
      required = Math.max(required, selectedCount > 0 ? selectedCount : currentImageCount);
    }
  }
  return Math.min(MAX_MEDIA_REFERENCE_IMAGES, required);
}

export function planReferencesForRequest(input: ReferencePlanInput): ReferencePlanResult {
  const maxReferences = input.maxReferences || MAX_MEDIA_REFERENCE_IMAGES;
  const currentImages = (input.currentAttachments || []).filter((item) => item.kind === 'image');
  const candidates = mediaCandidatesFromMessages(
    input.messages,
    input.sources,
    input.state,
    currentImages,
  );
  const byName = new Map(candidates.map((item) => [item.name, item]));
  const explicitNames = Array.from(
    new Set(
      [
        ...(input.semantic?.referenceNames || []),
        ...(input.explicitNames || []),
      ]
        .map((name) => String(name || '').trim())
        .filter(Boolean),
    ),
  );
  const selected: MediaCandidate[] = [];
  const pushCandidate = (name: string): void => {
    const candidate =
      byName.get(name) ||
      candidates.find(
        (item) =>
          item.displayName === name ||
          (name.length >= 2 && item.displayName.includes(name)),
      );
    if (!candidate || selected.some((item) => item.name === candidate.name)) return;
    selected.push(candidate);
  };
  const pendingActiveForMerge = input.state.pendingRequest?.status === 'awaiting_clarification';
  const pendingRequiredForMerge = input.state.pendingRequest?.requiredReferenceCount || 0;
  if (explicitNames.length) {
    explicitNames.forEach(pushCandidate);
  } else if (
    pendingActiveForMerge &&
    currentImages.length > 0 &&
    pendingRequiredForMerge > currentImages.length
  ) {
    // 上一轮因图片不足被澄清，本轮补传：原参考图在前、新上传图在后
    for (const name of input.state.pendingRequest?.referenceNames || []) {
      pushCandidate(name);
    }
    currentImages.forEach((image) => pushCandidate(image.storedAs));
  } else if (currentImages.length) {
    currentImages.forEach((image) => pushCandidate(image.storedAs));
  } else {
    const pending = input.state.pendingRequest || input.state.lastRequest;
    const pendingNames =
      pending && pending.referenceNames.length
        ? pending.referenceNames.filter((name) => byName.has(name))
        : [];
    const mentionsGenerated = /(?:这张图|那张图|这个图|刚才生成|刚生成|上一张|刚才那张|生成的图)/u.test(
      input.text,
    );
    const generated = candidates.filter((item) => item.origin === 'generated_asset');
    const recentUploads = candidates.filter((item) => item.origin === 'recent_upload');
    if (pendingNames.length && (pending?.status === 'awaiting_clarification' || mentionsPriorReferences(input.text))) {
      pendingNames.forEach(pushCandidate);
    } else if (mentionsGenerated && generated.length) {
      pushCandidate(generated[generated.length - 1].name);
    } else if (mentionsPriorReferences(input.text)) {
      recentUploads.forEach((item) => pushCandidate(item.name));
      if (!selected.length && generated.length) {
        pushCandidate(generated[generated.length - 1].name);
      }
    } else if (input.operation === 'fuse' || input.operation === 'compose') {
      recentUploads.forEach((item) => pushCandidate(item.name));
    } else if (input.operation === 'edit') {
      if (recentUploads.length === 1 && !generated.length) {
        pushCandidate(recentUploads[0].name);
      } else if (!recentUploads.length && generated.length) {
        pushCandidate(generated[generated.length - 1].name);
      }
    }
  }
  const operation = input.operation;
  const hintedRequired =
    input.semantic?.requiredReferenceCount ||
    input.requiredReferenceCountHint ||
    0;
  let required = hintedRequired > 0
    ? hintedRequired
    : deriveRequiredReferenceCount(
        input.text,
        operation,
        selected.length,
        currentImages.length,
      );
  if (
    required === 0 &&
    selected.length > 0 &&
    (operation === 'fuse' || operation === 'compose' || /融合|合成|合并|共同|放到|同一个场景/u.test(input.text))
  ) {
    required = Math.max(2, selected.length);
  }
  if (
    input.semantic &&
    input.semantic.referenceNames.length === 0 &&
    input.semantic.requiredReferenceCount === 0 &&
    operation === 'generate' &&
    currentImages.length > 0 &&
    deriveRequiredReferenceCount(input.text, operation, selected.length, currentImages.length) === 0
  ) {
    // 语义判断明确是纯文生图时尊重结果，不把本轮上传图自动带入
    selected.length = 0;
  }
  const referenceRolesRaw =
    (input.semantic?.referenceRoles?.length ? input.semantic.referenceRoles : []) ||
    [];
  const explicitRoles = input.explicitRoles || [];
  const roles =
    (referenceRolesRaw.length ? referenceRolesRaw : explicitRoles.length ? explicitRoles : deriveReferenceRoles(input.text, selected.length))
      .filter((role) => role.index >= 1 && role.index <= selected.length)
      .slice(0, selected.length);
  const referenceNames = selected.map((item) => item.name).slice(0, maxReferences);
  const referenceSourceIds = selected
    .slice(0, maxReferences)
    .map((item) => item.sourceId || '')
    .filter(Boolean);
  const missingCount = Math.max(0, required - referenceNames.length);
  let notice: string | undefined;
  if (required > maxReferences) {
    notice =
      maxReferences === 0
        ? '当前图片模型不支持参考图，无法完成这次参考图创作，请切换支持参考图的图片模型后再试。'
        : `当前图片模型最多支持 ${maxReferences} 张参考图，本次需要 ${required} 张，请减少参考图数量后再试。`;
  } else if (missingCount > 0) {
    if (currentImages.length > 0) {
      notice = `本轮实际收到 ${currentImages.length} 张图片，还需要再上传 ${missingCount} 张，才能完成这次创作。`;
    } else if (referenceNames.length > 0) {
      notice = `这次创作需要 ${required} 张参考图片，目前只找到 ${referenceNames.length} 张，请再上传 ${missingCount} 张图片，或说明具体要用哪几张。`;
    } else {
      notice = `这次创作需要 ${required} 张参考图片，目前还没有收到足够的图片，请先上传 ${required} 张图片再试。`;
    }
  }
  return {
    operation,
    referenceNames,
    referenceSourceIds,
    referenceRoles: roles,
    requiredReferenceCount: required,
    missingCount,
    ...(notice ? { notice } : {}),
  };
}

export function pendingRequestFromState(
  state: ChatMediaConversationState,
): ChatMediaPendingRequest | null {
  return state.pendingRequest || state.lastRequest || null;
}

export function rememberTurnState(
  project: WorkshopProjectBody,
  input: {
    at: string;
    attachments: TurnAttachment[];
    pendingRequest?: ChatMediaPendingRequest | null;
  },
): void {
  const previous = normalizeChatMediaState(project.chatMediaState);
  const imageNames = input.attachments
    .filter((item) => item.kind === 'image')
    .map((item) => item.storedAs);
  project.chatMediaState = {
    ...previous,
    ...(input.pendingRequest !== undefined ? { pendingRequest: input.pendingRequest } : {}),
    lastTurn: {
      at: input.at,
      sourceIds: input.attachments.map((item) => item.sourceId),
      imageNames,
      imageCount: imageNames.length,
    },
  };
}

export function mediaNameOf(url: string): string {
  return mediaNameFromUrl(url);
}
