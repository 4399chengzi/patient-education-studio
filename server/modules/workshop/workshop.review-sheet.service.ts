import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  REVIEW_SHEET_DOCUMENT_TITLE,
  REVIEW_SHEET_LEAN_HINT,
  buildReviewSheetSummaryRows,
  formatReviewSheetDuration,
  hasReviewSheetSelection,
  normalizeReviewSheetOptions,
  reviewSheetFileName,
  selectedReviewSheetSections,
  type ReviewSheetExportOptions,
  type ReviewSheetFormat,
} from '../../../shared/review-sheet';
import { deriveProjectTitle } from '../../../shared/project-title';
import {
  MATERIAL_COMPLIANCE_STATUS_LABELS,
  MATERIAL_ISSUE_RESOLUTION_LABELS,
  MATERIAL_MANUAL_REVIEW_STATUS_LABELS,
  MATERIAL_REVIEW_DECISION_LABELS,
  MATERIAL_REVIEW_SCOPE_LABELS,
  type MaterialComplianceEvidence,
} from '../../../shared/material-compliance';
import {
  CORE_MESSAGE_PRIORITY_LABELS,
  REFERENCE_SOURCE_TYPE_LABELS,
  USAGE_SCOPE_LABELS,
  includedReferences,
  normalizePreparation,
  selectedQuestions,
  type PreparationReference,
} from '../../../shared/preparation';
import type { Account } from './workshop.accounts.service';
import { WorkshopAccountsService } from './workshop.accounts.service';
import { WorkshopFfmpegService } from './workshop.ffmpeg.service';
import { WorkshopMediaService } from './workshop.media.service';
import { WorkshopStore } from './workshop.store';
import type {
  Clip,
  ScriptPlan,
  ScriptScene,
  StoryboardPlan,
  StoryboardShot,
  StrategyOption,
  WorkshopProjectBody,
} from './workshop.types';
import { renderReviewSheetDocx } from './workshop.review-sheet.docx';
import {
  REVIEW_SHEET_FONT_BUCKET,
  REVIEW_SHEET_FONT_PATH,
} from './workshop.review-sheet.font';
import { renderReviewSheetPdf } from './workshop.review-sheet.pdf';
import type {
  ReviewSheetBullet,
  ReviewSheetDocumentModel,
  ReviewSheetEvidenceSection,
  ReviewSheetPreparationSection,
  ReviewSheetScene,
  ReviewSheetScriptSection,
  ReviewSheetStoryboardRow,
  ReviewSheetStoryboardSection,
  ReviewSheetStrategySection,
  ReviewSheetThumbnail,
} from './workshop.review-sheet.types';

export interface ReviewSheetFileResult {
  buffer: Buffer;
  fileName: string;
  format: ReviewSheetFormat;
  mime: string;
  version: number;
  options: ReviewSheetExportOptions;
}

const MIME_BY_FORMAT: Record<ReviewSheetFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

const textOf = (value: unknown, limit = 6000): string =>
  String(value ?? '')
    .replace(/\r\n/gu, '\n')
    .trim()
    .slice(0, limit);

const cleanLine = (value: unknown, limit = 600): string =>
  textOf(value, limit).replace(/\s+/gu, ' ').trim();

const lineList = (value: unknown, limit = 40, itemLimit = 1000): string[] =>
  (Array.isArray(value) ? value : [])
    .map((item) => cleanLine(item, itemLimit))
    .filter(Boolean)
    .slice(0, limit);

const padNumber = (index: number): string => String(index + 1).padStart(2, '0');

const secondsLabel = (seconds?: number | null): string => {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return '—';
  const rounded = Math.round(value);
  return `${rounded} 秒`;
};

const dialogueLinesOf = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === 'string') return cleanLine(item);
        if (!item || typeof item !== 'object') return '';
        const row = item as Record<string, unknown>;
        const speaker = cleanLine(row.speaker ?? row.role, 80);
        const line = cleanLine(row.line ?? row.text ?? row.content, 800);
        return [speaker, line].filter(Boolean).join('：');
      })
      .filter(Boolean);
  }
  const text = textOf(value, 8000);
  if (!text) return [];
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
};

