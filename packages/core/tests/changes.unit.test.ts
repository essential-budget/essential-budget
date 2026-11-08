import { describe, expect, it } from "vitest";
import {
  changeEnvelopeSchema,
  changeEntityKindSchema,
  subscriptionRequestSchema,
  reconciliationReasonSchema,
} from "../src/changes.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const hint = {
  entityKind: "budget",
  entityId: id,
  operation: "upsert",
  entityVersion: 1,
  scopeRevision: 1,
  requestId: null,
};
const envelope = {
  protocolVersion: 1,
  scope: { kind: "budget", id },
  changes: [hint],
};

describe("identifier-only change capability contracts", () => {
  it("accepts each implemented entity, operation and scope without imposing delivery order", () => {
    for (const entityKind of changeEntityKindSchema.options)
      for (const operation of ["upsert", "delete", "invalidate"])
        for (const kind of ["budget", "personal", "instance"])
          expect(
            changeEnvelopeSchema.parse({
              ...envelope,
              scope: { kind, id },
              changes: [{ ...hint, entityKind, operation, requestId: other }],
            }).changes[0]?.entityKind,
          ).toBe(entityKind);
    expect(
      changeEnvelopeSchema.parse({
        ...envelope,
        changes: [{ ...hint, scopeRevision: 2 }, hint],
      }).changes,
    ).toHaveLength(2);
    expect(
      changeEnvelopeSchema.parse({
        ...envelope,
        changes: [hint, { ...hint, entityId: other }],
      }).changes,
    ).toHaveLength(2);
    expect(
      changeEnvelopeSchema.parse({
        ...envelope,
        changes: [hint, { ...hint, entityKind: "flow" }],
      }).changes,
    ).toHaveLength(2);
  });

  it("bounds batches and refuses duplicates, private payloads and unknown protocols", () => {
    const maximum = Array.from({ length: 200 }, (_, index) => ({
      ...hint,
      scopeRevision: index + 1,
    }));
    expect(
      changeEnvelopeSchema.safeParse({ ...envelope, changes: maximum }).success,
    ).toBe(true);
    for (const input of [
      { ...envelope, changes: [] },
      { ...envelope, changes: [...maximum, { ...hint, scopeRevision: 201 }] },
      { ...envelope, changes: [hint, hint] },
      { ...envelope, protocolVersion: 2 },
      { ...envelope, scope: { kind: "foreign", id } },
      { ...envelope, scope: { kind: "budget", id: "invalid" } },
      { ...envelope, token: "private" },
      { ...envelope, scope: { ...envelope.scope, actorId: other } },
    ])
      expect(changeEnvelopeSchema.safeParse(input).success).toBe(false);
    for (const patch of [
      { entityKind: "future-entity" },
      { entityId: "invalid" },
      { operation: "replace" },
      { entityVersion: 0 },
      { scopeRevision: 0 },
      { scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
      { requestId: "invalid" },
      { amount: 100 },
      { name: "Private financial label" },
      { imageUrl: "https://example.invalid/private" },
      { error: "private" },
    ])
      expect(
        changeEnvelopeSchema.safeParse({
          ...envelope,
          changes: [{ ...hint, ...patch }],
        }).success,
      ).toBe(false);
  });

  it("requires an explicit safe resume revision and closed reconciliation reasons", () => {
    for (const afterRevision of [0, 1, Number.MAX_SAFE_INTEGER])
      expect(
        subscriptionRequestSchema.parse({
          scope: envelope.scope,
          afterRevision,
        }).afterRevision,
      ).toBe(afterRevision);
    for (const input of [
      { scope: envelope.scope },
      { scope: envelope.scope, afterRevision: -1 },
      { scope: envelope.scope, afterRevision: 1.5 },
      { scope: envelope.scope, afterRevision: Number.MAX_SAFE_INTEGER + 1 },
      { scope: envelope.scope, afterRevision: 0, token: "private" },
    ])
      expect(subscriptionRequestSchema.safeParse(input).success).toBe(false);
    for (const reason of reconciliationReasonSchema.options)
      expect(reconciliationReasonSchema.parse(reason)).toBe(reason);
    expect(
      reconciliationReasonSchema.safeParse("private diagnostic").success,
    ).toBe(false);
  });
});
