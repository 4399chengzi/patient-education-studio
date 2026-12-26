import {
  PREPARATION_CHANGE_SCOPE_LABELS,
  type PreparationState,
  type PreparationVersionRecord,
} from "@shared/preparation";

interface PreparationVersionNoticeProps {
  prep: PreparationState;
}

const statusLabel = (record: PreparationVersionRecord): string => {
  if (record.assessmentStatus === "PASS") return "预审通过";
  if (record.assessmentStatus === "BLOCKED") return "预审阻断";
  if (record.assessmentStatus === "REVIEW_REQUIRED") return "需人工确认";
  if (record.assessmentStatus === "ERROR") return "预审失败";
  if (record.precheckRanAt) return "已预审";
  return record.confirmed ? "已确认" : "草稿";
};

export function PreparationVersionNotice({ prep }: PreparationVersionNoticeProps) {
  const recheck = prep.recheck?.required ? prep.recheck : null;
  const versions = [...(prep.versions || [])]
    .sort((a: PreparationVersionRecord, b: PreparationVersionRecord) => b.version - a.version)
    .slice(0, 6);
  if (!recheck && versions.length <= 1) return null;
  const scopes = (recheck?.changedScopes || [])
    .map((scope) => PREPARATION_CHANGE_SCOPE_LABELS[scope] || scope)
    .join("、");
  return (
    <div className="prep-version-notice">
      {recheck ? (
        <div className="prep-recheck-banner" role="status">
          <strong>
            当前准备版本 v{prep.preparationVersion || 1} 已更新
            {scopes ? `（${scopes}）` : ""}
          </strong>
          <p>
            旧版本预审结果已失效，不会自动通过新版本输入；请重新确认资料使用声明并运行资料合规预审
            {recheck.previousVersion
              ? `（上一版本 v${recheck.previousVersion}${recheck.previousStatus ? ` · ${recheck.previousStatus}` : ""}）`
              : ""}
            。
          </p>
        </div>
      ) : null}
      {versions.length ? (
        <details className="prep-version-history">
          <summary>
            准备版本记录（当前 v{prep.preparationVersion || 1}，共 {versions.length} 条）
          </summary>
          <ul>
            {versions.map((record) => (
              <li key={`${record.version}-${record.createdAt}`}>
                <strong>v{record.version}</strong>
                <span>{statusLabel(record)}</span>
                <span>{record.createdAt ? new Date(record.createdAt).toLocaleString("zh-CN") : "—"}</span>
                {record.createdBy ? <span>{record.createdBy}</span> : null}
                {record.assessmentId ? <span>评估 {record.assessmentId}</span> : null}
                {record.note ? <p>{record.note}</p> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
