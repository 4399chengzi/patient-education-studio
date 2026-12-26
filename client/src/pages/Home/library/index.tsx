import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/icons";
import { ContentSkeleton } from "@/motion";
import { UserService } from "@lark-apaas/client-toolkit/tools/services";
import type { LibraryCatalog, LibraryItem } from "@/types/workshop";
import { Modal } from "../Modal";
import { api, errorText } from "../panel-ui";
import { AssetCover } from "./AssetCover";
import { EducationMaterialLibrary } from "./EducationMaterialLibrary";
import { AssetPreviewModal } from "./AssetPreviewModal";
import { LibraryEmptyState } from "./LibraryEmptyState";
import {
  ASSET_TYPE_ICONS,
  ASSET_TYPE_LABELS,
  authorKeyOf,
  formatDuration,
  itemSubtype,
  type LibrarySort,
  type LibraryTabValue,
} from "./helpers";

interface LibrarySideProps {
  view: string;
  setView: (view: string) => void;
  query: string;
  onQueryChange: (value: string, composing: boolean) => void;
  onQuerySubmit: (value: string) => void;
  onQueryClear: () => void;
}

const SIDE_VIEWS: Array<{ value: string; icon: string; label: string }> = [
  { value: "all", icon: "grid", label: "全部" },
  { value: "image", icon: "image", label: "图片" },
  { value: "video", icon: "film", label: "视频" },
  { value: "reference", icon: "file", label: "参考资料" },
];

const EDUCATION_SIDE_VIEWS: Array<{ value: string; label: string }> = [
  { value: "education", label: "全部患教资料" },
  { value: "education:internal", label: "企业内部资料" },
  { value: "education:public", label: "公开参考资料" },
  { value: "education:mine", label: "我的上传" },
  { value: "education:approved", label: "已审核可用" },
  { value: "education:pending", label: "待核验资料" },
];

export function LibrarySide({ view, setView, query, onQueryChange, onQuerySubmit, onQueryClear }: LibrarySideProps) {
  const composing = useRef(false);
  return (
    <div className="library-side">
      <div className="library-side-search">
        <Icon name="search" size={16} />
        <input
          placeholder="搜索资源"
          aria-label="搜索资源"
          value={query}
          onChange={(event) => onQueryChange(event.target.value, composing.current)}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(event) => {
            composing.current = false;
            onQueryChange(event.currentTarget.value, false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onQuerySubmit(event.currentTarget.value);
            } else if (event.key === "Escape") {
              event.preventDefault();
              onQueryClear();
            }
          }}
        />
        {query ? (
          <button
            type="button"
            className="library-side-clear"
            aria-label="清空搜索"
            onClick={onQueryClear}
          >
            <Icon name="close" size={14} />
          </button>
        ) : null}
      </div>
      <h3>影音内容</h3>
      {SIDE_VIEWS.map((item) => (
        <button
          key={item.value}
          type="button"
          className={view === item.value ? "active" : ""}
          onClick={() => setView(item.value)}
        >
          <Icon name={item.icon} size={18} />{item.label}
        </button>
      ))}
      <h3>患教资料</h3>
      {EDUCATION_SIDE_VIEWS.map((item) => (
        <button
          key={item.value}
          type="button"
          className={`${view === item.value ? "active" : ""}${item.value === "education" ? "" : " library-side-sub"}`}
          onClick={() => setView(item.value)}
        >
          <Icon name="file" size={18} />{item.label}
        </button>
      ))}
      <h3 className="smart-label">智能整理</h3>
      <button className={view === "smart" ? "active" : ""} onClick={() => setView("smart")}>
        <Icon name="spark" size={18} />智能归类
      </button>
    </div>
  );
}

const LIBRARY_TABS: Array<{ value: LibraryTabValue; icon: string; label: string }> = [
  { value: "all", icon: "grid", label: "全部" },
  { value: "image", icon: "image", label: "图片" },
  { value: "video", icon: "film", label: "视频" },
  { value: "reference", icon: "file", label: "参考资料" },
];

