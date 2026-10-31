import { describe, expect, it } from "vitest";
import {
  changeReadRequestSchema,
  changeReadResultSchema,
  changePruneRequestSchema,
  changePruneResultSchema,
} from "../src/change-cursor.js";
const scope = { kind: "personal", id: "00000000-0000-4000-8000-000000000001" };
const hint = (revision: number, entity = scope.id) => ({
  entityKind: "budget",
  entityId: entity,
  operation: "delete",
  entityVersion: 1,
  scopeRevision: revision,
  requestId: null,
});
const empty = {
  state: "changes",
  scope,
  afterRevision: 0,
  scopeRevision: 0,
  minimumRetainedRevision: 0,
  changes: [],
};
describe("authorized change cursor contracts", () => {
  it("accepts empty snapshots and complete ordered identifier windows", () => {
    expect(changeReadResultSchema.parse(empty)).toEqual(empty);
    const result = {
      ...empty,
      scopeRevision: 2,
      changes: [
        hint(1),
        hint(1, "00000000-0000-4000-8000-000000000002"),
        hint(2),
      ],
    };
    expect(changeReadResultSchema.parse(result)).toEqual(result);
    expect(
      changeReadResultSchema.parse({
        ...empty,
        afterRevision: 2,
        scopeRevision: 2,
        minimumRetainedRevision: 2,
      }),
    ).toMatchObject({ changes: [] });
  });
  it("refuses impossible floors, stale or future cursor deltas, missing revisions and duplicate identities", () => {
    for (const value of [
      { ...empty, minimumRetainedRevision: 1 },
      { ...empty, scopeRevision: 1, minimumRetainedRevision: 1 },
      { ...empty, afterRevision: 1 },
      { ...empty, scopeRevision: 2, changes: [hint(2)] },
      { ...empty, scopeRevision: 1, changes: [hint(1), hint(1)] },
      { ...empty, scopeRevision: 1, changes: [hint(0)] },
      { ...empty, afterRevision: 1, scopeRevision: 2, changes: [hint(1)] },
      { ...empty, scopeRevision: 1, changes: [hint(2)] },
      { ...empty, scopeRevision: 2, changes: [hint(2), hint(1)] },
    ])
      expect(changeReadResultSchema.safeParse(value).success).toBe(false);
  });
  it("correlates resynchronization reasons with the cursor position", () => {
    for (const [
      reason,
      afterRevision,
      scopeRevision,
      minimumRetainedRevision,
    ] of [
      ["history-pruned", 0, 2, 1],
      ["revision-ahead", 3, 2, 0],
      ["queue-overflow", 0, 1, 0],
      ["unknown-protocol", 1, 2, 1],
      ["revision-gap", 0, 2, 0],
    ] as const) {
      const value = {
        state: "resync",
        scope,
        reason,
        afterRevision,
        scopeRevision,
        minimumRetainedRevision,
      };
      expect(changeReadResultSchema.parse(value)).toEqual(value);
      expect(
        changeReadResultSchema.safeParse({
          ...value,
          afterRevision: scopeRevision,
        }).success,
      ).toBe(false);
    }
    for (const afterRevision of [0, 3])
      expect(
        changeReadResultSchema.safeParse({
          state: "resync",
          scope,
          reason: "revision-gap",
          afterRevision,
          scopeRevision: 2,
          minimumRetainedRevision: 1,
        }).success,
      ).toBe(false);
  });
  it("bounds strict requests, hints and maintenance counts", () => {
    expect(changeReadRequestSchema.parse({ scope, afterRevision: 0 })).toEqual({
      scope,
      afterRevision: 0,
    });
    for (const request of [
      { scope, afterRevision: -1 },
      { scope, afterRevision: 0, actorId: scope.id },
    ])
      expect(changeReadRequestSchema.safeParse(request).success).toBe(false);
    expect(
      changeReadResultSchema.safeParse({
        ...empty,
        scopeRevision: 1,
        changes: Array.from({ length: 201 }, () => hint(1)),
      }).success,
    ).toBe(false);
    expect(changePruneRequestSchema.parse({})).toEqual({});
    expect(
      changePruneRequestSchema.safeParse({ before: "tomorrow" }).success,
    ).toBe(false);
    expect(
      changePruneResultSchema.parse({ revisions: 100, changes: 1000 }),
    ).toEqual({ revisions: 100, changes: 1000 });
    for (const value of [
      { revisions: 101, changes: 1 },
      { revisions: 1, changes: 1001 },
      { revisions: 1, changes: -1 },
      { revisions: 0, changes: 0, scope },
    ])
      expect(changePruneResultSchema.safeParse(value).success).toBe(false);
  });
});
