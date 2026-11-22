import {
  occurrenceCollectionStatus,
  retainOccurrenceView,
  type OccurrenceView,
  type OccurrenceWriteResult,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import type { DataAdapter } from "./data-adapter.js";
import { createOccurrenceCollection } from "./occurrence-collection.js";
import type { OccurrenceMutationJournal } from "./occurrence-journal.js";

/** Keep complete Planner baselines and stable snapshots over the shared mutation owner. */
export function createBudgetOccurrenceCollection(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  initial: unknown;
  data: Pick<DataAdapter, "readBudgetOccurrences"> &
    Partial<
      Pick<
        DataAdapter,
        | "mutateOccurrence"
        | "mutateResolution"
        | "mutateTransaction"
        | "mutateOccurrenceSave"
        | "mutateOccurrenceMove"
        | "mutateOccurrenceBatch"
        | "mutateHistoryDeletion"
        | "mutateFlowCategoryReplacement"
        | "mutateFlowAccountReplacement"
      >
    >;
  journal?: OccurrenceMutationJournal;
}) {
  const owner = createOccurrenceCollection({
    ...input,
    data: {
      readBudgetOccurrences: (context, request, options) =>
        input.data.readBudgetOccurrences(context, request, options),
      mutateFlowAccountReplacement: (context, command, options) => {
        if (!input.data.mutateFlowAccountReplacement)
          return Promise.reject(platformError("capability_unavailable"));
        return input.data.mutateFlowAccountReplacement(
          context,
          command,
          options,
        );
      },
      mutateFlowCategoryReplacement: (context, command, options) => {
        if (!input.data.mutateFlowCategoryReplacement)
          return Promise.reject(platformError("capability_unavailable"));
        return input.data.mutateFlowCategoryReplacement(
          context,
          command,
          options,
        );
      },
      mutateHistoryDeletion: (context, command, options) => {
        if (!input.data.mutateHistoryDeletion)
          return Promise.reject(platformError("capability_unavailable"));
        return input.data.mutateHistoryDeletion(context, command, options);
      },
      mutateOccurrenceBatch: (context, command, options) => {
        if (!input.data.mutateOccurrenceBatch)
          return Promise.reject(platformError("capability_unavailable"));
        return input.data.mutateOccurrenceBatch(context, command, options);
      },
      mutateOccurrenceMove: (context, command, options) => {
        if (!input.data.mutateOccurrenceMove)
          return Promise.reject(platformError("capability_unavailable"));
        return input.data.mutateOccurrenceMove(context, command, options);
      },
      mutateOccurrenceSave: (context, command, options) => {
        if (!input.data.mutateOccurrenceSave)
          return Promise.reject(platformError("capability_unavailable"));
        return input.data.mutateOccurrenceSave(context, command, options);
      },
      mutateTransaction: (context, command, options) => {
        if (!input.data.mutateTransaction)
          return Promise.reject(platformError("capability_unavailable"));
        return input.data.mutateTransaction(context, command, options);
      },
      mutateResolution: (context, command, options) => {
        if (!input.data.mutateResolution)
          return Promise.reject(platformError("capability_unavailable"));
        return input.data.mutateResolution(context, command, options);
      },
      mutateOccurrence: (context, command, options) => {
        if (!input.data.mutateOccurrence)
          return Promise.reject(platformError("capability_unavailable"));
        return input.data.mutateOccurrence(context, command, options);
      },
    },
    journal: input.journal ?? {
      read() {
        throw platformError("capability_unavailable");
      },
      put() {
        throw platformError("capability_unavailable");
      },
      remove() {
        throw platformError("capability_unavailable");
      },
    },
  });
  let presentation: OccurrenceView | null = null;
  function snapshot() {
    const current = owner.getSnapshot();
    const data = current.confirmed[0] ?? null;
    presentation = retainOccurrenceView(presentation, current.rows[0] ?? null);
    return Object.freeze({
      ...current,
      data,
      presentation,
      status: occurrenceCollectionStatus({ ...current, data }),
    });
  }
  let state = snapshot();
  const stop = owner.subscribe(() => {
    state = snapshot();
  });
  let completeReload: Promise<void> | undefined;
  function reloadCompleteState(receipt: OccurrenceWriteResult) {
    if (
      ("updatedCount" in receipt ||
        receipt.deleted.some(
          (row) => row.kind === "history" && "budgetId" in row,
        )) &&
      !state.closed &&
      state.scopeRevision < receipt.scopeRevision
    ) {
      // An earlier read may already have been invalidated by this committed write.
      // Drain it before starting the required replacement and include that work in settled().
      const reload = (state.refreshing ? owner.settled() : Promise.resolve())
        .then(() => {
          if (
            !state.closed &&
            state.permission !== null &&
            state.scopeRevision < receipt.scopeRevision
          )
            return owner.refresh();
        })
        .catch(() => {})
        .finally(() => {
          if (completeReload === reload) completeReload = undefined;
        });
      completeReload = reload;
    }
    return receipt;
  }
  return {
    ...owner,
    mutate(raw: unknown) {
      return owner.mutate(raw).then(reloadCompleteState);
    },
    retry(requestId: string) {
      return owner.retry(requestId).then(reloadCompleteState);
    },
    getSnapshot: () => state,
    settled() {
      return Promise.allSettled([
        owner.settled(),
        ...(completeReload ? [completeReload] : []),
      ]).then(() => {});
    },
    refresh() {
      if (!state.closed && state.permission === null)
        return Promise.reject(state.error ?? platformError("denied"));
      return owner.refresh();
    },
    dispose() {
      owner.dispose();
      stop();
    },
  };
}
export type BudgetOccurrenceCollection = ReturnType<
  typeof createBudgetOccurrenceCollection
>;