interface ResourceLibraryProps {
  view: string;
  onViewChange: (view: string) => void;
  currentUserId?: string;
  query?: string;
  searchQuery?: string;
  onQueryChange?: (value: string, composing: boolean) => void;
  onQuerySubmit?: (value: string) => void;
  onClearQuery?: () => void;
  canGenerate?: boolean;
  onOpenWorkflow?: (id: string) => void;
}

const LIBRARY_PAGE_SIZE = 24;

const emptyCatalog = (): LibraryCatalog => ({
  items: [],
  collections: [],
  counts: { all: 0, images: 0, videos: 0, references: 0, conversations: 0, finishedFilms: 0 },
});

const userDirectory = new UserService({
  getAppId: () =>
    window.__platform__?.appId || window.MIAODA_APP_ID || window.appId || null,
});

const employeeNumberCache = new Map<string, string>();
const EMPLOYEE_LOOKUP_CONCURRENCY = 4;

/** 资源库追溯来源用的工号：平台按姓名查 full 字段，未公开或没有权限时留空。 */
function useEmployeeNumbers(items: LibraryItem[]): Record<string, string> {
  const [numbers, setNumbers] = useState<Record<string, string>>({});
  const owners = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      if (item.ownerId && item.ownerName && !map.has(item.ownerId)) {
        map.set(item.ownerId, item.ownerName);
      }
    }
    return map;
  }, [items]);
  const ownersRef = useRef(owners);
  ownersRef.current = owners;
  const signature = useMemo(
    () => [...owners.entries()].map(([id, name]) => `${id}:${name}`).sort().join("|"),
    [owners],
  );
  useEffect(() => {
    const currentOwners = ownersRef.current;
    if (!currentOwners.size) {
      setNumbers({});
      return undefined;
    }
    let active = true;
    const found: Record<string, string> = {};
    const missing: Array<[string, string]> = [];
    for (const [id, name] of currentOwners) {
      const cached = employeeNumberCache.get(id);
      if (cached) found[id] = cached;
      else missing.push([id, name]);
    }
    setNumbers({ ...found });
    if (!missing.length) return undefined;
    const load = async () => {
      try {
        const response = await userDirectory.listUsersByIds(missing.map(([id]) => id));
        const users = response?.data?.userInfoMap ?? {};
        for (const [id, user] of Object.entries(users)) {
          if (user?.employeeNo) {
            const value = String(user.employeeNo);
            found[id] = value;
            employeeNumberCache.set(id, value);
          }
        }
      } catch {
        // 批量接口不带工号时，继续按姓名补查
      }
      if (active && Object.keys(found).length) setNumbers({ ...found });
      const unresolved = missing.filter(([id]) => !found[id]);
      let cursor = 0;
      const workers = Array.from(
        { length: Math.min(EMPLOYEE_LOOKUP_CONCURRENCY, unresolved.length) },
        async () => {
          while (cursor < unresolved.length) {
            const [id, name] = unresolved[cursor];
            cursor += 1;
            try {
              const response = await userDirectory.searchUsers({
                query: name,
                needFullFields: true,
                pageSize: 20,
              });
              const hit = (response?.data?.userList || []).find(
                (user) =>
                  String(user.miaodaUserID ?? "") === id || String(user.userID ?? "") === id,
              );
              if (hit?.employeeNo) {
                const value = String(hit.employeeNo);
                found[id] = value;
                employeeNumberCache.set(id, value);
              }
            } catch {
              // 工号未公开或未授权时保持空值，界面显示未公开
            }
          }
        },
      );
      await Promise.all(workers);
      if (active) setNumbers({ ...found });
    };
    void load();
    return () => { active = false; };
  }, [signature]);
  return numbers;
}

