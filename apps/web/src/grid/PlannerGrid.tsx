import "./registerGridModules.js";
import { AgGridReact } from "ag-grid-react";
import { IonButton } from "@ionic/react";
import type { ColDef, GridApi, ICellRendererParams } from "ag-grid-community";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Trans, useTranslation } from "react-i18next";
import {
  syncOutline,
  checkmarkOutline,
  arrowUpOutline,
  arrowDownOutline,
  chevronDownOutline,
} from "ionicons/icons";
import {
  NumberUtils,
  plannerAccountBalance,
  createDefaultCategoryColor,
  resolvePlannerGridPreferences,
  capturePlannerGridPreferences,
  plannerGridColumnKey,
  plannerGridColumns,
  capturePlannerGridMeasurements,
  reorderPlannerGridColumns,
  resetPlannerGridLayout,
  type ResolvedPlannerGrid,
  type CategoryEntity,
  type PlannerView,
  type PlannerViewRow,
  type PlannerFocusRequest,
} from "@essential-budget/platform";
import { useLocaleSession } from "../LocaleProvider.js";
import { plannerHeaderLabel } from "../domain-labels.js";
import { BudgetIcon } from "../components/BudgetIcon.js";
import { Icon } from "../components/Icon.js";
import { PlannerPositionBadge } from "../planner/PlannerPositionBadge.js";
import { StandardModalLayout } from "../StandardModalLayout.js";
import { useGridLayout } from "./useGridLayout.js";
import { GridSettingsDialog } from "./GridSettingsDialog.js";
import "ag-grid-community/styles/ag-grid.min.css";
import "./DataGrid.scss";
import "../planner/PlannerPage.scss";

type HandleFocus = { id: string; restore(handle: HTMLButtonElement): void };
function MoveCell(
  props: ICellRendererParams<PlannerViewRow> & {
    disabled: boolean;
    colors: Map<string, string>;
    focusRequest: HandleFocus | null;
    onSelect(id: string): void;
    onStep(id: string, delta: number): void;
  },
) {
  const ref = useRef<HTMLButtonElement>(null);
  const { t } = useTranslation();
  const data = props.data;
  useEffect(() => {
    if (ref.current && data?.kind === "occurrence" && !props.disabled)
      props.registerRowDragger(ref.current, 4);
  }, [props, data]);
  useEffect(() => {
    if (ref.current && !props.disabled && props.focusRequest?.id === data?.id)
      props.focusRequest?.restore(ref.current);
  }, [props.disabled, props.focusRequest, data?.id]);
  const heldFocus = useRef(false);
  // A refresh briefly disables the handle, and browsers drop focus from a
  // disabled button. Return it unless the user has moved to another control.
  useLayoutEffect(() => {
    const handle = ref.current;
    if (!handle) return;
    const { activeElement, body } = handle.ownerDocument;
    if (props.disabled) {
      if (activeElement === handle) heldFocus.current = true;
      return;
    }
    if (heldFocus.current && (!activeElement || activeElement === body))
      handle.focus({ preventScroll: true });
    heldFocus.current = false;
  }, [props.disabled]);
  if (data?.kind !== "occurrence") return null;
  return (
    <div className="item-cell">
      <button
        ref={ref}
        type="button"
        className="planner-order-handle drag-handle custom-icon"
        disabled={props.disabled}
        data-planner-id={data.id}
        aria-label={t("plannerMoveEvent", { name: data.occurrence.name })}
        aria-description={t("plannerMoveInstructions")}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        onMouseDown={() => {
          if (!props.disabled) props.onSelect(data.id);
        }}
        onKeyDown={(event) => {
          if (
            !props.disabled &&
            event.altKey &&
            (event.key === "ArrowUp" || event.key === "ArrowDown")
          ) {
            event.preventDefault();
            event.stopPropagation();
            props.onStep(data.id, event.key === "ArrowUp" ? -1 : 1);
          }
        }}
      >
        <BudgetIcon
          name={data.iconName ?? "FolderKanban"}
          color={props.colors.get(data.occurrence.categoryId)!}
        />
      </button>
    </div>
  );
}

