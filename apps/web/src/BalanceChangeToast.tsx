import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IonToast } from "@ionic/react";
import { useRouteMatch } from "react-router-dom";
import {
  createBalanceFeedbackSession,
  NumberUtils,
  type BrowserSession,
} from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";
import {
  useBrowserSession,
  useBrowserSnapshot,
} from "./BrowserSessionProvider.js";

type FeedbackSource = Parameters<
  typeof createBalanceFeedbackSession
>[0]["source"];

export function BalanceChangeToast({
  source,
  budgetId,
  currency,
}: {
  source: FeedbackSource;
  budgetId: string;
  currency: string;
}) {
  const { session } = useLocaleSession();
  const sequence = useRef(0);
  const [notice, setNotice] = useState<{ id: number; message: string } | null>(
    null,
  );
  useEffect(() => {
    let mounted = true;
    const lifetime = new AbortController();
    setNotice(null);
    const owner = createBalanceFeedbackSession({
      budgetId,
      lifetime: lifetime.signal,
      source,
      present(changes) {
        if (!mounted) return;
        const locale = session.getPreferences().formatLocale;
        const message = changes
          .map((entry) =>
            session.i18n.t("balanceChanged", {
              account: entry.name,
              before: NumberUtils.formatCurrency(
                entry.before,
                currency,
                locale,
              ),
              after: NumberUtils.formatCurrency(entry.after, currency, locale),
            }),
          )
          .join("\n");
        setNotice({ id: ++sequence.current, message });
      },
      clear() {
        if (mounted) setNotice(null);
      },
    });
    return () => {
      mounted = false;
      lifetime.abort();
      owner.dispose();
    };
  }, [source, budgetId, currency, session.getPreferences, session.i18n]);
  return (
    notice && (
      <IonToast
        key={notice.id}
        isOpen
        message={notice.message}
        color="medium"
        duration={4000}
        position="top"
        cssClass="app-toast-top-left balance-change-toast"
        buttons={[
          {
            text: "✕",
            role: "cancel",
            htmlAttributes: { "aria-label": session.i18n.t("close") },
          },
        ]}
        onDidDismiss={() =>
          setNotice((current) => (current === notice ? null : current))
        }
      />
    )
  );
}

function ReadyBalanceFeedback({
  ready,
}: {
  ready: ReturnType<BrowserSession["ready"]>;
}) {
  const owner = useSyncExternalStore(
    ready.budgetOccurrences.subscribe,
    ready.budgetOccurrences.getSnapshot,
  );
  const budgets = useSyncExternalStore(
    ready.budgets.subscribe,
    ready.budgets.getSnapshot,
  );
  const match = useRouteMatch<{ budgetId: string }>("/budgets/:budgetId");
  const budget = budgets.rows.find(
    (row) => row.id === match?.params.budgetId && row.pending === null,
  );
  return budget &&
    owner.budgetId === budget.id &&
    owner.collection &&
    !owner.closed ? (
    <BalanceChangeToast
      key={budget.id}
      source={owner.collection}
      budgetId={budget.id}
      currency={budget.currency}
    />
  ) : null;
}
function SessionBalanceFeedback({
  controller,
}: {
  controller: BrowserSession;
}) {
  const state = useBrowserSnapshot(controller);
  return state.status === "ready" ? (
    <ReadyBalanceFeedback ready={controller.ready()} />
  ) : null;
}
export function BalanceChangeToastMount() {
  const browser = useBrowserSession();
  return browser ? (
    <SessionBalanceFeedback controller={browser.controller} />
  ) : null;
}