const dialogueOfScene = (scene: ScriptScene): Array<{ speaker: string; line: string }> => {
  if (!Array.isArray(scene.dialogue)) return [];
  return scene.dialogue
    .map((item) => ({
      speaker: cleanLine(item?.speaker, 80),
      line: cleanLine(item?.line, 1200),
    }))
    .filter((item) => item.speaker || item.line);
};

function buildStrategySection(option: StrategyOption | null): ReviewSheetStrategySection {
  if (!option) {
    return {
      name: '患教策略',
      tagline: '',
      bullets: [{ label: '状态', text: '尚未生成或选择患教策略' }],
    };
  }
  const bullets: ReviewSheetBullet[] = [];
  const push = (label: string, value: unknown): void => {
    const text = cleanLine(value, 1200);
    if (text) bullets.push({ label, text });
  };
  push('核心洞察', option.insight);
  push('教育目标', option.objective);
  push('一句话主张', option.coreMessage);
  push('适合人群', option.bestFor || option.audience);
  lineList(option.structure, 20, 600).forEach((item, index) => {
    bullets.push({ label: `内容结构 ${index + 1}`, text: item });
  });
  lineList(option.facts, 30, 600).forEach((item) => {
    bullets.push({ label: '必须讲清', text: item });
  });
  lineList(option.boundaries, 30, 600).forEach((item) => {
    bullets.push({ label: '医学边界', text: item });
  });
  if (!bullets.length) {
    bullets.push({ label: '状态', text: '患教策略内容为空' });
  }
  return {
    name: cleanLine(option.name, 200) || '患教策略',
    tagline: cleanLine(option.tagline, 600),
    bullets,
  };
}

function buildScriptSection(plan: ScriptPlan | null): ReviewSheetScriptSection {
  if (!plan) {
    return {
      title: '科普剧本',
      logline: '',
      synopsis: '',
      style: '',
      takeaway: '',
      scenes: [],
    };
  }
  const bible = Array.isArray(plan.characterBible)
    ? plan.characterBible.filter((item) => item && typeof item === 'object')
    : [];
  const scenes = (Array.isArray(plan.scenes) ? plan.scenes : []).map(
    (scene, index): ReviewSheetScene => {
      const lines = dialogueOfScene(scene);
      const speakers = Array.from(
        new Set(lines.map((line) => line.speaker).filter(Boolean)),
      );
      const speakerLabels = speakers.map((speaker) => {
        const role = cleanLine(
          bible.find(
            (character) =>
              cleanLine(character.name, 80) === speaker ||
              cleanLine(character.id, 80) === speaker,
          )?.role,
          80,
        );
        return role ? `${speaker}（${role}）` : speaker;
      });
      const characters = speakerLabels.length
        ? speakerLabels
        : bible
            .slice(0, 4)
            .map((character) => {
              const name = cleanLine(character.name, 80);
              const role = cleanLine(character.role, 80);
              if (!name && !role) return '';
              if (name && role) return `${name}（${role}）`;
              return name || role;
            })
            .filter(Boolean);
      const visualHint = [
        cleanLine(scene.visualNotes, 1000),
        cleanLine(scene.action, 1600),
      ]
        .filter(Boolean)
        .join('；');
      return {
        index,
        title: cleanLine(scene.title, 200) || `场景 ${padNumber(index)}`,
        duration: secondsLabel(scene.duration),
        setting: cleanLine(scene.setting, 600) || '—',
        characters,
        dialogue: lines
          .map((line) => (line.speaker ? `${line.speaker}：${line.line}` : line.line))
          .filter(Boolean),
        narration: cleanLine(scene.narration, 1200),
        visualHint: visualHint || '—',
        factRefs: lineList(scene.factRefs, 20, 500),
      };
    },
  );
  return {
    title: cleanLine(plan.title, 200) || '科普剧本',
    logline: cleanLine(plan.logline, 1600),
    synopsis: textOf(plan.synopsis, 6000),
    style: cleanLine(plan.style, 100) || '写实短剧',
    takeaway: cleanLine(plan.audienceTakeaway, 800),
    scenes,
  };
}

