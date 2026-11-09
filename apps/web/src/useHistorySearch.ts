import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  historySearchQuery,
  platformError,
  type BrowserSession,
  type HistorySearchResults,
  type BudgetOccurrenceCollection,
} from "@essential-budget/platform";
import { useApiRequest } from "./useApiRequest.js";

/** Only the complete result for the current scope, query and financial revision can render. */
export function useHistorySearch({
  controller,
  state,
  query,
  statuses,
  currency,
  locale,
  timeZone,
  attempt,
}: {
  controller: BrowserSession;
  state: ReturnType<BudgetOccurrenceCollection["getSnapshot"]>;
  query: string;
  statuses: readonly ("resolved" | "deleted")[];
  currency: string;
  locale: string;
  timeZone: string;
  attempt: number;
}) {
  const { t } = useTranslation();
  const { request } = useApiRequest();
  const enabled =
    !state.closed &&
    state.status === "ready" &&
    state.data !== null &&
    state.scopeRevision >= state.latestRevision &&
    !state.error;
  const key = JSON.stringify([
    state.budgetId,
    state.scopeRevision,
    query,
    statuses,
    currency,
    locale,
    timeZone,
    attempt,
  ]);
  const selection = useMemo(() => [...statuses], [JSON.stringify(statuses)]);
  const [result, setResult] = useState<{
    key: string;
    value: HistorySearchResults | null;
    error: unknown;
  } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const owner = new AbortController();
    const timer = setTimeout(() => {
      void request(
        async ({ signal }) => {
          let interpreted;
          try {
            interpreted = historySearchQuery(query, {
              currency,
              locale,
              timeZone,
            });
          } catch {
            throw platformError("invalid_input");
          }
          const ready = controller.ready();
          return ready.data.readHistorySearch(
            ready.context,
            {
              budgetId: state.budgetId,
              query: interpreted,
              statuses: selection,
              expectedScopeRevision: state.scopeRevision,
              expectedSearchRevision: null,
            },
            { signal },
          );
        },
        {
          context: t("historySearch"),
          signal: owner.signal,
          showErrorToast: false,
        },
      ).then((reply) => {
        if (!owner.signal.aborted)
          setResult({ key, value: reply.data, error: reply.error });
      });
    }, 200);
    return () => {
      clearTimeout(timer);
      owner.abort();
    };
  }, [
    controller,
    enabled,
    key,
    query,
    selection,
    currency,
    locale,
    timeZone,
    state.budgetId,
    state.scopeRevision,
    request,
    t,
  ]);
  return enabled && result?.key === key
    ? { value: result.value, error: result.error, loading: false }
    : { value: null, error: null, loading: enabled };
}
