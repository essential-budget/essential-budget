import {
  advanceHistoryTransactionPage,
  assembleHistoryTransactionPages,
  type HistoryTransactionsRequest,
  type HistoryTransactionPage,
  type HistoryTransactionPageRequest,
  type HistoryTransactions,
  type ReadPageProgress,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";

/** Sequential bounded pages retain the caller's revision, with no automatic rebase. */
export async function readHistoryTransactions(
  original: HistoryTransactionsRequest,
  read: (
    request: HistoryTransactionPageRequest,
    signal: AbortSignal,
  ) => Promise<HistoryTransactionPage>,
  signal?: AbortSignal,
): Promise<HistoryTransactions> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) controller.abort();
  try {
    const pages: HistoryTransactionPage[] = [];
    let request: HistoryTransactionPageRequest | null = {
      ...original,
      afterId: null,
    };
    let progress: ReadPageProgress = { received: 0, totalCount: null };
    while (request !== null) {
      if (controller.signal.aborted) throw platformError("cancelled");
      const page = await interruptible(
        read(request, controller.signal),
        controller.signal,
      );
      if (controller.signal.aborted) throw platformError("cancelled");
      const next = advanceHistoryTransactionPage(request, page, progress);
      pages.push(page);
      request = next.next;
      progress = next.progress;
    }
    return assembleHistoryTransactionPages(original, pages);
  } catch (error) {
    if (controller.signal.aborted) throw platformError("cancelled");
    const parsed = platformErrorSchema.safeParse(error);
    throw parsed.success ? parsed.data : platformError("retry_later");
  } finally {
    controller.abort();
    signal?.removeEventListener("abort", abort);
  }
}
