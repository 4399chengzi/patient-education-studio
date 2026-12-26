import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  MATERIAL_EVIDENCE_STATUS_LABELS,
  MATERIAL_SOURCE_VERIFICATION_LABELS,
  MATERIAL_USAGE_PERMISSION_LABELS,
  type MaterialComplianceEvidence,
  type MaterialComplianceMaterial,
  type MaterialEvidenceStatus,
  type MaterialSourceVerificationState,
  type MaterialUsagePermission,
} from "@shared/material-compliance";
import { REFERENCE_SOURCE_TYPE_SHORT_LABELS } from "@shared/reference-governance";
import type { PreparationReference } from "@shared/preparation";
import { Icon } from "@/icons";
import { Modal } from "@/pages/Home/Modal";
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';

interface EvidenceTraceProps {
  evidence: MaterialComplianceEvidence[];
  references: PreparationReference[];
  coreMessagePoints?: Array<{ id: string; content: string }>;
  materials?: MaterialComplianceMaterial[];
  emptyText?: string;
}

const sourceTypeLabel = (value?: string): string => {
  if (!value) return "未标注";
  const labels = REFERENCE_SOURCE_TYPE_SHORT_LABELS as Record<string, string>;
  return labels[value] || value;
};

const evidenceTone = (status: MaterialEvidenceStatus): string =>
  status === "SUPPORTED" ? "ok" : status === "PARTIAL" ? "warn" : "idle";

function relatedCorePoints(
  evidence: MaterialComplianceEvidence,
  coreMessagePoints: Array<{ id: string; content: string }>,
): string[] {
  const result: string[] = [];
  for (const raw of evidence.relatedMessageIds) {
    const index = coreMessagePoints.findIndex((point) => point.id === raw);
    if (index >= 0) {
      const label = `M${String(index + 1).padStart(2, "0")} · ${coreMessagePoints[index].content.slice(0, 36)}`;
      if (!result.includes(label)) result.push(label);
      continue;
    }
    const match = /^M(\d+)$/iu.exec(raw);
    if (match) {
      const codeIndex = Number(match[1]) - 1;
      if (codeIndex >= 0 && codeIndex < coreMessagePoints.length) {
        const label = `M${String(codeIndex + 1).padStart(2, "0")} · ${coreMessagePoints[codeIndex].content.slice(0, 36)}`;
        if (!result.includes(label)) result.push(label);
        continue;
      }
    }
    if (!result.includes(raw)) result.push(raw);
  }
  return result;
}

function locationOf(evidence: MaterialComplianceEvidence): string {
  const parts: string[] = [];
  if (evidence.pageNumber) parts.push(`第 ${evidence.pageNumber} 页`);
  if (evidence.section) parts.push(evidence.section);
  if (evidence.paragraphNumber) parts.push(`第 ${evidence.paragraphNumber} 段`);
  else if (evidence.positionLabel) parts.push(evidence.positionLabel);
  return parts.length ? parts.join(" · ") : "原文段落（未提供可定位页码）";
}

function sourceVerificationOf(
  evidence: MaterialComplianceEvidence,
  material?: MaterialComplianceMaterial,
  reference?: PreparationReference,
): MaterialSourceVerificationState {
  if (evidence.sourceVerification) return evidence.sourceVerification;
  if (material) return material.sourceVerification;
  if (!reference) return "UNVERIFIED";
  if (reference.sourceVerification.status === "verified") return "VERIFIED";
  if (reference.sourceVerification.status === "failed") return "FAILED";
  if (reference.sourceVerification.status === "unverified") return "UNVERIFIED";
  return "PENDING";
}

function usagePermissionOf(
  evidence: MaterialComplianceEvidence,
  material?: MaterialComplianceMaterial,
  reference?: PreparationReference,
): MaterialUsagePermission {
  if (evidence.usagePermission) return evidence.usagePermission;
  if (material) return material.usagePermission;
  return reference?.kind === "internal" ? "REVIEW_REQUIRED" : "NOT_APPLICABLE";
}

function highlightContent(content: string, quote: string): ReactNode {
  if (!content) return null;
  const index = quote ? content.indexOf(quote) : -1;
  if (index < 0) return content;
  return (
    <>
      {content.slice(0, index)}
      <mark className="mc-source-mark">{content.slice(index, index + quote.length)}</mark>
      {content.slice(index + quote.length)}
    </>
  );
}

