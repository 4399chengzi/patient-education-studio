import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  ImageRun,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
  type ITableCellBorders,
  type ITableRowOptions,
} from 'docx';
import {
  REVIEW_SHEET_DISCLAIMER,
  REVIEW_SHEET_SIGNATURE,
  REVIEW_SHEET_STORYBOARD_COLUMNS,
} from '../../../shared/review-sheet';
import type {
  ReviewSheetDocumentModel,
  ReviewSheetThumbnail,
} from './workshop.review-sheet.types';

const FONT = 'Microsoft YaHei';
const CONTENT_WIDTH = 10206;
const PAGE_BORDER = { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' };
const TABLE_BORDERS = {
  top: PAGE_BORDER,
  bottom: PAGE_BORDER,
  left: PAGE_BORDER,
  right: PAGE_BORDER,
  insideHorizontal: PAGE_BORDER,
  insideVertical: PAGE_BORDER,
};
const CELL_BORDERS: ITableCellBorders = {
  top: PAGE_BORDER,
  bottom: PAGE_BORDER,
  left: PAGE_BORDER,
  right: PAGE_BORDER,
};
const CELL_MARGINS = { top: 100, bottom: 100, left: 130, right: 130 };

const truncate = (value: string, max: number): string => {
  const chars = Array.from(value);
  return chars.length <= max ? value : `${chars.slice(0, max).join('')}…`;
};

const run = (
  text: string,
  options: {
    size?: number;
    bold?: boolean;
    color?: string;
    break?: number;
    italics?: boolean;
  } = {},
): TextRun =>
  new TextRun({
    text,
    font: FONT,
    size: options.size ?? 20,
    bold: options.bold ?? false,
    italics: options.italics ?? false,
    color: options.color ?? '1F2937',
    break: options.break,
  });

const linesParagraph = (
  lines: string[],
  options: {
    size?: number;
    color?: string;
    bold?: boolean;
    after?: number;
    before?: number;
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
  } = {},
): Paragraph => {
  const children: TextRun[] = [];
  lines.forEach((line, index) => {
    if (index > 0) children.push(run('', { break: 1 }));
    children.push(
      run(line, {
        size: options.size ?? 19,
        color: options.color ?? '1F2937',
        bold: options.bold,
      }),
    );
  });
  return new Paragraph({
    alignment: options.align,
    spacing: {
      before: options.before ?? 0,
      after: options.after ?? 100,
      line: 300,
    },
    children,
  });
};

const paragraph = (
  text: string,
  options: {
    size?: number;
    color?: string;
    bold?: boolean;
    italics?: boolean;
    after?: number;
    before?: number;
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
    indent?: { left?: number; hanging?: number };
    border?: {
      bottom?: { style: (typeof BorderStyle)[keyof typeof BorderStyle]; size: number; color: string; space: number };
    };
    pageBreakBefore?: boolean;
    keepNext?: boolean;
  } = {},
): Paragraph =>
  new Paragraph({
    alignment: options.align,
    indent: options.indent,
    border: options.border,
    pageBreakBefore: options.pageBreakBefore,
    keepNext: options.keepNext,
    spacing: {
      before: options.before ?? 0,
      after: options.after ?? 100,
      line: 300,
    },
    children: [
      run(text, {
        size: options.size ?? 20,
        color: options.color ?? '1F2937',
        bold: options.bold,
        italics: options.italics,
      }),
    ],
  });

const bullet = (text: string, color = '1F2937'): Paragraph =>
  paragraph(`• ${text}`, {
    size: 19,
    color,
    after: 55,
    indent: { left: 300, hanging: 200 },
  });

const sectionTitle = (
  number: string,
  title: string,
  options: { pageBreakBefore?: boolean } = {},
): Paragraph =>
  paragraph(`${number}  ${title}`, {
    size: 28,
    color: '111827',
    bold: true,
    before: 260,
    after: 120,
    pageBreakBefore: options.pageBreakBefore,
    keepNext: true,
    border: {
      bottom: { style: BorderStyle.SINGLE, size: 12, color: '111827', space: 4 },
    },
  });

const subTitle = (title: string): Paragraph =>
  paragraph(title, {
    size: 21,
    color: '111827',
    bold: true,
    before: 140,
    after: 70,
    keepNext: true,
  });

const fieldParagraph = (label: string, value: string, color = '1F2937'): Paragraph => {
  const lines = value.split('\n');
  const children: TextRun[] = [run(`${label}：`, { size: 19, color: '6B7280', bold: true })];
  lines.forEach((line, index) => {
    if (index > 0) children.push(run('', { break: 1 }));
    children.push(run(line, { size: index === 0 ? 19 : 18, color }));
  });
  return new Paragraph({
    spacing: { after: 70, line: 300 },
    children,
  });
};

const cellParagraph = (
  lines: string[],
  options: { size?: number; color?: string; bold?: boolean } = {},
): Paragraph => {
  const children: TextRun[] = [];
  lines.forEach((line, index) => {
    if (index > 0) children.push(run('', { break: 1 }));
    children.push(
      run(line, {
        size: options.size ?? 17,
        color: options.color ?? '1F2937',
        bold: options.bold,
      }),
    );
  });
  return new Paragraph({
    spacing: { after: 0, line: 260 },
    children,
  });
};

const labelCell = (text: string, width: number): TableCell =>
  new TableCell({
    width: { size: width, type: WidthType.DXA },
    shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F3F4F6' },
    margins: CELL_MARGINS,
    verticalAlign: VerticalAlign.CENTER,
    borders: CELL_BORDERS,
    children: [cellParagraph([text], { size: 18, color: '4B5563', bold: true })],
  });

const valueCell = (text: string, width: number): TableCell =>
  new TableCell({
    width: { size: width, type: WidthType.DXA },
    margins: CELL_MARGINS,
    verticalAlign: VerticalAlign.CENTER,
    borders: CELL_BORDERS,
    children: [cellParagraph(text.split('\n'), { size: 19, color: '111827' })],
  });

const buildSummaryTable = (model: ReviewSheetDocumentModel): Table => {
  const labelWidth = 1800;
  const valueWidth = CONTENT_WIDTH - labelWidth;
  return new Table({
    width: { size: CONTENT_WIDTH, type: WidthType.DXA },
    columnWidths: [labelWidth, valueWidth],
    layout: TableLayoutType.FIXED,
    borders: TABLE_BORDERS,
    rows: model.summary.map(
      (row) =>
        new TableRow({
          children: [labelCell(row.label, labelWidth), valueCell(row.value, valueWidth)],
        }),
    ),
  });
};

const buildStoryboardTable = (
  rows: ReviewSheetDocumentModel['storyboard'] extends infer T
    ? T extends { rows: infer R }
      ? R
      : never
    : never,
): Table => {
  const widths = [900, 3900, 3200, CONTENT_WIDTH - 900 - 3900 - 3200];
  const headerRow = new TableRow({
    tableHeader: true,
    children: REVIEW_SHEET_STORYBOARD_COLUMNS.map(
      (label, index) =>
        new TableCell({
          width: { size: widths[index], type: WidthType.DXA },
          shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F3F4F6' },
          margins: CELL_MARGINS,
          verticalAlign: VerticalAlign.CENTER,
          borders: CELL_BORDERS,
          children: [cellParagraph([label], { size: 17, color: '111827', bold: true })],
        }),
    ),
  });
  const bodyRows = rows.map((row, rowIndex) => {
    const visualLines = [`时长：${row.duration}`, row.visual];
    row.engineering.forEach((note) => {
      visualLines.push(`${note.label}：${note.value}`);
    });
    const cells = [
      new TableCell({
        width: { size: widths[0], type: WidthType.DXA },
        margins: CELL_MARGINS,
        verticalAlign: VerticalAlign.TOP,
        borders: CELL_BORDERS,
        shading:
          rowIndex % 2 === 1
            ? { type: ShadingType.CLEAR, color: 'auto', fill: 'F9FAFB' }
            : undefined,
        children: [
          cellParagraph([String(row.index + 1).padStart(2, '0')], {
            size: 20,
            color: '111827',
            bold: true,
          }),
          cellParagraph([row.title], { size: 16, color: '6B7280' }),
        ],
      }),
      new TableCell({
        width: { size: widths[1], type: WidthType.DXA },
        margins: CELL_MARGINS,
        verticalAlign: VerticalAlign.TOP,
        borders: CELL_BORDERS,
        shading:
          rowIndex % 2 === 1
            ? { type: ShadingType.CLEAR, color: 'auto', fill: 'F9FAFB' }
            : undefined,
        children: [cellParagraph(visualLines, { size: 17 })],
      }),
      new TableCell({
        width: { size: widths[2], type: WidthType.DXA },
        margins: CELL_MARGINS,
        verticalAlign: VerticalAlign.TOP,
        borders: CELL_BORDERS,
        shading:
          rowIndex % 2 === 1
            ? { type: ShadingType.CLEAR, color: 'auto', fill: 'F9FAFB' }
            : undefined,
        children: [cellParagraph(row.narration.split('\n'), { size: 17 })],
      }),
      new TableCell({
        width: { size: widths[3], type: WidthType.DXA },
        margins: CELL_MARGINS,
        verticalAlign: VerticalAlign.TOP,
        borders: CELL_BORDERS,
        shading:
          rowIndex % 2 === 1
            ? { type: ShadingType.CLEAR, color: 'auto', fill: 'F9FAFB' }
            : undefined,
        children: [cellParagraph(row.evidence.split('\n'), { size: 17 })],
      }),
    ];
    return new TableRow({ children: cells });
  });
  return new Table({
    width: { size: CONTENT_WIDTH, type: WidthType.DXA },
    columnWidths: widths,
    layout: TableLayoutType.FIXED,
    borders: TABLE_BORDERS,
    rows: [headerRow, ...bodyRows],
  });
};

const buildThumbnailTable = (items: ReviewSheetThumbnail[]): Table => {
  const cellWidth = Math.floor(CONTENT_WIDTH / 2);
  const rows: ITableRowOptions[] = [];
  for (let index = 0; index < items.length; index += 2) {
    const pair = items.slice(index, index + 2);
    const cells = [0, 1].map((column) => {
      const item = pair[column];
      if (!item) {
        return new TableCell({
          width: { size: cellWidth, type: WidthType.DXA },
          borders: {
            top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
            bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
            left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
            right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
          },
          children: [new Paragraph({ children: [run('')] })],
        });
      }
      const children: Array<Paragraph | Table> = [];
      if (item.image && item.imageType) {
        const scale = Math.min(220 / item.width, 122 / item.height);
        const width = Math.max(1, Math.round(item.width * scale));
        const height = Math.max(1, Math.round(item.height * scale));
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 60 },
            children: [
              new ImageRun({
                type: item.imageType === 'png' ? 'png' : 'jpg',
                data: item.image,
                transformation: { width, height },
              }),
            ],
          }),
        );
      } else {
        children.push(
          paragraph(item.note || '暂无参考图', {
            size: 18,
            color: '6B7280',
            align: AlignmentType.CENTER,
            after: 60,
          }),
        );
      }
      children.push(
        paragraph(
          `镜头 ${String(item.index + 1).padStart(2, '0')} · ${truncate(item.title, 28)}`,
          {
            size: 17,
            color: '111827',
            align: AlignmentType.CENTER,
            after: 80,
          },
        ),
      );
      return new TableCell({
        width: { size: cellWidth, type: WidthType.DXA },
        margins: CELL_MARGINS,
        verticalAlign: VerticalAlign.CENTER,
        borders: {
          top: { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB' },
          bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB' },
          left: { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB' },
          right: { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB' },
        },
        children,
      });
    });
    rows.push({ children: cells });
  }
  return new Table({
    width: { size: cellWidth * 2, type: WidthType.DXA },
    columnWidths: [cellWidth, cellWidth],
    layout: TableLayoutType.FIXED,
    rows: rows.map((row) => new TableRow(row)),
  });
};

