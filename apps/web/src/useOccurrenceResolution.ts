import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import {
  budgetOccurrencesSchema,
  occurrenceResolutionContext,
  occurrenceResolutionIntent,
  platformError,
  type BudgetOccurrenceCollection,
  type BudgetOccurrences,
  type OccurrenceWriteIntent,
} from "@essential-budget/platform";
import { useApiRequest } from "./useApiRequest.js";

/** The selected original and any uncertain request survive selection and read changes. */
export function useOccurrenceResolution({
  store,
  original,
  context,
  action,
  onClose,
}: {
  store: BudgetOccurrenceCollection;
  original: BudgetOccurrences;
  context: ReturnType<typeof occurrenceResolutionContext>;
  action: "resolve" | "skip";
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { request, requestOrThrow } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [uncertain, setUncertain] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [showConflict, setShowConflict] = useState(false);
  const [reading, setReading] = useState(false);
  const [reviewed, setReviewed] = useState<{
    original: BudgetOccurrences;
    context: ReturnType<typeof occurrenceResolutionContext>;
  } | null>(null);
  const [reviewError, setReviewError] = useState<unknown>(null);
  const command = useRef<OccurrenceWriteIntent | null>(null);
  const operation = useRef<AbortController | null>(null);
  const reviewOperation = useRef<AbortController | null>(null);
  const started = useRef(false);
  const mounted = useRef(true);
  const [target] = useState(() => {
    const row = context.baseline.occurrence;
    return {
      budgetId: row.budgetId,
      flowId: row.flowId,
      scheduleId: row.scheduleId,
      position: row.position,
      dueDate: row.dueDate,
    };
  });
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
    const schedule = state.data?.flows
      .find((row) => row.id === target.flowId)
      ?.schedules.find((row) => row.id === target.scheduleId);
    if (
      state.closed ||
      !writable ||
      state.budgetId !== target.budgetId ||
      (state.data &&
        (!schedule ||
          schedule.resolvedPositions.includes(target.position) ||
          schedule.deletedPositions.includes(target.position)))
    )
      onClose();
  }, [state.closed, state.data, state.budgetId, writable, target, onClose]);

  const review = useCallback(async () => {
    if (reviewOperation.current) return;
    const owner = new AbortController();
    reviewOperation.current = owner;
    setReading(true);
    setReviewed(null);
    setReviewError(null);
    try {
      await requestOrThrow(store.refresh, {
        context: t("updateConflict"),
        signal: owner.signal,
        showErrorToast: false,
      });
      if (owner.signal.aborted) return;
      const current = store.getSnapshot();
      if (
        current.closed ||
        (current.permission !== "owner" && current.permission !== "edit")
      )
        throw platformError("denied");
      if (
        current.scopeRevision < current.latestRevision ||
        current.recoveryError
      )
        throw platformError("retry_later");
      const data = budgetOccurrencesSchema.parse(current.data);
      setReviewed({
        original: data,
        context: occurrenceResolutionContext(data, target),
      });
    } catch (failure) {
      if (!owner.signal.aborted) setReviewError(failure);
    } finally {
      if (reviewOperation.current === owner) reviewOperation.current = null;
      if (!owner.signal.aborted) setReading(false);
    }
  }, [requestOrThrow, store, t, target]);

  const run = useCallback(
    async (currentReview: typeof reviewed = null) => {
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
              current.budgetId !== target.budgetId ||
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
              command.current = occurrenceResolutionIntent(
                crypto.randomUUID(),
                action,
                currentReview?.original ?? original,
                target,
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
            context: t(
              action === "resolve" ? "resolveOccurrence" : "deleteOccurrence",
            ),
            signal: owner.signal,
            showErrorToast: false,
            optimistic: true,
          },
        );
        if (!owner.signal.aborted) {
          if (result.ok) onClose();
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
            }
            if (!unknown) command.current = null;
            if (result.error.code === "version_conflict") {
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
    [action, conflict, onClose, original, request, review, store, t, target],
  );

  // Defer the first dispatch beyond the development lifecycle probe; only a live mount dispatches.
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (
        !cancelled &&
        !started.current &&
        action === "resolve" &&
        !context.confirmEmpty &&
        context.originalsEditable
      ) {
        started.current = true;
        void run();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [action, context, run]);
  return {
    state,
    blocked,
    saving,
    error,
    uncertain,
    conflict,
    showConflict,
    reading,
    reviewed,
    reviewError,
    run,
    review,
    refresh: () => {
      void request(store.refresh, { context: t("plannerRefresh") });
    },
    closeConflict: () => setShowConflict(false),
    openConflict: () => setShowConflict(true),
  };
}
