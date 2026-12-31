import "./registerGridModules.js";
import { AgGridReact } from "ag-grid-react";
import type { ColDef, ICellRendererParams } from "ag-grid-community";
import { useEffect, useMemo, useRef, useState } from "react";
import { IonButton } from "@ionic/react";
import { GripHorizontal } from "lucide-react";
import {
  lockClosedOutline,
  peopleOutline,
  refreshOutline,
  chevronDown,
} from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  captureBudgetGridLayout,
  reorderBudgetGridColumns,
  resizeBudgetGrid,
  defaultBudgetGridLayout,
  groupBudgetGridRows,
  type BudgetGridRow,
  type BudgetGridLayout,
  type BudgetGridColumn,
  type BudgetEntity,
  type BudgetViewRow,
} from "@essential-budget/platform";
import { useLocaleSession } from "../LocaleProvider.js";
import { Icon } from "../components/Icon.js";
import { GridSettingsDialog } from "./GridSettingsDialog.js";
import { useGridLayout } from "./useGridLayout.js";
import "ag-grid-community/styles/ag-grid.min.css";
import "./DataGrid.scss";

type CellProps = ICellRendererParams<BudgetGridRow> & { disabled: boolean };
function GripCell(props: CellProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { t } = useTranslation();
  const data = props.data;
  useEffect(() => {
    if (
      ref.current &&
      data &&
      !data.header &&
      !data.row.pending &&
      data.group !== "unconfirmed" &&
      !props.disabled
    )
      props.registerRowDragger(ref.current, 4);
  }, [props, data]);
  if (!data) return null;
  if (data.header)
    return (
      <div className="budget-group-header">
        <Icon
          ionIcon={
            data.group === "personal"
              ? lockClosedOutline
              : data.group === "shared"
                ? peopleOutline
                : refreshOutline
          }
          size="1.1rem"
        />
        <span>
          {t(
            data.group === "personal"
              ? "gridPersonal"
              : data.group === "shared"
                ? "gridShared"
                : "gridUpdating",
          )}
        </span>
        <span className="plain-badge-style">{data.count}</span>
      </div>
    );
  return (
    <div className="item-cell">
      <div
        ref={ref}
        className={`drag-handle default-grip${props.disabled || data.row.pending || data.group === "unconfirmed" ? " disabled" : ""}`}
      >
        <GripHorizontal
          aria-hidden="true"
          style={{ width: "1.2rem", height: "1.2rem" }}
        />
      </div>
    </div>
  );
}
function NameCell({
  data,
  onSelect,
  selected,
}: ICellRendererParams<BudgetGridRow> & {
  onSelect(id: string): void;
  selected: string | null;
}) {
  const { t } = useTranslation();
  if (!data || data.header) return null;
  return (
    <button
      type="button"
      className="budget-name-cell"
      aria-pressed={selected === data.id}
      disabled={Boolean(data.row.pending)}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(data.id);
      }}
    >
      <span>{data.row.name}</span>
      {data.row.pending && (
        <small>
          {t(data.row.pending === "saving" ? "saving" : "budgetPending")}
        </small>
      )}
    </button>
  );
}
function SharingCell({
  data,
  node,
  onSharing,
}: ICellRendererParams<BudgetGridRow> & { onSharing?: (id: string) => void }) {
  const { t } = useTranslation();
  if (!data || data.header) return null;
  if (data.group === "unconfirmed") return <span>{t("loading")}</span>;
  return (
    <div className="budget-sharing-cell">
      <div className="budget-sharing-label">
        <div className="budget-sharing-icon">
          <Icon
            size="1.25rem"
            ionIcon={
              data.group === "personal" ? lockClosedOutline : peopleOutline
            }
            style={{ opacity: 0.7 }}
          />
        </div>
        <span style={{ opacity: node.isSelected() ? 1 : 0.8 }}>
          {t(
            data.group === "personal"
              ? "gridPrivate"
              : data.row.permission === "owner"
                ? "budgetOwner"
                : data.row.permission === "edit"
                  ? "budgetEditor"
                  : "budgetViewer",
          )}
        </span>
      </div>
      {(onSharing || data.group === "shared") && (
        <button
          type="button"
          className="budget-sharing-chevron"
          disabled={!onSharing || Boolean(data.row.pending)}
          aria-label={t(
            onSharing ? "budgetSharingOpen" : "budgetSharingUnavailable",
          )}
          title={t(
            onSharing ? "budgetSharingOpen" : "budgetSharingUnavailable",
          )}
          onClick={(event) => {
            event.stopPropagation();
            if (!data.row.pending) onSharing?.(data.id);
          }}
        >
          <Icon ionIcon={chevronDown} size="1rem" style={{ opacity: 0.7 }} />
        </button>
      )}
    </div>
  );
}