function buildStoryboardSection(
  plan: StoryboardPlan | null,
  leanMode: boolean,
): ReviewSheetStoryboardSection {
  if (!plan) {
    return { title: '分镜表', visualStyle: '', rows: [], productionNotes: [] };
  }
  const fallbackDuration = Number(plan.shotDuration) > 0 ? Number(plan.shotDuration) : 10;
  const rows = (Array.isArray(plan.shots) ? plan.shots : []).map(
    (shot: StoryboardShot, index): ReviewSheetStoryboardRow => {
      const trimPunctuation = (value: string): string => value.replace(/[。；;，,]+$/u, '');
      const visualParts = [
        cleanLine(shot.scenePurpose, 300)
          ? `场景目的：${trimPunctuation(cleanLine(shot.scenePurpose, 300))}`
          : '',
        cleanLine(shot.visual, 1600)
          ? `画面：${trimPunctuation(cleanLine(shot.visual, 1600))}`
          : '',
      ].filter(Boolean);
      const engineering = leanMode
        ? []
        : [
            cleanLine(shot.imagePrompt, 2400)
              ? { label: 'AI 参考图片提示词', value: cleanLine(shot.imagePrompt, 2400) }
              : null,
            cleanLine(shot.videoPrompt, 2400)
              ? { label: 'AI 分镜视频提示词', value: cleanLine(shot.videoPrompt, 2400) }
              : null,
          ].filter((item): item is { label: string; value: string } => Boolean(item));
      const dialogue = dialogueLinesOf(shot.dialogue).join('\n').trim();
      const narration = dialogue || '—';
      return {
        index,
        title: cleanLine(shot.title, 200) || `镜头 ${padNumber(index)}`,
        duration: secondsLabel(Number(shot.duration) > 0 ? Number(shot.duration) : fallbackDuration),
        visual: visualParts.join('；') || '—',
        engineering,
        narration,
        evidence: cleanLine(shot.evidence, 1600) || '—',
      };
    },
  );
  const productionNotes = leanMode
    ? []
    : [
        cleanLine(plan.characterPrompt, 2400)
          ? { label: '角色一致性提示词', value: cleanLine(plan.characterPrompt, 2400) }
          : null,
        cleanLine(plan.continuityGuide, 2400)
          ? { label: '连续性提示词', value: cleanLine(plan.continuityGuide, 2400) }
          : null,
      ].filter((item): item is { label: string; value: string } => Boolean(item));
  return {
    title: cleanLine(plan.title, 200) || '分镜表',
    visualStyle: cleanLine(plan.visualStyle, 120),
    rows,
    productionNotes,
  };
}

function buildEvidenceSection(
  body: WorkshopProjectBody,
  selected: StrategyOption | null,
): ReviewSheetEvidenceSection {
  const sources = (Array.isArray(body.sources) ? body.sources : [])
    .map((source) => {
      const name = cleanLine(source?.name, 300);
      if (!name) return '';
      const files = Array.isArray(source.files) ? source.files.length : 0;
      return files > 0 ? `${name}（${files} 个文件）` : name;
    })
    .filter(Boolean);
  const strategyEvidence = (Array.isArray(selected?.evidence) ? selected.evidence : [])
    .map((item) => ({
      claim: cleanLine(item?.claim, 600),
      source: cleanLine(item?.source, 300),
      quote: cleanLine(item?.quote, 800),
    }))
    .filter((item) => item.claim || item.quote);
  const scenes = Array.isArray(body.scriptPlan?.scenes) ? body.scriptPlan.scenes : [];
  const sceneRefs = scenes
    .map((scene, index) => ({
      location: `第 ${padNumber(index)} 场 · ${cleanLine(scene.title, 200) || '未命名场景'}`,
      refs: lineList(scene.factRefs, 20, 600),
    }))
    .filter((item) => item.refs.length > 0);
  const shots = Array.isArray(body.storyboardPlan?.shots) ? body.storyboardPlan.shots : [];
  const shotRefs = shots
    .map((shot, index) => ({
      location: `镜头 ${padNumber(index)} · ${cleanLine(shot.title, 200) || '未命名镜头'}`,
      evidence: cleanLine(shot.evidence, 1200),
    }))
    .filter((item) => item.evidence);
  const boundaries = Array.from(
    new Set(
      [
        ...lineList(selected?.boundaries, 30, 600),
        ...lineList(body.scriptPlan?.medicalBoundaries, 30, 600),
      ].filter(Boolean),
    ),
  );
  const verificationItems = lineList(body.scriptPlan?.verificationItems, 30, 800);
  const confirmed = Array.isArray(body.scriptPlan?.verificationConfirmed)
    ? body.scriptPlan.verificationConfirmed
    : [];
  return {
    sources,
    strategySummary: cleanLine(body.strategyPlan?.sourceSummary, 2000),
    strategyEvidence,
    sceneRefs,
    shotRefs,
    boundaries,
    verification: verificationItems.map((item, index) => ({
      item,
      confirmed: confirmed[index] === true,
    })),
    gaps: lineList(body.strategyPlan?.gaps, 20, 600),
  };
}

