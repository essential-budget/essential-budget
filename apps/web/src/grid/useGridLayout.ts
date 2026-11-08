import { useEffect, useRef, useState } from "react";
import type { GridApi } from "ag-grid-community";
import type {
  GridLayout,
  MeasuredGridColumn,
} from "@essential-budget/platform";

/** Persist measured layouts only after storage succeeds; restore the prior view on failure. */
export function useGridLayout<Row, Layout extends GridLayout>({
  layout,
  persist,
  capture,
  flex,
}: {
  layout: Layout;
  persist(layout: Layout): void;
  capture(layout: Layout, columns: readonly MeasuredGridColumn[]): Layout;
  flex: Readonly<Record<string, number>>;
}) {
  const layoutRef = useRef(layout);
  const gridRef = useRef<GridApi<Row> | null>(null);
  const applying = useRef(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<Layout | null>(null);
  function save(next: Layout) {
    try {
      persist(next);
      layoutRef.current = next;
      setFailed(null);
      return true;
    } catch {
      setFailed(next);
      return false;
    }
  }
  function apply(api: GridApi<Row>, next: Layout) {
    if (api.isDestroyed()) return;
    applying.current = true;
    api.applyColumnState({
      state: [
        { colId: "icon" },
        ...next.columns.map((column) => ({
          colId: column.colId,
          hide: column.hide,
          ...(column.width == null ? {} : { width: column.width }),
          flex: next.sizingMode === "flex" ? flex[column.colId]! : null,
        })),
      ],
      applyOrder: true,
    });
    applying.current = false;
  }
  function autoSize() {
    const api = gridRef.current;
    if (!api || api.isDestroyed()) return;
    applying.current = true;
    api.autoSizeColumns(
      layoutRef.current.columns.map((column) => column.colId),
    );
    const next = capture(
      { ...layoutRef.current, autoSizedOnce: true },
      api.getColumnState().map((column) => ({
        ...column,
        ...(column.width == null ? {} : { width: column.width + 24 }),
      })),
    );
    applying.current = false;
    if (save(next)) apply(api, next);
    else apply(api, layoutRef.current);
  }
  function change(next: Layout) {
    const saved = save(next);
    if (saved && gridRef.current) apply(gridRef.current, next);
    return saved;
  }
  function measured() {
    const api = gridRef.current;
    if (!api || api.isDestroyed() || applying.current) return;
    const next = capture(layoutRef.current, api.getColumnState());
    if (!save(next)) apply(api, layoutRef.current);
  }
  useEffect(() => {
    layoutRef.current = layout;
    const api = gridRef.current;
    if (!api || api.isDestroyed()) return;
    apply(api, layout);
    if (layout.sizingMode !== "autoSize" || layout.autoSizedOnce) return;
    let cancelled = false;
    void document.fonts.ready.then(() => {
      if (!cancelled && !api.isDestroyed()) autoSize();
    });
    return () => {
      cancelled = true;
    };
  }, [layout, ready]);
  useEffect(
    () => () => {
      gridRef.current = null;
    },
    [],
  );
  return {
    gridRef,
    ready,
    failed,
    change,
    autoSize,
    measured,
    initialize(api: GridApi<Row>) {
      gridRef.current = api;
      apply(api, layoutRef.current);
      setReady(true);
    },
    applyCurrent(api: GridApi<Row>) {
      apply(api, layoutRef.current);
    },
  };
}
