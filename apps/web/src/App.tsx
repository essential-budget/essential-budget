import { OwnerRecoveryPage } from "./OwnerRecoveryPage.js";
import { GroupMemberResetPage } from "./GroupMemberResetPage.js";
import { MemberResetPage } from "./MemberResetPage.js";
import { NotificationCenter } from "./NotificationCenter.js";
import { NotificationsPage } from "./NotificationsPage.js";
import { BalanceChangeToastMount } from "./BalanceChangeToast.js";
import type { BrowserArchiveMaintenance } from "@essential-budget/platform/browser-archive-maintenance";
import { ArchiveMaintenanceStatus } from "./ArchiveMaintenanceStatus.js";
import type { PwaSession } from "./pwa-session.js";
import { PwaStatus } from "./PwaStatus.js";
import { IonApp, IonContent, IonPage, IonRouterOutlet } from "@ionic/react";
import { IonReactRouter } from "@ionic/react-router";
import { Route, Redirect } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { Runtime } from "@essential-budget/platform";
import type { LocaleSession } from "./localization.js";
import { LocaleProvider, useLocaleSession } from "./LocaleProvider.js";
import { AppHeader } from "./components/AppHeader.js";
import { PreferencesPage } from "./PreferencesPage.js";
import "./home/HomePage.scss";
import { useBrowserSession } from "./BrowserSessionProvider.js";
import { SessionHome } from "./SessionHome.js";
import { FlowsPage } from "./FlowsPage.js";
import { BudgetOpenPage } from "./BudgetOpenPage.js";
import { PlannerPage } from "./PlannerPage.js";
import { HistoryPage } from "./HistoryPage.js";
import { ReportsPage } from "./ReportsPage.js";
import { CategoriesPage } from "./CategoriesPage.js";
import { AccountsPage } from "./AccountsPage.js";
import { BudgetsPage } from "./BudgetsPage.js";
import { GroupPage } from "./GroupPage.js";
import { GroupLinkLifetime } from "./GroupLinkLifetime.js";
import { GroupInvitationsPage } from "./GroupInvitationsPage.js";
import { InvitationsPage } from "./InvitationsPage.js";
import { BudgetSharingPage } from "./BudgetSharingPage.js";
import { BudgetSharingRequestsPage } from "./BudgetSharingRequestsPage.js";

function HomePage() {
  const { t } = useTranslation();
  const { session } = useLocaleSession();
  const browser = useBrowserSession();
  return (
    <IonPage>
      <AppHeader contextName={t("dashboard")} />
      <IonContent role="main">
        <div className="home-page">
          {session.readFailed && (
            <p role="alert">{t("preferences_load", { ns: "errors" })}</p>
          )}
          <div className="home-cards-grid">
            {browser && <SessionHome controller={browser.controller} />}
          </div>
        </div>
      </IonContent>
    </IonPage>
  );
}

export function App({
  runtime,
  session,
  pwa,
  maintenance,
}: {
  runtime: Runtime;
  session: LocaleSession;
  pwa?: PwaSession | undefined;
  maintenance?: BrowserArchiveMaintenance | undefined;
}) {
  return (
    <LocaleProvider session={session}>
      <IonApp data-runtime={runtime}>
        {pwa && <PwaStatus session={pwa} />}
        {maintenance && <ArchiveMaintenanceStatus controller={maintenance} />}
        <IonReactRouter>
          <GroupLinkLifetime />
          <NotificationCenter pwa={pwa}>
            <BalanceChangeToastMount />
            <IonRouterOutlet>
              <Route exact path="/" component={HomePage} />
              <Route exact path="/groups" component={GroupPage} />
              <Route
                exact
                path="/group-member-recovery"
                component={GroupMemberResetPage}
              />
              <Route exact path="/reset-password" component={MemberResetPage} />
              <Route
                exact
                path="/owner-recovery"
                component={OwnerRecoveryPage}
              />
              <Route
                exact
                path="/group-invitations"
                component={GroupInvitationsPage}
              />
              <Route exact path="/invitations" component={InvitationsPage} />
              <Route
                exact
                path="/notifications"
                component={NotificationsPage}
              />
              <Route
                exact
                path="/sharing-requests"
                component={BudgetSharingRequestsPage}
              />
              <Route
                exact
                path="/budgets/:budgetId/sharing"
                component={BudgetSharingPage}
              />
              <Route
                exact
                path="/budgets/:budgetId/accounts"
                component={AccountsPage}
              />
              <Route
                exact
                path="/budgets/:budgetId/categories"
                component={CategoriesPage}
              />
              <Route
                exact
                path="/budgets/:budgetId/flows"
                component={FlowsPage}
              />
              <Route
                exact
                path="/budgets/:budgetId/open"
                component={BudgetOpenPage}
              />
              <Route
                exact
                path="/budgets/:budgetId/history"
                component={HistoryPage}
              />
              <Route exact path="/budgets" component={BudgetsPage} />
              <Route
                path="/budgets/:budgetId/reports"
                component={ReportsPage}
              />
              <Route
                path="/budgets/:budgetId/planner"
                component={PlannerPage}
              />
              <Route exact path="/preferences" component={PreferencesPage} />
              <Route exact path="/user/settings" component={PreferencesPage} />
              <Redirect to="/" />
            </IonRouterOutlet>
          </NotificationCenter>
        </IonReactRouter>
      </IonApp>
    </LocaleProvider>
  );
}
