import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import {
  platformError,
  type HistoryDeletionContext,
  type BudgetOccurrenceCollection,
  type OccurrenceWriteIntent,
} from "@essential-budget/platform";
import { useApiRequest } from "./useApiRequest.js";

/** A dispatched History action retains its exact original intent through review and uncertainty. */
export function useHistoryMutation<Context extends HistoryDeletionContext>({
  store,
  context,
  readCurrent,
  onClose,
  onCommitted,
  prepare,
  actionLabel,
  reviewLabel,
}: {
  store: BudgetOccurrenceCollection;
  context: Context;
  readCurrent(signal: AbortSignal): Promise<Context>;
  onClose(): void;
  onCommitted(): void;
  prepare(requestId: string, context: Context): OccurrenceWriteIntent;
  actionLabel: "historyUndo" | "historyRemove";
  reviewLabel: "historyUndoReview" | "historyRemoveReview";
}) {
  const { t } = useTranslation();
  const { request, requestOrThrow } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [uncertain, setUncertain] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [showConflict, setShowConflict] = useState(false);
  const [reviewed, setReviewed] = useState<Context | null>(null);
  const [reviewError, setReviewError] = useState<unknown>(null);
  const command = useRef<OccurrenceWriteIntent | null>(null);
  const operation = useRef<AbortController | null>(null);
  const reviewOperation = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const writable = state.permission === "owner" || state.permission === "edit";
  const blocked =
    state.closed ||
    !writable ||
    state.recoveryError ||
    saving ||
    reading ||
    (!uncertain &&
      (state.refreshing ||
        state.error !== null ||
        !state.data ||
        state.scopeRevision < state.latestRevision ||
        state.pending.length > 0));
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      operation.current?.abort();
      reviewOperation.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (
      state.closed ||
      !writable ||
      state.budgetId !== context.baseline.history.budgetId
    )
      onClose();
  }, [state.closed, writable, state.budgetId, context, onClose]);
  const review = useCallback(async () => {
    if (reviewOperation.current) return;
    const owner = new AbortController();
    reviewOperation.current = owner;
    setReading(true);
    setReviewed(null);
    setReviewError(null);
    try {
      const current = await requestOrThrow(
        ({ signal }) => readCurrent(signal),
        {
          context: t(reviewLabel),
          signal: owner.signal,
          showErrorToast: false,
        },
      );
      if (!owner.signal.aborted) setReviewed(current);
    } catch (failure) {
      if (!owner.signal.aborted) setReviewError(failure);
    } finally {
      if (reviewOperation.current === owner) reviewOperation.current = null;
      if (!owner.signal.aborted) setReading(false);
    }
  }, [readCurrent, requestOrThrow, reviewLabel, t]);
  const run = useCallback(
    async (currentReview: Context | null = null) => {
      if (!mounted.current || operation.current || (conflict && !currentReview))
        return;
      const owner = new AbortController();
      operation.current = owner;
      setSaving(true);
      setError(null);
      try {
        const result = await request(
          async () => {
            const current = store.getSnapshot();
            if (
              current.closed ||
              current.budgetId !== context.baseline.history.budgetId ||
              (current.permission !== "owner" && current.permission !== "edit")
            )
              throw platformError("denied");
            if (current.recoveryError) throw platformError("retry_later");
            if (!command.current) {
              if (
                !current.data ||
                current.refreshing ||
                current.error ||
                current.scopeRevision < current.latestRevision ||
                current.pending.length
              )
                throw platformError("retry_later");
              command.current = prepare(
                crypto.randomUUID(),
                currentReview ?? context,
              );
            }
            const value = command.current;
            return current.pending.some(
              (entry) => entry.requestId === value.requestId,
            )
              ? store.retry(value.requestId)
              : store.mutate(value);
          },
          {
            context: t(actionLabel),
            signal: owner.signal,
            showErrorToast: false,
            optimistic: true,
          },
        );
        if (!owner.signal.aborted) {
          if (result.ok) onCommitted();
          else {
            setError(result.error);
            const unknown =
              result.error.code === "transport_outcome_unknown" ||
              store
                .getSnapshot()
                .pending.some(
                  (entry) =>
                    entry.requestId === command.current?.requestId &&
                    entry.status === "uncertain",
                );
            setUncertain(unknown);
            if (unknown) {
              setConflict(false);
              setShowConflict(false);
            } else command.current = null;
            if (!unknown && result.error.code === "version_conflict") {
              setConflict(true);
              setShowConflict(true);
              void review();
            }
            if (
              result.error.code === "denied" ||
              result.error.code === "not_found"
            )
              void store.refresh().catch(() => {});
          }
        }
      } finally {
        if (!owner.signal.aborted) setSaving(false);
        if (operation.current === owner) operation.current = null;
      }
    },
    [
      conflict,
      context,
      prepare,
      store,
      request,
      onCommitted,
      review,
      actionLabel,
      t,
    ],
  );
  return {
    state,
    blocked,
    saving,
    reading,
    error,
    uncertain,
    conflict,
    showConflict,
    reviewed,
    reviewError,
    run,
    review,
    openConflict: () => {
      setShowConflict(true);
      void review();
    },
    closeConflict: () => setShowConflict(false),
  };
}
