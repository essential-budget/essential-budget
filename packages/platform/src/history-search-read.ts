import {
  advanceHistorySearchPage,
  assembleHistorySearchPages,
  type HistorySearchRequest,
  type HistorySearchPage,
  type HistorySearchPageRequest,
  type HistorySearchResults,
  type ReadPageProgress,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";

/** Sequential bounded pages retain the query and financial/reindex revisions, with no automatic rebase. */
export async function readHistorySearch(
  original: HistorySearchRequest,
  read: (
    request: HistorySearchPageRequest,
    signal: AbortSignal,
  ) => Promise<HistorySearchPage>,
  signal?: AbortSignal,
): Promise<HistorySearchResults> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) controller.abort();
  try {
    const pages: HistorySearchPage[] = [];
    let request: HistorySearchPageRequest | null = {
      ...original,
      after: null,
    };
    let progress: ReadPageProgress = { received: 0, totalCount: null };
    while (request !== null) {
      if (controller.signal.aborted) throw platformError("cancelled");
      const page = await interruptible(
        read(request, controller.signal),
        controller.signal,
      );
      if (controller.signal.aborted) throw platformError("cancelled");
      const next = advanceHistorySearchPage(request, page, progress);
      pages.push(page);
      request = next.next;
      progress = next.progress;
    }
    return assembleHistorySearchPages(original, pages);
  } catch (error) {
    if (controller.signal.aborted) throw platformError("cancelled");
    const parsed = platformErrorSchema.safeParse(error);
    throw parsed.success ? parsed.data : platformError("retry_later");
  } finally {
    controller.abort();
    signal?.removeEventListener("abort", abort);
  }
}
