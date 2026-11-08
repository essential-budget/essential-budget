import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IonButton, IonIcon } from "@ionic/react";
import {
  addOutline,
  checkmarkCircleOutline,
  pencilOutline,
  refreshOutline,
} from "ionicons/icons";
import { Trash } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  categoryTree,
  createDefaultCategoryColor,
  errorTranslationKey,
  type BrowserSession,
  type CategoryCollection,
  type CategoryEntity,
  type CategoryViewRow,
  type CollectionConvergence,
} from "@essential-budget/platform";
import {
  CategoryDragTree,
  CategoryDragGroup,
  CategoryDragRow,
} from "./CategoryDragTree.js";
import { CategoryDeleteDialog } from "./CategoryDeleteDialog.js";
import { CategoryFormDialog } from "./CategoryFormDialog.js";
import { OverflowToolbar } from "./components/OverflowToolbar.js";
import { EmptyListMessage } from "./components/EmptyListMessage.js";
import { BudgetIcon } from "./components/BudgetIcon.js";
import { useApiRequest } from "./useApiRequest.js";
import "./components/SetupEmptyState.scss";
import "./CategoriesPage.scss";

function LiveStatus({ convergence }: { convergence: CollectionConvergence }) {
  const state = useSyncExternalStore(
    convergence.subscribe,
    convergence.getSnapshot,
  );
  const { t } = useTranslation();
  return state.error ? (
    <div role="status" className="budget-notice">
      <p>{t("liveUpdatesInterrupted")}</p>
      <IonButton onClick={convergence.retry}>{t("retry")}</IonButton>
    </div>
  ) : null;
}