interface LibraryCardProps {
  item: LibraryItem;
  mine: boolean;
  employeeNo?: string;
  onPreview: () => void;
  onDelete: () => void;
}

function LibraryCard({ item, mine, employeeNo, onPreview, onDelete }: LibraryCardProps) {
  const duration = formatDuration(item.duration);
  const subtype = itemSubtype(item);
  return (
    <article className="library-card" data-asset-type={item.type}>
      <button
        type="button"
        className="library-card-main"
        onClick={onPreview}
        aria-label={`预览资产 ${item.title}`}
      >
        <div className="library-cover">
          <AssetCover item={item} />
          <span className={`library-subtype-badge is-${item.type}`}>{subtype}</span>
          {item.type === "video" ? (
            <span className="library-play-hint" aria-hidden="true"><Icon name="play" size={16} /></span>
          ) : null}
          {duration !== "—" && item.type !== "image" ? (
            <span className="library-duration-badge">{duration}</span>
          ) : null}
        </div>
        <div className="library-card-info">
          <strong className="library-card-title truncate-text" title={item.title}>{item.title}</strong>
          <span className="library-card-project" title={item.projectTitle || "未归属项目"}>
            <Icon name="folder" size={13} />
            <span className="truncate-text">{item.projectTitle || "未归属项目"}</span>
          </span>
          <span className="library-card-author">
            <span className="library-author-dot" aria-hidden="true">{(item.ownerName || "未").slice(0, 1)}</span>
            <span className="truncate-text">{item.ownerName || "未分配归属"}</span>
            {employeeNo ? <em>工号 {employeeNo}</em> : null}
          </span>
        </div>
      </button>
      {mine && item.deletable !== false ? (
        <button
          className="library-delete"
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
          aria-label={`删除${item.title}`}
          title="删除资源"
        >
          <Icon name="trash" size={15} />
        </button>
      ) : null}
    </article>
  );
}

