import "./registerGridModules.js";
import { AgGridReact } from "ag-grid-react";
import type { ColDef, ICellRendererParams } from "ag-grid-community";
import { useEffect, useMemo } from "react";
import { IonBadge, IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  NumberUtils,
  captureHistoryGridLayout,
  reorderHistoryGridColumns,
  resizeHistoryGrid,
  resetHistoryGrid,
  type HistoryGridRow,
  type HistoryGridLayout,
  type HistoryGridColumn,
} from "@essential-budget/platform";
import { useLocaleSession } from "../LocaleProvider.js";
import { BudgetIcon } from "../components/BudgetIcon.js";
import { GridSettingsDialog } from "./GridSettingsDialog.js";
import { useGridLayout } from "./useGridLayout.js";
import "ag-grid-community/styles/ag-grid.min.css";
import "./DataGrid.scss";

function NameCell({ data }: ICellRendererParams<HistoryGridRow>) {
  const { t } = useTranslation();
  return data ? (
    <div className="history-name-cell">
      <span>{data.name}</span>
      <IonBadge>
        {t("scheduleOrdinal", { count: data.position, ordinal: true })}
      </IonBadge>
    </div>
  ) : null;
}
function CategoryIcon({ data }: ICellRendererParams<HistoryGridRow>) {
  return data ? (
    <BudgetIcon name={data.iconName ?? "FolderKanban"} color={data.color} />
  ) : null;
}
function StatusCell({ data }: ICellRendererParams<HistoryGridRow>) {
  const { t } = useTranslation();
  return data ? (
    <span className={`history-status history-status-${data.status}`}>
      {t(data.status === "resolved" ? "historyResolved" : "historyDeleted")}
    </span>
  ) : null;
}
export default function HistoryGrid({
  rows,
  layout,
  mobile,
  currency,
  selected,
  onSelect,
  onOpen,
  disabled,
  settingsOpen,
  onSettingsClose,
}: {
  rows: readonly HistoryGridRow[];
  layout: HistoryGridLayout;
  mobile: boolean;
  currency: string;
  selected: string | null;
  onSelect(id: string | null): void;
  onOpen(id: string): void;
  disabled: boolean;
  settingsOpen: boolean;
  onSettingsClose(): void;
}) {
  const { t } = useTranslation();
  const { session, preferences } = useLocaleSession();
  const flex = {
    status: 1.5,
    name: 3.5,
    category: 2,
    account: 2,
    amount: 1.5,
    due: 1.5,
    paid: 1,
    actionDate: 1.5,
  };
  const {
    gridRef,
    ready,
    failed,
    change,
    autoSize,
    measured,
    initialize,
    applyCurrent,
  } = useGridLayout<HistoryGridRow, HistoryGridLayout>({
    layout,
    columns: (value) => value.columns,
    persist: session.saveHistoryGrid,
    capture: captureHistoryGridLayout,
    flex,
  });
  const data = useMemo(() => [...rows], [rows]);
  const scale = preferences.fontScale ?? 1;
  const labels: Record<HistoryGridColumn, string> = {
    status: t("historyAction"),
    name: t("gridFlow"),
    category: t("gridCategory"),
    account: t("gridAccount"),
    amount: t("historyAmount"),
    due: t("plannerDue"),
    paid: t("historyPaid"),
    actionDate: t("historyActionDate"),
  };
  useEffect(() => {
    const api = gridRef.current;
    if (api && !api.isDestroyed())
      api.setGridAriaProperty("label", t("history"));
  }, [ready, t]);
  useEffect(() => {
    const api = gridRef.current;
    if (api && !api.isDestroyed())
      api.forEachNode((node) => node.setSelected(node.id === selected));
  }, [selected, rows, ready]);
  useEffect(() => {
    const api = gridRef.current;
    if (api && !api.isDestroyed()) api.resetRowHeights();
  }, [scale]);
  const columns: ColDef<HistoryGridRow>[] = [
    {
      colId: "icon",
      headerName: "",
      width: 56 * scale,
      minWidth: 56 * scale,
      maxWidth: 56 * scale,
      lockPosition: true,
      lockVisible: true,
      suppressMovable: true,
      suppressNavigable: true,
      resizable: false,
      cellClass: "icon-cell",
      cellRenderer: CategoryIcon,
    },
    {
      colId: "status",
      field: "status",
      headerName: labels.status,
      initialFlex: flex.status,
      cellRenderer: StatusCell,
    },
    {
      colId: "name",
      field: "name",
      headerName: labels.name,
      initialFlex: flex.name,
      cellRenderer: NameCell,
    },
    {
      colId: "category",
      field: "categoryName",
      headerName: labels.category,
      initialFlex: flex.category,
    },
    {
      colId: "account",
      field: "accountName",
      headerName: labels.account,
      initialFlex: flex.account,
    },
    {
      colId: "amount",
      field: "amount",
      headerName: labels.amount,
      initialFlex: flex.amount,
      cellClass: "text-right",
      headerClass: "text-right",
      valueFormatter: ({ data }) =>
        data
          ? NumberUtils.formatCurrency(
              data.amount,
              currency,
              preferences.formatLocale,
            )
          : "",
    },
    {
      colId: "due",
      field: "dueDate",
      headerName: labels.due,
      initialFlex: flex.due,
      cellClass: "text-right",
      headerClass: "text-right",
      valueFormatter: ({ data }) =>
        data
          ? DateUtils.formatDate(
              data.dueDate,
              preferences.formatLocale,
              preferences.dateFormat ?? "short",
            )
          : "",
    },
    {
      colId: "paid",
      field: "paidDate",
      headerName: labels.paid,
      initialFlex: flex.paid,
      cellClass: "text-center",
      headerClass: "text-center",
      valueFormatter: ({ data }) =>
        data?.paidDate
          ? DateUtils.formatDate(
              data.paidDate,
              preferences.formatLocale,
              preferences.dateFormat ?? "short",
            )
          : "",
    },
    {
      colId: "actionDate",
      field: "actionDate",
      headerName: labels.actionDate,
      initialFlex: flex.actionDate,
      cellClass: "text-right",
      headerClass: "text-right",
      valueFormatter: ({ data }) =>
        data
          ? DateUtils.formatDate(
              data.actionDate,
              preferences.formatLocale,
              preferences.dateFormat ?? "short",
            )
          : "",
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
        className="custom-grid-theme history-grid"
        data-testid="history-data-grid"
        aria-label={t("history")}
      >
        <AgGridReact<HistoryGridRow>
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
          }}
          suppressColumnVirtualisation
          animateRows
          suppressDragLeaveHidesColumns
          onGridReady={(event) => initialize(event.api)}
          onNewColumnsLoaded={(event) => applyCurrent(event.api)}
          onRowClicked={(event) => {
            if (!disabled && event.data)
              onSelect(selected === event.data.id ? null : event.data.id);
          }}
          onRowDoubleClicked={(event) => {
            if (!disabled && event.data) onOpen(event.data.id);
          }}
          onCellKeyDown={(event) => {
            if (
              !disabled &&
              event.data &&
              event.event instanceof KeyboardEvent &&
              (event.event.key === "Enter" || event.event.key === " ")
            ) {
              event.event.preventDefault();
              onSelect(selected === event.data.id ? null : event.data.id);
            }
          }}
          onColumnResized={(event) => {
            if (event.finished && event.source === "uiColumnResized")
              measured();
          }}
          onColumnMoved={(event) => {
            if (event.finished && event.source === "uiColumnMoved")
              measured("order");
          }}
        />
      </div>
      {settingsOpen && (
        <GridSettingsDialog
          layout={layout}
          labels={labels}
          onSizingMode={(mode) => change(resizeHistoryGrid(layout, mode))}
          onColumnOrder={(from, to) => {
            change(reorderHistoryGridColumns(layout, from, to));
          }}
          onColumnVisibility={(id, hide) =>
            change({
              ...layout,
              columns: layout.columns.map((column) =>
                column.colId === id ? { ...column, hide } : column,
              ),
            })
          }
          onAutoSize={autoSize}
          onReset={() => {
            change(resetHistoryGrid(layout, mobile));
          }}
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
