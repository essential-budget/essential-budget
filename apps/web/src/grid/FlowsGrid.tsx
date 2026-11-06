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
function FlowIconCell(
  props: ICellRendererParams<Row> & {
    disabled: boolean;
    onSelect(id: string): void;
  },
) {
  const ref = useRef<HTMLDivElement>(null);
  const data = props.data;
  const disabled = props.disabled || Boolean(data?.pending);
  useEffect(() => {
    if (ref.current && data && !disabled)
      props.registerRowDragger(ref.current, 4);
  }, [props, data, disabled]);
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
      <div
        ref={ref}
        className={`drag-handle ${disabled ? "disabled" : ""} ${data.iconName ? "custom-icon" : "default-grip"}`}
        style={{
          cursor: disabled ? "default" : "grab",
          opacity: disabled ? 0.5 : 1,
        }}
        onMouseDown={() => {
          if (!disabled) props.onSelect(data.id);
        }}
      >
        {data.iconName ? (
          <BudgetIcon name={data.iconName} color={data.color} />
        ) : (
          <GripHorizontal
            aria-hidden="true"
            style={{ color: data.color, width: "1.2rem", height: "1.2rem" }}
          />
        )}
      </div>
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
  onReorder?: (id: string, index: number) => void;
  disabled: boolean;
  settingsOpen: boolean;
  onSettingsClose(): void;
}) {
  const { t } = useTranslation();
  const { session, preferences } = useLocaleSession();
  const [mobile] = useState(() => matchMedia("(max-width: 767px)").matches);
  const [dragging, setDragging] = useState(false);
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
      resizable: false,
      cellClass: "icon-cell",
      cellRenderer: FlowIconCell,
      cellRendererParams: { disabled: !canDrag, onSelect },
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
            if (canDrag && event.node.data && !event.node.data.pending) {
              setDragging(true);
              onSelect(event.node.data.id);
            }
          }}
          onRowDragLeave={() => setDragging(false)}
          onRowDragCancel={() => setDragging(false)}
          onRowDragEnd={(event) => {
            setDragging(false);
            if (
              canDrag &&
              event.node.data &&
              !event.node.data.pending &&
              event.overIndex >= 0
            )
              onReorder?.(event.node.data.id, event.overIndex);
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
