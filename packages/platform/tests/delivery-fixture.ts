import { deliveryClaimResultSchema } from "@essential-budget/core/change-delivery";
const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
export function deliveryFixture(revisions = 1, hints = 1) {
  const scope = { kind: "personal", id: id(1) };
  const result = deliveryClaimResultSchema.parse({
    state: "claimed",
    leaseExpiresAt: "2026-10-31T00:01:00.000Z",
    claims: Array.from({ length: revisions }, (_, index) => ({
      scope,
      revision: Number.MAX_SAFE_INTEGER - index,
      claimToken: id(1000 + index),
      claimFence: 1,
      message: {
        topic: `eb:v1:personal:${scope.id}`,
        event: "change",
        private: true,
        payload: {
          protocolVersion: 1,
          scope,
          changes: Array.from({ length: hints }, (_, item) => ({
            entityKind: "occurrence-change",
            entityId: id(item + 2),
            entityVersion: Number.MAX_SAFE_INTEGER,
            scopeRevision: Number.MAX_SAFE_INTEGER - index,
            operation: "invalidate",
            requestId: id(999),
          })),
        },
      },
    })),
  });
  if (result.state !== "claimed") throw new Error("Invalid synthetic delivery");
  return result;
}
