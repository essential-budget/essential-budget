import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  budgetOccurrencesSchema,
  matchesOccurrenceMoveOriginal,
  plannerMoveOccurrences,
  plannerOccurrenceId,
  preparePlannerMove,
  platformError,
  type BudgetOccurrenceCollection,
  type BudgetOccurrences,
  type OccurrenceMoveIntent,
  type PlannerMoveTarget,
} from "@essential-budget/platform";
import { useApiRequest } from "../useApiRequest.js";

export interface PlannerMoveReview {
  id: number;
  original: BudgetOccurrences | null;
  target: PlannerMoveTarget;
  context: NonNullable<OccurrenceMoveIntent["planner"]> | null;
  conflict: boolean;
}

/** Pin gestures to their render's complete read; recovery always reuses its request. */
export function usePlannerMoves(
  store: BudgetOccurrenceCollection,
  original: BudgetOccurrences | null,
  locale: string,
  onMoved: (target: PlannerMoveTarget) => void,
) {
  const { t } = useTranslation();
  const { request } = useApiRequest();
  const [review, setReview] = useState<PlannerMoveReview | null>(null);
  const mounted = useRef(true);
  const sequence = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function active() {
    const current = store.getSnapshot();
    if (
      current.closed ||
      (current.permission !== "owner" && current.permission !== "edit")
    )
      throw platformError("denied");
    if (current.recoveryError) throw platformError("retry_later");
    return current;
  }
  function conflict(
    target: PlannerMoveTarget,
    context: PlannerMoveReview["context"],
  ) {
    setReview({
      id: ++sequence.current,
      original: null,
      target,
      context,
      conflict: true,
    });
  }
  async function acknowledge(
    target: PlannerMoveTarget | null,
    revision: number,
  ) {
    // A failed acknowledgment read cannot change a confirmed write's outcome.
    await request(store.refresh, { context: t("plannerRefresh") });
    const current = store.getSnapshot();
    if (
      !target ||
      !mounted.current ||
      current.closed ||
      current.permission === null
    )
      return;
    if (current.data && current.scopeRevision >= revision) {
      try {
        const moving = plannerMoveOccurrences(
          current.data,
          target,
          locale,
        ).find((row) => plannerOccurrenceId(row) === target.eventId);
        if (!moving) return;
        onMoved({ ...target, payOnDate: moving.payOnDate });
      } catch {
        // A removed or no-longer-writable event cannot supply a focus target.
      }
    } else onMoved(target);
  }
  async function move(target: PlannerMoveTarget, baseline = original) {
    let intent: OccurrenceMoveIntent | null = null;
    const result = await request(
      async ({ signal }) => {
        let current = active();
        // A read may begin after the gesture starts. Wait for that existing
        // read, then compare the untouched original instead of losing the drop.
        if (current.refreshing) await store.settled();
        if (signal.aborted || !mounted.current)
          throw platformError("cancelled");
        current = active();
        if (
          current.status !== "ready" ||
          current.refreshing ||
          current.error ||
          current.pending.length ||
          current.scopeRevision < current.latestRevision
        )
          throw platformError("retry_later");
        try {
          intent = preparePlannerMove(
            baseline,
            target,
            crypto.randomUUID(),
            locale,
          );
        } catch {
          throw platformError("invalid_input");
        }
        if (!intent) {
          if (
            budgetOccurrencesSchema.parse(baseline).scopeRevision !==
            current.scopeRevision
          )
            throw platformError("version_conflict");
          return;
        }
        if (!matchesOccurrenceMoveOriginal(intent, current.data))
          throw platformError("version_conflict");
        return store.mutate(intent);
      },
      {
        context: t("plannerMoveAction"),
        optimistic: true,
        onVersionConflict: () => {
          conflict(target, intent?.planner ?? null);
        },
      },
    );
    if (!mounted.current || store.getSnapshot().closed) return false;
    if (result.ok) {
      setReview(null);
      await acknowledge(
        target,
        result.data?.scopeRevision ?? baseline?.scopeRevision ?? 0,
      );
    } else if (store.getSnapshot().pending.length) setReview(null);
    return result.ok;
  }
  async function retry(requestId: string) {
    const intent = store.getPendingIntent(requestId);
    const planner =
      intent?.command === "occurrence.move" ? intent.planner : null;
    const result = await request(
      async () => {
        active();
        return store.retry(requestId);
      },
      {
        context: t("retry"),
        ...(planner
          ? { onVersionConflict: () => conflict(planner.target, planner) }
          : {}),
      },
    );
    if (result.ok && mounted.current && !store.getSnapshot().closed) {
      await acknowledge(planner?.target ?? null, result.data.scopeRevision);
    }
  }
  function open(eventId: string, payOnDate: string) {
    void request(
      async () => {
        const current = active();
        if (
          current.refreshing ||
          current.error ||
          current.pending.length ||
          current.scopeRevision < current.latestRevision
        )
          throw platformError("retry_later");
        const baseline = budgetOccurrencesSchema.parse(current.data);
        const target = { eventId, payOnDate, afterId: null };
        const rows = plannerMoveOccurrences(baseline, target, locale);
        const index = rows.findIndex(
          (row) => plannerOccurrenceId(row) === eventId,
        );
        if (index < 0) throw platformError("not_found");
        setReview({
          id: ++sequence.current,
          original: baseline,
          target: {
            ...target,
            afterId: index > 0 ? plannerOccurrenceId(rows[index - 1]!) : null,
          },
          context: null,
          conflict: false,
        });
      },
      { context: t("plannerMoveAction") },
    );
  }
  return { review, move, retry, open, close: () => setReview(null) };
}
