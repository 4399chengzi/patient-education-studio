import { useEffect, useRef, useState } from "react";
import { Icon } from "@/icons";
import { ContentSkeleton } from "@/motion";
import type { LibraryItem, LibraryReuseResult, LibraryReuseTarget } from "@/types/workshop";
import { api, errorText } from "../panel-ui";

interface ReusePanelProps {
  item: LibraryItem;
  canGenerate: boolean;
  onClose: () => void;
  onReused?: (result: LibraryReuseResult) => void;
  onOpenWorkflow?: (projectId: string) => void;
}

/** 引用到工作流：选择目标未完成工作流与人物参考图/具体分镜槽位。 */
export function ReusePanel({ item, canGenerate, onClose, onReused, onOpenWorkflow }: ReusePanelProps) {
  const [targets, setTargets] = useState<LibraryReuseTarget[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const [targetId, setTargetId] = useState("");
  const [slotKey, setSlotKey] = useState("character");
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [success, setSuccess] = useState<LibraryReuseResult | null>(null);
  const busyRef = useRef(false);
  const requestSeq = useRef(0);

  useEffect(() => {
    const seq = ++requestSeq.current;
    let active = true;
    setLoading(true);
    setLoadError("");
    api<{ targets: LibraryReuseTarget[] }>("/api/library/reuse-targets")
      .then((result) => {
        if (!active || seq !== requestSeq.current) return;
        const list = Array.isArray(result.targets) ? result.targets : [];
        setTargets(list);
        setTargetId((current) =>
          list.some((target) => target.projectId === current)
            ? current
            : list[0]?.projectId || "",
        );
      })
      .catch((error: unknown) => {
        if (!active || seq !== requestSeq.current) return;
        setTargets([]);
        setLoadError(errorText(error));
      })
      .finally(() => {
        if (active && seq === requestSeq.current) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadTick]);

  const activeTarget = targets.find((target) => target.projectId === targetId) || null;
  const activeSlot = activeTarget?.slots.find((slot) => slot.key === slotKey) || null;

  useEffect(() => {
    const target = targets.find((entry) => entry.projectId === targetId);
    if (!target) return;
    setSlotKey((prev) =>
      target.slots.some((slot) => slot.key === prev) ? prev : target.slots[0]?.key || "character",
    );
  }, [targetId, targets]);

  const changeTarget = (nextId: string): void => {
    setTargetId(nextId);
    setSubmitError("");
    const nextTarget = targets.find((target) => target.projectId === nextId);
    setSlotKey(nextTarget?.slots[0]?.key || "character");
  };

  const submit = async (): Promise<void> => {
    if (busyRef.current || !activeTarget || !activeSlot) return;
    if (!canGenerate) {
      setSubmitError("当前角色只能聊天，引用参考图需要用户及以上权限");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setSubmitError("");
    try {
      const slot =
        activeSlot.kind === "shot"
          ? { slot: "shot", clipId: activeSlot.clipId || "" }
          : { slot: "character" };
      const result = await api<LibraryReuseResult>("/api/library/reuse", "POST", {
        url: item.stableUrl || item.url,
        targetProjectId: activeTarget.projectId,
        ...slot,
      });
      setSuccess(result);
      onReused?.(result);
    } catch (error) {
      setSubmitError(errorText(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="lp-reuse-panel" role="region" aria-label="引用到工作流">
      <header className="lp-reuse-head">
        <button type="button" className="lp-icon-btn" onClick={onClose} aria-label="返回资产详情" disabled={busy}>
          <Icon name="back" size={17} />
        </button>
        <div>
          <strong>引用到工作流</strong>
          <small>{item.title}</small>
        </div>
      </header>

      {success ? (
        <div className="lp-reuse-success" role="status">
          <span className="lp-reuse-success-icon"><Icon name="checkMark" size={22} /></span>
          <h3>已引用成功</h3>
          <p>{success.message}</p>
          <div className="lp-reuse-success-actions">
            {onOpenWorkflow ? (
              <button type="button" className="lp-btn primary" onClick={() => onOpenWorkflow(success.targetProjectId)}>
                打开目标工作流
              </button>
            ) : null}
            <button type="button" className="lp-btn" onClick={onClose}>
              继续浏览资产
            </button>
          </div>
        </div>
      ) : (
        <div className="lp-reuse-body">
          {loading ? (
            <div className="lp-reuse-loading" aria-busy="true">
              <p>正在加载可引用的工作流…</p>
              <ContentSkeleton layout="document" count={1} />
            </div>
          ) : loadError ? (
            <div className="lp-reuse-state" role="alert">
              <Icon name="refresh" size={24} />
              <strong>加载可引用工作流失败</strong>
              <p>{loadError}</p>
              <button type="button" className="lp-btn" onClick={() => setReloadTick((value) => value + 1)}>
                重新加载
              </button>
            </div>
          ) : !targets.length ? (
            <div className="lp-reuse-state">
              <Icon name="folder" size={26} />
              <strong>暂无可引用的未完成工作流</strong>
              <p>请先创建或继续一个患教工作流，再回来引用这项资产。</p>
              <button type="button" className="lp-btn" onClick={onClose}>关闭</button>
            </div>
          ) : (
            <>
              <p className="lp-reuse-desc">将当前图片复制到目标工作流，并作为指定位置的参考图；原工作流资产不受影响。</p>
              {!canGenerate ? (
                <p className="lp-reuse-warning" role="note">当前角色只能聊天，引用参考图需要用户及以上权限。</p>
              ) : null}
              <label className="lp-reuse-field">
                <span>目标工作流</span>
                <select
                  aria-label="选择目标工作流"
                  value={targetId}
                  onChange={(event) => changeTarget(event.target.value)}
                  disabled={busy}
                >
                  {targets.map((target) => (
                    <option key={target.projectId} value={target.projectId}>
                      {target.title}（{target.slots.length} 个可复用位置）
                    </option>
                  ))}
                </select>
              </label>
              <label className="lp-reuse-field">
                <span>复用位置</span>
                <select
                  aria-label="选择复用位置"
                  value={slotKey}
                  onChange={(event) => {
                    setSlotKey(event.target.value);
                    setSubmitError("");
                  }}
                  disabled={busy}
                >
                  {(activeTarget?.slots || []).map((slot) => (
                    <option key={slot.key} value={slot.key}>
                      {slot.label}{slot.hint ? `（${slot.hint}）` : ""}
                    </option>
                  ))}
                </select>
              </label>
              {activeSlot?.hint ? <p className="lp-reuse-hint">当前状态：{activeSlot.hint}</p> : null}
              {submitError ? <p className="lp-reuse-error" role="alert">{submitError}</p> : null}
              <div className="lp-reuse-actions">
                <button type="button" className="lp-btn" onClick={onClose} disabled={busy}>取消</button>
                <button
                  type="button"
                  className="lp-btn primary"
                  onClick={() => { void submit(); }}
                  disabled={!canGenerate || busy || !activeTarget || !activeSlot}
                  aria-busy={busy}
                >
                  {busy ? "引用中…" : "确认引用"}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