function isRestrictedReference(reference: PreparationReference | undefined): boolean {
  if (!reference) return false;
  if (
    reference.usageScope === 'restricted' ||
    reference.usageScope === 'expired' ||
    reference.usageScope === 'internal_training' ||
    reference.usageScope === 'internal_reference'
  ) {
    return true;
  }
  if (reference.kind === 'internal') {
    return (
      reference.licenseStatus !== 'authorized' ||
      reference.allowPatientEducation === false ||
      reference.allowExternalModel === false ||
      reference.allowAIProcessing === false
    );
  }
  return false;
}

function buildPreparationSection(
  body: WorkshopProjectBody,
  selected: StrategyOption | null,
): ReviewSheetPreparationSection {
  const strategyVersion = selected
    ? `策略「${cleanLine(selected.name, 120)}」${
        body.strategyPlan?.generatedWithPreparationVersion
          ? ` · 基于 STEP 00 v${body.strategyPlan.generatedWithPreparationVersion}`
          : ''
      }`
    : '未生成或未选择策略';
  if (!body.preparation) {
    return {
      historical: true,
      preparationVersion: '历史工作流 · 未包含新版创作准备信息',
      strategyVersion,
      coreMessages: [],
      targetPatients: '',
      channels: [],
      patientQuestions: [],
      references: [],
      evidence: [],
      mapping: [],
      precheck: {
        status: '历史工作流 · 未包含新版创作准备信息',
        assessmentId: '',
        ruleVersion: '',
        engine: '',
        summary: '历史项目未包含新版创作准备与资料合规预审记录，本审稿单不生成任何虚假通过记录。',
        issues: [],
      },
      manualReviews: [],
      materialVersions: [],
      restrictedNotice: '历史工作流 · 未包含新版创作准备信息；如重新创作需复制项目并重新完成来源确认与资料预审。',
    };
  }
  const prep = normalizePreparation(body.preparation);
  const assessment = prep.materialCompliance;
  const refs = includedReferences(prep);
  const refById = new Map(refs.map((reference) => [reference.id, reference]));
  const allRefById = new Map(prep.references.map((reference) => [reference.id, reference]));
  const restrictedRefs = prep.references.filter((reference) => isRestrictedReference(reference));
  const points = prep.coreInfo.coreMessagePoints.length
    ? prep.coreInfo.coreMessagePoints
    : prep.coreInfo.coreMessages.map((content, index) => ({
        id: `core-${index + 1}`,
        content,
        priority: 'must' as const,
        referenceIds: [] as string[],
      }));
  const coverage = selected?.coreMessageCoverage || [];
  const coreMessages = points.map((point, index) => {
    const code = `M${String(index + 1).padStart(2, '0')}`;
    const row = coverage.find((item) => {
      const key = item.messageId.trim().toUpperCase();
      return item.messageId === point.id || key === code;
    });
    const expression = cleanLine(row?.expression, 1200);
    const reason = cleanLine(row?.reason, 800);
    const evidenceIds = (assessment?.evidence || [])
      .filter(
        (item) =>
          (item.status === 'SUPPORTED' || item.status === 'PARTIAL') &&
          item.relatedMessageIds.some(
            (id) => id === point.id || id.toUpperCase() === code,
          ),
      )
      .map((item) => item.evidenceId);
    return {
      code,
      content: cleanLine(point.content, 1200),
      priority: CORE_MESSAGE_PRIORITY_LABELS[point.priority] || point.priority,
      coverage: expression ? '已覆盖' : reason ? `未覆盖：${reason}` : '未覆盖（未说明原因）',
      ...(expression ? { expression } : {}),
      ...(reason ? { reason } : {}),
      evidenceIds,
    };
  });
  const evidence = (assessment?.evidence || [])
    .filter((item) => item.status === 'SUPPORTED' || item.status === 'PARTIAL')
    .map((item: MaterialComplianceEvidence) => {
      const reference = allRefById.get(item.materialId);
      const restricted = isRestrictedReference(reference);
      const location =
        item.positionLabel ||
        [
          item.pageNumber ? `第 ${item.pageNumber} 页` : '',
          item.paragraphNumber ? `第 ${item.paragraphNumber} 段` : '',
          item.section || '',
        ]
          .filter(Boolean)
          .join(' · ') || '原文位置未标注';
      return {
        evidenceId: item.evidenceId,
        claim: restricted ? '受限内部资料内容已隐藏（不随审稿单导出）' : item.claim,
        sourceTitle: item.sourceTitle || reference?.title || '未标注来源标题',
        sourceType:
          REFERENCE_SOURCE_TYPE_LABELS[item.sourceType || reference?.sourceType || 'OTHER'] ||
          '其他',
        location,
        materialVersion: `v${item.materialVersion || reference?.materialVersion || 1}`,
        status: item.status === 'SUPPORTED' ? '原文支持' : '部分支持',
        ...(item.sourceVerification ? { sourceVerification: item.sourceVerification } : {}),
        ...(item.usagePermission ? { usagePermission: item.usagePermission } : {}),
        restricted,
        ...(restricted ? {} : { quote: item.originalQuote }),
        relatedMessages: item.relatedMessageIds,
      };
    });
  const references = refs.map((reference) => {
    const restricted = isRestrictedReference(reference);
    return {
      title: reference.title,
      sourceType: REFERENCE_SOURCE_TYPE_LABELS[reference.sourceType] || reference.sourceType,
      kind: reference.kind,
      materialVersion: `v${reference.materialVersion || 1}`,
      ...(reference.usageScope
        ? { usageScope: USAGE_SCOPE_LABELS[reference.usageScope] || reference.usageScope }
        : {}),
      sourceVerification: reference.sourceVerification.status,
      ...(reference.licenseStatus ? { usagePermission: reference.licenseStatus } : {}),
      restricted,
      ...(restricted ? { note: '受限内部资料仅导出元信息与版本，原文不导出' } : {}),
    };
  });
  const questions = selectedQuestions(prep);
  const patientQuestions = questions.map((question) => {
    const insight = prep.patientInsight?.recommendedQuestions.find(
      (item) => item.questionId === question.id,
    );
    return {
      text: question.text,
      source: question.source === 'geo' ? '来源 GEO' : '自定义（非 GEO）',
      ...(question.geoQuestionId ? { geoQuestionId: question.geoQuestionId } : {}),
      ...(question.category ? { category: question.category } : {}),
      ...(insight?.patientIntent ? { patientIntent: insight.patientIntent } : {}),
      ...(insight?.knowledgeGap ? { knowledgeGap: insight.knowledgeGap } : {}),
    };
  });
  const mapping = coreMessages.map((item) => ({
    messageCode: item.code,
    content: item.content,
    expression: item.expression || item.coverage,
    evidenceIds: item.evidenceIds,
  }));
  const issues = (assessment?.issues || []).slice(0, 40).map((issue) => ({
    severity:
      issue.severity === 'BLOCKING' ? '阻断' : issue.severity === 'WARNING' ? '需要确认' : '提示',
    category: issue.category,
    reason: cleanLine(issue.reason, 800),
    resolution: issue.resolved
      ? issue.resolution
        ? MATERIAL_ISSUE_RESOLUTION_LABELS[issue.resolution]
        : '已处理'
      : '未处理',
    manualReview: issue.manualReviewStatus
      ? MATERIAL_MANUAL_REVIEW_STATUS_LABELS[issue.manualReviewStatus]
      : '',
  }));
  const manualReviews = (prep.materialReviewTasks || [])
    .filter((task) => Boolean(task.decision) && task.status !== 'pending')
    .slice(0, 40)
    .map((task) => ({
      materialTitle: task.materialTitle,
      materialVersion: `v${task.materialVersion || 1}`,
      decision: task.decision
        ? MATERIAL_REVIEW_DECISION_LABELS[task.decision]
        : task.status,
      scope: task.scope ? MATERIAL_REVIEW_SCOPE_LABELS[task.scope] : '—',
      note: cleanLine(task.note, 800) || '—',
      reviewer: task.decidedByName || task.decidedBy || '未记录',
      reviewedAt: task.decidedAt || '—',
    }));
  const materialVersions = prep.references.map(
    (reference) =>
      `${reference.title} · v${reference.materialVersion || 1}${reference.contentHash ? ` · ${reference.contentHash.slice(0, 8)}` : ''}`,
  );
  const status = assessment?.status || prep.precheck.complianceStatus || 'UNVERIFIED';
  const precheckStatus = MATERIAL_COMPLIANCE_STATUS_LABELS[status] || status;
  const ruleVersion =
    prep.precheck.binding?.ruleVersion ||
    prep.precheck.policyVersion ||
    assessment?.policyVersion ||
    '';
  const restrictedNotice = restrictedRefs.length
    ? `以下受限内部资料仅导出元信息、版本与定位，不导出原文：${restrictedRefs.map((item) => item.title).join('、')}`
    : '';
  const targetPatients =
    [
      ...prep.coreInfo.targetAudiences,
      prep.coreInfo.targetAudienceDetail.trim(),
    ]
      .filter(Boolean)
      .join('；') || prep.coreInfo.targetPatients || '未填写';
  const channels = [
    ...prep.coreInfo.channels,
    ...(prep.coreInfo.channelOther.trim() ? [prep.coreInfo.channelOther.trim()] : []),
  ];
  return {
    historical: false,
    preparationVersion: `STEP 00 v${prep.preparationVersion || 1}`,
    strategyVersion,
    coreMessages,
    targetPatients,
    channels,
    patientQuestions,
    references,
    evidence,
    mapping,
    precheck: {
      status: precheckStatus,
      assessmentId: assessment?.assessmentId || prep.precheck.assessmentId || '',
      ruleVersion,
      engine: assessment?.engine || prep.precheck.engine || '',
      summary: assessment?.summary || '尚未生成资料合规预审报告',
      issues,
    },
    manualReviews,
    materialVersions,
    restrictedNotice,
  };
}