export function CategoriesView({
  controller,
  store,
  query,
  convergence,
  onFilteredCount,
}: {
  controller: BrowserSession;
  store: CategoryCollection;
  query: string;
  convergence: CollectionConvergence | null;
  onFilteredCount(count: number): void;
}) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { t } = useTranslation();
  const { request } = useApiRequest();
  const [deleting, setDeleting] = useState<Readonly<CategoryEntity> | null>(
    null,
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{
    category: Readonly<CategoryEntity> | null;
    parent: Readonly<CategoryEntity> | null;
  } | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [dark, setDark] = useState(() =>
    document.documentElement.classList.contains("ion-palette-dark"),
  );
  const [orderConflict, setOrderConflict] = useState(false);
  const suppressInteractionUntil = useRef(0);
  const onDragInteraction = useCallback((active: boolean, id?: string) => {
    suppressInteractionUntil.current = active
      ? Infinity
      : performance.now() + 350;
    if (active && id) setSelected(id);
    lastTap.current = null;
  }, []);
  const lastTap = useRef<{ id: string; at: number } | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() =>
      setDark(root.classList.contains("ion-palette-dark")),
    );
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  const searching = Boolean(query.trim());
  useEffect(() => {
    setCollapsed(new Set());
  }, [searching]);
  const tree = categoryTree(state.rows, query);
  useEffect(() => {
    onFilteredCount(tree.matched);
  }, [tree.matched, onFilteredCount]);
  const color = useMemo(
    () => createDefaultCategoryColor(state.rows, dark),
    [state.rows, dark],
  );
  const row = state.confirmed.find((value) => value.id === selected);
  const writable = state.permission === "owner" || state.permission === "edit";
  const blocked =
    state.closed ||
    state.permission === null ||
    state.recoveryError ||
    state.pending.length > 0;
  const open = (id: string) => {
    const category = state.confirmed.find((value) => value.id === id);
    if (category && !blocked) {
      setSelected(category.id);
      setDialog({ category, parent: null });
    }
  };
  const toggle = (id: string) =>
    setSelected((value) => (value === id ? null : id));
  const collapse = (id: string) =>
    setCollapsed((prior) => {
      const next = new Set(prior);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const renderRow = (
    category: CategoryViewRow,
    depth: number,
    hasChildren: boolean,
  ) => (
    <CategoryDragRow
      key={category.id}
      id={category.id}
      depth={depth}
      disabled={!writable || Boolean(blocked)}
    >
      {(handle) => (
        <div
          className={`tree-item${selected === category.id ? " selected" : ""}`}
          role="treeitem"
          tabIndex={0}
          aria-label={category.name}
          aria-level={depth + 1}
          aria-selected={selected === category.id}
          {...(hasChildren
            ? { "aria-expanded": !collapsed.has(category.id) }
            : {})}
          onClick={() => {
            // A touch opening can be followed by a compatibility click on the row.
            if (
              !dialog &&
              !deleting &&
              performance.now() > suppressInteractionUntil.current
            )
              toggle(category.id);
          }}
          onDoubleClick={() => open(category.id)}
          onPointerUp={(event) => {
            if (
              event.pointerType !== "touch" ||
              performance.now() < suppressInteractionUntil.current
            )
              return;
            const now = performance.now();
            if (
              lastTap.current?.id === category.id &&
              now - lastTap.current.at < 350
            ) {
              lastTap.current = null;
              open(category.id);
            } else lastTap.current = { id: category.id, at: now };
          }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === "Enter") {
              event.preventDefault();
              open(category.id);
            }
            if (event.key === " ") {
              event.preventDefault();
              toggle(category.id);
            }
            if (
              hasChildren &&
              ((event.key === "ArrowRight" && collapsed.has(category.id)) ||
                (event.key === "ArrowLeft" && !collapsed.has(category.id)))
            ) {
              event.preventDefault();
              collapse(category.id);
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const items = [
                ...(event.currentTarget
                  .closest(".tree-container")
                  ?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []),
              ];
              items[
                items.indexOf(event.currentTarget) +
                  (event.key === "ArrowDown" ? 1 : -1)
              ]?.focus();
            }
          }}
        >
          <button
            {...handle}
            type="button"
            className={`tree-action category-tree-icon${writable && !blocked ? " category-drag-handle" : ""}`}
            aria-label={t("selectCategory", { name: category.name })}
          >
            <BudgetIcon
              name={category.iconName ?? "FolderKanban"}
              color={color(category)}
            />
          </button>
          {hasChildren && (
            <button
              type="button"
              className={`tree-action collapse${collapsed.has(category.id) ? " collapsed" : ""}`}
              aria-label={t(
                collapsed.has(category.id)
                  ? "expandCategory"
                  : "collapseCategory",
                { name: category.name },
              )}
              onClick={(event) => {
                event.stopPropagation();
                collapse(category.id);
              }}
              onPointerUp={(event) => event.stopPropagation()}
            >
              <svg width="10" viewBox="0 0 70 41" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M30.76 39.2402C31.885 40.3638 33.41 40.995 35 40.995C36.59 40.995 38.115 40.3638 39.24 39.2402L68.24 10.2402C69.2998 9.10284 69.8768 7.59846 69.8494 6.04406C69.822 4.48965 69.1923 3.00657 68.093 1.90726C66.9937 0.807959 65.5106 0.178263 63.9562 0.150837C62.4018 0.123411 60.8974 0.700397 59.76 1.76024L35 26.5102L10.24 1.76024C9.10259 0.700397 7.59822 0.123411 6.04381 0.150837C4.4894 0.178263 3.00632 0.807959 1.90702 1.90726C0.807714 3.00657 0.178019 4.48965 0.150593 6.04406C0.123167 7.59846 0.700153 9.10284 1.75999 10.2402L30.76 39.2402Z"
                />
              </svg>
            </button>
          )}
          <span className="text">{category.name}</span>
        </div>
      )}
    </CategoryDragRow>
  );
  const groups = query.trim()
    ? [{ label: "searchResults" as const, items: tree.items, header: false }]
    : [
        {
          label: "categoryIncomeGroup" as const,
          items: tree.items.filter((item) => item.row.type === "income"),
          header: true,
        },
        {
          label: "categoryTransferGroup" as const,
          items: tree.items.filter((item) => item.row.type === "transfer"),
          header: true,
        },
        {
          label: "categoryExpenseGroup" as const,
          items: tree.items.filter((item) => item.row.type === "expense"),
          header: true,
        },
      ];
  return (
    <div className="page-layout categories-page-layout">
      <OverflowToolbar
        leftItems={[
          {
            id: "refresh",
            ionIcon: refreshOutline,
            label: t("refreshCategories"),
            disabled:
              state.refreshing ||
              state.pending.some((value) => value.status === "saving"),
            onClick: () => {
              void request(store.refresh, { context: t("refreshCategories") });
            },
          },
        ]}
        rightItems={[
          {
            id: "create",
            ionIcon: addOutline,
            label: t("createCategory"),
            disabled: !writable || blocked,
            onClick: () => setDialog({ category: null, parent: row ?? null }),
          },
          {
            id: "edit",
            ionIcon: pencilOutline,
            label: t(writable ? "editCategory" : "viewCategory"),
            disabled: !row || blocked,
            onClick: () => {
              if (row) open(row.id);
            },
          },
          {
            id: "delete",
            icon: Trash,
            label: t("deleteCategory"),
            disabled: !writable || !row || blocked,
            onClick: () => {
              if (row) setDeleting(row);
            },
          },
        ]}
      />
      {convergence && <LiveStatus convergence={convergence} />}
      {orderConflict && (
        <p role="status" className="budget-notice">
          {t("categoryOrderConflict")}
        </p>
      )}
      {state.recoveryError && (
        <div role="alert" className="budget-notice">
          <p>{t("budgetRecoveryError")}</p>
          <IonButton onClick={store.recover}>{t("retry")}</IonButton>
        </div>
      )}
      {state.error && (
        <p role="alert" className="budget-notice">
          {t(errorTranslationKey(state.error), { ns: "errors" })}
        </p>
      )}
      {state.pending
        .filter((value) => value.status === "uncertain")
        .map((value) => (
          <div role="status" className="budget-notice" key={value.requestId}>
            <p>
              {t(
                value.operation === "category.delete"
                  ? "categoryDeleteUnconfirmed"
                  : "categoryUnconfirmed",
              )}
            </p>
            <IonButton
              disabled={state.recoveryError}
              onClick={() => {
                void request(() => store.retry(value.requestId), {
                  context: t("retry"),
                });
              }}
            >
              {t("retry")}
            </IonButton>
          </div>
        ))}
      {state.rows.length === 0 && !query.trim() && (
        <div className="setup-empty-state">
          <h2 className="setup-empty-state__title">
            {t("categoriesEmptyTitle")}
          </h2>
          <p className="setup-empty-state__description">
            {t("categoriesEmptyDescription")}
          </p>
          <div className="setup-empty-state__why">
            <IonIcon
              icon={checkmarkCircleOutline}
              className="setup-empty-state__why-icon"
              aria-hidden="true"
            />
            <p>{t("categoriesEmptyWhy")}</p>
          </div>
          <div className="setup-empty-state__examples">
            <p className="setup-empty-state__examples-title">
              {t("setupExamples")}
            </p>
            <ul>
              <li>{t("categoryExampleHousing")}</li>
              <li>{t("categoryExampleTransport")}</li>
              <li>{t("categoryExampleFood")}</li>
              <li>{t("categoryExampleIncome")}</li>
            </ul>
          </div>
        </div>
      )}
      {tree.items.length === 0 && query.trim() && (
        <EmptyListMessage
          title={t("searchResults")}
          description={t("noCategoryResults")}
          testId="category-empty-search"
        />
      )}
      {tree.items.length > 0 && (
        <CategoryDragTree
          key={`${query}:${state.permission}:${state.closed}:${Boolean(dialog || deleting)}`}
          rows={state.confirmed}
          visibleIds={groups.flatMap((group) =>
            group.items.flatMap((item) => [
              item.row.id,
              ...(!collapsed.has(item.row.id)
                ? item.children.map((child) => child.id)
                : []),
            ]),
          )}
          disabled={
            !writable || Boolean(blocked) || Boolean(dialog || deleting)
          }
          onInteraction={onDragInteraction}
          onOrder={(category, order) => {
            setOrderConflict(false);
            void request(
              () =>
                store.mutate({
                  command: "category.reorder",
                  requestId: crypto.randomUUID(),
                  budgetId: state.budgetId,
                  categoryId: category.id,
                  type: category.type,
                  order,
                }),
              {
                context: t("categoryReorder"),
                onError: (error) => {
                  if (error.code === "version_conflict") {
                    setOrderConflict(true);
                    void request(store.refresh, {
                      context: t("refreshCategories"),
                    });
                  }
                },
              },
            );
          }}
        >
          {(activeId, projectedDepth) => (
            <div className="tree-container">
              {groups
                .filter((group) => group.items.length > 0)
                .map((group) => (
                  <div className="category-tree-section" key={group.label}>
                    <div
                      className={`sortable-tree-wrapper ${dark ? "dark-theme" : "light-theme"}`}
                    >
                      {group.header && (
                        <div className="sortable-tree-header">
                          <div className="sortable-tree-header-text">
                            {t(group.label)}
                          </div>
                        </div>
                      )}
                      <CategoryDragGroup
                        ids={group.items.flatMap((item) => [
                          item.row.id,
                          ...(!collapsed.has(item.row.id) &&
                          item.row.id !== activeId
                            ? item.children.map((child) => child.id)
                            : []),
                        ])}
                      >
                        <ul role="tree" aria-label={t(group.label)}>
                          {group.items.flatMap((item) => [
                            renderRow(
                              item.row,
                              item.row.id === activeId
                                ? (projectedDepth ?? 0)
                                : 0,
                              item.children.length > 0,
                            ),
                            ...(!collapsed.has(item.row.id) &&
                            item.row.id !== activeId
                              ? item.children.map((child) =>
                                  renderRow(
                                    child,
                                    child.id === activeId
                                      ? (projectedDepth ?? 1)
                                      : 1,
                                    false,
                                  ),
                                )
                              : []),
                          ])}
                        </ul>
                      </CategoryDragGroup>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </CategoryDragTree>
      )}
      {dialog && (
        <CategoryFormDialog
          key={dialog.category?.id ?? "create"}
          store={store}
          category={dialog.category}
          parent={dialog.parent}
          dark={dark}
          onClose={() => setDialog(null)}
          {...(dialog.category
            ? {
                onDelete: () => {
                  setDeleting(dialog.category);
                  setDialog(null);
                },
              }
            : {})}
        />
      )}
      {deleting && (
        <CategoryDeleteDialog
          controller={controller}
          store={store}
          category={deleting}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
