import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";

/** Read related collections together, then retry transient refusals once after admitted reads settle. */
export async function refreshFinancialCollections(
  collections: readonly { refresh(): Promise<void> }[],
  signal: AbortSignal,
): Promise<void> {
  let remaining = [...collections];
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal.aborted) throw platformError("cancelled");
    const results = await interruptible(
      Promise.allSettled(
        remaining.map((collection) =>
          Promise.resolve().then(() => collection.refresh()),
        ),
      ),
      signal,
    );
    if (signal.aborted) throw platformError("cancelled");
    const retry: typeof remaining = [];
    for (const [index, result] of results.entries()) {
      if (result.status === "fulfilled") continue;
      const parsed = platformErrorSchema.safeParse(result.reason);
      if (
        !parsed.success ||
        parsed.data.code !== "retry_later" ||
        attempt === 1
      )
        throw result.reason;
      retry.push(remaining[index]!);
    }
    if (retry.length === 0) return;
    remaining = retry;
  }
}