function detectImage(buffer: Buffer): {
  type: 'png' | 'jpeg';
  width: number;
  height: number;
} | null {
  if (
    buffer.length > 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (width > 0 && height > 0) return { type: 'png', width, height };
  }
  if (buffer.length > 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      let marker = buffer[offset + 1];
      while (marker === 0xff && offset + 2 < buffer.length) {
        offset += 1;
        marker = buffer[offset + 1];
      }
      offset += 2;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 2 > buffer.length) break;
      const segmentLength = buffer.readUInt16BE(offset);
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        if (offset + 7 <= buffer.length) {
          const height = buffer.readUInt16BE(offset + 3);
          const width = buffer.readUInt16BE(offset + 5);
          if (width > 0 && height > 0) return { type: 'jpeg', width, height };
        }
        break;
      }
      if (segmentLength < 2) break;
      offset += segmentLength;
    }
  }
  return null;
}

const mediaNameOf = (url: unknown): string | null => {
  if (typeof url !== 'string' || !url.trim()) return null;
  const match =
    /\/api\/media\/[a-f0-9-]{36}\/([a-zA-Z0-9_.-]+)/u.exec(url) ||
    /\/media\/[a-f0-9-]{36}\/([a-zA-Z0-9_.-]+)/u.exec(url);
  return match?.[1] ?? null;
};