const buildOpinionBox = (): Table =>
  new Table({
    width: { size: CONTENT_WIDTH, type: WidthType.DXA },
    columnWidths: [CONTENT_WIDTH],
    layout: TableLayoutType.FIXED,
    borders: TABLE_BORDERS,
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: CONTENT_WIDTH, type: WidthType.DXA },
            margins: { top: 160, bottom: 160, left: 180, right: 180 },
            borders: CELL_BORDERS,
            children: [
              paragraph(REVIEW_SHEET_SIGNATURE.opinionPlaceholder, {
                size: 17,
                color: '9CA3AF',
                italics: true,
                after: 160,
              }),
              ...[1, 2, 3, 4, 5, 6, 7].map((line) =>
                paragraph(' ', {
                  size: 24,
                  color: 'FFFFFF',
                  after: 220,
                  border: {
                    bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB', space: 2 },
                  },
                }),
              ),
            ],
          }),
        ],
      }),
    ],
  });

export async function renderReviewSheetDocx(
  model: ReviewSheetDocumentModel,
): Promise<Buffer> {
  const projectName = model.summary[0]?.value || '未命名项目';
  const version = model.summary[1]?.value || 'v1';
  const children: Array<Paragraph | Table> = [];
  const push = (item: Paragraph | Table): void => {
    children.push(item);
  };

  push(
    paragraph(model.title, {
      size: 40,
      color: '111827',
      bold: true,
      after: 60,
    }),
  );
  push(
    paragraph(`${truncate(projectName, 60)} · 医学专家线下审阅用`, {
      size: 19,
      color: '6B7280',
      after: 220,
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 16, color: '111827', space: 8 },
      },
    }),
  );
  push(buildSummaryTable(model));
  push(
    paragraph(model.leanNotice, {
      size: 17,
      color: '6B7280',
      before: 140,
      after: 60,
    }),
  );
  if (model.toc.length) {
    push(
      paragraph(`文档目录：${model.toc.join('  /  ')}`, {
        size: 18,
        color: '374151',
        after: 120,
      }),
    );
  }

  let sectionNo = 1;
  const nextNumber = (): string => `0${sectionNo++}`;

  if (model.preparation) {
    push(sectionTitle(nextNumber(), '创作准备与合规依据（STEP 00）'));
    const prep = model.preparation;
    push(fieldParagraph('准备版本', prep.preparationVersion));
    push(fieldParagraph('当前策略版本', prep.strategyVersion));
    if (prep.historical) {
      push(paragraph(prep.restrictedNotice, { size: 18, color: '6B7280', after: 100 }));
    } else {
      push(fieldParagraph('目标患者', prep.targetPatients));
      push(fieldParagraph('投放渠道', prep.channels.join('、') || '未填写'));
      push(subTitle('核心传播信息'));
      if (prep.coreMessages.length) {
        prep.coreMessages.forEach((item) => {
          const parts = [
            `${item.code}（${item.priority}）${item.content}`,
            item.expression ? `策略表达：${item.expression}` : item.coverage,
            item.reason && !item.expression ? `未覆盖原因：${item.reason}` : '',
            item.evidenceIds.length ? `关联证据：${item.evidenceIds.join('、')}` : '',
          ].filter(Boolean);
          push(bullet(parts.join('；')));
        });
      } else {
        push(paragraph('未填写核心传播信息', { size: 18, color: '6B7280' }));
      }
      push(subTitle('患者问题与 GEO 来源'));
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
          push(bullet(parts.join('；')));
        });
      } else {
        push(paragraph('未记录患者问题', { size: 18, color: '6B7280' }));
      }
      push(subTitle('已使用参考资料与资料版本'));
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
          push(bullet(parts.join('；')));
        });
      } else {
        push(paragraph('未记录已使用参考资料', { size: 18, color: '6B7280' }));
      }
      push(subTitle('医学证据及原文定位'));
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
          push(bullet(parts.join('；')));
        });
      } else {
        push(paragraph('暂无已核验医学证据', { size: 18, color: '6B7280' }));
      }
      push(subTitle('核心信息与依据对应关系'));
      if (prep.mapping.length) {
        prep.mapping.forEach((item) => {
          push(
            bullet(
              `${item.messageCode} ${item.content} → ${item.expression}${item.evidenceIds.length ? `（证据：${item.evidenceIds.join('、')}）` : '（未关联证据）'}`,
            ),
          );
        });
      } else {
        push(paragraph('暂无核心信息与依据对应关系', { size: 18, color: '6B7280' }));
      }
      push(subTitle('AI 预审结果'));
      push(fieldParagraph('预审状态', prep.precheck.status));
      push(fieldParagraph('评估编号', prep.precheck.assessmentId || '—'));
      push(fieldParagraph('规则版本', prep.precheck.ruleVersion || '—'));
      push(fieldParagraph('预审摘要', prep.precheck.summary || '—'));
      prep.precheck.issues.forEach((issue) => {
        push(
          bullet(
            `【${issue.severity}】${issue.category}：${issue.reason}（${issue.resolution}${issue.manualReview ? ` · ${issue.manualReview}` : ''}）`,
          ),
        );
      });
      push(subTitle('人工复核意见'));
      if (prep.manualReviews.length) {
        prep.manualReviews.forEach((item) => {
          push(
            bullet(
              `${item.materialTitle}（${item.materialVersion}）· ${item.decision} · 适用范围：${item.scope} · 复核人：${item.reviewer} · ${item.reviewedAt}；意见：${item.note}`,
            ),
          );
        });
      } else {
        push(paragraph('暂无已决人工复核记录', { size: 18, color: '6B7280' }));
      }
      if (prep.materialVersions.length) {
        push(fieldParagraph('资料版本清单', prep.materialVersions.join('；'), '6B7280'));
      }
      if (prep.restrictedNotice) {
        push(paragraph(prep.restrictedNotice, { size: 18, color: 'B45309', after: 80 }));
      }
    }
  }

  if (model.strategy) {
    push(sectionTitle(nextNumber(), `患教策略 · ${model.strategy.name}`));
    if (model.strategy.tagline) {
      push(paragraph(model.strategy.tagline, { size: 19, color: '6B7280', after: 100 }));
    }
    model.strategy.bullets.forEach((item) => {
      push(bullet(item.label ? `${item.label}：${item.text}` : item.text));
    });
  }

  if (model.script) {
    push(sectionTitle(nextNumber(), `科普剧本 · ${model.script.title}`));
    if (model.script.style) push(fieldParagraph('风格', model.script.style, '6B7280'));
    if (model.script.logline) push(fieldParagraph('一句话梗概', model.script.logline));
    if (model.script.synopsis) push(fieldParagraph('故事梗概', model.script.synopsis));
    if (model.script.takeaway) push(fieldParagraph('核心记忆点', model.script.takeaway));
    if (!model.script.scenes.length) {
      push(paragraph('尚未生成科普剧本场次', { size: 19, color: '6B7280' }));
    }
    model.script.scenes.forEach((scene) => {
      push(
        paragraph(
          `第 ${String(scene.index + 1).padStart(2, '0')} 场 · ${scene.title}（时长：${scene.duration}）`,
          {
            size: 22,
            color: '111827',
            bold: true,
            before: 180,
            after: 80,
            keepNext: true,
          },
        ),
      );
      push(fieldParagraph('场景', scene.setting));
      push(fieldParagraph('人物', scene.characters.join('、') || '未标注'));
      const speechParts = [
        scene.dialogue.length ? `台词：\n${scene.dialogue.join('\n')}` : '',
        scene.narration ? `旁白：${scene.narration}` : '',
      ].filter(Boolean);
      push(fieldParagraph('台词 / 旁白', speechParts.join('\n') || '—'));
      push(fieldParagraph('画面提示', scene.visualHint));
      if (scene.factRefs.length) {
        push(fieldParagraph('本场医学依据', scene.factRefs.join('；'), '6B7280'));
      }
      push(paragraph(' ', { size: 8, after: 40 }));
    });
  }

  if (model.storyboard) {
    push(sectionTitle(nextNumber(), `分镜表与画面/口播对照 · ${model.storyboard.title}`));
    if (model.storyboard.visualStyle) {
      push(
        paragraph(`视觉风格：${model.storyboard.visualStyle}`, {
          size: 19,
          color: '6B7280',
          after: 100,
        }),
      );
    }
    if (model.storyboard.rows.length) {
      push(buildStoryboardTable(model.storyboard.rows));
    } else {
      push(paragraph('尚未生成分镜表', { size: 19, color: '6B7280' }));
    }
    if (model.storyboard.productionNotes.length) {
      push(subTitle('制作工程提示词（完整模式）'));
      model.storyboard.productionNotes.forEach((note) => {
        push(
          paragraph(`${note.label}：${note.value}`, {
            size: 18,
            color: '6B7280',
            after: 60,
          }),
        );
      });
    }
  }

  if (model.evidence) {
    push(sectionTitle(nextNumber(), '医学依据与参考来源'));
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
      push(paragraph('未记录医学依据与参考来源', { size: 19, color: '6B7280' }));
    }
    if (evidence.sources.length) {
      push(subTitle('参考资料来源'));
      evidence.sources.forEach((source) => push(bullet(source)));
    }
    if (evidence.strategySummary) {
      push(fieldParagraph('资料理解摘要', evidence.strategySummary));
    }
    if (evidence.strategyEvidence.length) {
      push(subTitle('策略依据'));
      evidence.strategyEvidence.forEach((item) => {
        const content = [
          item.claim,
          item.source ? `来源：${item.source}` : '',
          item.quote ? `原文：“${item.quote}”` : '',
        ]
          .filter(Boolean)
          .join('；');
        push(bullet(content));
      });
    }
    if (evidence.sceneRefs.length) {
      push(subTitle('场次事实依据'));
      evidence.sceneRefs.forEach((item) => {
        push(bullet(`${item.location}：${item.refs.join('；')}`));
      });
    }
    if (evidence.shotRefs.length) {
      push(subTitle('分镜医学依据'));
      evidence.shotRefs.forEach((item) => {
        push(bullet(`${item.location}：${item.evidence}`));
      });
    }
    if (evidence.boundaries.length) {
      push(subTitle('医学边界与表述要求'));
      evidence.boundaries.forEach((boundary) => push(bullet(boundary)));
    }
    if (evidence.verification.length) {
      push(subTitle('待核实项确认状态'));
      evidence.verification.forEach((item) => {
        push(
          bullet(
            `${item.confirmed ? '【已核实】' : '【待核实】'}${item.item}`,
            item.confirmed ? '1F2937' : 'B45309',
          ),
        );
      });
    }
    if (evidence.gaps.length) {
      push(subTitle('待确认问题'));
      evidence.gaps.forEach((gap) => push(bullet(gap)));
    }
  }

  if (model.thumbnails) {
    push(sectionTitle(nextNumber(), '分镜参考图缩略图'));
    if (model.thumbnails.length) {
      push(buildThumbnailTable(model.thumbnails));
    } else {
      push(paragraph('尚未生成分镜参考图', { size: 19, color: '6B7280' }));
    }
  }

  // 医学专家审阅签字栏（另起一页，便于打印签字）
  push(new Paragraph({ children: [new PageBreak()] }));
  push(
    paragraph(REVIEW_SHEET_SIGNATURE.title, {
      size: 32,
      color: '111827',
      bold: true,
      after: 100,
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 16, color: '111827', space: 6 },
      },
    }),
  );
  push(
    paragraph(
      `${projectName} · ${version} · ${REVIEW_SHEET_DISCLAIMER}`,
      { size: 17, color: '6B7280', before: 80, after: 180 },
    ),
  );
  push(
    paragraph(`${REVIEW_SHEET_SIGNATURE.opinionLabel}：`, {
      size: 21,
      color: '111827',
      bold: true,
      after: 70,
      keepNext: true,
    }),
  );
  push(buildOpinionBox());
  push(
    paragraph(
      `${REVIEW_SHEET_SIGNATURE.conclusionLabel}：  □ 通过      □ 修改后通过      □ 退回`,
      { size: 21, color: '111827', before: 260, after: 240 },
    ),
  );
  push(
    paragraph(
      `${REVIEW_SHEET_SIGNATURE.reviewerLabel}：______________________________        ${REVIEW_SHEET_SIGNATURE.dateLabel}：________ 年 ____ 月 ____ 日`,
      { size: 21, color: '111827', after: 160 },
    ),
  );
  push(
    paragraph('（本页由医学专家线下审阅后签字；如需补充页，请注明对应场次或分镜序号。）', {
      size: 17,
      color: '6B7280',
    }),
  );

  const doc = new Document({
    creator: '患教工坊',
    title: `${model.title} · ${projectName} ${version}`,
    description: '结构化医学审稿单（患教工坊导出）',
    styles: {
      default: {
        document: {
          run: { font: FONT, size: 20, color: '1F2937' },
          paragraph: { spacing: { line: 300, after: 100 } },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: {
              top: 1000,
              bottom: 950,
              left: 850,
              right: 850,
              header: 420,
              footer: 420,
            },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                border: {
                  bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB', space: 4 },
                },
                children: [
                  run(`${model.title}`, { size: 15, color: '6B7280' }),
                  run(`    ${truncate(projectName, 28)} · ${version}`, {
                    size: 15,
                    color: '6B7280',
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    font: FONT,
                    size: 15,
                    color: '6B7280',
                    children: [
                      '第 ',
                      PageNumber.CURRENT,
                      ' / ',
                      PageNumber.TOTAL_PAGES,
                      ' 页 · 本审稿单仅供医学专家线下审阅',
                    ],
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}