function NameCell({
  data,
  currency,
}: ICellRendererParams<PlannerViewRow> & { currency: string }) {
  const { preferences } = useLocaleSession();
  const { t } = useTranslation();
  if (data?.kind !== "occurrence") return null;
  return (
    <div
      className={`planner-name-cell${data.showProgress ? " planner-name-progress" : ""}`}
    >
      <div className="planner-name-line">
        <span>{data.occurrence.name}</span>
        <PlannerPositionBadge row={data} />
      </div>
      {data.showProgress && (
        <div className="planner-progress">
          <div
            className="planner-progress-track"
            role="progressbar"
            aria-label={t("plannerProgress")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={data.progressWidth}
            aria-valuetext={new Intl.NumberFormat(preferences.formatLocale, {
              style: "percent",
              maximumFractionDigits: 0,
            }).format(data.progress / 100)}
          >
            <div
              style={{
                width: `${data.progressWidth}%`,
                backgroundColor: `var(--ion-color-${data.progressTone})`,
              }}
            />
          </div>
          <span style={{ color: `var(--ion-color-${data.progressTextTone})` }}>
            {data.occurrence.transactionTotal === 0
              ? new Intl.NumberFormat(preferences.formatLocale, {
                  style: "percent",
                  maximumFractionDigits: 0,
                }).format(data.progress / 100)
              : t("plannerProgressLabel", {
                  amount: NumberUtils.formatCurrency(
                    data.occurrence.transactionTotal,
                    currency,
                    preferences.formatLocale,
                  ),
                  percent: new Intl.NumberFormat(preferences.formatLocale, {
                    style: "percent",
                    maximumFractionDigits: 0,
                  }).format(data.progress / 100),
                })}
          </span>
        </div>
      )}
    </div>
  );
}

function GroupHeader({
  data,
  currency,
}: ICellRendererParams<PlannerViewRow> & { currency: string }) {
  const { t } = useTranslation();
  const { preferences } = useLocaleSession();
  const [expanded, setExpanded] = useState(false);
  if (data?.kind !== "header") return null;
  const statistics = (
    <div className="group-stats">
      <div>
        {t("plannerIncomeTotal", {
          amount: NumberUtils.formatCurrency(
            data.income,
            currency,
            preferences.formatLocale,
          ),
        })}
      </div>
      <div>
        {t("plannerExpenseTotal", {
          amount: NumberUtils.formatCurrency(
            data.expense,
            currency,
            preferences.formatLocale,
          ),
        })}
      </div>
      <div>
        <Trans
          i18nKey="plannerNetTotal"
          values={{
            amount: NumberUtils.formatCurrency(
              data.difference,
              currency,
              preferences.formatLocale,
            ),
          }}
          components={{
            amount: (
              <span
                style={{
                  color:
                    data.difference < 0
                      ? "var(--ion-color-danger)"
                      : data.difference > 0
                        ? "var(--ion-color-success)"
                        : undefined,
                }}
              />
            ),
          }}
        />
      </div>
    </div>
  );
  return (
    <>
      <div className="planner-group-header group-header">
        <div className="group-title">
          {plannerHeaderLabel(
            data.grouping,
            data.start,
            t,
            preferences.formatLocale,
            preferences.dateFormat ?? "short",
          )}
        </div>
        <div className="planner-desktop-stats">{statistics}</div>
        <button
          type="button"
          className="mobile-stats-trigger"
          onClick={() => setExpanded(true)}
        >
          <Icon
            ionIcon={data.difference >= 0 ? arrowUpOutline : arrowDownOutline}
            style={{
              color:
                data.difference >= 0
                  ? "var(--ion-color-success)"
                  : "var(--ion-color-danger)",
            }}
            size="16px"
          />
          <span>{t("plannerNetFlow")}</span>
          <Icon
            ionIcon={chevronDownOutline}
            size="16px"
            style={{ opacity: 0.7 }}
          />
        </button>
      </div>
      {expanded && (
        <StandardModalLayout
          isOpen
          title={t("plannerNetFlow")}
          onClose={() => setExpanded(false)}
        >
          {statistics}
        </StandardModalLayout>
      )}
    </>
  );
}

function AmountCell({
  data,
  currency,
}: ICellRendererParams<PlannerViewRow> & { currency: string }) {
  const { preferences } = useLocaleSession();
  const { t } = useTranslation();
  if (data?.kind !== "occurrence") return null;
  const amount = (
    <span className={data.amount < 0 ? "negative-value" : ""}>
      {NumberUtils.formatCurrency(
        data.amount,
        currency,
        preferences.formatLocale,
      )}
    </span>
  );
  if (!data.strikePlannedAmount) return amount;
  return (
    <div className="planner-amount" title={t("plannerAmountHelp")}>
      <span className="planner-original-amount">
        {NumberUtils.formatCurrency(
          data.occurrence.plannedAmount,
          currency,
          preferences.formatLocale,
        )}
      </span>
      {amount}
    </div>
  );
}
function DueCell({ data }: ICellRendererParams<PlannerViewRow>) {
  if (data?.kind !== "occurrence") return null;
  return (
    <div className="planner-due">
      {data.moved ? (
        <>
          <div className="planner-original-date">{data.displayDue}</div>
          <div>{data.displayPayOn}</div>
        </>
      ) : (
        data.displayDue
      )}
    </div>
  );
}

function AccountBalanceHeader({
  account,
  currency,
  disabled,
  onOpen,
}: {
  account: PlannerView["accounts"][number];
  currency: string;
  disabled: boolean;
  onOpen(id: string): void;
}) {
  const { preferences } = useLocaleSession();
  const { t } = useTranslation();
  return (
    <div className="account-balance-header-content">
      <div className="account-name">{account.name}</div>
      <button
        type="button"
        className="account-balance"
        disabled={disabled}
        aria-label={t("plannerOpenAccount", { name: account.name })}
        onClick={() => onOpen(account.id)}
      >
        {NumberUtils.formatCurrency(
          account.balance,
          currency,
          preferences.formatLocale,
        )}
      </button>
    </div>
  );
}

export default function PlannerGrid({
  budgetId,
  rows,
  accounts,
  categories,
  dark,
  currency,
  selected,
  focus,
  onSelect,
  onOpenOccurrence,
  onOpenAccount,
  accountsDisabled,
  settingsOpen,
  onSettingsClose,
  headerSettings,
  movementDisabled,
  movementWritable,
  onReorder,
}: {
  budgetId: string;
  rows: readonly PlannerViewRow[];
  accounts: PlannerView["accounts"];
  categories: readonly CategoryEntity[];
  dark: boolean;
  currency: string;
  selected: string | null;
  focus: PlannerFocusRequest | null;
  onSelect(id: string | null): void;
  onOpenOccurrence(id: string): void;
  onOpenAccount(id: string): void;
  accountsDisabled: boolean;
  settingsOpen: boolean;
  onSettingsClose(): void;
  headerSettings: ReactNode;
  movementDisabled: boolean;
  movementWritable: boolean;
  onReorder(id: string, index: number): Promise<boolean>;
}) {
  const { t } = useTranslation();
  const { session, preferences } = useLocaleSession();
  const grid = useRef<AgGridReact<PlannerViewRow>>(null);
  const rowData = useMemo(() => [...rows], [rows]);
  const [dragging, setDragging] = useState(false);
  const [handleFocus, setHandleFocus] = useState<HandleFocus | null>(null);
  const alive = useRef(true);
  const gesture = useRef<{
    id: string;
    ids: string[];
    apply: typeof onReorder;
  } | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      gesture.current = null;
    };
  }, []);
  useEffect(() => {
    if (!movementWritable) {
      gesture.current = null;
      setDragging(false);
    }
  }, [movementWritable]);
  const step = useCallback(
    (id: string, delta: number) => {
      if (movementDisabled || !alive.current) return;
      void onReorder(id, rows.findIndex((row) => row.id === id) + delta).then(
        (saved) => {
          if (!saved || !alive.current) return;
          onSelect(id);
          let restored = false;
          setHandleFocus({
            id,
            restore(handle) {
              if (restored || !alive.current) return;
              restored = true;
              handle.focus();
            },
          });
        },
      );
    },
    [movementDisabled, onReorder, rows, onSelect],
  );
  const headerRendererParams = useMemo(() => ({ currency }), [currency]);
  const defaultColDef = useMemo<ColDef<PlannerViewRow>>(
    () => ({
      minWidth: 100,
      wrapHeaderText: true,
      autoHeaderHeight: true,
      sortable: false,
      resizable: true,
      suppressHeaderMenuButton: true,
    }),
    [],
  );
  const focusedRevision = useRef<number | null>(null);
  function revealSelection(api: GridApi<PlannerViewRow>) {
    if (
      !focus ||
      api.isDestroyed() ||
      focusedRevision.current === focus.revision
    )
      return;
    const row = api.getRowNode(focus.id);
    if (!row) return;
    api.ensureNodeVisible(row, "middle");
    focusedRevision.current = focus.revision;
  }
  const [mobile, setMobile] = useState(() => window.innerWidth < 768);
  useEffect(() => {
    const media = matchMedia("(max-width: 767px)");
    const update = () => setMobile(media.matches);
    media.addEventListener("change", update);
    update();
    return () => media.removeEventListener("change", update);
  }, []);
  const scope = useMemo(
    () => ({ budgetId, accountIds: accounts.map((account) => account.id) }),
    [budgetId, accounts],
  );
  const layout = useMemo(
    () =>
      resolvePlannerGridPreferences(
        preferences.plannerPreferences ?? {},
        scope,
        mobile,
      ),
    [preferences.plannerPreferences, scope, mobile],
  );
  const {
    ready,
    failed,
    change,
    autoSize,
    measured,
    initialize,
    applyCurrent,
  } = useGridLayout<PlannerViewRow, ResolvedPlannerGrid>({
    layout,
    columns: plannerGridColumns,
    capture: capturePlannerGridMeasurements,
    persist: (next) =>
      session.savePlannerPreferences(
        capturePlannerGridPreferences(
          session.getPreferences().plannerPreferences ?? {},
          scope,
          next,
        ),
      ),
    flex: {
      type: 1.5,
      category: 2,
      name: 3,
      account: 2,
      amount: 1.5,
      due: 2.5,
      status: 1,
      automatic: 1,
      ...Object.fromEntries(
        accounts.map((account) => [`account:${budgetId}:${account.id}`, 2]),
      ),
    },
  });
  const scale = preferences.fontScale ?? 1;
  const colors = useMemo(() => {
    const values = categories.map((category) => ({
      ...category,
      pending: null,
    }));
    const color = createDefaultCategoryColor(values, dark);
    return new Map(values.map((category) => [category.id, color(category)]));
  }, [categories, dark]);
  const columns = useMemo<ColDef<PlannerViewRow>[]>(
    () => [
      {
        colId: "icon",
        headerName: "",
        width: 72 * scale,
        minWidth: 72 * scale,
        maxWidth: 72 * scale,
        suppressMovable: true,
        lockPosition: true,
        lockVisible: true,
        resizable: false,
        cellClass: "icon-cell",
        suppressKeyboardEvent: ({ event }) =>
          event.altKey &&
          (event.key === "ArrowUp" || event.key === "ArrowDown") &&
          event.target instanceof Element &&
          Boolean(event.target.closest(".planner-order-handle")),
        cellRenderer: MoveCell,
        cellRendererParams: {
          colors,
          disabled: movementDisabled,
          focusRequest: handleFocus,
          onSelect,
          onStep: step,
        },
      },
      {
        colId: "type",
        headerName: t("categoryTypeField"),
        flex: 1.5,
        valueGetter: ({ data }) =>
          data?.kind === "occurrence"
            ? t(
                data.occurrence.direction === "income"
                  ? "categoryIncome"
                  : data.occurrence.direction === "transfer"
                    ? "categoryTransfer"
                    : "categoryExpense",
              )
            : "",
      },
      {
        colId: "category",
        headerName: t("gridCategory"),
        flex: 2,
        valueGetter: ({ data }) =>
          data?.kind === "occurrence" ? data.categoryName : "",
      },
      {
        colId: "name",
        headerName: t("flowName"),
        flex: 3,
        minWidth: 200,
        cellRenderer: NameCell,
        cellRendererParams: { currency },
      },
      {
        colId: "account",
        headerName: t("gridAccount"),
        flex: 2,
        valueGetter: ({ data }) =>
          data?.kind === "occurrence" ? data.accountName : "",
      },
      {
        colId: "amount",
        headerName: t("scheduleAmount"),
        flex: 1.5,
        cellClass: "planner-money-cell",
        cellRenderer: AmountCell,
        cellRendererParams: { currency },
      },
      {
        colId: "due",
        headerName: t("plannerDue"),
        flex: 2.5,
        minWidth: 150,
        cellRenderer: DueCell,
      },
      {
        colId: "status",
        headerName: t("plannerPaid"),
        flex: 1,
        cellRenderer: ({ data }: ICellRendererParams<PlannerViewRow>) =>
          data?.kind === "occurrence" &&
          data.occurrence.status === "pending" ? (
            <div className="planner-centered">
              <Icon
                ionIcon={checkmarkOutline}
                size="24px"
                aria-label={t("plannerPaid")}
              />
            </div>
          ) : null,
      },
      {
        colId: "automatic",
        headerName: t("flowAutoPay"),
        flex: 1,
        cellRenderer: ({ data }: ICellRendererParams<PlannerViewRow>) =>
          data?.kind === "occurrence" && data.autoPay ? (
            <Icon ionIcon={syncOutline} aria-label={t("flowAutoPay")} />
          ) : null,
      },
      ...accounts
        .filter((account) =>
          layout.columns.some(
            (column) =>
              column.kind === "account" &&
              column.budgetId === budgetId &&
              column.accountId === account.id,
          ),
        )
        .map((account): ColDef<PlannerViewRow> => ({
          colId: `account:${budgetId}:${account.id}`,
          headerName: `${account.name}\n${NumberUtils.formatCurrency(account.balance, currency, preferences.formatLocale)}`,
          headerClass: "account-balance-header",
          headerComponent: AccountBalanceHeader,
          headerComponentParams: {
            account,
            currency,
            disabled: accountsDisabled,
            onOpen: onOpenAccount,
          },
          flex: 2,
          minWidth: 150,
          valueGetter: ({ data }) =>
            data ? plannerAccountBalance(data, account.id) : null,
          valueFormatter: ({ value }: { value: number | null }) =>
            value === null
              ? ""
              : NumberUtils.formatCurrency(
                  value,
                  currency,
                  preferences.formatLocale,
                ),
          cellClass: ({ value }: { value: number | null }) =>
            value !== null && value < 0
              ? "planner-money-cell negative-value"
              : "planner-money-cell",
        })),
    ],
    [
      accounts,
      budgetId,
      layout,
      accountsDisabled,
      onOpenAccount,
      colors,
      currency,
      preferences.formatLocale,
      scale,
      t,
      movementDisabled,
      handleFocus,
      onSelect,
      step,
    ],
  );
  const labels = useMemo(
    () =>
      Object.fromEntries(
        columns.map((column) => [column.colId!, column.headerName ?? ""]),
      ),
    [columns],
  );
  useEffect(() => {
    const api = grid.current?.api;
    if (!api || api.isDestroyed()) return;
    api.forEachNode((node) => node.setSelected(node.id === selected));
  }, [selected, rows, ready]);
  useEffect(() => {
    const api = grid.current?.api;
    if (api) revealSelection(api);
  }, [focus, rows, ready]);
  return (
    <>
      {failed && !settingsOpen && (
        <div role="alert" className="budget-notice">
          <p>{t("preferences_save", { ns: "errors" })}</p>
          <IonButton onClick={() => change(failed)}>{t("retry")}</IonButton>
        </div>
      )}
      <div
        className={`custom-grid-theme planner-grid${dragging ? " is-dragging" : ""}`}
        aria-label={t("planner")}
      >
        <AgGridReact<PlannerViewRow>
          onGridReady={({ api }) => {
            api.setGridAriaProperty("label", t("planner"));
            initialize(api);
          }}
          onNewColumnsLoaded={({ api }) => applyCurrent(api)}
          onFirstDataRendered={({ api }) => revealSelection(api)}
          onRowDataUpdated={({ api }) => revealSelection(api)}
          ref={grid}
          theme="legacy"
          rowData={rowData}
          columnDefs={columns}
          maintainColumnOrder
          defaultColDef={defaultColDef}
          getRowId={({ data }) => data.id}
          rowHeight={48 * scale}
          headerHeight={48 * scale}
          getRowHeight={({ data }) =>
            (data?.kind === "header" ? 60 : 48) * scale
          }
          isFullWidthRow={({ rowNode }) => rowNode.data?.kind === "header"}
          fullWidthCellRenderer={GroupHeader}
          fullWidthCellRendererParams={headerRendererParams}
          getRowClass={({ data }) =>
            data?.kind === "header" ? "header-row" : ""
          }
          rowSelection={{
            mode: "singleRow",
            checkboxes: false,
            enableClickSelection: false,
            isRowSelectable: ({ data }) => data?.kind === "occurrence",
          }}
          suppressColumnVirtualisation
          animateRows
          rowDragManaged={false}
          onRowDragEnter={({ node }) => {
            if (
              movementDisabled ||
              !alive.current ||
              node.data?.kind !== "occurrence"
            )
              return;
            if (!gesture.current)
              gesture.current = {
                id: node.data.id,
                ids: rows.map((row) => row.id),
                apply: onReorder,
              };
            setDragging(true);
            onSelect(node.data.id);
          }}
          onRowDragLeave={() => {
            // Keep the original callback if the same physical gesture reenters.
            if (alive.current) setDragging(false);
          }}
          onDragStopped={() => {
            gesture.current = null;
            if (alive.current) setDragging(false);
          }}
          onRowDragCancel={() => {
            gesture.current = null;
            if (alive.current) setDragging(false);
          }}
          onRowDragEnd={({ node, overNode }) => {
            const reviewed = gesture.current;
            gesture.current = null;
            if (!alive.current) return;
            setDragging(false);
            if (
              !movementWritable ||
              !reviewed ||
              node.data?.id !== reviewed.id ||
              !overNode?.data
            )
              return;
            const index = reviewed.ids.indexOf(overNode.data.id);
            if (index >= 0) void reviewed.apply(reviewed.id, index);
          }}
          suppressCellFocus={false}
          onRowClicked={({ data }) => {
            if (data?.kind === "occurrence") onSelect(data.id);
          }}
          onRowDoubleClicked={({ data }) => {
            if (data?.kind === "occurrence") onOpenOccurrence(data.id);
          }}
          onCellKeyDown={({ event, data }) => {
            if (
              event instanceof KeyboardEvent &&
              (event.key === "Enter" || event.key === " ") &&
              data?.kind === "occurrence"
            ) {
              event.preventDefault();
              onSelect(data.id);
            }
          }}
          onColumnMoved={(event) => {
            if (event.finished && event.source === "uiColumnMoved")
              measured("order");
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
          layout={{
            sizingMode: layout.sizingMode,
            columns: layout.columns.map((column) => ({
              colId: plannerGridColumnKey(column),
              hide: column.hidden ?? false,
            })),
          }}
          labels={labels}
          onSizingMode={(sizingMode) =>
            change({ ...layout, sizingMode, autoSizedOnce: false })
          }
          onColumnOrder={(from, to) => {
            change(reorderPlannerGridColumns(layout, from, to));
          }}
          onColumnVisibility={(colId, hidden) =>
            change({
              ...layout,
              columns: layout.columns.map((column) =>
                plannerGridColumnKey(column) === colId
                  ? { ...column, hidden }
                  : column,
              ),
            })
          }
          onAutoSize={autoSize}
          onReset={() =>
            change(
              resetPlannerGridLayout(
                preferences.plannerPreferences ?? {},
                scope,
                mobile,
              ),
            )
          }
          onClose={onSettingsClose}
          additionalTabs={[
            {
              id: "headers",
              label: t("plannerRowHeaders"),
              content: headerSettings,
            },
          ]}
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