@Injectable()
export class WorkshopReviewSheetService {
  private readonly logger = new Logger(WorkshopReviewSheetService.name);
  private fontBufferPromise: Promise<Buffer | null> | null = null;

  constructor(
    private readonly store: WorkshopStore,
    private readonly media: WorkshopMediaService,
    private readonly accounts: WorkshopAccountsService,
    private readonly ffmpeg: WorkshopFfmpegService,
  ) {}

  async generate(
    _account: Account,
    projectId: string,
    rawOptions: unknown,
  ): Promise<ReviewSheetFileResult> {
    const access = await this.store.access(projectId);
    if (!access) throw new NotFoundException('找不到这个项目');
    const body = access.body;
    const options = normalizeReviewSheetOptions(rawOptions);
    if (!hasReviewSheetSelection(options.scopes)) {
      throw new BadRequestException('请至少选择一项导出范围');
    }
    const exportedAt = new Date().toISOString();
    const projectName = deriveProjectTitle(body) || cleanLine(body.title, 120) || '未命名项目';
    const version = Number(body.contentVersion) > 0 ? Number(body.contentVersion) : 1;
    const optionList = Array.isArray(body.strategyPlan?.options)
      ? body.strategyPlan.options.filter(Boolean)
      : [];
    const selectedId =
      body.selectedStrategyId ||
      body.strategyPlan?.recommendedId ||
      '';
    const selected =
      optionList.find((option) => option.id === selectedId) || optionList[0] || null;
    const creator = access.ownerId
      ? (await this.accounts.displayNames([access.ownerId])).get(access.ownerId) || '未记录'
      : '未记录';
    const sceneTotal = (Array.isArray(body.scriptPlan?.scenes) ? body.scriptPlan.scenes : [])
      .reduce((sum, scene) => sum + (Number(scene?.duration) || 0), 0);
    const durationSeconds =
      sceneTotal > 0
        ? sceneTotal
        : Number(body.storyboardPlan?.duration) > 0
          ? Number(body.storyboardPlan?.duration)
          : Number(body.duration) > 0
            ? Number(body.duration)
            : null;
    const audience =
      cleanLine(body.audience, 600) ||
      cleanLine(selected?.audience, 600) ||
      cleanLine(selected?.bestFor, 600);
    const goal =
      cleanLine(selected?.objective, 1200) ||
      cleanLine(selected?.coreMessage, 1200) ||
      cleanLine(body.brief, 1200);
    const prepForSummary = body.preparation
      ? normalizePreparation(body.preparation)
      : null;
    const strategyVersion = selected
      ? `策略「${cleanLine(selected.name, 80)}」${
          body.strategyPlan?.generatedWithPreparationVersion
            ? ` · 基于 STEP 00 v${body.strategyPlan.generatedWithPreparationVersion}`
            : ''
        }`
      : '未生成或未选择策略';
    const summary = buildReviewSheetSummaryRows({
      projectName,
      version,
      audience,
      goal,
      durationSeconds,
      creator,
      exportedAt,
      preparationVersion: prepForSummary ? prepForSummary.preparationVersion || 1 : null,
      strategyVersion,
    });
    const thumbnails = options.scopes.thumbnails
      ? await this.buildThumbnails(projectId, body)
      : null;
    const fileName = reviewSheetFileName(projectName, version, options.format);
    const model: ReviewSheetDocumentModel = {
      format: options.format,
      options,
      exportedAt,
      fileName,
      title: REVIEW_SHEET_DOCUMENT_TITLE,
      summary,
      toc: selectedReviewSheetSections(options.scopes).map((item) => item.label),
      leanNotice: options.leanMode
        ? `医审精简模式已开启：${REVIEW_SHEET_LEAN_HINT}`
        : '完整模式：STEP 03 保留 AI 生图 / 生视频工程提示词',
      preparation: options.scopes.preparation
        ? buildPreparationSection(body, selected)
        : null,
      strategy: options.scopes.strategy ? buildStrategySection(selected) : null,
      script: options.scopes.script ? buildScriptSection(body.scriptPlan) : null,
      storyboard: options.scopes.storyboard
        ? buildStoryboardSection(body.storyboardPlan, options.leanMode)
        : null,
      evidence: options.scopes.evidence ? buildEvidenceSection(body, selected) : null,
      thumbnails,
    };
    const buffer =
      options.format === 'docx'
        ? await renderReviewSheetDocx(model)
        : await renderReviewSheetPdf(model, await this.loadStorageFont());
    this.logger.log(
      `审稿单已生成 ${projectId} v${version} ${options.format} ${buffer.length} bytes`,
    );
    return {
      buffer,
      fileName,
      format: options.format,
      mime: MIME_BY_FORMAT[options.format],
      version,
      options,
    };
  }

