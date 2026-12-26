import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Image } from "@client/src/components/ui/image";
import { Icon } from "@/icons";
import { Modal } from "@/pages/Home/Modal";
import { api, errorText } from "@/pages/Home/panel-ui";
import type { Clip, Notify, Perform, Project } from "@/types/workshop";
import {
  CLIP_VERSION_KIND_LABELS,
  CLIP_VERSION_SOURCE_LABELS,
  clipVersionsOf,
  diffPromptText,
  formatClipVersionTime,
  promptDiffHasChanges,
  type ClipMediaVersion,
  type ClipVersionKind,
} from "@shared/clip-versions";

interface ClipVersionDialogProps {
  projectId: string;
  clipId: string;
  clip: Clip | null | undefined;
  initialKind: ClipVersionKind;
  fallbackCreatedAt?: string;
  perform: Perform;
  notify?: Notify;
  onClose: () => void;
  onUpdated?: (updated: Project) => void;
}

function VersionMedia({
  kind,
  version,
  poster,
  alt,
  className = "",
  videoRef,
  onPlay,
  onPause,
  onSeeked,
}: {
  kind: ClipVersionKind;
  version: ClipMediaVersion;
  poster?: string;
  alt: string;
  className?: string;
  videoRef?: RefObject<HTMLVideoElement | null>;
  onPlay?: () => void;
  onPause?: () => void;
  onSeeked?: () => void;
}): ReactNode {
  if (kind === "image") {
    return (
      <Image
        src={version.url}
        alt={alt}
        className={`clip-version-media ${className}`.trim()}
        style={{ backgroundImage: "none" }}
      />
    );
  }
  return (
    <video
      ref={videoRef}
      key={`${version.id}-${version.url}`}
      className={`clip-version-media is-video ${className}`.trim()}
      src={version.url}
      poster={version.poster || poster || undefined}
      controls
      playsInline
      preload="metadata"
      onPlay={onPlay}
      onPause={onPause}
      onSeeked={onSeeked}
    >
      当前浏览器不支持视频播放。
    </video>
  );
}

