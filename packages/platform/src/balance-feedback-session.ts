import {
  initialBalanceFeedback,
  receiptBalanceChanges,
  queueBalanceFeedback,
  flushBalanceFeedback,
  type BalanceChange,
  type OccurrenceWriteResult,
} from "@essential-budget/core";

/** Own confirmed feedback for one budget lifetime; reads and optimistic writes never enter it. */
export function createBalanceFeedbackSession(input: {
  budgetId: string;
  lifetime: AbortSignal;
  source: {
    getSnapshot(): Readonly<{
      budgetId: string;
      closed: boolean;
      permission: "view" | "edit" | "owner" | null;
      scopeRevision: number;
    }>;
    subscribe(listener: () => void): () => void;
    subscribeCommitted(
      listener: (receipt: OccurrenceWriteResult) => void,
    ): () => void;
  };
  present(changes: readonly BalanceChange[]): void;
  clear(): void;
}) {
  let state = initialBalanceFeedback();
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopState = () => {};
  let stopCommits = () => {};
  function observe(callback: () => void) {
    try {
      callback();
    } catch {
      /* Presentation failure cannot change confirmed financial state. */
    }
  }
  function dispose() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    timer = undefined;
    stopState();
    stopCommits();
    input.lifetime.removeEventListener("abort", dispose);
    state = initialBalanceFeedback();
    observe(input.clear);
  }
  function active() {
    if (closed) return false;
    const source = input.source.getSnapshot();
    if (
      source.closed ||
      source.permission === null ||
      source.budgetId !== input.budgetId
    ) {
      dispose();
      return false;
    }
    return true;
  }
  function flush() {
    timer = undefined;
    if (!active()) return;
    const result = flushBalanceFeedback(state);
    state = result.state;
    if (result.changes.length > 0) observe(() => input.present(result.changes));
  }
  input.lifetime.addEventListener("abort", dispose, { once: true });
  if (input.lifetime.aborted) dispose();
  if (active()) {
    stopState = input.source.subscribe(active);
    stopCommits = input.source.subscribeCommitted((receipt) => {
      if (
        !active() ||
        receipt.scopeRevision < input.source.getSnapshot().scopeRevision
      )
        return;
      observe(() => {
        const next = queueBalanceFeedback(
          state,
          receiptBalanceChanges(input.budgetId, receipt),
        );
        if (next === state) return;
        state = next;
        clearTimeout(timer);
        timer = setTimeout(flush, 500);
      });
    });
  }
  return { dispose };
}
