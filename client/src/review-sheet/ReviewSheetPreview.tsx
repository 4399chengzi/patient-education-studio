import { memo, type ReactNode } from "react";
import { Image } from "@client/src/components/ui/image";
import {
  REVIEW_SHEET_DISCLAIMER,
  REVIEW_SHEET_DOCUMENT_TITLE,
  REVIEW_SHEET_SIGNATURE,
  REVIEW_SHEET_STORYBOARD_COLUMNS,
  type ReviewSheetExportOptions,
} from "@shared/review-sheet";
import type {
  ReviewSheetPreviewModel,
  ReviewSheetPreviewSection,
} from "./preview";

export interface ReviewSheetPreviewProps {
  preview: ReviewSheetPreviewModel;
  options: ReviewSheetExportOptions;
}

const pad = (index: number): string => String(index + 1).padStart(2, "0");

const clip = (value: string, max: number): string => {
  if (!value) return "";
  if (value.length <= max) return value;
  const chars = Array.from(value);
  return chars.length <= max ? value : `${chars.slice(0, max).join("")}…`;
};

const sheetFooter = (page: number, total: number): ReactNode => (
  <div className="rs-sheet-foot">
    <span>{REVIEW_SHEET_DOCUMENT_TITLE} · 版式预览</span>
    <span>第 {page} / {total} 页</span>
  </div>
);

const sheetHead = (label: string, preview: ReviewSheetPreviewModel): ReactNode => (
  <div className="rs-sheet-head">
    <span>{label}</span>
    <span>
      {preview.projectName} · v{preview.version}
    </span>
  </div>
);

interface SectionBlockProps {
  section: ReviewSheetPreviewSection;
  preview: ReviewSheetPreviewModel;
  options: ReviewSheetExportOptions;
}