export function ClipVersionDialog({
  projectId,
  clipId,
  clip,
  initialKind,
  fallbackCreatedAt,
  perform,
  notify,
  onClose,
  onUpdated,
}: ClipVersionDialogProps): ReactNode {
  const [kind, setKind] = useState<ClipVersionKind>(initialKind);
  const [selectedId, setSelectedId] = useState("");
  const [compareMode, setCompareMode] = useState(false);
  const [compareAId, setCompareAId] = useState("");
  const [compareBId, setCompareBId] = useState("");
  const [syncEnabled, setSyncEnabled] = useState(true);
  const [activating, setActivating] = useState(false);
  const [error, setError] = useState("");
  const activateLock = useRef(false);
  const videoARef = useRef<HTMLVideoElement>(null);
  const videoBRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    setKind(initialKind);
  }, [clipId, initialKind]);

  const imageVersions = useMemo(
    () => clipVersionsOf(clip, "image", { createdAt: fallbackCreatedAt }),
    [clip, fallbackCreatedAt],
  );
  const videoVersions = useMemo(
    () => clipVersionsOf(clip, "video", { createdAt: fallbackCreatedAt }),
    [clip, fallbackCreatedAt],
  );
  const versions = kind === "image" ? imageVersions : videoVersions;
  const bothKinds = imageVersions.length > 0 && videoVersions.length > 0;
  const activeVersion = versions.find((item) => item.isActive) ?? null;
  const canCompare = versions.length >= 2;

  useEffect(() => {
    if (!versions.length) {
      setSelectedId("");
      return;
    }
    setSelectedId((prev) =>
      versions.some((item) => item.id === prev)
        ? prev
        : versions.find((item) => item.isActive)?.id ?? versions[versions.length - 1].id,
    );
  }, [versions, kind, clipId]);

  useEffect(() => {
    setCompareMode(false);
    setCompareAId("");
    setCompareBId("");
    setSyncEnabled(true);
    setError("");
  }, [kind, clipId]);

  const selectedVersion =
    versions.find((item) => item.id === selectedId) ??
    activeVersion ??
    versions[versions.length - 1] ??
    null;
  const compareA =
    versions.find((item) => item.id === compareAId) ?? selectedVersion;
  const compareB =
    versions.find((item) => item.id === compareBId) ??
    versions.find((item) => item.id !== compareA?.id) ??
    versions[0] ??
    null;

  const diffPair = useMemo((): [ClipMediaVersion, ClipMediaVersion] | null => {
    if (compareMode && compareA && compareB) return [compareA, compareB];
    if (!selectedVersion) return null;
    if (activeVersion && activeVersion.id !== selectedVersion.id) {
      return [selectedVersion, activeVersion];
    }
    const index = versions.findIndex((item) => item.id === selectedVersion.id);
    const previous = index > 0 ? versions[index - 1] : null;
    return previous ? [previous, selectedVersion] : null;
  }, [compareMode, compareA, compareB, selectedVersion, activeVersion, versions]);

  const diffParts = useMemo(
    () =>
      diffPair
        ? diffPromptText(diffPair[0].prompt || "", diffPair[1].prompt || "")
        : [],
    [diffPair],
  );
  const diffChanged = promptDiffHasChanges(diffParts);
  const selectedIsActive = Boolean(selectedVersion?.isActive);

  const toggleCompare = (): void => {
    if (compareMode) {
      setCompareMode(false);
      return;
    }
    if (!canCompare) return;
    const a = selectedVersion?.id ?? versions[versions.length - 1].id;
    const b = versions.find((item) => item.id !== a)?.id ?? a;
    setCompareAId(a);
    setCompareBId(b);
    setCompareMode(true);
  };

  const changeKind = (nextKind: ClipVersionKind): void => {
    if (nextKind === kind) return;
    setKind(nextKind);
  };

  const selectTimelineVersion = (versionId: string): void => {
    setSelectedId(versionId);
    if (compareMode) {
      setCompareAId(versionId);
      const other = versions.find((item) => item.id !== versionId);
      if (other && compareBId === versionId) setCompareBId(other.id);
    }
  };

  const changeCompareA = (versionId: string): void => {
    setCompareAId(versionId);
    setSelectedId(versionId);
  };

  const changeCompareB = (versionId: string): void => {
    setCompareBId(versionId);
  };

  const syncPlay = (
    source: HTMLVideoElement,
    target: HTMLVideoElement | null,
  ): void => {
    if (!syncEnabled || !target) return;
    if (Math.abs(target.currentTime - source.currentTime) > 0.25) {
      try {
        target.currentTime = source.currentTime;
      } catch {
        // 元数据尚未加载完成时由用户再次播放同步
      }
    }
    if (target.paused) {
      void target.play().catch(() => undefined);
    }
  };

  const syncPause = (target: HTMLVideoElement | null): void => {
    if (!syncEnabled || !target || target.paused) return;
    target.pause();
  };

  const syncSeek = (
    source: HTMLVideoElement,
    target: HTMLVideoElement | null,
  ): void => {
    if (!syncEnabled || !target) return;
    if (Math.abs(target.currentTime - source.currentTime) > 0.05) {
      try {
        target.currentTime = source.currentTime;
      } catch {
        // 忽略尚未就绪的 seek
      }
    }
  };

  const activateSelected = async (): Promise<void> => {
    if (!selectedVersion || selectedIsActive || activateLock.current) return;
    activateLock.current = true;
    setActivating(true);
    setError("");
    try {
      const updated = await perform(
        () =>
          api<Project>(
            `/api/projects/${projectId}/clips/${clipId}/versions/activate`,
            "POST",
            { kind, versionId: selectedVersion.id },
          ),
        true,
      );
      if (updated) onUpdated?.(updated);
      notify?.(
        `已将「${clip?.title || "分镜"}」${kind === "image" ? "参考图" : "视频"}切换为 v${selectedVersion.version}`,
        "success",
      );
    } catch (activateError) {
      setError(errorText(activateError));
    } finally {
      activateLock.current = false;
      setActivating(false);
    }
  };

  const poster = clip?.image || undefined;
  const mediaAlt = `${clip?.title || "分镜"} ${kind === "image" ? "参考图" : "视频"} v${selectedVersion?.version ?? ""}`;

  return (
    <Modal
      wide
      className="clip-version-dialog"
      title="版本历史与并排对比"
      subtitle={
        clip
          ? `${clip.title || "分镜"} · 共 ${imageVersions.length} 个参考图版本、${videoVersions.length} 个视频版本 · 历史版本全部保留`
          : "历史版本全部保留"
      }
      onClose={onClose}
      busy={activating}
    >
      <div className="clip-version-body">
        {bothKinds ? (
          <div className="clip-version-kind-tabs" role="tablist" aria-label="版本媒体类型">
            {(["image", "video"] as const).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={kind === item}
                className={`clip-version-kind-tab ${kind === item ? "is-active" : ""}`}
                onClick={() => changeKind(item)}
              >
                {CLIP_VERSION_KIND_LABELS[item]}
                <b>{item === "image" ? imageVersions.length : videoVersions.length}</b>
              </button>
            ))}
          </div>
        ) : (
          <div className="clip-version-kind-label">
            {CLIP_VERSION_KIND_LABELS[kind]} · {versions.length} 个版本
          </div>
        )}

        {!selectedVersion || !clip ? (
          <div className="clip-version-empty">当前分镜还没有可对比的历史版本。</div>
        ) : (
          <>
            <div className="clip-version-preview-head">
              <div className="clip-version-preview-title">
                <strong>{compareMode ? "双版本并排对比" : "版本预览"}</strong>
                {compareMode ? (
                  <span>分别选择两个版本并排查看；视频默认同步播放</span>
                ) : (
                  <span>
                    v{selectedVersion.version} ·{" "}
                    {CLIP_VERSION_SOURCE_LABELS[selectedVersion.source || ""] || "生成结果"} ·{" "}
                    {formatClipVersionTime(selectedVersion.createdAt)}
                    {selectedVersion.isActive ? " · 当前采用" : ""}
                  </span>
                )}
              </div>
              <div className="clip-version-preview-actions">
                {kind === "video" && compareMode ? (
                  <button
                    type="button"
                    className={`clip-version-sync-btn ${syncEnabled ? "is-active" : ""}`}
                    aria-pressed={syncEnabled}
                    onClick={() => setSyncEnabled((value) => !value)}
                  >
                    <Icon name={syncEnabled ? "checkMark" : "refresh"} size={13} />
                    同步播放{syncEnabled ? "已开启" : "已关闭"}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`clip-version-compare-toggle ${compareMode ? "is-active" : ""}`}
                  disabled={!canCompare && !compareMode}
                  title={!canCompare ? "至少需要 2 个历史版本才能并排对比" : undefined}
                  aria-pressed={compareMode}
                  onClick={toggleCompare}
                >
                  <Icon name="file" size={13} />
                  {compareMode ? "退出并排对比" : "双版本并排对比"}
                </button>
              </div>
            </div>

            {compareMode && compareA && compareB ? (
              <div className="clip-version-compare">
                <section className="clip-version-compare-panel" aria-label="版本 A">
                  <header>
                    <label>
                      版本 A
                      <select
                        value={compareA.id}
                        onChange={(event) => changeCompareA(event.target.value)}
                      >
                        {versions.map((item) => (
                          <option
                            key={item.id}
                            value={item.id}
                            disabled={item.id === compareB.id}
                          >
                            v{item.version} · {formatClipVersionTime(item.createdAt)}
                            {item.isActive ? "（当前采用）" : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                    <span className="clip-version-compare-tag">
                      {compareA.id === selectedVersion.id ? "将采用此版本" : `v${compareA.version}`}
                    </span>
                  </header>
                  <VersionMedia
                    kind={kind}
                    version={compareA}
                    poster={poster}
                    alt={`${mediaAlt} A`}
                    videoRef={videoARef}
                    onPlay={() => {
                      if (videoARef.current) syncPlay(videoARef.current, videoBRef.current);
                    }}
                    onPause={() => syncPause(videoBRef.current)}
                    onSeeked={() => {
                      if (videoARef.current) syncSeek(videoARef.current, videoBRef.current);
                    }}
                  />
                </section>
                <section className="clip-version-compare-panel" aria-label="版本 B">
                  <header>
                    <label>
                      版本 B
                      <select
                        value={compareB.id}
                        onChange={(event) => changeCompareB(event.target.value)}
                      >
                        {versions.map((item) => (
                          <option
                            key={item.id}
                            value={item.id}
                            disabled={item.id === compareA.id}
                          >
                            v{item.version} · {formatClipVersionTime(item.createdAt)}
                            {item.isActive ? "（当前采用）" : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                    {compareB.id === selectedVersion.id ? (
                      <span className="clip-version-compare-tag">将采用此版本</span>
                    ) : (
                      <button
                        type="button"
                        className="clip-version-pick-btn"
                        onClick={() => setSelectedId(compareB.id)}
                      >
                        选用此版本
                      </button>
                    )}
                  </header>
                  <VersionMedia
                    kind={kind}
                    version={compareB}
                    poster={poster}
                    alt={`${mediaAlt} B`}
                    videoRef={videoBRef}
                    onPlay={() => {
                      if (videoBRef.current) syncPlay(videoBRef.current, videoARef.current);
                    }}
                    onPause={() => syncPause(videoARef.current)}
                    onSeeked={() => {
                      if (videoBRef.current) syncSeek(videoBRef.current, videoARef.current);
                    }}
                  />
                </section>
              </div>
            ) : (
              <section className="clip-version-stage" aria-label="当前预览版本">
                <VersionMedia
                  kind={kind}
                  version={selectedVersion}
                  poster={poster}
                  alt={mediaAlt}
                />
              </section>
            )}

            <details className="clip-version-diff">
              <summary>
                <span>查看提示词差异（Diff）</span>
                {diffPair ? (
                  <em className={diffChanged ? "has-diff" : "no-diff"}>
                    v{diffPair[0].version} → v{diffPair[1].version} ·{" "}
                    {diffChanged ? "有修改" : "无差异"}
                  </em>
                ) : (
                  <em className="no-diff">仅一个版本</em>
                )}
              </summary>
              {diffPair ? (
                <div className="clip-version-diff-body">
                  <p className="clip-version-diff-meta">
                    {kind === "image" ? "参考图片提示词" : "视频分镜提示词"}对比：
                    v{diffPair[0].version} → v{diffPair[1].version}
                    <span>
                      <del>删除内容</del>
                      <ins>新增内容</ins>
                    </span>
                  </p>
                  <p className="clip-version-diff-text">
                    {diffParts.map((part, index) =>
                      part.type === "equal" ? (
                        <span key={index}>{part.text}</span>
                      ) : part.type === "removed" ? (
                        <del key={index}>{part.text}</del>
                      ) : (
                        <ins key={index}>{part.text}</ins>
                      ),
                    )}
                  </p>
                  {!diffChanged ? (
                    <p className="clip-version-diff-same">两个版本的提示词完全一致。</p>
                  ) : null}
                </div>
              ) : (
                <div className="clip-version-diff-body">
                  <p className="clip-version-diff-same">
                    当前只有一个版本，重新生成后会记录每个版本使用的提示词并在这里高亮差异。
                  </p>
                </div>
              )}
            </details>

            <section className="clip-version-timeline-wrap" aria-label="版本时间线">
              <div className="clip-version-timeline-head">
                <strong>版本时间线</strong>
                <span>
                  共 {versions.length} 个版本 ·{" "}
                  {compareMode ? "点击缩略图将版本设为左侧版本 A" : "点击缩略图切换预览版本"}
                </span>
              </div>
              <div className="clip-version-timeline">
                {versions.map((version) => {
                  const selected = version.id === selectedVersion.id;
                  return (
                    <button
                      key={version.id}
                      type="button"
                      className={`clip-version-thumb ${selected ? "is-selected" : ""} ${version.isActive ? "is-active" : ""}`}
                      aria-pressed={selected}
                      aria-label={`版本 v${version.version}，${formatClipVersionTime(version.createdAt)}${version.isActive ? "，当前采用" : ""}`}
                      onClick={() => selectTimelineVersion(version.id)}
                    >
                      <span className="clip-version-thumb-media">
                        {kind === "image" ? (
                          <Image
                            src={version.url}
                            alt={`v${version.version} 缩略图`}
                            style={{ backgroundImage: "none" }}
                          />
                        ) : (
                          <video
                            src={version.url}
                            poster={version.poster || poster || undefined}
                            muted
                            playsInline
                            preload="metadata"
                          />
                        )}
                        {version.isActive ? (
                          <span className="clip-version-active-badge">
                            <Icon name="checkMark" size={10} />
                            当前采用
                          </span>
                        ) : null}
                        {compareMode && version.id === compareAId ? (
                          <span className="clip-version-ab-badge">A</span>
                        ) : null}
                        {compareMode && version.id === compareBId ? (
                          <span className="clip-version-ab-badge">B</span>
                        ) : null}
                      </span>
                      <span className="clip-version-thumb-meta">
                        <strong>v{version.version}</strong>
                        <time>{formatClipVersionTime(version.createdAt)}</time>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          </>
        )}
      </div>

      <footer className="clip-version-footer">
        <div className="clip-version-footer-copy">
          {error ? (
            <p className="clip-version-error" role="alert">
              {error}
            </p>
          ) : selectedIsActive ? (
            <p className="clip-version-active-hint">
              <Icon name="checkMark" size={14} />
              当前已是采用版本；切换会保留全部历史并同步后续合成输入。
            </p>
          ) : (
            <p className="clip-version-hint">
              将采用 v{selectedVersion?.version ?? "—"} 作为当前分镜的
              {kind === "image" ? "参考图" : "视频片段"}，全部历史版本保留不删除。
              {kind === "image" && clip?.video
                ? " 切换参考图后旧视频仍保留在视频历史中，需重新激活或生成视频后再出片。"
                : " 切换后旧成片与审核结论失效，需重新出片。"}
            </p>
          )}
        </div>
        <div className="clip-version-footer-actions">
          <button
            type="button"
            className="btn clip-version-close-btn"
            onClick={onClose}
            disabled={activating}
          >
            关闭
          </button>
          <button
            type="button"
            className="btn primary clip-version-activate-btn"
            disabled={!selectedVersion || selectedIsActive || activating}
            aria-busy={activating}
            onClick={() => {
              void activateSelected();
            }}
          >
            {activating ? "切换中…" : "设为当前采用版本"}
          </button>
        </div>
      </footer>
    </Modal>
  );
}

export default ClipVersionDialog;
