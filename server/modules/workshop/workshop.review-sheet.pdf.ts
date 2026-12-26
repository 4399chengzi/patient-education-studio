import { existsSync } from 'node:fs';
import { ServiceUnavailableException } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import {
  REVIEW_SHEET_DISCLAIMER,
  REVIEW_SHEET_SIGNATURE,
  REVIEW_SHEET_STORYBOARD_COLUMNS,
} from '../../../shared/review-sheet';
import type {
  ReviewSheetDocumentModel,
  ReviewSheetThumbnail,
} from './workshop.review-sheet.types';

const PAGE_MARGIN_LEFT = 44;
const PAGE_MARGIN_RIGHT = 44;
const PAGE_MARGIN_TOP = 64;
const PAGE_MARGIN_BOTTOM = 54;
const CONTENT_WIDTH = 595.28 - PAGE_MARGIN_LEFT - PAGE_MARGIN_RIGHT;
const FONT_NAME = 'reviewSheetCn';

const COLORS = {
  ink: '#111827',
  body: '#1F2937',
  muted: '#6B7280',
  border: '#D1D5DB',
  softBorder: '#E5E7EB',
  surface: '#F7F8FA',
  headerFill: '#F3F4F6',
  white: '#FFFFFF',
};

interface PdfFont {
  path?: string;
  buffer?: Buffer;
  family?: string;
}

function resolvePdfFont(storageFont?: Buffer | null): PdfFont {
  const fromEnv = String(process.env.REVIEW_SHEET_PDF_FONT ?? '').trim();
  if (fromEnv && existsSync(fromEnv)) return { path: fromEnv };
  if (storageFont && storageFont.length > 1024 * 1024) {
    return { buffer: storageFont, family: 'WenQuanYiMicroHei' };
  }
  const candidates: Array<{ path: string; family?: string }> = [
    { path: '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc', family: 'WenQuanYiMicroHei' },
    { path: '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', family: 'WenQuanYiZenHei' },
    { path: '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc' },
  ];
  const found = candidates.find((candidate) => existsSync(candidate.path));
  if (!found) {
    throw new ServiceUnavailableException(
      '服务器缺少可用的中文字体，暂时无法生成 PDF 审稿单，请改用 Word 格式或联系管理员',
    );
  }
  return found;
}

const truncate = (value: string, max: number): string => {
  const chars = Array.from(value);
  return chars.length <= max ? value : `${chars.slice(0, max).join('')}…`;
};