function MediaLibrary({
  view,
  onViewChange,
  currentUserId,
  query = "",
  searchQuery = "",
  onQueryChange,
  onQuerySubmit,
  onClearQuery,
  canGenerate = false,
  onOpenWorkflow,
}: ResourceLibraryProps) {
  const [catalog, setCatalog] = useState<LibraryCatalog>(emptyCatalog);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [moreError, setMoreError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const [projectFilter, setProjectFilter] = useState("all");
  const [authorFilter, setAuthorFilter] = useState("all");
  const [sort, setSort] = useState<LibrarySort>("newest");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<LibraryItem | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const requestSeq = useRef(0);
  const loadMoreLock = useRef(false);
  const deleteLock = useRef(false);
  const composingRef = useRef(false);
  const keyword = (searchQuery || "").trim();
  const employeeNumbers = useEmployeeNumbers(catalog.items);

  const queryUrl = (cursor: string | null): string => {
    const params = new URLSearchParams();
    if (keyword) params.set("q", keyword);
    params.set("limit", String(LIBRARY_PAGE_SIZE));
    params.set("type", view === "smart" ? "all" : view);
    params.set("view", view === "smart" ? "smart" : "all");
    params.set("sort", sort);
    if (projectFilter !== "all") params.set("projectId", projectFilter);
    if (authorFilter !== "all") params.set("authorId", authorFilter);
    if (cursor) params.set("cursor", cursor);
    return `/api/library?${params.toString()}`;
  };

  useEffect(() => {
    const seq = ++requestSeq.current;
    let active = true;
    loadMoreLock.current = false;
    setLoading(true);
    setLoadingMore(false);
    setMoreError("");
    setLoadError("");
    setHasMore(false);
    setNextCursor(null);
    setTotal(0);
    api<LibraryCatalog>(queryUrl(null))
      .then((value) => {
        if (!active || seq !== requestSeq.current) return;
        setCatalog(value);
        setHasMore(Boolean(value.pageInfo?.hasMore));
        setNextCursor(value.pageInfo?.nextCursor ?? null);
        setTotal(value.pageInfo?.total ?? value.counts?.all ?? value.items.length);
        setLoadError("");
      })
      .catch((error: unknown) => {
        if (!active || seq !== requestSeq.current) return;
        setCatalog(emptyCatalog());
        setLoadError(errorText(error));
      })
      .finally(() => {
        if (active && seq === requestSeq.current) setLoading(false);
      });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyword, view, projectFilter, authorFilter, sort, reloadTick]);

  const mergeCatalog = (current: LibraryCatalog, incoming: LibraryCatalog): LibraryCatalog => {
    const itemMap = new Map(current.items.map((item) => [item.id, item]));
    for (const item of incoming.items) {
      if (!itemMap.has(item.id)) itemMap.set(item.id, item);
    }
    const collectionMap = new Map(
      current.collections.map((collection) => [collection.id, collection]),
    );
    for (const collection of incoming.collections) {
      const existing = collectionMap.get(collection.id);
      if (!existing) {
        collectionMap.set(collection.id, collection);
        continue;
      }
      const seen = new Set(existing.items.map((item) => item.id));
      const mergedItems = [...existing.items];
      for (const item of collection.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          mergedItems.push(item);
        }
      }
      collectionMap.set(collection.id, {
        ...existing,
        ...collection,
        items: mergedItems,
      });
    }
    const collections = [...collectionMap.values()].sort((left, right) => {
      if (left.kind === "finished" && right.kind !== "finished") return -1;
      if (left.kind !== "finished" && right.kind === "finished") return 1;
      return new Date(String(right.createdAt || "")).getTime() -
        new Date(String(left.createdAt || "")).getTime();
    });
    return {
      ...incoming,
      items: [...itemMap.values()],
      collections,
    };
  };

  const loadMore = useCallback(async (): Promise<void> => {
    if (loading || loadMoreLock.current || !hasMore || !nextCursor) return;
    const seq = requestSeq.current;
    loadMoreLock.current = true;
    setLoadingMore(true);
    setMoreError("");
    try {
      const value = await api<LibraryCatalog>(queryUrl(nextCursor));
      if (seq !== requestSeq.current) return;
      setCatalog((current) => mergeCatalog(current, value));
      setHasMore(Boolean(value.pageInfo?.hasMore));
      setNextCursor(value.pageInfo?.nextCursor ?? null);
      if (typeof value.pageInfo?.total === "number") setTotal(value.pageInfo.total);
    } catch (error) {
      if (seq === requestSeq.current) setMoreError(errorText(error));
    } finally {
      if (seq === requestSeq.current) {
        loadMoreLock.current = false;
        setLoadingMore(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, hasMore, nextCursor, keyword, view, projectFilter, authorFilter, sort]);

  const projectOptions = useMemo(() => {
    if (catalog.facets?.projects?.length) return catalog.facets.projects;
    const map = new Map<string, string>();
    for (const item of catalog.items) {
      if (item.projectId && !map.has(item.projectId)) map.set(item.projectId, item.projectTitle || "未命名项目");
    }
    return [...map.entries()].map(([id, title]) => ({ id, title }));
  }, [catalog.facets, catalog.items]);

  const authorOptions = useMemo(() => {
    if (catalog.facets?.authors?.length) return catalog.facets.authors;
    const map = new Map<string, string>();
    for (const item of catalog.items) {
      const key = authorKeyOf(item);
      if (!map.has(key)) map.set(key, item.ownerName || "未分配归属");
    }
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [catalog.facets, catalog.items]);

  const counts = useMemo(
    () => ({
      all: catalog.counts.all ?? 0,
      image: catalog.counts.images ?? 0,
      video: catalog.counts.videos ?? 0,
      reference: catalog.counts.references ?? 0,
    }),
    [catalog.counts],
  );

  const visibleCollections = useMemo(
    () => (view === "smart" ? catalog.collections : []),
    [catalog.collections, view],
  );

  const visibleItems = useMemo(() => {
    if (view === "smart") {
      const seen = new Set<string>();
      const list: LibraryItem[] = [];
      for (const collection of visibleCollections) {
        for (const item of collection.items) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          list.push(item);
        }
      }
      return list;
    }
    return catalog.items;
  }, [view, catalog.items, visibleCollections]);

  const renderedItems = visibleItems;
  const renderedCollections = visibleCollections;
  const hasMoreItems = hasMore;
  useEffect(() => {
    const node = loadMoreRef.current;
    if (!node || loading || loadingMore || !hasMoreItems || typeof IntersectionObserver === "undefined") {
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: "240px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [loading, loadingMore, hasMoreItems, loadMore]);

  const previewIndex = previewId ? visibleItems.findIndex((item) => item.id === previewId) : -1;
  const previewItem = previewIndex >= 0 ? visibleItems[previewIndex] : null;

  useEffect(() => {
    if (previewId && previewIndex < 0 && !loading) setPreviewId(null);
  }, [previewId, previewIndex, loading]);

  const filterActive = Boolean(
    keyword || query.trim() || projectFilter !== "all" || authorFilter !== "all",
  );

  const resetFilters = (): void => {
    onViewChange("all");
    onClearQuery?.();
    setProjectFilter("all");
    setAuthorFilter("all");
    setSort("newest");
  };

  const remove = async (): Promise<void> => {
    if (!deleting || deleteLock.current) return;
    deleteLock.current = true;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await api("/api/library", "DELETE", { url: deleting.stableUrl || deleting.url });
      const removedUrl = deleting.url;
      const removedId = deleting.id;
      const removedType = deleting.type;
      const removedFilm = deleting.source === "合成成片";
      setCatalog((current) => {
        const items = current.items.filter((item) => item.url !== removedUrl);
        const collections = current.collections
          .map((collection) => {
            const nextItems = collection.items.filter((item) => item.url !== removedUrl);
            return {
              ...collection,
              items: nextItems,
              total: collection.total === undefined
                ? undefined
                : Math.max(0, collection.total - (nextItems.length === collection.items.length ? 0 : 1)),
            };
          })
          .filter((collection) => collection.items.length > 0);
        return {
          ...current,
          items,
          collections,
          counts: {
            ...current.counts,
            all: Math.max(0, (current.counts.all ?? 0) - 1),
            images: Math.max(0, current.counts.images - (removedType === "image" ? 1 : 0)),
            videos: Math.max(0, current.counts.videos - (removedType === "video" ? 1 : 0)),
            references: Math.max(0, (current.counts.references ?? 0) - (removedType === "reference" ? 1 : 0)),
            finishedFilms: Math.max(0, (current.counts.finishedFilms ?? 0) - (removedFilm ? 1 : 0)),
          },
        };
      });
      setTotal((current) => Math.max(0, current - 1));
      if (previewId === removedId) setPreviewId(null);
      setDeleting(null);
    } catch (error) {
      setDeleteError(errorText(error));
    } finally {
      deleteLock.current = false;
      setDeleteBusy(false);
    }
  };

  const card = (item: LibraryItem, prefix = "") => {
    const mine = Boolean(currentUserId) && item.ownerId === currentUserId;
    return (
      <LibraryCard
        key={`${prefix}${item.id}`}
        item={item}
        mine={mine}
        employeeNo={item.ownerId ? employeeNumbers[item.ownerId] : undefined}
        onPreview={() => setPreviewId(item.id)}
        onDelete={() => {
          setDeleteError("");
          setDeleting(item);
        }}
      />
    );
  };

  const typeLabel = view !== "all" && view !== "smart" && view in ASSET_TYPE_LABELS
    ? ASSET_TYPE_LABELS[view as keyof typeof ASSET_TYPE_LABELS]
    : "资源";

  return (
    <section className="library-page" aria-label="患教资源库">
      <header className="library-head">
        <div>
          <h1>资源库</h1>
          <p>共 {counts.all} 项患教媒体资产，支持检索、高清预览、复制提示词与引用到工作流。</p>
        </div>
        <button
          type="button"
          className="library-refresh"
          onClick={() => setReloadTick((value) => value + 1)}
          disabled={loading}
          aria-busy={loading}
        >
          <Icon name="refresh" size={15} />
          {loading ? "刷新中…" : "刷新"}
        </button>
      </header>

      <div className="library-toolbar">
        <nav className="library-tabs" role="tablist" aria-label="资产类型">
          {LIBRARY_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={view === tab.value}
              className={view === tab.value ? "active" : ""}
              onClick={() => onViewChange(tab.value)}
            >
              <Icon name={tab.icon} size={15} />
              <span>{tab.label}</span>
              <b>{counts[tab.value]}</b>
            </button>
          ))}
        </nav>

        <div className="library-controls">
          <div className="library-search-box">
            <Icon name="search" size={16} />
            <input
              type="search"
              placeholder="搜索资产标题、提示词或所属项目"
              aria-label="搜索资产"
              value={query}
              onChange={(event) => onQueryChange?.(event.target.value, composingRef.current)}
              onCompositionStart={() => { composingRef.current = true; }}
              onCompositionEnd={(event) => {
                composingRef.current = false;
                onQueryChange?.(event.currentTarget.value, false);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  onQuerySubmit?.(event.currentTarget.value);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  onClearQuery?.();
                }
              }}
            />
            {query ? (
              <button
                type="button"
                className="library-search-clear"
                onClick={() => onClearQuery?.()}
                aria-label="清空搜索"
              >
                <Icon name="close" size={14} />
              </button>
            ) : null}
          </div>

          <label className="library-select">
            <span>所属项目</span>
            <select
              aria-label="按所属项目筛选"
              value={projectFilter}
              onChange={(event) => setProjectFilter(event.target.value)}
            >
              <option value="all">全部项目</option>
              {projectOptions.map((project) => (
                <option key={project.id} value={project.id}>{project.title}</option>
              ))}
            </select>
          </label>

          <label className="library-select">
            <span>作者</span>
            <select
              aria-label="按作者筛选"
              value={authorFilter}
              onChange={(event) => setAuthorFilter(event.target.value)}
            >
              <option value="all">全部作者</option>
              {authorOptions.map((author) => (
                <option key={author.id} value={author.id}>{author.name}</option>
              ))}
            </select>
          </label>

          <div className="library-sort" role="group" aria-label="排序方式">
            <button
              type="button"
              className={sort === "newest" ? "active" : ""}
              aria-pressed={sort === "newest"}
              onClick={() => setSort("newest")}
            >
              最新创建
            </button>
            <button
              type="button"
              className={sort === "oldest" ? "active" : ""}
              aria-pressed={sort === "oldest"}
              onClick={() => setSort("oldest")}
            >
              最早创建
            </button>
          </div>
        </div>
      </div>

      {loading ? (
        <ContentSkeleton layout="media" count={6} />
      ) : loadError ? (
        <LibraryEmptyState
          icon="refresh"
          title="资源列表加载失败"
          hint={loadError || "请检查网络后重试。"}
          actionLabel="重新加载"
          onAction={() => setReloadTick((value) => value + 1)}
        />
      ) : view === "smart" ? (
        visibleCollections.length ? (
          <div className="library-collections">
            {renderedCollections.map((collection) => (
              <section key={collection.id} className={collection.kind === "finished" ? "finished-films" : ""}>
                <header>
                  <h2>{collection.title}</h2>
                  <span>
                    {collection.total} {collection.kind === "finished" ? "部成片" : "项资源"}
                    {collection.ownerName ? ` · 归属 ${collection.ownerName}` : ""}
                  </span>
                </header>
                <div className="library-grid">
                  {collection.items.map((item) => card(item, `${collection.id}:`))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <LibraryEmptyState
            icon={filterActive ? "search" : "folder"}
            title={filterActive ? "没有找到匹配的资产" : "还没有可归类的工作流"}
            hint={
              filterActive
                ? "试试更换关键词，或重置项目、作者筛选条件。"
                : "完成一次患教工作流后，相关资产会自动按项目归类到这里。"
            }
            actionLabel={filterActive ? "重置筛选条件" : undefined}
            onAction={filterActive ? resetFilters : undefined}
          />
        )
      ) : visibleItems.length ? (
        <div className="library-grid">{renderedItems.map((item) => card(item))}</div>
      ) : (
        <LibraryEmptyState
          icon={filterActive ? "search" : view === "all" ? "folder" : ASSET_TYPE_ICONS[view as keyof typeof ASSET_TYPE_ICONS] || "folder"}
          title={
            filterActive
              ? "没有找到匹配的资产"
              : view === "all"
                ? "还没有资源"
                : `还没有${typeLabel}资产`
          }
          hint={
            filterActive
              ? "试试更换关键词，或重置项目、作者筛选条件。"
              : view === "all"
                ? "完成一次患教工作流或主聊天创作后，图片、视频与参考资料会自动归档到这里。"
                : "切换到「全部」查看其他资产，或完成一次创作后再来看看。"
          }
          actionLabel={filterActive || view !== "all" ? "重置筛选条件" : undefined}
          onAction={filterActive || view !== "all" ? resetFilters : undefined}
        />
      )}

      {!loading && !loadError && (hasMoreItems || loadingMore || moreError) ? (
        <div className="library-load-more" ref={loadMoreRef}>
          <span>
            {moreError
              ? `加载更多失败：${moreError}`
              : `已显示 ${visibleItems.length} / ${total} 项`}
          </span>
          <button
            type="button"
            onClick={() => { void loadMore(); }}
            disabled={loadingMore}
            aria-busy={loadingMore}
          >
            {loadingMore ? "加载中…" : moreError ? "重试加载更多" : "加载更多"}
          </button>
        </div>
      ) : null}

      {previewItem ? (
        <AssetPreviewModal
          items={visibleItems}
          index={previewIndex}
          canGenerate={canGenerate}
          employeeNo={previewItem.ownerId ? employeeNumbers[previewItem.ownerId] : undefined}
          onIndexChange={(nextIndex) => setPreviewId(visibleItems[nextIndex]?.id || null)}
          onClose={() => setPreviewId(null)}
          onOpenWorkflow={onOpenWorkflow}
        />
      ) : null}

      {deleting ? (
        <Modal
          variant="confirm"
          title="删除这个资源？"
          onClose={() => {
            if (deleteBusy) return;
            setDeleting(null);
            setDeleteError("");
          }}
          busy={deleteBusy}
          className="library-delete-dialog"
        >
          <p className="confirm-body">资源会从所有引用它的聊天与工作流中移除，且无法恢复。</p>
          {deleteError ? <p className="form-error" role="alert">{deleteError}</p> : null}
          <div className="confirm-actions">
            <button
              type="button"
              className="confirm-btn"
              onClick={() => {
                setDeleting(null);
                setDeleteError("");
              }}
              disabled={deleteBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="confirm-btn danger"
              onClick={() => { void remove(); }}
              disabled={deleteBusy}
              aria-busy={deleteBusy}
            >
              {deleteBusy ? "删除中…" : "删除"}
            </button>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}

export function ResourceLibrary(props: ResourceLibraryProps) {
  const { view, onViewChange, currentUserId, onOpenWorkflow } = props;
  if (view === "education" || view.startsWith("education:")) {
    return (
      <EducationMaterialLibrary
        view={view}
        onViewChange={onViewChange}
        currentUserId={currentUserId}
        onOpenWorkflow={onOpenWorkflow}
      />
    );
  }
  return <MediaLibrary {...props} />;
}