function SectionBlock({ section, preview, options }: SectionBlockProps): ReactNode {
  const number = String(section.order).padStart(2, "0");
  const heading = (
    <h3 className="rs-block-title">
      <span className="rs-block-num">{number}</span>
      <span>{section.label}</span>
    </h3>
  );

  if (section.key === "preparation") {
    const prep = preview.preparation;
    if (!prep) return null;
    return (
      <section className="rs-block">
        {heading}
        <p className="rs-block-hint">{prep.title}</p>
        <ul className="rs-bullets">
          {prep.lines.slice(0, 9).map((line, index) => (
            <li key={`${index}-${line}`}>{clip(line, 150)}</li>
          ))}
        </ul>
        {prep.restrictedNotice ? (
          <p className="rs-note">{clip(prep.restrictedNotice, 160)}</p>
        ) : null}
      </section>
    );
  }

  if (section.key === "strategy") {
    const strategy = preview.strategy;
    if (!strategy) return null;
    return (
      <section className="rs-block">
        {heading}
        <p className="rs-block-hint">{strategy.name}</p>
        <ul className="rs-bullets">
          {strategy.bullets.slice(0, 4).map((bullet, index) => (
            <li key={`${index}-${bullet}`}>{clip(bullet, 120)}</li>
          ))}
        </ul>
      </section>
    );
  }

  if (section.key === "script") {
    const script = preview.script;
    if (!script) return null;
    const scenes = script.scenes.slice(0, 2);
    return (
      <section className="rs-block">
        {heading}
        <p className="rs-block-hint">
          {script.title} · 共 {script.total} 个场次
        </p>
        {scenes.length ? (
          scenes.map((scene) => (
            <div className="rs-scene" key={`${scene.index}-${scene.title}`}>
              <div className="rs-scene-head">
                <span>
                  {pad(scene.index)} · {scene.title}
                </span>
                <span>{scene.duration}</span>
              </div>
              <div className="rs-scene-row">
                <strong>场景：</strong>
                {clip(scene.setting, 90)}
              </div>
              <div className="rs-scene-row">
                <strong>人物：</strong>
                {clip(scene.characters, 70)}
              </div>
              <div className="rs-scene-row">
                <strong>台词/旁白：</strong>
                {clip(scene.speech, 120)}
              </div>
              <div className="rs-scene-row">
                <strong>画面提示：</strong>
                {clip(scene.visualHint, 100)}
              </div>
            </div>
          ))
        ) : (
          <p className="rs-note">尚未生成科普剧本</p>
        )}
      </section>
    );
  }

  if (section.key === "storyboard") {
    const storyboard = preview.storyboard;
    if (!storyboard) return null;
    const rows = storyboard.rows.slice(0, 2);
    const showEngineering = !options.leanMode;
    return (
      <section className="rs-block">
        {heading}
        <p className="rs-block-hint">共 {storyboard.total} 个镜头</p>
        {rows.length ? (
          <table className="rs-table">
            <thead>
              <tr>
                {REVIEW_SHEET_STORYBOARD_COLUMNS.map((column) => (
                  <th key={column}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.index}-${row.title}`}>
                  <td>
                    {pad(row.index)}
                    <br />
                    {clip(row.title, 24)}
                  </td>
                  <td>
                    <span>{row.duration}</span>
                    <br />
                    <span>{clip(row.visual, 110)}</span>
                    {showEngineering && row.engineering.length ? (
                      <span className="rs-eng">
                        {row.engineering.map((line, index) => (
                          <span key={`${index}-${line}`}>{clip(line, 90)}</span>
                        ))}
                      </span>
                    ) : null}
                  </td>
                  <td>{clip(row.narration, 100)}</td>
                  <td>{clip(row.evidence, 80)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="rs-note">尚未生成分镜脚本</p>
        )}
        {showEngineering && storyboard.productionNotes.length ? (
          <p className="rs-eng rs-eng-note">
            {storyboard.productionNotes.map((line, index) => (
              <span key={`${index}-${line}`}>{clip(line, 120)}</span>
            ))}
          </p>
        ) : null}
      </section>
    );
  }

  if (section.key === "evidence") {
    const evidence = preview.evidence;
    if (!evidence) return null;
    return (
      <section className="rs-block">
        {heading}
        <p className="rs-evidence-meta">
          共 {evidence.total} 项参考来源与依据
          {evidence.sources.length ? `，含 ${evidence.sources.length} 份上传资料` : ""}
        </p>
        <ul className="rs-evidence-list">
          {evidence.highlights.slice(0, 3).map((highlight, index) => (
            <li key={`${index}-${highlight}`}>{clip(highlight, 140)}</li>
          ))}
        </ul>
        {!evidence.sources.length && !evidence.highlights.length ? (
          <p className="rs-note">未记录医学依据与参考来源</p>
        ) : null}
      </section>
    );
  }

  if (section.key === "thumbnails") {
    const thumbnails = preview.thumbnails;
    if (!thumbnails) return null;
    const items = thumbnails.slice(0, 4);
    return (
      <section className="rs-block">
        {heading}
        {items.length ? (
          <div className="rs-thumb-grid">
            {items.map((item) => (
              <figure className="rs-thumb" key={`${item.index}-${item.title}`}>
                {item.image ? (
                  <Image
                    src={item.image}
                    alt={`分镜参考图：${item.title}`}
                    sizes="220px"
                    className="rs-thumb-img"
                    style={{ backgroundImage: "none" }}
                  />
                ) : (
                  <div className="rs-thumb-note">{item.note || "尚未生成参考图"}</div>
                )}
                <figcaption className="rs-thumb-cap">
                  {pad(item.index)} · {item.title}
                </figcaption>
              </figure>
            ))}
          </div>
        ) : (
          <p className="rs-note">尚未生成分镜参考图</p>
        )}
      </section>
    );
  }

  return null;
}

function ReviewSheetPreviewInner({ preview, options }: ReviewSheetPreviewProps): ReactNode {
  const sectionPages = preview.sections.length ? preview.sections.length : 1;
  const totalPages = sectionPages + 2;
  const signaturePage = totalPages;

  return (
    <div className="rs-preview-pages" role="group" aria-label="结构化医学审稿单 A4 版式预览">
      <article className="rs-sheet">
        {sheetHead(REVIEW_SHEET_DOCUMENT_TITLE, preview)}
        <div className="rs-cover">
          <h1 className="rs-doc-title">{REVIEW_SHEET_DOCUMENT_TITLE}</h1>
          <p className="rs-doc-sub">医学审阅专用 · {preview.formatLabel}</p>
        </div>
        <table className="rs-summary-table">
          <tbody>
            {preview.summary.map((item) => (
              <tr key={item.key}>
                <th scope="row">{item.label}</th>
                <td>{clip(item.value, 110)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="rs-lean-note">
          {options.leanMode
            ? "医审精简模式 · 已隐藏 AI 工程提示词"
            : "完整模式 · 含 AI 生成工程提示词"}
        </div>
        <section className="rs-toc-block">
          <h2 className="rs-block-title">文档目录</h2>
          {preview.sections.length ? (
            <ol className="rs-toc">
              {preview.sections.map((section, index) => (
                <li key={section.key} className="rs-toc-item">
                  <span className="rs-toc-num">
                    {String(section.order).padStart(2, "0")}
                  </span>
                  <span className="rs-toc-body">
                    <strong className="rs-toc-label">{section.label}</strong>
                    {section.hint ? (
                      <em className="rs-toc-hint">{section.hint}</em>
                    ) : null}
                  </span>
                  <span className="rs-toc-page">P{index + 2}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="rs-note">未选择导出范围</p>
          )}
        </section>
        {sheetFooter(1, totalPages)}
      </article>

      {preview.sections.length ? (
        preview.sections.map((section, index) => (
          <article className="rs-sheet" key={section.key}>
            {sheetHead(`正文预览 · ${section.label}`, preview)}
            <div className="rs-blocks">
              <SectionBlock section={section} preview={preview} options={options} />
            </div>
            <p className="rs-note rs-export-note">
              实际导出将完整呈现所选范围的全部内容。
            </p>
            {sheetFooter(index + 2, totalPages)}
          </article>
        ))
      ) : (
        <article className="rs-sheet">
          {sheetHead("正文预览", preview)}
          <div className="rs-blocks">
            <p className="rs-note">未选择导出范围，请先在左侧勾选需要导出的内容。</p>
          </div>
          {sheetFooter(2, totalPages)}
        </article>
      )}

      <article className="rs-sheet">
        {sheetHead("审阅签字", preview)}
        <h2 className="rs-sign-title">{REVIEW_SHEET_SIGNATURE.title}</h2>
        <div className="rs-sign-field">
          <span className="rs-sign-label">{REVIEW_SHEET_SIGNATURE.opinionLabel}</span>
          <div className="rs-sign-opinion">
            {REVIEW_SHEET_SIGNATURE.opinionPlaceholder}
          </div>
        </div>
        <div className="rs-sign-field">
          <span className="rs-sign-label">{REVIEW_SHEET_SIGNATURE.conclusionLabel}</span>
          <div className="rs-sign-conclusions">
            {REVIEW_SHEET_SIGNATURE.conclusions.map((conclusion) => (
              <span key={conclusion} className="rs-sign-option">
                □ {conclusion}
              </span>
            ))}
          </div>
        </div>
        <div className="rs-sign-lines">
          <div className="rs-sign-line">
            <span>{REVIEW_SHEET_SIGNATURE.reviewerLabel}</span>
          </div>
          <div className="rs-sign-line">
            <span>{REVIEW_SHEET_SIGNATURE.dateLabel}</span>
          </div>
        </div>
        <p className="rs-note rs-sign-disclaimer">{REVIEW_SHEET_DISCLAIMER}</p>
        {sheetFooter(signaturePage, totalPages)}
      </article>
    </div>
  );
}

export const ReviewSheetPreview = memo(ReviewSheetPreviewInner);
export default ReviewSheetPreview;
