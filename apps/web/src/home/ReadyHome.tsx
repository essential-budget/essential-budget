import { useEffect, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  calculatorOutline,
  lockClosedOutline,
  peopleOutline,
  receiptOutline,
  cartOutline,
  restaurantOutline,
  colorPaletteOutline,
  brushOutline,
  notificationsOutline,
} from "ionicons/icons";
import {
  errorTranslationKey,
  homeBudgetLink,
  type BudgetCollection,
  type HomeDashboardSession,
  type HomeDashboardResult,
} from "@essential-budget/platform";
import { useNavigation } from "../useNavigation.js";
import { useLocaleSession } from "../LocaleProvider.js";
import HomeCard from "./HomeCard.js";
import { BudgetClickSettingsModal } from "./BudgetClickSettingsModal.js";

export function ReadyHome({
  ready,
}: {
  ready: {
    budgets: Pick<BudgetCollection, "getSnapshot" | "subscribe" | "refresh">;
    home: Pick<
      HomeDashboardSession,
      "getSnapshot" | "subscribe" | "refresh" | "close"
    >;
  };
}) {
  const { budgets, home } = ready;
  const budgetState = useSyncExternalStore(
    budgets.subscribe,
    budgets.getSnapshot,
  );
  const homeState = useSyncExternalStore(home.subscribe, home.getSnapshot);
  const { preferences } = useLocaleSession(),
    { t } = useTranslation(),
    { navigate } = useNavigation();
  const active = useLocation().pathname === "/";
  const [settings, setSettings] = useState(false);
  useEffect(() => {
    if (!active) {
      setSettings(false);
      home.close();
      return;
    }
    void home.refresh().catch(() => {});
    return () => home.close();
  }, [
    active,
    home,
    budgets,
    budgetState.readGeneration,
    budgetState.scopeRevision,
  ]);
  const names = new Map(
    budgetState.rows
      .filter((row) => row.pending === null)
      .map((row) => [row.id, row.name]),
  );
  const summary = homeState.summary;
  const recentItems = (
    rows: HomeDashboardResult["recentReceipts"] | undefined,
  ) =>
    rows === undefined
      ? null
      : rows
          .filter((row) => names.has(row.budgetId))
          .map((row) => ({
            id: row.id,
            label: row.label ?? t("homeReceipt"),
            sublabel: names.get(row.budgetId)!,
          }));
  const receiptItems = recentItems(summary?.recentReceipts),
    listItems = recentItems(summary?.recentShoppingLists),
    recipeItems = recentItems(summary?.recentRecipes);
  const error = homeState.error
    ? {
        errorMessage: t(errorTranslationKey(homeState.error), { ns: "errors" }),
        ...(homeState.error.retryable
          ? {
              onRetry: () => {
                void home.refresh().catch(() => {});
              },
            }
          : {}),
      }
    : {};
  const later = t("homeLaterFeature");
  const noAction = () => {};
  const availableBudget = budgetState.rows.find((row) => row.pending === null);
  const unsupported = availableBudget
    ? homeBudgetLink(availableBudget.id, preferences.budgetDestination)
        .unavailable
    : false;
  return (
    <>
      <HomeCard
        title={t("budgets")}
        icon={calculatorOutline}
        count={budgetState.rows.length}
        items={budgetState.rows.map((row) => ({
          id: row.id,
          label: row.name,
          disabled: row.pending !== null,
          icon:
            budgetState.details[row.id]?.sharingMode === "personal"
              ? lockClosedOutline
              : budgetState.details[row.id]?.sharingMode === "shared"
                ? peopleOutline
                : calculatorOutline,
        }))}
        emptyTitle={t("noBudgets")}
        emptyMessage={t("noBudgetsHelp")}
        ariaLabel={t("budgets")}
        onHeaderClick={() => navigate("/budgets")}
        onItemClick={(item) => {
          if (
            budgetState.rows.some(
              (row) => row.id === item.id && row.pending === null,
            )
          )
            navigate(
              homeBudgetLink(item.id, preferences.budgetDestination).path,
            );
        }}
        onSettingsClick={() => setSettings(true)}
        settingsLabel={t("homeBudgetSettings")}
        emptyActionLabel={t("createBudget")}
        onEmptyAction={() => navigate("/budgets")}
        {...(unsupported ? { notice: t("homeDestinationUnavailable") } : {})}
        {...(budgetState.error
          ? {
              errorMessage: t(errorTranslationKey(budgetState.error), {
                ns: "errors",
              }),
              ...(budgetState.error.retryable
                ? {
                    onRetry: () => {
                      void budgets.refresh().catch(() => {});
                    },
                  }
                : {}),
            }
          : {})}
      />
      <HomeCard
        title={t("homeRecentReceipts")}
        icon={receiptOutline}
        items={receiptItems}
        {...(receiptItems ? { count: receiptItems.length } : {})}
        emptyTitle={t("homeNoReceipts")}
        emptyMessage={t("homeReceiptsHelp")}
        ariaLabel={t("homeRecentReceipts")}
        onItemClick={noAction}
        onHeaderClick={noAction}
        disabledMessage={later}
        {...error}
      />
      <HomeCard
        title={t("homeRecentShoppingLists")}
        icon={cartOutline}
        items={listItems}
        {...(listItems ? { count: listItems.length } : {})}
        emptyTitle={t("homeNoShoppingLists")}
        emptyMessage={t("homeShoppingListsHelp")}
        ariaLabel={t("homeRecentShoppingLists")}
        onItemClick={noAction}
        onHeaderClick={noAction}
        disabledMessage={later}
        {...error}
      />
      <HomeCard
        title={t("homeRecentRecipes")}
        icon={restaurantOutline}
        items={recipeItems}
        {...(recipeItems ? { count: recipeItems.length } : {})}
        emptyTitle={t("homeNoRecipes")}
        emptyMessage={t("homeRecipesHelp")}
        ariaLabel={t("homeRecentRecipes")}
        onItemClick={noAction}
        onHeaderClick={noAction}
        disabledMessage={later}
        {...error}
      />
      <HomeCard
        title={t("homeThemes")}
        icon={colorPaletteOutline}
        items={
          summary?.themes.map((row) => ({ id: row.id, label: row.name })) ??
          null
        }
        {...(summary ? { count: summary.themes.length } : {})}
        emptyTitle={t("homeNoThemes")}
        emptyMessage={t("homeThemesHelp")}
        ariaLabel={t("homeThemes")}
        onItemClick={noAction}
        onHeaderClick={noAction}
        disabledMessage={later}
        {...error}
      />
      <HomeCard
        title={t("homeIconSets")}
        icon={brushOutline}
        items={
          summary?.iconSets.map((row) => ({ id: row.id, label: row.name })) ??
          null
        }
        {...(summary ? { count: summary.iconSets.length } : {})}
        emptyTitle={t("homeNoIconSets")}
        emptyMessage={t("homeIconSetsHelp")}
        ariaLabel={t("homeIconSets")}
        onItemClick={noAction}
        onHeaderClick={noAction}
        disabledMessage={later}
        {...error}
      />
      <HomeCard
        title={t("homeNotifications")}
        icon={notificationsOutline}
        items={[]}
        emptyTitle={t("homeNotifications")}
        emptyMessage={t("homeNotificationsHelp")}
        ariaLabel={t("homeNotifications")}
        onItemClick={noAction}
        onHeaderClick={noAction}
        disabledMessage={later}
      />
      {active && settings && (
        <BudgetClickSettingsModal onClose={() => setSettings(false)} />
      )}
    </>
  );
}
