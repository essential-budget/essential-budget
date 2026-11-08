import { z } from "zod";
import { countSchema, DomainError } from "./primitives.js";

const progressSchema = z.strictObject({
  received: countSchema,
  totalCount: countSchema.nullable(),
});
export type ReadPageProgress = z.infer<typeof progressSchema>;

/** Call after page validation; exact counts bound traversal without a total resource quota. */
export function advanceReadPageProgress(
  page: {
    afterId: string | null;
    nextAfterId: string | null;
    totalCount: number;
    items: readonly unknown[];
  },
  input: ReadPageProgress,
): ReadPageProgress {
  const progress = progressSchema.parse(input);
  if (
    page.afterId === null
      ? progress.received !== 0 || progress.totalCount !== null
      : progress.received === 0 || progress.totalCount === null
  )
    throw new DomainError("invalid_input");
  const received = progress.received + page.items.length;
  if (
    (progress.totalCount !== null && progress.totalCount !== page.totalCount) ||
    !Number.isSafeInteger(received) ||
    received > page.totalCount ||
    (page.nextAfterId === null
      ? received !== page.totalCount
      : received >= page.totalCount)
  )
    throw new DomainError("invalid_input");
  return { received, totalCount: page.totalCount };
}
