import {
  occurrenceCollectionStatus,
  retainOccurrenceView,
  type OccurrenceView,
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
      >
    >;
  journal?: OccurrenceMutationJournal;
}) {
  const owner = createOccurrenceCollection({
    ...input,
    data: {
      readBudgetOccurrences: (context, request, options) =>
        input.data.readBudgetOccurrences(context, request, options),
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
  return {
    ...owner,
    getSnapshot: () => state,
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
