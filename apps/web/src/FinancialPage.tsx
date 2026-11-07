import { useEffect, useState, useSyncExternalStore } from "react";
import {
  IonButton,
  IonContent,
  IonPage,
  IonSegment,
  IonSegmentButton,
  IonLabel,
} from "@ionic/react";
import { useLocation, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  platformError,
  type BrowserSession,
} from "@essential-budget/platform";
import {
  useBrowserSession,
  useBrowserSnapshot,
} from "./BrowserSessionProvider.js";
import { useNavigation } from "./useNavigation.js";
import { useApiRequest } from "./useApiRequest.js";
import { SessionHome } from "./SessionHome.js";
import { AppHeader } from "./components/AppHeader.js";
import { DelayedSpinner } from "./components/DelayedSpinner.js";
import { CategoriesView } from "./CategoriesView.js";
import { FlowsView } from "./FlowsView.js";
import { AccountsView } from "./AccountsView.js";

function ActiveFinancial({
  controller,
  ready,
  budgetId,
  active,
  kind,
}: {
  controller: BrowserSession;
  ready: ReturnType<BrowserSession["ready"]>;
  budgetId: string;
  active: boolean;
  kind: "accounts" | "categories" | "flows";
}) {
  const {
    budgetEntry,
    budgetAccounts,
    budgetCategories,
    budgetFlows,
    budgetNavigation,
    budgets,
  } = ready;
  const entry = useSyncExternalStore(
    budgetEntry.subscribe,
    budgetEntry.getSnapshot,
  );
  const accountOwner = useSyncExternalStore(
    budgetAccounts.subscribe,
    budgetAccounts.getSnapshot,
  );
  const categoryOwner = useSyncExternalStore(
    budgetCategories.subscribe,
    budgetCategories.getSnapshot,
  );
  const flowOwner = useSyncExternalStore(
    budgetFlows.subscribe,
    budgetFlows.getSnapshot,
  );
  const owner =
    kind === "accounts"
      ? accountOwner
      : kind === "categories"
        ? categoryOwner
        : flowOwner;
  const nav = useSyncExternalStore(
    budgetNavigation.subscribe,
    budgetNavigation.getSnapshot,
  );
  const collection = useSyncExternalStore(
    budgets.subscribe,
    budgets.getSnapshot,
  );
  const { t } = useTranslation();
  const { navigate } = useNavigation();
  const { request } = useApiRequest();
  const [query, setQuery] = useState("");
  const [filteredCount, setFilteredCount] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [opening, setOpening] = useState(false);
  const budget = collection.rows.find(
    (row) => row.id === budgetId && !row.pending,
  );
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setOpening(true);
    setError(null);
    const open = async () => {
      const before = budgetNavigation.getSnapshot();
      if (before.recoveryError || before.pending.length)
        throw platformError("retry_later");
      await Promise.all([
        !before.confirmed || attempt > 0
          ? budgetNavigation.refresh()
          : Promise.resolve(),
        budgets
          .getSnapshot()
          .rows.some((row) => row.id === budgetId && !row.pending)
          ? Promise.resolve()
          : budgets.refresh(),
      ]);
      if (cancelled) return;
      if (
        !budgets
          .getSnapshot()
          .rows.some((row) => row.id === budgetId && !row.pending)
      )
        throw platformError("not_found");
      const current = budgetNavigation.getSnapshot();
      if (current.closed) throw platformError("cancelled");
      if (current.recoveryError || current.pending.length || !current.confirmed)
        throw platformError("retry_later");
      if (current.confirmed.selectedBudgetId !== budgetId) {
        await budgetNavigation.mutate({
          command: "budget.select",
          requestId: crypto.randomUUID(),
          expectedVersion: current.confirmed.version,
          budgetId,
        });
      }
      if (cancelled) return;
      const prior = budgetEntry.getSnapshot();
      if (prior.status !== "ready" || prior.budgetId !== budgetId)
        await budgetEntry.open(budgetId);
    };
    void open()
      .catch((failure: unknown) => {
        if (!cancelled) setError(failure);
      })
      .finally(() => {
        if (!cancelled) setOpening(false);
      });
    return () => {
      cancelled = true;
      // Ionic retains pages in its outlet; route visibility owns the financial lifetime.
      if (budgetEntry.getSnapshot().budgetId === budgetId) budgetEntry.close();
    };
  }, [active, budgetId, budgetEntry, budgetNavigation, budgets, attempt]);
  const retry = () => setAttempt((value) => value + 1);
  if (!active) return null;
  const failure = error ?? entry.error;
  const usable =
    !opening &&
    entry.status === "ready" &&
    owner.budgetId === budgetId &&
    owner.collection &&
    accountOwner.collection &&
    categoryOwner.collection &&
    flowOwner.collection &&
    budget;
  return (
    <>
      <AppHeader
        featureName={t(kind)}
        contextName={budget?.name}
        onSearch={setQuery}
        searchQuery={query}
        filteredCount={filteredCount}
        additionalToolbar={
          <IonSegment
            value={kind}
            onIonChange={(event) => {
              const next = event.detail.value;
              if (
                (next === "accounts" ||
                  next === "categories" ||
                  next === "flows") &&
                next !== kind
              )
                navigate(`/budgets/${budgetId}/${next}`);
            }}
          >
            <IonSegmentButton value="accounts">
              <IonLabel>{t("accounts")}</IonLabel>
            </IonSegmentButton>
            <IonSegmentButton value="categories">
              <IonLabel>{t("categories")}</IonLabel>
            </IonSegmentButton>
            <IonSegmentButton value="flows">
              <IonLabel>{t("flows")}</IonLabel>
            </IonSegmentButton>
          </IonSegment>
        }
      />
      <IonContent role="main">
        {nav.recoveryError && (
          <div role="alert" className="budget-notice">
            <p>{t("budgetRecoveryError")}</p>
            <IonButton
              onClick={() => {
                budgetNavigation.recover();
                retry();
              }}
            >
              {t("retry")}
            </IonButton>
          </div>
        )}
        {nav.pending
          .filter((pending) => pending.status === "uncertain")
          .map((pending) => (
            <div
              role="status"
              className="budget-notice"
              key={pending.requestId}
            >
              <p>{t("budgetUnconfirmed")}</p>
              <IonButton
                disabled={nav.recoveryError}
                onClick={() => {
                  void request(
                    () => budgetNavigation.retry(pending.requestId),
                    { context: t("retry"), onSuccess: retry },
                  );
                }}
              >
                {t("retry")}
              </IonButton>
            </div>
          ))}
        {failure && (
          <div role="alert" className="budget-notice">
            <p>{t(errorTranslationKey(failure), { ns: "errors" })}</p>
            <IonButton
              disabled={
                opening ||
                nav.pending.some((pending) => pending.status === "saving")
              }
              onClick={retry}
            >
              {t("retry")}
            </IonButton>
            <IonButton fill="clear" onClick={() => navigate("/budgets")}>
              {t("backToBudgets")}
            </IonButton>
          </div>
        )}
        {usable ? (
          kind === "accounts" ? (
            <AccountsView
              controller={controller}
              key={budgetId + ":" + entry.entry!.scopeRevision}
              store={accountOwner.collection!}
              convergence={accountOwner.convergence}
              currency={budget.currency}
              query={query}
              onFilteredCount={setFilteredCount}
            />
          ) : kind === "categories" ? (
            <CategoriesView
              controller={controller}
              key={budgetId + ":" + entry.entry!.scopeRevision}
              store={categoryOwner.collection!}
              convergence={categoryOwner.convergence}
              query={query}
              onFilteredCount={setFilteredCount}
            />
          ) : (
            <FlowsView
              controller={controller}
              key={budgetId + ":" + entry.entry!.scopeRevision}
              store={flowOwner.collection!}
              accountStore={accountOwner.collection!}
              categoryStore={categoryOwner.collection!}
              convergence={flowOwner.convergence}
              currency={budget.currency}
              query={query}
              onFilteredCount={setFilteredCount}
            />
          )
        ) : (
          !failure && (
            <DelayedSpinner
              inline
              message={t(
                kind === "accounts"
                  ? "accountOpening"
                  : kind === "categories"
                    ? "categoryOpening"
                    : "flowOpening",
              )}
            />
          )
        )}
      </IonContent>
    </>
  );
}
function FinancialSession({
  controller,
  budgetId,
  active,
  kind,
}: {
  controller: BrowserSession;
  budgetId: string;
  active: boolean;
  kind: "accounts" | "categories" | "flows";
}) {
  const state = useBrowserSnapshot(controller);
  const { t } = useTranslation();
  return state.status === "ready" ? (
    <ActiveFinancial
      key={budgetId}
      controller={controller}
      ready={controller.ready()}
      budgetId={budgetId}
      active={active}
      kind={kind}
    />
  ) : (
    <>
      <AppHeader contextName={t(kind)} />
      <IonContent role="main">
        <SessionHome controller={controller} />
      </IonContent>
    </>
  );
}
export function FinancialPage({
  kind,
}: {
  kind: "accounts" | "categories" | "flows";
}) {
  const browser = useBrowserSession();
  const { budgetId } = useParams<{ budgetId: string }>();
  const location = useLocation();
  const active = location.pathname === `/budgets/${budgetId}/${kind}`;
  return (
    <IonPage>
      {browser && (
        <FinancialSession
          controller={browser.controller}
          budgetId={budgetId}
          active={active}
          kind={kind}
        />
      )}
    </IonPage>
  );
}
