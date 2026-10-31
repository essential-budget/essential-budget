import { describe, expect, it } from "vitest";
import {
  deliveryClaimRequestSchema,
  deliveryClaimResultSchema,
  deliveryFinishRequestSchema,
  deliveryFinishResultSchema,
} from "../src/change-delivery.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const scope = { kind: "personal", id };
const reference = { scope, revision: 2, claimToken: other, claimFence: 1 };
const payload = {
  protocolVersion: 1,
  scope,
  changes: [
    {
      entityKind: "job",
      entityId: id,
      operation: "upsert",
      entityVersion: 1,
      scopeRevision: 2,
      requestId: null,
    },
  ],
};
const message = {
  topic: `eb:v1:personal:${id}`,
  private: true,
  event: "change",
  payload,
};
const claim = { ...reference, message };
const batch = {
  state: "claimed",
  leaseExpiresAt: "2026-10-31T00:01:00.000Z",
  claims: [claim],
};

describe("private acknowledged delivery contracts", () => {
  it("accepts bounded identifier and full-reconciliation messages", () => {
    expect(deliveryClaimRequestSchema.parse({})).toEqual({});
    expect(deliveryClaimResultSchema.parse({ state: "idle" })).toEqual({
      state: "idle",
    });
    expect(deliveryClaimResultSchema.parse(batch)).toEqual(batch);
    const reconcile = {
      ...claim,
      message: {
        ...message,
        event: "reconcile",
        payload: { protocolVersion: 1, scope, reason: "queue-overflow" },
      },
    };
    expect(
      deliveryClaimResultSchema.parse({ ...batch, claims: [reconcile] }),
    ).toEqual({ ...batch, claims: [reconcile] });
    expect(
      deliveryFinishRequestSchema.parse({
        claims: [reference],
        outcome: "accepted",
      }),
    ).toEqual({ claims: [reference], outcome: "accepted" });
    expect(
      deliveryFinishRequestSchema.parse({
        claims: [reference],
        outcome: "retry",
      }).outcome,
    ).toBe("retry");
  });

  it("rejects mismatched topic, scope and revision before publishing", () => {
    for (const brokenMessage of [
      { ...message, topic: `eb:v1:personal:${other}` },
      {
        ...message,
        payload: { ...payload, scope: { ...scope, kind: "budget" } },
      },
      { ...message, payload: { ...payload, scope: { ...scope, id: other } } },
      {
        ...message,
        payload: {
          ...payload,
          changes: [{ ...payload.changes[0], scopeRevision: 3 }],
        },
      },
      { ...message, private: false },
      { ...message, payload: { ...payload, financialRecord: { amount: 1 } } },
    ])
      expect(
        deliveryClaimResultSchema.safeParse({
          ...batch,
          claims: [{ ...claim, message: brokenMessage }],
        }).success,
      ).toBe(false);
  });

  it("refuses arbitrary code, duplicate claims and malformed or excessive batches", () => {
    expect(deliveryClaimRequestSchema.safeParse({ limit: 1000 }).success).toBe(
      false,
    );
    for (const invalid of [
      { ...batch, claims: [] },
      { ...batch, claims: [claim, claim] },
      {
        ...batch,
        claims: Array.from({ length: 5 }, (_, index) => ({
          ...claim,
          claimFence: index + 1,
        })),
      },
      { ...batch, claims: [{ ...claim, claimToken: "invalid" }] },
      { ...batch, claims: [{ ...claim, claimFence: 0 }] },
      { ...batch, claims: [{ ...claim, revision: 0 }] },
      { ...batch, claims: [{ ...claim, sql: "arbitrary" }] },
      { ...batch, leaseExpiresAt: "later" },
    ])
      expect(deliveryClaimResultSchema.safeParse(invalid).success).toBe(false);
    for (const invalid of [
      { claims: [], outcome: "accepted" },
      { claims: [reference, reference], outcome: "accepted" },
      { claims: [reference], outcome: "unknown" },
      { claims: [claim], outcome: "accepted" },
      {
        claims: [{ ...reference, claimFence: Number.MAX_SAFE_INTEGER + 1 }],
        outcome: "retry",
      },
    ])
      expect(deliveryFinishRequestSchema.safeParse(invalid).success).toBe(
        false,
      );
  });

  it("bounds acknowledgement counts without accepting an empty or oversized result", () => {
    for (const value of [
      { accepted: 1, retrying: 0, leaseLost: 0 },
      { accepted: 0, retrying: 4, leaseLost: 0 },
      { accepted: 1, retrying: 1, leaseLost: 2 },
    ])
      expect(deliveryFinishResultSchema.parse(value)).toEqual(value);
    for (const value of [
      { accepted: 0, retrying: 0, leaseLost: 0 },
      { accepted: 4, retrying: 1, leaseLost: 0 },
      { accepted: -1, retrying: 1, leaseLost: 1 },
      { accepted: 1.5, retrying: 0, leaseLost: 0 },
      { accepted: 1, retrying: 0, leaseLost: 0, diagnostic: "private" },
    ])
      expect(deliveryFinishResultSchema.safeParse(value).success).toBe(false);
  });
});