  /** 加载应用文件存储里的中文字体；成功后进程内缓存，失败回退系统字体。 */
  private loadStorageFont(): Promise<Buffer | null> {
    if (!this.fontBufferPromise) {
      this.fontBufferPromise = this.media
        .bufferKey(REVIEW_SHEET_FONT_BUCKET, REVIEW_SHEET_FONT_PATH)
        .then((buffer) => {
          if (buffer.length < 1024 * 1024) return null;
          this.logger.log(`审稿单中文字体已加载（${buffer.length} bytes）`);
          return buffer;
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          this.logger.warn(`审稿单中文字体加载失败，回退系统字体：${message}`);
          this.fontBufferPromise = null;
          return null;
        });
    }
    return this.fontBufferPromise;
  }

  private async buildThumbnails(
    projectId: string,
    body: WorkshopProjectBody,
  ): Promise<ReviewSheetThumbnail[]> {
    const clips = Array.isArray(body.clips) ? body.clips : [];
    const shots = Array.isArray(body.storyboardPlan?.shots) ? body.storyboardPlan.shots : [];
    const count = Math.max(clips.length, shots.length);
    if (count === 0) return [];
    const items = Array.from({ length: count }, (_, index) => ({
      index,
      title:
        cleanLine(shots[index]?.title, 200) ||
        cleanLine(clips[index]?.title, 200) ||
        `镜头 ${padNumber(index)}`,
      clip: clips[index] || clips.find((clip) => clip.id === shots[index]?.id),
    }));
    const results: ReviewSheetThumbnail[] = [];
    for (const item of items) {
      results.push(await this.buildThumbnail(projectId, item));
    }
    return results;
  }