export default function BudgetsGrid({
  rows,
  details,
  order,
  selected,
  onSelect,
  onReorder,
  onOpen,
  onSharing,
  disabled,
  settingsOpen,
  onSettingsClose,
}: {
  rows: readonly BudgetViewRow[];
  details: Readonly<Record<string, Readonly<BudgetEntity>>>;
  order: readonly string[];
  selected: string | null;
  onSelect(id: string): void;
  onReorder(id: string, index: number): void;
  onOpen?(id: string): void;
  onSharing?(id: string): void;
  disabled: boolean;
  settingsOpen: boolean;
  onSettingsClose(): void;
}) {
  const { t } = useTranslation();
  const { session, preferences } = useLocaleSession();
  const [mobile] = useState(() => matchMedia("(max-width: 767px)").matches);
  const layout = useMemo(
    () => preferences.gridLayouts?.budgets ?? defaultBudgetGridLayout(mobile),
    [preferences.gridLayouts, mobile],
  );
  const [dragging, setDragging] = useState(false);
  const {
    gridRef,
    ready,
    failed,
    change,
    autoSize,
    measured,
    initialize,
    applyCurrent,
  } = useGridLayout<BudgetGridRow, BudgetGridLayout>({
    layout,
    columns: (value) => value.columns,
    persist: session.saveBudgetGrid,
    capture: captureBudgetGridLayout,
    flex: { name: 5, theme: 2, iconSet: 2, sharing: 1.5 },
  });
  const grouped = useMemo(
    () => groupBudgetGridRows(rows, details, order),
    [rows, details, order],
  );
  const scale = preferences.fontScale ?? 1;
  const labels: Record<BudgetGridColumn, string> = {
    name: t("gridBudget"),
    theme: t("gridTheme"),
    iconSet: t("gridIconSet"),
    sharing: t("gridSharing"),
  };
  useEffect(() => {
    const api = gridRef.current;
    if (api && !api.isDestroyed())
      api.setGridAriaProperty("label", t("budgets"));
  }, [ready, t]);
  useEffect(() => {
    const api = gridRef.current;
    if (!api || api.isDestroyed()) return;
    api.forEachNode((node) => node.setSelected(node.id === selected));
    api.refreshCells({ force: true });
  }, [selected, grouped, ready]);
  useEffect(() => {
    const api = gridRef.current;
    if (api && !api.isDestroyed()) api.resetRowHeights();
  }, [scale]);
  const columns: ColDef<BudgetGridRow>[] = [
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
      colSpan: (params) => (params.data?.header ? 5 : 1),
      cellClass: (params) =>
        params.data?.header ? "header-cell" : "icon-cell",
      cellRenderer: GripCell,
      cellRendererParams: { disabled },
    },
    {
      colId: "name",
      headerName: labels.name,
      initialFlex: 5,
      valueGetter: (params) =>
        params.data && !params.data.header ? params.data.row.name : "",
      cellRenderer: NameCell,
      cellRendererParams: { onSelect, selected },
    },
    {
      colId: "theme",
      headerName: labels.theme,
      initialFlex: 2,
      valueGetter: (params) =>
        params.data && !params.data.header
          ? params.data.detail
            ? params.data.detail.themeId
              ? t("gridCustom")
              : t("gridDefault")
            : t("loading")
          : "",
    },
    {
      colId: "iconSet",
      headerName: labels.iconSet,
      initialFlex: 2,
      valueGetter: (params) =>
        params.data && !params.data.header
          ? params.data.detail
            ? params.data.detail.iconSetId
              ? t("gridCustom")
              : t("gridDefault")
            : t("loading")
          : "",
    },
    {
      colId: "sharing",
      headerName: labels.sharing,
      initialFlex: 1.5,
      cellRenderer: SharingCell,
      cellRendererParams: { onSharing },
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
        data-testid="budgets-data-grid"
        aria-label={t("budgets")}
      >
        <AgGridReact<BudgetGridRow>
          theme="legacy"
          rowData={grouped}
          columnDefs={columns}
          // New column definitions must not undo a drop that is not saved yet.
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
          getRowHeight={(params) =>
            params.data?.header ? 60 * scale : 48 * scale
          }
          getRowClass={(params) => (params.data?.header ? "header-row" : "")}
          rowSelection={{
            mode: "singleRow",
            checkboxes: false,
            enableClickSelection: false,
            isRowSelectable: (node) =>
              Boolean(node.data && !node.data.header && !node.data.row.pending),
          }}
          suppressColumnVirtualisation
          animateRows
          suppressCellFocus={false}
          suppressDragLeaveHidesColumns
          rowDragManaged={false}
          onGridReady={(event) => initialize(event.api)}
          onNewColumnsLoaded={(event) => applyCurrent(event.api)}
          onRowClicked={(event) => {
            if (
              event.event?.target instanceof Element &&
              event.event.target.closest("button")
            )
              return;
            if (event.data && !event.data.header && !event.data.row.pending)
              onSelect(event.data.id);
          }}
          onRowDoubleClicked={(event) => {
            if (
              event.event?.target instanceof Element &&
              event.event.target.closest(".budget-sharing-chevron")
            )
              return;
            if (event.data && !event.data.header && !event.data.row.pending)
              onOpen?.(event.data.id);
          }}
          onCellKeyDown={(event) => {
            if (
              event.event?.target instanceof Element &&
              event.event.target.closest("button")
            )
              return;
            if (
              event.event instanceof KeyboardEvent &&
              (event.event.key === "Enter" || event.event.key === " ") &&
              event.data &&
              !event.data.header &&
              !event.data.row.pending
            ) {
              event.event.preventDefault();
              onSelect(event.data.id);
            }
          }}
          onRowDragEnter={(event) => {
            if (!disabled && event.node.data && !event.node.data.header) {
              setDragging(true);
              if (selected !== event.node.data.id) onSelect(event.node.data.id);
            }
          }}
          onRowDragLeave={() => setDragging(false)}
          onRowDragCancel={() => setDragging(false)}
          onRowDragEnd={(event) => {
            setDragging(false);
            if (
              !disabled &&
              event.node.data &&
              !event.node.data.header &&
              event.overIndex >= 0
            )
              onReorder(event.node.data.id, event.overIndex);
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
          onSizingMode={(mode) => change(resizeBudgetGrid(layout, mode))}
          onColumnOrder={(from, to) => {
            change(reorderBudgetGridColumns(layout, from, to));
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
          onReset={() => change(defaultBudgetGridLayout(mobile))}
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