export async function renderReviewSheetPdf(
  model: ReviewSheetDocumentModel,
  storageFont?: Buffer | null,
): Promise<Buffer> {
  const font = resolvePdfFont(storageFont);
  const doc = new PDFDocument({
    size: 'A4',
    margins: {
      top: PAGE_MARGIN_TOP,
      bottom: PAGE_MARGIN_BOTTOM,
      left: PAGE_MARGIN_LEFT,
      right: PAGE_MARGIN_RIGHT,
    },
    bufferPages: true,
    info: {
      Title: `${model.title} · ${model.summary[0]?.value || ''}`,
      Author: '患教工坊',
      Subject: '结构化医学审稿单',
      Creator: '患教工坊',
    },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (error) => reject(error));
  });
  const register = (family?: string): void => {
    if (font.buffer) {
      doc.registerFont(FONT_NAME, font.buffer, family);
    } else if (font.path) {
      doc.registerFont(FONT_NAME, font.path, family);
    }
  };
  try {
    register(font.family);
  } catch {
    try {
      register();
    } catch (error) {
      throw new ServiceUnavailableException(
        `中文字体加载失败，无法生成 PDF 审稿单：${(error as Error).message}`,
      );
    }
  }

  const left = PAGE_MARGIN_LEFT;
  const bottomLimit = (): number => doc.page.height - PAGE_MARGIN_BOTTOM;
  const ensureSpace = (height: number): void => {
    if (doc.y + height > bottomLimit()) doc.addPage();
  };

  const paragraph = (
    text: string,
    options: {
      size?: number;
      color?: string;
      indent?: number;
      bullet?: boolean;
      lineGap?: number;
      gapAfter?: number;
      italic?: boolean;
    } = {},
  ): void => {
    const value = String(text ?? '').trim();
    if (!value) return;
    const size = options.size ?? 9.6;
    const indent = options.indent ?? 0;
    const bulletIndent = options.bullet ? indent + 11 : indent;
    const width = CONTENT_WIDTH - bulletIndent;
    const lineGap = options.lineGap ?? 2.2;
    doc.font(FONT_NAME).fontSize(size);
    const height = doc.heightOfString(value, { width, lineGap });
    ensureSpace(height + (options.gapAfter ?? 3));
    const y = doc.y;
    if (options.bullet) {
      doc.fillColor(COLORS.muted).text('•', left + indent, y, { lineBreak: false });
    }
    doc
      .fillColor(options.color || COLORS.body)
      .text(value, left + bulletIndent, y, { width, lineGap });
    doc.y = doc.y + (options.gapAfter ?? 3);
  };

  const fieldLine = (label: string, value: string, color?: string): void => {
    const text = String(value ?? '').trim();
    if (!text) return;
    paragraph(`${label}：${text}`, { size: 9.4, color: color || COLORS.body, gapAfter: 2.4 });
  };

  const sectionHeading = (number: string, title: string): void => {
    ensureSpace(54);
    doc.y += 8;
    doc
      .font(FONT_NAME)
      .fontSize(13.5)
      .fillColor(COLORS.ink)
      .text(`${number}  ${title}`, left, doc.y, { width: CONTENT_WIDTH });
    doc.y += 4;
    doc
      .moveTo(left, doc.y)
      .lineTo(left + CONTENT_WIDTH, doc.y)
      .lineWidth(0.9)
      .strokeColor(COLORS.ink)
      .stroke();
    doc.y += 8;
  };

  const subHeading = (title: string): void => {
    ensureSpace(28);
    doc.y += 4;
    paragraph(title, {
      size: 10.4,
      color: COLORS.ink,
      gapAfter: 3,
    });
  };

  const drawKeyValueTable = (rows: Array<{ label: string; value: string }>): void => {
    const labelWidth = 88;
    const padding = 6;
    const valueWidth = CONTENT_WIDTH - labelWidth - padding * 2;
    const labelFont = 9.2;
    const valueFont = 9.6;
    for (const row of rows) {
      doc.font(FONT_NAME).fontSize(valueFont);
      const valueHeight = doc.heightOfString(row.value, {
        width: valueWidth,
        lineGap: 2,
      });
      const rowHeight = Math.max(24, valueHeight + padding * 2);
      ensureSpace(rowHeight + 1);
      const y = doc.y;
      doc.save();
      doc.rect(left, y, labelWidth, rowHeight).fill(COLORS.headerFill);
      doc.restore();
      doc
        .rect(left, y, CONTENT_WIDTH, rowHeight)
        .lineWidth(0.5)
        .strokeColor(COLORS.border)
        .stroke();
      doc
        .moveTo(left + labelWidth, y)
        .lineTo(left + labelWidth, y + rowHeight)
        .lineWidth(0.5)
        .strokeColor(COLORS.border)
        .stroke();
      doc
        .font(FONT_NAME)
        .fontSize(labelFont)
        .fillColor(COLORS.muted)
        .text(row.label, left + padding, y + padding + 1, {
          width: labelWidth - padding * 2,
          lineBreak: false,
        });
      doc
        .font(FONT_NAME)
        .fontSize(valueFont)
        .fillColor(COLORS.ink)
        .text(row.value, left + labelWidth + padding, y + padding, {
          width: valueWidth,
          lineGap: 2,
        });
      doc.y = y + rowHeight + 1;
    }
  };

  const drawStoryboardTable = (widths: number[], header: string[], rows: string[][]): void => {
    const padding = 5.5;
    const headerFont = 8.6;
    const bodyFont = 8.5;
    const drawHeader = (): void => {
      doc.font(FONT_NAME).fontSize(headerFont);
      const heights = header.map((text, index) =>
        doc.heightOfString(text, { width: widths[index] - padding * 2, lineGap: 1.2 }),
      );
      const height = Math.max(...heights) + padding * 2 + 2;
      const y = doc.y;
      let x = left;
      doc.save();
      doc.rect(left, y, CONTENT_WIDTH, height).fill(COLORS.headerFill);
      doc.restore();
      header.forEach((text, index) => {
        doc.rect(x, y, widths[index], height).lineWidth(0.5).strokeColor(COLORS.border).stroke();
        doc
          .font(FONT_NAME)
          .fontSize(headerFont)
          .fillColor(COLORS.ink)
          .text(text, x + padding, y + padding, {
            width: widths[index] - padding * 2,
            lineGap: 1.2,
          });
        x += widths[index];
      });
      doc.y = y + height;
    };
    ensureSpace(70);
    drawHeader();
    if (!rows.length) {
      paragraph('尚未生成分镜表', { color: COLORS.muted, gapAfter: 6 });
      return;
    }
    rows.forEach((cells, rowIndex) => {
      doc.font(FONT_NAME).fontSize(bodyFont);
      const heights = cells.map((text, index) =>
        doc.heightOfString(text || '—', {
          width: widths[index] - padding * 2,
          lineGap: 1.4,
        }),
      );
      const height = Math.max(34, Math.max(...heights) + padding * 2 + 1);
      if (doc.y + height > bottomLimit()) {
        doc.addPage();
        drawHeader();
      }
      const y = doc.y;
      let x = left;
      doc.save();
      if (rowIndex % 2 === 1) {
        doc.rect(left, y, CONTENT_WIDTH, height).fill(COLORS.surface);
      }
      doc.restore();
      cells.forEach((text, index) => {
        const cellX = x;
        const cellWidth = widths[index];
        doc
          .rect(cellX, y, cellWidth, height)
          .lineWidth(0.5)
          .strokeColor(COLORS.border)
          .stroke();
        doc
          .font(FONT_NAME)
          .fontSize(index === 0 ? 9 : bodyFont)
          .fillColor(index === 0 ? COLORS.ink : COLORS.body)
          .text(text || '—', cellX + padding, y + padding, {
            width: cellWidth - padding * 2,
            lineGap: 1.4,
          });
        x += cellWidth;
      });
      doc.y = y + height;
    });
  };

  const drawThumbnails = (items: ReviewSheetThumbnail[]): void => {
    if (!items.length) {
      paragraph('尚未生成分镜参考图', { color: COLORS.muted, gapAfter: 6 });
      return;
    }
    const gap = 12;
    const cellWidth = (CONTENT_WIDTH - gap) / 2;
    const boxHeight = 126;
    const labelHeight = 22;
    const cellHeight = boxHeight + labelHeight + 10;
    for (let index = 0; index < items.length; index += 2) {
      const rowItems = items.slice(index, index + 2);
      ensureSpace(cellHeight + 4);
      const rowTop = doc.y;
      rowItems.forEach((item, column) => {
        const x = left + column * (cellWidth + gap);
        const y = rowTop;
        doc
          .rect(x, y, cellWidth, boxHeight)
          .lineWidth(0.6)
          .strokeColor(COLORS.border)
          .fillAndStroke(COLORS.white, COLORS.border);
        if (item.image && item.imageType) {
          const maxW = cellWidth - 16;
          const maxH = boxHeight - 16;
          const scale = Math.min(maxW / item.width, maxH / item.height);
          const drawW = Math.max(1, item.width * scale);
          const drawH = Math.max(1, item.height * scale);
          const drawX = x + (cellWidth - drawW) / 2;
          const drawY = y + (boxHeight - drawH) / 2;
          try {
            doc.image(item.image, drawX, drawY, { width: drawW, height: drawH });
          } catch {
            doc
              .font(FONT_NAME)
              .fontSize(8.5)
              .fillColor(COLORS.muted)
              .text('参考图无法嵌入', x + 8, y + boxHeight / 2 - 5, {
                width: cellWidth - 16,
                align: 'center',
              });
          }
        } else {
          doc
            .font(FONT_NAME)
            .fontSize(8.8)
            .fillColor(COLORS.muted)
            .text(item.note || '暂无参考图', x + 10, y + boxHeight / 2 - 6, {
              width: cellWidth - 20,
              align: 'center',
            });
        }
        doc
          .font(FONT_NAME)
          .fontSize(8.8)
          .fillColor(COLORS.ink)
          .text(
            `镜头 ${String(item.index + 1).padStart(2, '0')} · ${truncate(item.title, 26)}`,
            x,
            y + boxHeight + 5,
            { width: cellWidth, align: 'center' },
          );
      });
      doc.y = rowTop + cellHeight;
    }
    doc.y += 4;
  };

  // 封面标题
  doc
    .font(FONT_NAME)
    .fontSize(21)
    .fillColor(COLORS.ink)
    .text(model.title, left, doc.y, { width: CONTENT_WIDTH });
  doc.y += 4;
  doc
    .font(FONT_NAME)
    .fontSize(9.5)
    .fillColor(COLORS.muted)
    .text(
      `${truncate(model.summary[0]?.value || '未命名项目', 52)} · 医学专家线下审阅用`,
      left,
      doc.y,
      { width: CONTENT_WIDTH },
    );
  doc.y += 10;
  doc
    .moveTo(left, doc.y)
    .lineTo(left + CONTENT_WIDTH, doc.y)
    .lineWidth(1.2)
    .strokeColor(COLORS.ink)
    .stroke();
  doc.y += 12;

  // 信息摘要表
  drawKeyValueTable(
    model.summary.map((row) => ({ label: row.label, value: row.value })),
  );
  doc.y += 6;
  paragraph(model.leanNotice, { size: 8.5, color: COLORS.muted, gapAfter: 4 });
  if (model.toc.length) {
    paragraph(`文档目录：${model.toc.join('  /  ')}`, {
      size: 8.7,
      color: COLORS.body,
      gapAfter: 8,
    });
  }

  let sectionNo = 1;
  const nextNumber = (): string => `0${sectionNo++}`;

  if (model.preparation) {
    sectionHeading(nextNumber(), '创作准备与合规依据（STEP 00）');
    const prep = model.preparation;
    fieldLine('准备版本', prep.preparationVersion);
    fieldLine('当前策略版本', prep.strategyVersion);
    if (prep.historical) {
      paragraph(prep.restrictedNotice, { size: 9.2, color: COLORS.muted, gapAfter: 6 });
    } else {
      fieldLine('目标患者', prep.targetPatients);
      fieldLine('投放渠道', prep.channels.join('、') || '未填写');
      subHeading('核心传播信息');
      if (prep.coreMessages.length) {
        prep.coreMessages.forEach((item) => {
          const parts = [
            `${item.code}（${item.priority}）${item.content}`,
            item.expression ? `策略表达：${item.expression}` : item.coverage,
            item.reason && !item.expression ? `未覆盖原因：${item.reason}` : '',
            item.evidenceIds.length ? `关联证据：${item.evidenceIds.join('、')}` : '',
          ].filter(Boolean);
          paragraph(parts.join('；'), { bullet: true, size: 9.2, gapAfter: 2.2 });
        });
      } else {
        paragraph('未填写核心传播信息', { color: COLORS.muted, gapAfter: 4 });
      }
      subHeading('患者问题与 GEO 来源');
      if (prep.patientQuestions.length) {
        prep.patientQuestions.forEach((item) => {
          const parts = [
            item.text,
            item.source,
            item.geoQuestionId ? `GEO ID：${item.geoQuestionId}` : '',
            item.category ? `分类：${item.category}` : '',
            item.patientIntent ? `需求：${item.patientIntent}` : '',
            item.knowledgeGap ? `认知缺口：${item.knowledgeGap}` : '',
          ].filter(Boolean);
          paragraph(parts.join('；'), { bullet: true, size: 9.2, gapAfter: 2.2 });
        });
      } else {
        paragraph('未记录患者问题', { color: COLORS.muted, gapAfter: 4 });
      }
      subHeading('已使用参考资料与资料版本');
      if (prep.references.length) {
        prep.references.forEach((item) => {
          const parts = [
            item.title,
            item.sourceType,
            item.materialVersion,
            item.usageScope ? `使用范围：${item.usageScope}` : '',
            item.sourceVerification ? `来源核验：${item.sourceVerification}` : '',
            item.restricted ? '受限内部资料（原文不导出）' : '',
          ].filter(Boolean);
          paragraph(parts.join('；'), { bullet: true, size: 9.2, gapAfter: 2.2 });
        });
      } else {
        paragraph('未记录已使用参考资料', { color: COLORS.muted, gapAfter: 4 });
      }
      subHeading('医学证据及原文定位');
      if (prep.evidence.length) {
        prep.evidence.forEach((item) => {
          const parts = [
            `[${item.evidenceId}] ${item.claim}`,
            `来源：${item.sourceTitle}（${item.sourceType}）`,
            `位置：${item.location}`,
            `版本：${item.materialVersion}`,
            `状态：${item.status}`,
            item.quote ? `原文：“${item.quote}”` : '',
          ].filter(Boolean);
          paragraph(parts.join('；'), { bullet: true, size: 9.2, gapAfter: 2.4 });
        });
      } else {
        paragraph('暂无已核验医学证据', { color: COLORS.muted, gapAfter: 4 });
      }
      subHeading('核心信息与依据对应关系');
      if (prep.mapping.length) {
        prep.mapping.forEach((item) => {
          paragraph(
            `${item.messageCode} ${item.content} → ${item.expression}${item.evidenceIds.length ? `（证据：${item.evidenceIds.join('、')}）` : '（未关联证据）'}`,
            { bullet: true, size: 9.2, gapAfter: 2.2 },
          );
        });
      } else {
        paragraph('暂无核心信息与依据对应关系', { color: COLORS.muted, gapAfter: 4 });
      }
      subHeading('AI 预审结果');
      fieldLine('预审状态', prep.precheck.status);
      fieldLine('评估编号', prep.precheck.assessmentId || '—');
      fieldLine('规则版本', prep.precheck.ruleVersion || '—');
      fieldLine('预审摘要', prep.precheck.summary || '—');
      prep.precheck.issues.forEach((issue) => {
        paragraph(
          `【${issue.severity}】${issue.category}：${issue.reason}（${issue.resolution}${issue.manualReview ? ` · ${issue.manualReview}` : ''}）`,
          { bullet: true, size: 9.0, gapAfter: 2.2 },
        );
      });
      subHeading('人工复核意见');
      if (prep.manualReviews.length) {
        prep.manualReviews.forEach((item) => {
          paragraph(
            `${item.materialTitle}（${item.materialVersion}）· ${item.decision} · 适用范围：${item.scope} · 复核人：${item.reviewer} · ${item.reviewedAt}；意见：${item.note}`,
            { bullet: true, size: 9.2, gapAfter: 2.4 },
          );
        });
      } else {
        paragraph('暂无已决人工复核记录', { color: COLORS.muted, gapAfter: 4 });
      }
      if (prep.materialVersions.length) {
        fieldLine('资料版本清单', prep.materialVersions.join('；'), COLORS.muted);
      }
      if (prep.restrictedNotice) {
        paragraph(prep.restrictedNotice, { size: 9.0, color: '#B45309', gapAfter: 4 });
      }
    }
  }

  if (model.strategy) {
    sectionHeading(nextNumber(), `患教策略 · ${model.strategy.name}`);
    if (model.strategy.tagline) {
      paragraph(model.strategy.tagline, {
        size: 9.4,
        color: COLORS.muted,
        gapAfter: 5,
      });
    }
    model.strategy.bullets.forEach((bullet) => {
      paragraph(bullet.label ? `${bullet.label}：${bullet.text}` : bullet.text, {
        bullet: true,
        size: 9.5,
        gapAfter: 2.6,
      });
    });
  }

  if (model.script) {
    sectionHeading(nextNumber(), `科普剧本 · ${model.script.title}`);
    if (model.script.style || model.script.logline) {
      fieldLine('风格', model.script.style);
      fieldLine('一句话梗概', model.script.logline);
    }
    if (model.script.synopsis) {
      fieldLine('故事梗概', model.script.synopsis);
    }
    if (model.script.takeaway) {
      fieldLine('核心记忆点', model.script.takeaway);
    }
    if (!model.script.scenes.length) {
      paragraph('尚未生成科普剧本场次', { color: COLORS.muted, gapAfter: 6 });
    }
    model.script.scenes.forEach((scene) => {
      ensureSpace(86);
      const title = `第 ${String(scene.index + 1).padStart(2, '0')} 场 · ${scene.title}`;
      const headerHeight = 22;
      const y = doc.y;
      doc.save();
      doc.rect(left, y, CONTENT_WIDTH, headerHeight).fill(COLORS.headerFill);
      doc.restore();
      doc
        .rect(left, y, CONTENT_WIDTH, headerHeight)
        .lineWidth(0.5)
        .strokeColor(COLORS.softBorder)
        .stroke();
      doc
        .font(FONT_NAME)
        .fontSize(10)
        .fillColor(COLORS.ink)
        .text(title, left + 7, y + 6, { width: CONTENT_WIDTH - 96 });
      doc
        .font(FONT_NAME)
        .fontSize(8.8)
        .fillColor(COLORS.muted)
        .text(`时长：${scene.duration}`, left, y + 7, {
          width: CONTENT_WIDTH - 7,
          align: 'right',
        });
      doc.y = y + headerHeight + 7;
      fieldLine('场景', scene.setting);
      fieldLine('人物', scene.characters.join('、') || '未标注');
      const dialogueText = scene.dialogue.length ? scene.dialogue.join('\n') : '';
      const speechParts = [
        dialogueText ? `台词：\n${dialogueText}` : '',
        scene.narration ? `旁白：${scene.narration}` : '',
      ].filter(Boolean);
      fieldLine('台词 / 旁白', speechParts.join('\n') || '—');
      fieldLine('画面提示', scene.visualHint);
      if (scene.factRefs.length) {
        fieldLine('本场医学依据', scene.factRefs.join('；'), COLORS.muted);
      }
      doc.y += 8;
    });
  }

  if (model.storyboard) {
    sectionHeading(nextNumber(), `分镜表与画面/口播对照 · ${model.storyboard.title}`);
    if (model.storyboard.visualStyle) {
      paragraph(`视觉风格：${model.storyboard.visualStyle}`, {
        size: 9.3,
        color: COLORS.muted,
        gapAfter: 5,
      });
    }
    const widths = [54, 188, 152, CONTENT_WIDTH - 54 - 188 - 152];
    const rows = model.storyboard.rows.map((row) => {
      const visualLines = [`时长：${row.duration}`, row.visual];
      row.engineering.forEach((note) => {
        visualLines.push(`${note.label}：${note.value}`);
      });
      return [
        `${String(row.index + 1).padStart(2, '0')}\n${row.title}`,
        visualLines.join('\n'),
        row.narration,
        row.evidence,
      ];
    });
    drawStoryboardTable(widths, [...REVIEW_SHEET_STORYBOARD_COLUMNS], rows);
    if (model.storyboard.productionNotes.length) {
      subHeading('制作工程提示词（完整模式）');
      model.storyboard.productionNotes.forEach((note) => {
        paragraph(`${note.label}：${note.value}`, {
          size: 8.8,
          color: COLORS.muted,
          gapAfter: 2.4,
        });
      });
    }
  }

  if (model.evidence) {
    sectionHeading(nextNumber(), '医学依据与参考来源');
    const evidence = model.evidence;
    const hasAny =
      evidence.sources.length ||
      evidence.strategyEvidence.length ||
      evidence.sceneRefs.length ||
      evidence.shotRefs.length ||
      evidence.boundaries.length ||
      evidence.verification.length ||
      evidence.gaps.length;
    if (!hasAny) {
      paragraph('未记录医学依据与参考来源', { color: COLORS.muted, gapAfter: 6 });
    }
    if (evidence.sources.length) {
      subHeading('参考资料来源');
      evidence.sources.forEach((source) => {
        paragraph(source, { bullet: true, size: 9.3, gapAfter: 2.2 });
      });
    }
    if (evidence.strategySummary) {
      fieldLine('资料理解摘要', evidence.strategySummary);
    }
    if (evidence.strategyEvidence.length) {
      subHeading('策略依据');
      evidence.strategyEvidence.forEach((item) => {
        const content = [
          item.claim,
          item.source ? `来源：${item.source}` : '',
          item.quote ? `原文：“${item.quote}”` : '',
        ]
          .filter(Boolean)
          .join('；');
        paragraph(content, { bullet: true, size: 9.3, gapAfter: 2.4 });
      });
    }
    if (evidence.sceneRefs.length) {
      subHeading('场次事实依据');
      evidence.sceneRefs.forEach((item) => {
        paragraph(`${item.location}：${item.refs.join('；')}`, {
          bullet: true,
          size: 9.3,
          gapAfter: 2.4,
        });
      });
    }
    if (evidence.shotRefs.length) {
      subHeading('分镜医学依据');
      evidence.shotRefs.forEach((item) => {
        paragraph(`${item.location}：${item.evidence}`, {
          bullet: true,
          size: 9.3,
          gapAfter: 2.4,
        });
      });
    }
    if (evidence.boundaries.length) {
      subHeading('医学边界与表述要求');
      evidence.boundaries.forEach((boundary) => {
        paragraph(boundary, { bullet: true, size: 9.3, gapAfter: 2.2 });
      });
    }
    if (evidence.verification.length) {
      subHeading('待核实项确认状态');
      evidence.verification.forEach((item) => {
        paragraph(`${item.confirmed ? '【已核实】' : '【待核实】'}${item.item}`, {
          bullet: true,
          size: 9.3,
          color: item.confirmed ? COLORS.body : '#B45309',
          gapAfter: 2.2,
        });
      });
    }
    if (evidence.gaps.length) {
      subHeading('待确认问题');
      evidence.gaps.forEach((gap) => {
        paragraph(gap, { bullet: true, size: 9.3, gapAfter: 2.2 });
      });
    }
  }

  if (model.thumbnails) {
    sectionHeading(nextNumber(), '分镜参考图缩略图');
    drawThumbnails(model.thumbnails);
  }

  // 医学专家审阅签字栏（单独一页，便于打印签字）
  doc.addPage();
  doc
    .font(FONT_NAME)
    .fontSize(16)
    .fillColor(COLORS.ink)
    .text(REVIEW_SHEET_SIGNATURE.title, left, doc.y, { width: CONTENT_WIDTH });
  doc.y += 6;
  doc
    .moveTo(left, doc.y)
    .lineTo(left + CONTENT_WIDTH, doc.y)
    .lineWidth(1.2)
    .strokeColor(COLORS.ink)
    .stroke();
  doc.y += 8;
  paragraph(
    `${model.summary[0]?.value || '未命名项目'} · ${model.summary[1]?.value || ''} · ${REVIEW_SHEET_DISCLAIMER}`,
    { size: 8.8, color: COLORS.muted, gapAfter: 12 },
  );
  paragraph(`${REVIEW_SHEET_SIGNATURE.opinionLabel}：`, {
    size: 10.4,
    color: COLORS.ink,
    gapAfter: 5,
  });
  const opinionHeight = 220;
  const opinionY = doc.y;
  doc
    .rect(left, opinionY, CONTENT_WIDTH, opinionHeight)
    .lineWidth(0.8)
    .strokeColor(COLORS.border)
    .fillAndStroke(COLORS.white, COLORS.border);
  doc
    .font(FONT_NAME)
    .fontSize(8.6)
    .fillColor(COLORS.muted)
    .text(REVIEW_SHEET_SIGNATURE.opinionPlaceholder, left + 10, opinionY + 9, {
      width: CONTENT_WIDTH - 20,
    });
  for (let line = 1; line <= 7; line += 1) {
    const lineY = opinionY + 34 + line * 24;
    if (lineY > opinionY + opinionHeight - 10) break;
    doc
      .moveTo(left + 10, lineY)
      .lineTo(left + CONTENT_WIDTH - 10, lineY)
      .lineWidth(0.45)
      .strokeColor(COLORS.softBorder)
      .stroke();
  }
  doc.y = opinionY + opinionHeight + 20;

  paragraph(`${REVIEW_SHEET_SIGNATURE.conclusionLabel}：`, {
    size: 10.4,
    color: COLORS.ink,
    gapAfter: 6,
  });
  let checkX = left + 2;
  const checkY = doc.y;
  REVIEW_SHEET_SIGNATURE.conclusions.forEach((label) => {
    doc
      .rect(checkX, checkY, 11, 11)
      .lineWidth(0.8)
      .strokeColor(COLORS.ink)
      .stroke();
    doc
      .font(FONT_NAME)
      .fontSize(10)
      .fillColor(COLORS.body)
      .text(label, checkX + 17, checkY + 1, { lineBreak: false });
    checkX += 17 + label.length * 10 + 42;
  });
  doc.y = checkY + 36;

  ensureSpace(120);
  const signY = doc.y;
  doc
    .moveTo(left, signY)
    .lineTo(left + CONTENT_WIDTH, signY)
    .lineWidth(0.6)
    .strokeColor(COLORS.softBorder)
    .stroke();
  doc.y += 24;
  doc
    .font(FONT_NAME)
    .fontSize(10.4)
    .fillColor(COLORS.body)
    .text(`${REVIEW_SHEET_SIGNATURE.reviewerLabel}：______________________________`, left, doc.y, {
      lineBreak: false,
    });
  doc
    .font(FONT_NAME)
    .fontSize(10.4)
    .fillColor(COLORS.body)
    .text(
      `${REVIEW_SHEET_SIGNATURE.dateLabel}：________ 年 ____ 月 ____ 日`,
      left + 286,
      doc.y,
      { lineBreak: false },
    );
  doc.y += 44;
  paragraph('（本页由医学专家线下审阅后签字；如需补充页，请注明对应场次或分镜序号。）', {
    size: 8.6,
    color: COLORS.muted,
    gapAfter: 0,
  });

  // 页眉与页码
  const range = doc.bufferedPageRange();
  const total = range.count;
  const headerProject = truncate(model.summary[0]?.value || '未命名项目', 28);
  const headerVersion = model.summary[1]?.value || 'v1';
  for (let index = 0; index < total; index += 1) {
    doc.switchToPage(range.start + index);
    const page = doc.page;
    doc
      .font(FONT_NAME)
      .fontSize(8)
      .fillColor(COLORS.muted)
      .text(model.title, left, 24, { width: CONTENT_WIDTH * 0.5, lineBreak: false });
    doc
      .font(FONT_NAME)
      .fontSize(8)
      .fillColor(COLORS.muted)
      .text(`${headerProject} · ${headerVersion}`, left, 24, {
        width: CONTENT_WIDTH,
        align: 'right',
        lineBreak: false,
      });
    doc
      .moveTo(left, 40)
      .lineTo(left + CONTENT_WIDTH, 40)
      .lineWidth(0.5)
      .strokeColor(COLORS.softBorder)
      .stroke();
    const previousBottom = page.margins.bottom;
    page.margins.bottom = 0;
    doc
      .font(FONT_NAME)
      .fontSize(8)
      .fillColor(COLORS.muted)
      .text(
        `第 ${index + 1} / ${total} 页 · 本审稿单仅供医学专家线下审阅`,
        left,
        page.height - 30,
        { width: CONTENT_WIDTH, align: 'center', lineBreak: false },
      );
    page.margins.bottom = previousBottom;
  }

  doc.end();
  return done;
}