  private async buildThumbnail(
    projectId: string,
    item: { index: number; title: string; clip?: Clip },
  ): Promise<ReviewSheetThumbnail> {
    const { index, title, clip } = item;
    const base: ReviewSheetThumbnail = {
      index,
      title,
      image: null,
      width: 0,
      height: 0,
      note: '尚未生成参考图',
    };
    if (!clip || !clip.image) return base;
    const mediaName = mediaNameOf(clip.image);
    if (!mediaName) return { ...base, note: '参考图地址无法解析' };
    try {
      const record = await this.media.find(projectId, mediaName);
      if (!record) return { ...base, note: '参考图文件不存在' };
      const buffer = await this.media.buffer(record);
      const detected = detectImage(buffer);
      if (!detected) {
        return { ...base, note: '仅支持嵌入 PNG / JPEG 参考图' };
      }
      const compressed = await this.compressThumbnail(buffer, detected);
      return {
        index,
        title,
        image: compressed.buffer,
        imageType: compressed.type,
        width: compressed.width,
        height: compressed.height,
        note: '',
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`读取分镜参考图失败 ${projectId}/${mediaName}: ${message}`);
      return { ...base, note: '参考图加载失败' };
    }
  }

  private async compressThumbnail(
    buffer: Buffer,
    detected: { type: 'png' | 'jpeg'; width: number; height: number },
  ): Promise<{ buffer: Buffer; type: 'png' | 'jpeg'; width: number; height: number }> {
    if (buffer.length <= 180 * 1024 && detected.width <= 720) {
      return { buffer, ...detected };
    }
    const dir = await mkdtemp(path.join(tmpdir(), 'workshop-review-sheet-'));
    try {
      const input = path.join(dir, `input.${detected.type === 'png' ? 'png' : 'jpg'}`);
      const output = path.join(dir, 'thumb.jpg');
      await writeFile(input, buffer);
      await this.ffmpeg.runCapture(
        [
          '-y',
          '-loglevel',
          'error',
          '-i',
          input,
          '-vf',
          "scale='min(720,iw)':-2",
          '-frames:v',
          '1',
          '-q:v',
          '5',
          output,
        ],
        { timeoutMs: 20_000 },
      );
      const compressed = await readFile(output);
      const parsed = detectImage(compressed);
      if (!parsed) return { buffer, ...detected };
      return { buffer: compressed, ...parsed };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`参考图缩略图压缩失败，回退原图: ${message}`);
      return { buffer, ...detected };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

export const reviewSheetDurationLabel = formatReviewSheetDuration;
