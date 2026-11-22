import {
  advanceBudgetOccurrencePage,
  assembleBudgetOccurrencePages,
  budgetOccurrenceFamilySchema,
  type BudgetOccurrencePage,
  type BudgetOccurrencePageRequest,
  type BudgetOccurrenceProgress,
  type BudgetOccurrences,
} from "@essential-budget/core";
import { DomainError } from "@essential-budget/core/primitives";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";

/** Three admitted family traversals, one coherent restart, and no partial publication. */
export async function readBudgetOccurrenceSnapshot(
  budgetId: string,
  read: (
    request: BudgetOccurrencePageRequest,
    signal: AbortSignal,
  ) => Promise<BudgetOccurrencePage>,
  signal?: AbortSignal,
): Promise<BudgetOccurrences> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) controller.abort();
    let cursor = 0;
    const families = budgetOccurrenceFamilySchema.options;
    const results: BudgetOccurrencePage[][] = [];
    let firstFailure: { error: unknown } | undefined;
    const worker = async () => {
      try {
        while (cursor < families.length) {
          const index = cursor++;
          const family = families[index]!;
          const pages: BudgetOccurrencePage[] = [];
          let request: BudgetOccurrencePageRequest | null = {
            budgetId,
            family,
            afterId: null,
            expectedScopeRevision: null,
          };
          let progress: BudgetOccurrenceProgress = {
            received: 0,
            totalCount: null,
          };
          while (request !== null) {
            if (controller.signal.aborted) throw platformError("cancelled");
            const page = await interruptible(
              read(request, controller.signal),
              controller.signal,
            );
            if (controller.signal.aborted) throw platformError("cancelled");
            const next = advanceBudgetOccurrencePage(request, page, progress);
            pages.push(page);
            request = next.next;
            progress = next.progress;
          }
          results[index] = pages;
        }
      } catch (error) {
        if (firstFailure === undefined) firstFailure = { error };
        controller.abort();
      }
    };
    try {
      await Promise.all(Array.from({ length: 3 }, worker));
      if (signal?.aborted) throw platformError("cancelled");
      if (firstFailure !== undefined) throw firstFailure.error;
      return assembleBudgetOccurrencePages(budgetId, results.flat());
    } catch (error) {
      if (signal?.aborted) throw platformError("cancelled");
      const parsed = platformErrorSchema.safeParse(error);
      const incoherent =
        error instanceof DomainError ||
        (parsed.success && parsed.data.code === "version_conflict");
      if (incoherent && attempt === 0) continue;
      if (incoherent) throw platformError("retry_later");
      throw parsed.success ? parsed.data : platformError("retry_later");
    } finally {
      controller.abort();
      signal?.removeEventListener("abort", abort);
    }
  }
  throw platformError("retry_later");
}
