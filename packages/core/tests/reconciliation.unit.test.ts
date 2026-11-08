import { expect, it } from "vitest";
import {
  initialReconciliation,
  privateChangeTopic,
  queueReconciliation,
  advanceReconciliation,
} from "../src/reconciliation.js";
const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const scope = { kind: "personal" as const, id: id(1) };
const change = (
  revision: number,
  version = revision,
  entityId = id(2),
  operation = "upsert",
) => ({
  entityKind: "budget",
  entityId,
  operation,
  entityVersion: version,
  scopeRevision: revision,
  requestId: null,
});
const envelope = (changes: unknown[], selected = scope) => ({
  protocolVersion: 1,
  scope: selected,
  changes,
});
it("validates and freezes scoped cursor state and versioned private topics", () => {
  const state = initialReconciliation(scope, 0);
  expect(privateChangeTopic(scope)).toBe(`eb:v1:personal:${id(1)}`);
  expect(state).toMatchObject({
    appliedRevision: 0,
    highestRevision: 0,
    full: false,
    changes: [],
  });
  expect(Object.isFrozen(state)).toBe(true);
  expect(Object.isFrozen(state.scope)).toBe(true);
  expect(Object.isFrozen(state.changes)).toBe(true);
  expect(() => initialReconciliation(scope, -1)).toThrow();
  expect(() => privateChangeTopic({ ...scope, id: "bad" })).toThrow();
});
it("batches same and reordered revisions without acknowledging a hint", () => {
  let state = initialReconciliation(scope, 3);
  state = queueReconciliation(
    state,
    envelope([change(5), change(4, 4, id(3))]),
  );
  expect(state).toMatchObject({
    appliedRevision: 3,
    highestRevision: 5,
    full: false,
  });
  expect(state.changes).toHaveLength(2);
  expect(Object.isFrozen(state.changes[0])).toBe(true);
  state = queueReconciliation(
    state,
    envelope([change(5, 6), change(3, 3, id(4))]),
  );
  expect(
    state.changes.find((value) => value.entityId === id(2))?.entityVersion,
  ).toBe(6);
  expect(state.changes).toHaveLength(2);
  expect(
    queueReconciliation(state, envelope([change(6)], { ...scope, id: id(9) })),
  ).toBe(state);
  expect(
    queueReconciliation(state, {
      ...envelope([change(6)]),
      scope: { kind: "budget", id: scope.id },
    }),
  ).toBe(state);
});
it("retains deletion wins and ignores older versions while allowing newer equal-version invalidations", () => {
  let state = queueReconciliation(
    initialReconciliation(scope, 0),
    envelope([change(1, 2)]),
  );
  state = queueReconciliation(state, envelope([change(2, 1)]));
  expect(state.changes[0]?.scopeRevision).toBe(1);
  state = queueReconciliation(
    state,
    envelope([change(3, 2, id(2), "invalidate")]),
  );
  expect(state.changes[0]?.operation).toBe("invalidate");
  state = queueReconciliation(state, envelope([change(2, 2)]));
  expect(state.changes[0]?.scopeRevision).toBe(3);
  state = queueReconciliation(state, envelope([change(4, 2, id(2), "delete")]));
  state = queueReconciliation(state, envelope([change(5, 2)]));
  expect(state.changes[0]?.operation).toBe("delete");
});
it("requires full reconciliation after gaps, malformed or unknown protocol, and bounded queue overflow", () => {
  let state = queueReconciliation(
    initialReconciliation(scope, 0),
    envelope([change(3)]),
  );
  expect(state.full).toBe(true);
  expect(
    queueReconciliation(initialReconciliation(scope, 0), { protocolVersion: 2 })
      .full,
  ).toBe(true);
  state = initialReconciliation(scope, 0);
  state = queueReconciliation(
    state,
    envelope(
      Array.from({ length: 200 }, (_, index) => change(1, 1, id(index + 10))),
    ),
  );
  expect(state.changes).toHaveLength(200);
  state = queueReconciliation(state, envelope([change(2, 1, id(300))]));
  expect(state.changes).toEqual([]);
  expect(state.full).toBe(true);
});
it("advances only after an authoritative read, retains later hints, and rejects backward or unsafe cursors", () => {
  const state = queueReconciliation(
    initialReconciliation(scope, 1),
    envelope([change(3), change(4, 4, id(3))]),
  );
  const partial = advanceReconciliation(state, 3);
  expect(partial).toMatchObject({
    appliedRevision: 3,
    highestRevision: 4,
    full: true,
  });
  expect(partial.changes).toHaveLength(1);
  const done = advanceReconciliation(partial, 5);
  expect(done).toMatchObject({
    appliedRevision: 5,
    highestRevision: 5,
    full: false,
    changes: [],
  });
  expect(advanceReconciliation(initialReconciliation(scope, 0), 1).full).toBe(
    false,
  );
  expect(() => advanceReconciliation(done, 4)).toThrow("invalid_input");
  expect(() =>
    advanceReconciliation(done, Number.MAX_SAFE_INTEGER + 1),
  ).toThrow();
});