export function EvidenceTraceList({
  evidence,
  references,
  coreMessagePoints = [],
  materials = [],
  emptyText = "暂无可追溯的证据记录。",
}: EvidenceTraceProps) {
  const [selected, setSelected] = useState<MaterialComplianceEvidence | null>(null);
  const referenceById = useMemo(
    () => new Map(references.map((reference) => [reference.id, reference])),
    [references],
  );
  const materialById = useMemo(
    () => new Map(materials.map((material) => [material.materialId, material])),
    [materials],
  );
  const rows = useMemo(
    () =>
      evidence.map((item: MaterialComplianceEvidence) => ({
        item,
        reference: referenceById.get(item.materialId),
        material: materialById.get(item.materialId),
        corePoints: relatedCorePoints(item, coreMessagePoints),
      })),
    [evidence, referenceById, materialById, coreMessagePoints],
  );
  if (!evidence.length) {
    return <p className="mc-evidence-empty">{emptyText}</p>;
  }

  const selectedReference = selected ? referenceById.get(selected.materialId) : undefined;
  const selectedMaterial = selected ? materialById.get(selected.materialId) : undefined;
  const selectedCorePoints = selected
    ? relatedCorePoints(selected, coreMessagePoints)
    : [];

  return (
    <div className="mc-evidence-trace">
      <ul className="mc-evidence-list">
        {rows.map(({ item, reference, material, corePoints }) => {
          const sourceVerification = sourceVerificationOf(item, material, reference);
          const usagePermission = usagePermissionOf(item, material, reference);
          return (
            <li key={item.evidenceId} className="mc-evidence-card">
              <div className="mc-evidence-head">
                <span className="mc-evidence-id">{item.evidenceId}</span>
                <span className={`mc-chip tone-${evidenceTone(item.status)}`}>
                  {MATERIAL_EVIDENCE_STATUS_LABELS[item.status]}
                </span>
                <span className="mc-source">
                  {item.source === "ai" ? "AI 语义审核" : item.source === "rule" ? "确定性规则" : "证据记录"}
                </span>
              </div>
              <dl className="mc-evidence-fields">
                <div>
                  <dt>原文标题</dt>
                  <dd>{item.sourceTitle || reference?.title || "未提供"}</dd>
                </div>
                <div>
                  <dt>资料来源类型</dt>
                  <dd>{sourceTypeLabel(item.sourceType || reference?.sourceType)}</dd>
                </div>
                <div>
                  <dt>发布机构</dt>
                  <dd>{item.publisher || reference?.publisher || "未提供"}</dd>
                </div>
                <div>
                  <dt>文章 URL</dt>
                  <dd>
                    {item.url || reference?.url ? (
                      <UniversalLink
                        to={item.url || reference?.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="mc-evidence-url"
                      >
                        {item.url || reference?.url}
                      </UniversalLink>
                    ) : (
                      "未提供"
                    )}
                  </dd>
                </div>
                <div>
                  <dt>文件页码 / 位置</dt>
                  <dd>{locationOf(item)}</dd>
                </div>
                <div>
                  <dt>所属资料版本</dt>
                  <dd>v{item.materialVersion || reference?.materialVersion || "1"}</dd>
                </div>
                <div>
                  <dt>来源核验状态</dt>
                  <dd>{MATERIAL_SOURCE_VERIFICATION_LABELS[sourceVerification]}</dd>
                </div>
                <div>
                  <dt>使用权限状态</dt>
                  <dd>{MATERIAL_USAGE_PERMISSION_LABELS[usagePermission]}</dd>
                </div>
              </dl>
              <div className="mc-evidence-block is-summary">
                <span className="mc-evidence-label">
                  {item.source === "ai" ? "AI 提取的医学信息（总结，不是原文）" : "支持的医学信息（规则匹配，不是原文）"}
                </span>
                <p>{item.claim}</p>
              </div>
              <div className="mc-evidence-block is-quote">
                <span className="mc-evidence-label">原始段落（原文摘录）</span>
                <blockquote>{item.originalQuote}</blockquote>
              </div>
              <p className="mc-evidence-related">
                对应核心传播信息点：
                {corePoints.length ? corePoints.join("；") : "未关联核心信息点"}
              </p>
              <div className="mc-evidence-actions">
                <button
                  type="button"
                  className="mc-btn is-ghost"
                  onClick={() => setSelected(item)}
                >
                  查看原始资料对应位置
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {selected ? (
        <Modal
          title="原始资料对应位置"
          subtitle={`${selected.evidenceId} · ${locationOf(selected)}`}
          className="mc-source-dialog"
          onClose={() => setSelected(null)}
        >
          <div className="mc-source-dialog-body">
            <div className="mc-source-dialog-meta">
              <span>原文标题：{selected.sourceTitle || selectedReference?.title || "未提供"}</span>
              <span>资料来源类型：{sourceTypeLabel(selected.sourceType || selectedReference?.sourceType)}</span>
              <span>发布机构：{selected.publisher || selectedReference?.publisher || "未提供"}</span>
              <span>所属资料版本：v{selected.materialVersion || selectedReference?.materialVersion || "1"}</span>
              <span>
                来源核验状态：
                {MATERIAL_SOURCE_VERIFICATION_LABELS[sourceVerificationOf(selected, selectedMaterial, selectedReference)]}
              </span>
              <span>
                使用权限状态：
                {MATERIAL_USAGE_PERMISSION_LABELS[usagePermissionOf(selected, selectedMaterial, selectedReference)]}
              </span>
            </div>
            <section className="mc-source-section">
              <h4>
                原始资料
                <span className="mc-tag">{locationOf(selected)}</span>
              </h4>
              {!selected.pageNumber ? (
                <p className="mc-note">原文未提供可定位页码，以下按已有章节或段落位置展示，不虚构页码。</p>
              ) : null}
              {selectedReference?.content ? (
                <pre className="mc-source-content">
                  {highlightContent(selectedReference.content, selected.originalQuote)}
                </pre>
              ) : (
                <blockquote className="mc-source-quote">{selected.originalQuote}</blockquote>
              )}
            </section>
            <section className="mc-source-section is-ai">
              <h4>AI 分析（非原文引用）</h4>
              <p className="mc-source-claim">{selected.claim}</p>
              <p className="mc-evidence-related">
                对应核心传播信息点：{selectedCorePoints.length ? selectedCorePoints.join("；") : "未关联核心信息点"}
              </p>
              <p className="mc-note">
                以上内容为系统从原文提取或匹配的医学信息总结，不是原文引用；请以原始资料段落为准。
              </p>
            </section>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
