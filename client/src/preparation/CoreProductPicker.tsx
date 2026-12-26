import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PreparationProduct, PreparationProductCatalog } from "@shared/preparation";
import { Icon } from "@/icons";
import { preparationApi } from "./api";

interface CoreProductPickerProps {
  selectedId: string;
  selectedName: string;
  selectedDiseaseArea: string;
  disabled: boolean;
  busy: boolean;
  onSelect: (product: PreparationProduct) => void;
  onDiseaseAreas?: (areas: string[]) => void;
  allowGeneric?: boolean;
  genericSelected?: boolean;
  onSelectGeneric?: () => void;
  placeholder?: string;
  hideManualProductId?: boolean;
}

interface ManualForm {
  name: string;
  diseaseArea: string;
  productId: string;
  identifier: string;
}

const emptyManual = (): ManualForm => ({
  name: "",
  diseaseArea: "",
  productId: "",
  identifier: "",
});

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : "操作未完成，请稍后重试";

export function CoreProductPicker({
  selectedId,
  selectedName,
  selectedDiseaseArea,
  disabled,
  busy,
  onSelect,
  onDiseaseAreas,
  allowGeneric = false,
  genericSelected = false,
  onSelectGeneric,
  placeholder = "搜索并选择关联产品",
  hideManualProductId = false,
}: CoreProductPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [catalog, setCatalog] = useState<PreparationProductCatalog | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [manualOpen, setManualOpen] = useState(false);
  const [manual, setManual] = useState<ManualForm>(emptyManual);
  const [creating, setCreating] = useState(false);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    placement: "top" | "bottom";
  } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const onDiseaseAreasRef = useRef(onDiseaseAreas);
  onDiseaseAreasRef.current = onDiseaseAreas;
  const requestSeqRef = useRef(0);
  const openedRef = useRef(false);

  const load = async (keyword: string): Promise<void> => {
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setLoading(true);
    setError("");
    try {
      const result = await preparationApi.listProducts(keyword);
      if (seq !== requestSeqRef.current) return;
      setCatalog(result);
      const areas = [
        ...new Set(
          result.items
            .map((item: PreparationProduct) => item.diseaseArea.trim())
            .filter(Boolean),
        ),
      ];
      onDiseaseAreasRef.current?.(areas);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setError(messageOf(err));
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    void load("");
    return () => {
      requestSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!open) {
      openedRef.current = false;
      return undefined;
    }
    const delay = openedRef.current ? 220 : 0;
    openedRef.current = true;
    const timer = window.setTimeout(() => {
      void load(query);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  const measureMenu = useCallback((): void => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const gap = 8;
    const margin = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.max(240, Math.min(rect.width, vw - margin * 2));
    const left = Math.min(Math.max(margin, rect.left), Math.max(margin, vw - width - margin));
    const spaceBelow = vh - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;
    const placement: "top" | "bottom" =
      spaceBelow < 220 && spaceAbove > spaceBelow ? "top" : "bottom";
    const maxHeight = Math.max(180, Math.min(480, placement === "top" ? spaceAbove : spaceBelow));
    const top = placement === "top" ? Math.max(margin, rect.top - gap) : rect.bottom + gap;
    setMenuPos({ top, left, width, maxHeight, placement });
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const timer = window.setTimeout(() => searchRef.current?.focus(), 40);
    const handlePointer = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (!target) return;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointer);
    document.addEventListener("keydown", handleKey, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", handlePointer);
      document.removeEventListener("keydown", handleKey, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setMenuPos(null);
      return undefined;
    }
    measureMenu();
    const handleViewport = (): void => measureMenu();
    window.addEventListener("resize", handleViewport);
    window.addEventListener("scroll", handleViewport, true);
    return () => {
      window.removeEventListener("resize", handleViewport);
      window.removeEventListener("scroll", handleViewport, true);
    };
  }, [open, measureMenu]);

  const openManual = (): void => {
    setManual({
      ...emptyManual(),
      name: query.trim(),
      diseaseArea: selectedDiseaseArea,
    });
    setManualOpen(true);
    setError("");
  };

  const createManual = async (): Promise<void> => {
    if (creating) return;
    if (!manual.name.trim() || !manual.diseaseArea.trim()) {
      setError("请填写产品名称与疾病领域");
      return;
    }
    setCreating(true);
    setError("");
    try {
      const product = await preparationApi.createProduct({
        name: manual.name.trim(),
        diseaseArea: manual.diseaseArea.trim(),
        ...(manual.productId.trim() ? { productId: manual.productId.trim() } : {}),
        ...(manual.identifier.trim() ? { identifier: manual.identifier.trim() } : {}),
      });
      setOpen(false);
      setManualOpen(false);
      setManual(emptyManual());
      setQuery("");
      onSelect(product);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setCreating(false);
    }
  };

  const choose = (product: PreparationProduct): void => {
    setOpen(false);
    setManualOpen(false);
    setQuery("");
    onSelect(product);
  };

  const chooseGeneric = (): void => {
    setOpen(false);
    setManualOpen(false);
    setQuery("");
    onSelectGeneric?.();
  };

  const selected = Boolean(selectedName.trim()) || genericSelected;
  const shownName = genericSelected ? "通用疾病科普" : selectedName;
  const disabledAll = disabled || busy;
  const connected = Boolean(catalog?.connected);
  const items = catalog?.items || [];
  const trimmedQuery = query.trim();
  const sourceMessage = loading
    ? catalog
      ? "正在刷新产品清单…"
      : "正在读取产品清单…"
    : catalog?.message || "正在读取产品清单…";

  return (
    <div className="wb-product-picker" ref={rootRef} data-picker-open={open ? "true" : undefined}>
      <button
        type="button"
        id="wb-product-trigger"
        ref={triggerRef}
        className={`wb-product-trigger ${selected ? "has-value" : ""}`}
        onClick={() => {
          if (!open) measureMenu();
          setOpen((value) => !value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.stopPropagation();
            event.preventDefault();
            setOpen(false);
          }
        }}
        disabled={disabledAll}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls="wb-product-menu"
        aria-label={selected ? `关联产品：${shownName}，点击更换` : placeholder}
      >
        <Icon name="search" size={15} />
        <span className="wb-product-trigger-main">
          {busy
            ? "正在带出产品信息…"
            : selected
              ? shownName
              : placeholder}
        </span>
        {!genericSelected && selected && selectedId ? (
          <span className="wb-product-trigger-id">{selectedId}</span>
        ) : null}
        <Icon name="chevron" size={14} className="wb-product-chevron" />
      </button>
      {selected && (selectedDiseaseArea || genericSelected) ? (
        <p className="wb-product-selected-meta">
          {genericSelected
            ? `通用疾病科普 · 无需关联产品${selectedDiseaseArea ? ` · 疾病领域：${selectedDiseaseArea}` : ""}`
            : `疾病领域：${selectedDiseaseArea}${selectedId ? ` · 产品 ID：${selectedId}` : ""}`}
        </p>
      ) : null}

      {open && menuPos && typeof document !== "undefined"
        ? createPortal(
            <div
              className="wb-product-menu wb-product-menu-portal"
              id="wb-product-menu"
              role="dialog"
              aria-label="选择关联产品"
              ref={menuRef}
              data-picker-open="true"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  event.preventDefault();
                  setOpen(false);
                }
              }}
              style={{
                position: "fixed",
                top: menuPos.top,
                left: menuPos.left,
                right: "auto",
                width: menuPos.width,
                maxHeight: menuPos.maxHeight,
                zIndex: 90,
                transform: menuPos.placement === "top" ? "translateY(-100%)" : undefined,
              }}
            >
          <div className="wb-product-search-row">
            <Icon name="search" size={14} />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索产品名称、疾病领域或产品 ID"
              maxLength={100}
              disabled={creating}
              aria-label="搜索产品"
            />
            {loading ? <span className="wb-product-loading">搜索中…</span> : null}
          </div>
          <p className={`wb-product-source ${connected ? "is-connected" : ""}`} aria-live="polite">
            {sourceMessage}
          </p>
          <div className="wb-product-list" role="listbox" aria-label="产品清单">
            {allowGeneric && (!trimmedQuery || "通用疾病科普".includes(trimmedQuery)) ? (
              <button
                type="button"
                role="option"
                aria-selected={genericSelected}
                className={`wb-product-option wz-product-generic ${genericSelected ? "is-selected" : ""}`}
                onClick={chooseGeneric}
                disabled={creating}
              >
                <span className="wb-product-option-main">
                  <strong>通用疾病科普</strong>
                  <span>不关联具体产品，围绕疾病或健康议题开展通用科普</span>
                </span>
                <span className="wb-product-option-side">
                  <span className="wb-tag">通用科普</span>
                  {genericSelected ? <Icon name="checkMark" size={14} /> : null}
                </span>
              </button>
            ) : null}
            {items.map((product: PreparationProduct) => {
              const active = product.id === selectedId;
              return (
                <button
                  key={`${product.source}-${product.id}`}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`wb-product-option ${active ? "is-selected" : ""}`}
                  onClick={() => choose(product)}
                  disabled={creating}
                >
                  <span className="wb-product-option-main">
                    <strong>
                      {product.brandName ? `${product.brandName} · ${product.name}` : product.name}
                    </strong>
                    <span>
                      {[
                        product.diseaseArea || "疾病领域待补充",
                        product.identifier && product.identifier !== product.brandName
                          ? product.identifier
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <span className="wb-product-option-side">
                    <span className="wb-tag">{product.sourceLabel || "产品"}</span>
                    <span className="wb-product-option-id">{product.id}</span>
                    {active ? <Icon name="checkMark" size={14} /> : null}
                  </span>
                </button>
              );
            })}
            {!items.length && !loading ? (
              <p className="wb-product-empty">
                {trimmedQuery
                  ? `没有找到与「${trimmedQuery}」匹配的产品`
                  : "当前还没有可用产品"}
                ，可登记本地产品后选择。
              </p>
            ) : null}
          </div>
          {error ? (
            <p className="wb-field-error" role="alert">
              {error}
            </p>
          ) : null}
          {!manualOpen ? (
            <button
              type="button"
              className="wb-btn wb-btn-ghost wb-product-manual-toggle"
              onClick={openManual}
              disabled={creating}
            >
              <Icon name="plus" size={13} />
              {trimmedQuery ? `登记本地产品「${trimmedQuery}」` : "登记本地产品"}
            </button>
          ) : (
            <div className="wb-product-manual">
              <p>手动登记产品仅保存在本应用产品目录，不会写死产品名称；留空产品 ID 时系统会自动生成。</p>
              <div className="wb-form-grid">
                <label className="wb-field">
                  <span>产品名称 *</span>
                  <input
                    value={manual.name}
                    onChange={(event) =>
                      setManual((current) => ({ ...current, name: event.target.value }))
                    }
                    maxLength={120}
                    disabled={creating}
                  />
                </label>
                <label className="wb-field">
                  <span>疾病领域 *</span>
                  <input
                    value={manual.diseaseArea}
                    onChange={(event) =>
                      setManual((current) => ({ ...current, diseaseArea: event.target.value }))
                    }
                    maxLength={120}
                    disabled={creating}
                  />
                </label>
                {!hideManualProductId ? (
                  <label className="wb-field">
                    <span>产品 ID（可选）</span>
                    <input
                      value={manual.productId}
                      onChange={(event) =>
                        setManual((current) => ({ ...current, productId: event.target.value }))
                      }
                      placeholder="留空自动生成"
                      maxLength={80}
                      disabled={creating}
                    />
                  </label>
                ) : null}
                <label className="wb-field">
                  <span>产品标识（可选）</span>
                  <input
                    value={manual.identifier}
                    onChange={(event) =>
                      setManual((current) => ({ ...current, identifier: event.target.value }))
                    }
                    placeholder="规格、商品名或编码"
                    maxLength={120}
                    disabled={creating}
                  />
                </label>
              </div>
              <div className="wb-form-actions">
                <button
                  type="button"
                  className="wb-btn wb-btn-ghost"
                  onClick={() => setManualOpen(false)}
                  disabled={creating}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="wb-btn wb-btn-secondary"
                  onClick={() => {
                    void createManual();
                  }}
                  disabled={creating}
                  aria-busy={creating}
                >
                  {creating ? "保存中…" : "保存并选择"}
                </button>
              </div>
            </div>
          )}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
