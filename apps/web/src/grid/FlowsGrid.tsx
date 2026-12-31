import "./registerGridModules.js";
import { AgGridReact } from "ag-grid-react";
import type { ColDef, ICellRendererParams } from "ag-grid-community";
import { useEffect, useMemo, useRef, useState } from "react";
import { syncOutline } from "ionicons/icons";
import { Icon } from "../components/Icon.js";
import "./FlowsGrid.scss";
import { IonButton } from "@ionic/react";
import { GripHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  defaultFlowGridLayout,
  captureFlowGridLayout,
  reorderFlowGridColumns,
  resizeFlowGrid,
  createDefaultCategoryColor,
  type CategoryViewRow,
  type FlowGridLayout,
  type FlowGridColumn,
  type FlowGridRow,
} from "@essential-budget/platform";
import { useLocaleSession } from "../LocaleProvider.js";
import { BudgetIcon } from "../components/BudgetIcon.js";
import { GridSettingsDialog } from "./GridSettingsDialog.js";
import { useGridLayout } from "./useGridLayout.js";
import "ag-grid-community/styles/ag-grid.min.css";
import "./DataGrid.scss";

type Row = FlowGridRow & { color: string };
type HandleFocus = { id: string; restore(handle: HTMLButtonElement): void };
function FlowIconCell(
  props: ICellRendererParams<Row> & {
    disabled: boolean;
    focusRequest: HandleFocus | null;
    onSelect(id: string): void;
    onStep(id: string, delta: number): void;
  },
) {
  const ref = useRef<HTMLButtonElement>(null);
  const { t } = useTranslation();
  const data = props.data;
  const disabled = props.disabled || Boolean(data?.pending);
  useEffect(() => {
    if (ref.current && data && !disabled)
      props.registerRowDragger(ref.current, 4);
  }, [props, data, disabled]);
  useEffect(() => {
    const request = props.focusRequest;
    if (ref.current && !disabled && request && data && request.id === data.id)
      request.restore(ref.current);
  }, [props.focusRequest, data?.id, disabled]);
  if (!data) return null;
  return (
    <div
      className="item-cell"
      style={{
        display: "flex",
        alignItems: "center",
        gap: "8px",
        position: "relative",
      }}
    >
      <button
        ref={ref}
        type="button"
        disabled={disabled}
        data-flow-id={data.id}
        aria-label={t("flowMove", { name: data.name })}
        aria-description={t("flowMoveInstructions")}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        onKeyDown={(event) => {
          if (
            !disabled &&
            event.altKey &&
            (event.key === "ArrowUp" || event.key === "ArrowDown")
          ) {
            event.preventDefault();
            event.stopPropagation();
            props.onStep(data.id, event.key === "ArrowUp" ? -1 : 1);
          }
        }}
        className={`flow-order-handle drag-handle ${disabled ? "disabled" : ""} ${data.iconName ? "custom-icon" : "default-grip"}`}
        style={{
          cursor: disabled ? "default" : "grab",
          opacity: disabled ? 0.5 : 1,
        }}
        onMouseDown={() => {
          if (!disabled) props.onSelect(data.id);
        }}
      >
        <span className="flow-order-touch-target">
          {data.iconName ? (
            <BudgetIcon name={data.iconName} color={data.color} />
          ) : (
            <GripHorizontal
              aria-hidden="true"
              style={{ color: data.color, width: "1.2rem", height: "1.2rem" }}
            />
          )}
        </span>
      </button>
    </div>
  );
}
function FlowNameCell({ data }: ICellRendererParams<Row>) {
  const { t } = useTranslation();
  return data ? (
    <span>
      {data.name}
      {data.pending && (
        <small className="account-pending-status">
          {t(data.pending === "saving" ? "saving" : "flowPending")}
        </small>
      )}
    </span>
  ) : null;
}
function AutoPayCell({ data }: ICellRendererParams<Row>) {
  const { t } = useTranslation();
  return (
    <div className="flow-indicator-cell">
      {data?.autoPay && (
        <Icon
          ionIcon={syncOutline}
          aria-label={t("flowAutoPay")}
          size="1.5rem"
        />
      )}
    </div>
  );
}
function DateRangeCell({ data }: ICellRendererParams<Row>) {
  const { t } = useTranslation();
  return (
    <div className="flow-indicator-cell">
      {data?.spansPeriod && (
        <span
          className="flow-range-icon"
          role="img"
          aria-label={t("flowSpansPeriod")}
        />
      )}
    </div>
  );
}
export default function FlowsGrid({
  rows,
  categories,
  darkBackground,
  selected,
  onSelect,
  onEdit,
  onReorder,
  disabled,
  settingsOpen,
  onSettingsClose,
}: {
  rows: readonly FlowGridRow[];
  categories: readonly CategoryViewRow[];
  darkBackground: boolean;
  selected: string | null;
  onSelect(id: string | null): void;
  onEdit(id: string): void;
  onReorder?: (id: string, index: number) => Promise<boolean>;
  disabled: boolean;
  settingsOpen: boolean;
  onSettingsClose(): void;
}) {
  const { t } = useTranslation();
  const { session, preferences } = useLocaleSession();
  const [mobile] = useState(() => matchMedia("(max-width: 767px)").matches);
  const [dragging, setDragging] = useState(false);
  const alive = useRef(true);
  const [focusRequest, setFocusRequest] = useState<HandleFocus | null>(null);
  const gesture = useRef<{
    id: string;
    ids: string[];
    apply: NonNullable<typeof onReorder>;
  } | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      gesture.current = null;
    };
  }, []);
  const layout = useMemo(
    () => preferences.gridLayouts?.flows ?? defaultFlowGridLayout(mobile),
    [preferences.gridLayouts, mobile],
  );
  const {
    gridRef,
    ready,
    failed,
    change,
    autoSize,
    measured,
    initialize,
    applyCurrent,
  } = useGridLayout<Row, FlowGridLayout>({
    layout,
    columns: (value) => value.columns,
    persist: session.saveFlowGrid,
    capture: captureFlowGridLayout,
    flex: {
      name: 3,
      type: 2,
      category: 2,
      account: 2,
      autoPay: 1,
      spansPeriod: 1,
    },
  });
  const data = useMemo(() => {
    const color = createDefaultCategoryColor(categories, darkBackground);
    const lookup = new Map(categories.map((row) => [row.id, row]));
    return rows.map((row) => {
      const category = lookup.get(row.categoryId);
      return {
        ...row,
        color: category ? color(category) : "var(--ion-color-primary)",
      };
    });
  }, [rows, categories, darkBackground]);
  const scale = preferences.fontScale ?? 1;
  const canDrag = !disabled && onReorder !== undefined;
  useEffect(() => {
    if (!canDrag) {
      gesture.current = null;
      setDragging(false);
    }
  }, [canDrag]);
  const step = (id: string, delta: number) => {
    if (!canDrag || !onReorder || !alive.current) return;
    void onReorder(id, data.findIndex((row) => row.id === id) + delta).then(
      (saved) => {
        if (!saved || !alive.current) return;
        onSelect(id);
        let restored = false;
        setFocusRequest({
          id,
          restore(handle) {
            if (restored || !alive.current) return;
            restored = true;
            handle.focus();
          },
        });
      },
    );
  };
  const labels: Record<FlowGridColumn, string> = {
    name: t("gridFlow"),
    type: t("categoryTypeField"),
    category: t("gridCategory"),
    account: t("gridAccount"),
    autoPay: t("flowAutoPay"),
    spansPeriod: t("flowDateRange"),
  };
  useEffect(() => {
    const api = gridRef.current;
    if (api && !api.isDestroyed()) api.setGridAriaProperty("label", t("flows"));
  }, [ready, t]);
  useEffect(() => {
    const api = gridRef.current;
    if (!api || api.isDestroyed()) return;
    api.forEachNode((node) => node.setSelected(node.id === selected));
    api.refreshCells({ force: true });
  }, [selected, data, ready]);
  useEffect(() => {
    const api = gridRef.current;
    if (api && !api.isDestroyed()) api.resetRowHeights();
  }, [scale]);
  const columns: ColDef<Row>[] = [
    {
      colId: "icon",
      headerName: "",
      width: 72 * scale,
      minWidth: 72 * scale,
      maxWidth: 72 * scale,
      lockPosition: true,
      lockVisible: true,
      suppressMovable: true,
      suppressNavigable: true,
      // Native grid key handling precedes React's delegated handle listener.
      suppressKeyboardEvent: ({ event }) =>
        event.altKey &&
        (event.key === "ArrowUp" || event.key === "ArrowDown") &&
        event.target instanceof Element &&
        Boolean(event.target.closest(".flow-order-handle")),
      resizable: false,
      cellClass: "icon-cell",
      cellRenderer: FlowIconCell,
      cellRendererParams: {
        disabled: !canDrag,
        focusRequest,
        onSelect,
        onStep: step,
      },
    },
    {
      colId: "name",
      field: "name",
      headerName: labels.name,
      initialFlex: 3,
      cellRenderer: FlowNameCell,
    },
    {
      colId: "type",
      field: "categoryType",
      headerName: labels.type,
      initialFlex: 2,
      valueFormatter: ({ value }) =>
        value === "income"
          ? t("categoryIncome")
          : value === "transfer"
            ? t("categoryTransfer")
            : value === "expense"
              ? t("categoryExpense")
              : "",
    },
    {
      colId: "category",
      field: "categoryName",
      headerName: labels.category,
      initialFlex: 2,
    },
    {
      colId: "account",
      field: "accountName",
      headerName: labels.account,
      initialFlex: 2,
    },
    {
      colId: "autoPay",
      field: "autoPay",
      headerName: labels.autoPay,
      initialFlex: 1,
      cellClass: "text-center",
      headerClass: "text-center",
      cellRenderer: AutoPayCell,
    },
    {
      colId: "spansPeriod",
      field: "spansPeriod",
      headerName: labels.spansPeriod,
      initialFlex: 1,
      cellClass: "text-center",
      headerClass: "text-center",
      cellRenderer: DateRangeCell,
    },
  ];
  return (
    <>
      {failed && !settingsOpen && (
        <div role="alert" className="budget-notice">
          <p>{t("preferences_save", { ns: "errors" })}</p>
          <IonButton onClick={() => change(failed)}>{t("retry")}</IonButton>
        </div>
      )}
      <div
        className={`custom-grid-theme${dragging ? " is-dragging" : ""}`}
        data-testid="flows-data-grid"
        aria-label={t("flows")}
      >
        <AgGridReact<Row>
          theme="legacy"
          rowData={data}
          columnDefs={columns}
          maintainColumnOrder
          defaultColDef={{
            minWidth: 60,
            wrapHeaderText: true,
            autoHeaderHeight: true,
            sortable: false,
            resizable: true,
            suppressHeaderMenuButton: true,
          }}
          getRowId={(params) => params.data.id}
          rowHeight={48 * scale}
          headerHeight={48 * scale}
          rowSelection={{
            mode: "singleRow",
            checkboxes: false,
            enableClickSelection: false,
            isRowSelectable: (node) => Boolean(node.data && !node.data.pending),
          }}
          suppressColumnVirtualisation
          animateRows
          suppressCellFocus={false}
          suppressDragLeaveHidesColumns
          rowDragManaged={false}
          onGridReady={(event) => initialize(event.api)}
          onNewColumnsLoaded={(event) => applyCurrent(event.api)}
          onRowClicked={(event) => {
            if (event.data && !event.data.pending) {
              const target = event.event?.target;
              const handle =
                target instanceof Element && target.closest(".drag-handle");
              onSelect(
                handle || selected !== event.data.id ? event.data.id : null,
              );
            }
          }}
          onRowDoubleClicked={(event) => {
            if (event.data && !event.data.pending) onEdit(event.data.id);
          }}
          onCellKeyDown={(event) => {
            if (
              event.event instanceof KeyboardEvent &&
              (event.event.key === "Enter" || event.event.key === " ") &&
              event.data &&
              !event.data.pending
            ) {
              event.event.preventDefault();
              onSelect(selected === event.data.id ? null : event.data.id);
            }
          }}
          onRowDragEnter={(event) => {
            if (
              canDrag &&
              onReorder &&
              alive.current &&
              event.node.data &&
              !event.node.data.pending
            ) {
              if (!gesture.current)
                gesture.current = {
                  id: event.node.data.id,
                  ids: data.map((row) => row.id),
                  apply: onReorder,
                };
              setDragging(true);
              onSelect(event.node.data.id);
            }
          }}
          onRowDragLeave={() => {
            gesture.current = null;
            if (alive.current) setDragging(false);
          }}
          onRowDragCancel={() => {
            gesture.current = null;
            if (alive.current) setDragging(false);
          }}
          onRowDragEnd={(event) => {
            const reviewed = gesture.current;
            gesture.current = null;
            if (!alive.current) return;
            setDragging(false);
            if (
              canDrag &&
              reviewed &&
              event.node.data?.id === reviewed.id &&
              event.overNode?.data
            ) {
              const index = reviewed.ids.indexOf(event.overNode.data.id);
              if (index >= 0) void reviewed.apply(reviewed.id, index);
            }
          }}
          onColumnMoved={(event) => {
            if (event.finished && event.source === "uiColumnMoved") measured();
          }}
          onColumnResized={(event) => {
            if (
              event.finished &&
              (event.source === "uiColumnResized" ||
                event.source === "uiColumnDragged")
            )
              measured();
          }}
        />
      </div>
      {settingsOpen && (
        <GridSettingsDialog
          layout={layout}
          labels={labels}
          onSizingMode={(mode) => change(resizeFlowGrid(layout, mode))}
          onColumnOrder={(from, to) => {
            change(reorderFlowGridColumns(layout, from, to));
          }}
          onColumnVisibility={(colId, hide) =>
            change({
              ...layout,
              columns: layout.columns.map((column) =>
                column.colId === colId ? { ...column, hide } : column,
              ),
            })
          }
          onAutoSize={autoSize}
          onReset={() => change(defaultFlowGridLayout(mobile))}
          onClose={onSettingsClose}
          {...(failed
            ? {
                onRetry: () => {
                  change(failed);
                },
              }
            : {})}
        />
      )}
    </>
  );
}
