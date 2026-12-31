import "./registerGridModules.js";
import { AgGridReact } from "ag-grid-react";
import type { ColDef, ICellRendererParams } from "ag-grid-community";
import { useEffect, useMemo, useRef, useState } from "react";
import { IonButton } from "@ionic/react";
import { GripHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  defaultAccountGridLayout,
  captureAccountGridLayout,
  reorderAccountGridColumns,
  resizeAccountGrid,
  defaultAccountColor,
  NumberUtils,
  type AccountGridLayout,
  type AccountGridColumn,
  type AccountViewRow,
} from "@essential-budget/platform";
import { useLocaleSession } from "../LocaleProvider.js";
import { BudgetIcon } from "../components/BudgetIcon.js";
import { GridSettingsDialog } from "./GridSettingsDialog.js";
import { useGridLayout } from "./useGridLayout.js";
import "ag-grid-community/styles/ag-grid.min.css";
import "./DataGrid.scss";

type Row = AccountViewRow & { color: string };
function AccountIconCell(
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
function AccountNameCell({ data }: ICellRendererParams<Row>) {
  const { t } = useTranslation();
  return data ? (
    <span>
      {data.name}
      {data.pending && (
        <small className="account-pending-status">
          {t(data.pending === "saving" ? "saving" : "accountPending")}
        </small>
      )}
    </span>
  ) : null;
}
export default function AccountsGrid({
  rows,
  currency,
  darkBackground,
  selected,
  onSelect,
  onEdit,
  onReorder,
  disabled,
  settingsOpen,
  onSettingsClose,
}: {
  rows: readonly AccountViewRow[];
  currency: string;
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
    () => preferences.gridLayouts?.accounts ?? defaultAccountGridLayout(mobile),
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
  } = useGridLayout<Row, AccountGridLayout>({
    layout,
    columns: (value) => value.columns,
    persist: session.saveAccountGrid,
    capture: captureAccountGridLayout,
    flex: { name: 2, type: 1.5, description: 4.5, balance: 1.5 },
  });
  const data = useMemo(
    () =>
      rows.map((row, index) => ({
        ...row,
        color: defaultAccountColor(index, darkBackground),
      })),
    [rows, darkBackground],
  );
  const scale = preferences.fontScale ?? 1;
  const canDrag = !disabled && onReorder !== undefined;
  const labels: Record<AccountGridColumn, string> = {
    name: t("gridAccount"),
    type: t("gridAccountType"),
    description: t("accountDescription"),
    balance: t("gridBalance"),
  };
  useEffect(() => {
    const api = gridRef.current;
    if (api && !api.isDestroyed())
      api.setGridAriaProperty("label", t("accounts"));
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
      cellRenderer: AccountIconCell,
      cellRendererParams: { disabled: !canDrag, onSelect },
    },
    {
      colId: "name",
      field: "name",
      headerName: labels.name,
      initialFlex: 2,
      cellRenderer: AccountNameCell,
    },
    {
      colId: "type",
      field: "type",
      headerName: labels.type,
      initialFlex: 1.5,
      valueFormatter: (params) =>
        params.value
          ? t(params.value === "savings" ? "accountSavings" : "accountChecking")
          : "",
    },
    {
      colId: "description",
      field: "description",
      headerName: labels.description,
      initialFlex: 4.5,
    },
    {
      colId: "balance",
      field: "balance",
      headerName: labels.balance,
      initialFlex: 1.5,
      cellClass: "text-right",
      headerClass: "text-right",
      cellStyle: { textAlign: "right" },
      valueFormatter: (params) =>
        NumberUtils.formatCurrency(
          params.value ?? 0,
          currency,
          preferences.formatLocale,
        ),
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
        data-testid="accounts-data-grid"
        aria-label={t("accounts")}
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
          onSizingMode={(mode) => change(resizeAccountGrid(layout, mode))}
          onColumnOrder={(from, to) => {
            change(reorderAccountGridColumns(layout, from, to));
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
          onReset={() => change(defaultAccountGridLayout(mobile))}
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
