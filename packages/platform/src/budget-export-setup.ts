import type { SessionContext } from "@essential-budget/core";
import { budgetExportInputSchema } from "@essential-budget/core/budget-export-worker";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { createBrowserBudgetExportWorker } from "./browser-budget-export-worker.js";
import type { createBrowserArchiveDelivery } from "./browser-archive-delivery.js";

type ExportReceipt = Awaited<
  ReturnType<ReturnType<typeof createBrowserBudgetExportWorker>["run"]>
>;
export interface BudgetExportState {
  phase:
    | "input"
    | "exporting"
    | "ready"
    | "delivering"
    | "cancelling"
    | "complete"
    | "retry"
    | "closed";
  generationId: string | null;
  url: string | null;
  error: PlatformError | null;
  receipt: ExportReceipt | null;
}

/** Ephemeral delivery controls for one budget. Retrying reacquires the exact
 * selected generation; its existing encrypted recovery key needs no new phrase. */
export function createBudgetExportSetup(input: {
  context: SessionContext;
  budgetId: string;
  lifetime: AbortSignal;
  archive: Pick<ReturnType<typeof createBrowserBudgetExportWorker>, "run">;
  delivery: Pick<ReturnType<typeof createBrowserArchiveDelivery>, "register">;
}) {
  let state: Readonly<BudgetExportState> = Object.freeze({
    phase: "input",
    generationId: null,
    url: null,
    error: null,
    receipt: null,
  });
  let operation: AbortController | undefined;
  let prepared: { budgetId: string; generationId: string } | undefined;
  let closed = false;
  const listeners = new Set<() => void>();
  function publish(
    phase: BudgetExportState["phase"],
    options: Partial<Omit<BudgetExportState, "phase">> = {},
  ) {
    if (closed) return;
    state = Object.freeze({
      phase,
      generationId: prepared?.generationId ?? null,
      url: null,
      error: null,
      receipt: null,
      ...options,
    });
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        /* Observers do not own delivery outcomes. */
      }
    }
  }
  function active(controller: AbortController) {
    if (closed || controller.signal.aborted || input.lifetime.aborted)
      throw platformError("cancelled");
  }
  async function exportPrepared(controller: AbortController) {
    active(controller);
    if (!prepared) throw platformError("recovery_invalid");
    publish("exporting");
    const receipt = await input.archive.run(
      input.context,
      prepared,
      async (offer, port, signal) => {
        const url = await input.delivery.register(offer, port, signal);
        active(controller);
        publish("ready", { url });
      },
      { signal: controller.signal },
    );
    active(controller);
    publish(receipt.delivery === "delivered" ? "complete" : "retry", {
      receipt,
    });
    if (receipt.delivery === "delivered") prepared = undefined;
  }
  async function run(work: (controller: AbortController) => Promise<void>) {
    if (closed || input.lifetime.aborted) throw platformError("cancelled");
    if (operation) throw platformError("retry_later");
    const controller = new AbortController();
    operation = controller;
    try {
      await work(controller);
    } catch (error) {
      const failure = controller.signal.aborted
        ? platformError("cancelled")
        : archiveIndexFailure(error);
      if (controller.signal.aborted) publish("input");
      else publish(prepared ? "retry" : "input", { error: failure });
      throw failure;
    } finally {
      controller.abort();
      if (operation === controller) operation = undefined;
    }
  }
  function dispose() {
    if (closed) return;
    operation?.abort();
    prepared = undefined;
    publish("closed");
    closed = true;
    input.lifetime.removeEventListener("abort", dispose);
    listeners.clear();
  }
  input.lifetime.addEventListener("abort", dispose, { once: true });
  if (input.lifetime.aborted) dispose();
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start(generationId: unknown) {
      const parsed = budgetExportInputSchema.safeParse({
        budgetId: input.budgetId,
        generationId,
      });
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(async (controller) => {
        prepared = parsed.data;
        await exportPrepared(controller);
      });
    },
    retry() {
      if (state.phase !== "retry" || !prepared)
        return Promise.reject(platformError("invalid_input"));
      return run(exportPrepared);
    },
    beginDownload() {
      if (
        closed ||
        input.lifetime.aborted ||
        state.phase !== "ready" ||
        !state.url
      )
        return false;
      publish("delivering");
      return true;
    },
    cancel() {
      prepared = undefined;
      if (operation) {
        publish("cancelling");
        operation.abort();
      } else publish("input");
    },
    dispose,
  };
}
export type BudgetExportSetup = ReturnType<typeof createBudgetExportSetup>;
