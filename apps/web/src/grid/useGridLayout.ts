import { useEffect, useRef, useState } from "react";
import type { GridApi, ColumnState } from "ag-grid-community";
import type { MeasuredGridColumn } from "@essential-budget/platform";

/** Persist measured layouts only after storage succeeds; restore the prior view on failure. */
export function useGridLayout<
  Row,
  Layout extends { sizingMode: "flex" | "autoSize"; autoSizedOnce: boolean },
>({
  layout,
  persist,
  capture,
  flex,
  columns,
}: {
  layout: Layout;
  persist(layout: Layout): void;
  capture(
    layout: Layout,
    columns: readonly MeasuredGridColumn[],
    intent?: "measure" | "order",
  ): Layout;
  columns(
    layout: Layout,
  ): readonly (MeasuredGridColumn &
    Pick<ColumnState, "pinned" | "sort" | "sortIndex">)[];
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
    try {
      api.applyColumnState({
        state: [
          { colId: "icon" },
          ...columns(next).map(({ width, ...column }) => ({
            ...column,
            ...(width == null ? {} : { width }),
            flex:
              next.sizingMode === "flex" && !column.pinned
                ? flex[column.colId]!
                : null,
          })),
        ],
        applyOrder: true,
      });
    } finally {
      applying.current = false;
    }
  }
  function autoSize() {
    const api = gridRef.current;
    if (!api || api.isDestroyed()) return;
    applying.current = true;
    try {
      api.autoSizeColumns(
        columns(layoutRef.current).map((column) => column.colId),
      );
      const next = capture(
        { ...layoutRef.current, autoSizedOnce: true },
        api.getColumnState().map((column) => ({
          ...column,
          ...(column.width == null ? {} : { width: column.width + 24 }),
        })),
      );
      if (save(next)) apply(api, next);
      else apply(api, layoutRef.current);
    } catch {
      setFailed(layoutRef.current);
      apply(api, layoutRef.current);
    } finally {
      applying.current = false;
    }
  }
  function change(next: Layout) {
    const saved = save(next);
    if (saved && gridRef.current) apply(gridRef.current, next);
    return saved;
  }
  function measured(intent: "measure" | "order" = "measure") {
    const api = gridRef.current;
    if (!api || api.isDestroyed() || applying.current) return;
    try {
      const next = capture(layoutRef.current, api.getColumnState(), intent);
      if (!save(next)) apply(api, layoutRef.current);
    } catch {
      setFailed(layoutRef.current);
      apply(api, layoutRef.current);
    }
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
