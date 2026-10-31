import {
  changeReadRequestSchema,
  changeReadResultSchema,
} from "@essential-budget/core/change-cursor";

/** Valid data from another scope or cursor cannot satisfy this read. */
export function matchesChangeRead(request: unknown, result: unknown): boolean {
  const expected = changeReadRequestSchema.safeParse(request);
  const received = changeReadResultSchema.safeParse(result);
  return (
    expected.success &&
    received.success &&
    expected.data.scope.kind === received.data.scope.kind &&
    expected.data.scope.id === received.data.scope.id &&
    expected.data.afterRevision === received.data.afterRevision
  );
}
