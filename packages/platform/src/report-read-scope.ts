import {
  requireReportReadScope,
  type ReportExportInput,
} from "@essential-budget/core/report-export-worker";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import type { BudgetOccurrenceSession } from "./budget-occurrence-session.js";

/** Bind one report to the actual committed collection and its read revision.
 * Budget/permission/revision changes end the capture; retry must not rebase it. */
export function captureReportReadScope(input: {
  source: BudgetOccurrenceSession;
  expected: Pick<ReportExportInput, "budgetId" | "scopeRevision">;
  lifetime: AbortSignal;
}): { readonly signal: AbortSignal; assertActive(): void; dispose(): void } {
  const source = input.source,
    lifetime = input.lifetime;
  const expected = Object.freeze({
    budgetId: input.expected.budgetId,
    scopeRevision: input.expected.scopeRevision,
  });
  const collection = source.getSnapshot().collection;
  if (!collection) throw platformError("cancelled");
  const controller = new AbortController();
  let stopSource = () => {},
    stopCollection = () => {};
  function assertActive() {
    if (lifetime.aborted) throw platformError("cancelled");
    if (controller.signal.aborted) {
      const reason = platformErrorSchema.safeParse(controller.signal.reason);
      throw reason.success ? reason.data : platformError("cancelled");
    }
    const current = source.getSnapshot();
    if (
      current.closed ||
      current.collection !== collection ||
      current.budgetId !== expected.budgetId
    )
      throw platformError("cancelled");
    requireReportReadScope(expected, collection!.getSnapshot());
  }
  function invalidate() {
    try {
      assertActive();
    } catch (error) {
      controller.abort(archiveIndexFailure(error));
    }
  }
  const cancel = () => controller.abort(platformError("cancelled"));
  function dispose() {
    stopSource();
    stopCollection();
    lifetime.removeEventListener("abort", cancel);
    cancel();
  }
  try {
    assertActive();
    stopSource = source.subscribe(invalidate);
    stopCollection = collection.subscribe(invalidate);
    lifetime.addEventListener("abort", cancel, { once: true });
    assertActive();
    return { signal: controller.signal, assertActive, dispose };
  } catch (error) {
    dispose();
    throw archiveIndexFailure(error);
  }
}
