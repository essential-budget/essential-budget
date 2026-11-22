import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type {
  BrowserSession,
  BudgetSharingSession,
  BudgetCollection,
  SessionContext,
} from "@essential-budget/platform";
import {
  useBrowserSession,
  useBrowserSnapshot,
} from "./BrowserSessionProvider.js";
import { SessionHome } from "./SessionHome.js";

type SharingReady = {
  sharing: BudgetSharingSession;
  budgets: BudgetCollection;
  context: SessionContext;
};
function BrowserSharing({
  controller,
  children,
}: {
  controller: BrowserSession;
  children: (ready: SharingReady) => ReactNode;
}) {
  const state = useBrowserSnapshot(controller),
    { t } = useTranslation();
  if (state.status !== "ready") return <SessionHome controller={controller} />;
  const ready = controller.ready(),
    context = ready.context;
  return ready.budgetSharing ? (
    <div
      key={`${context.connectionId}:${context.generation}:${context.instanceId}:${context.userId}`}
    >
      {children({
        sharing: ready.budgetSharing,
        budgets: ready.budgets,
        context,
      })}
    </div>
  ) : (
    <p role="status">{t("sharingUnavailable")}</p>
  );
}
export function BudgetSharingBoundary({
  children,
}: {
  children: (ready: SharingReady) => ReactNode;
}) {
  const browser = useBrowserSession(),
    { t } = useTranslation();
  return browser ? (
    <BrowserSharing controller={browser.controller}>{children}</BrowserSharing>
  ) : (
    <p role="status">{t("sharingUnavailable")}</p>
  );
}
