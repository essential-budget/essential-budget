import { describe, expect, it } from "vitest";
import {
  notificationDigestTotals,
  requireNotificationDigest,
} from "../src/notification-digest.js";
import { notificationDigestFixture } from "./notification-digest-fixture.js";

describe("retained bill-due digests", () => {
  it("keeps ordered snapshots and total display order while validating each currency independently", () => {
    const input = notificationDigestFixture(),
      before = JSON.stringify(input);
    expect(notificationDigestTotals(input.bills)).toEqual([
      { currency: "JPY", amount: 900 },
      { currency: "USD", amount: 2000 },
    ]);
    expect(requireNotificationDigest(input)).toEqual(input);
    expect(requireNotificationDigest(input)).not.toBe(input);
    expect(JSON.stringify(input)).toBe(before);
  });
  it("retains empty digests, zero-value bills, safe upper bounds, historical flows and repeated scheduled bills", () => {
    const input = notificationDigestFixture();
    input.bills = [];
    input.totals = [];
    expect(notificationDigestTotals(input.bills)).toEqual([]);
    expect(requireNotificationDigest(input)).toEqual(input);
    const original = notificationDigestFixture().bills[0]!;
    input.bills = [
      {
        ...original,
        amount: 0,
        flow: { ...original.flow, kind: "historical-flow" },
      },
    ];
    input.totals = [{ currency: "USD", amount: 0 }];
    expect(requireNotificationDigest(input)).toEqual(input);
    input.bills[0]!.amount = Number.MAX_SAFE_INTEGER;
    input.totals[0]!.amount = Number.MAX_SAFE_INTEGER;
    input.leadDays = Number.MAX_SAFE_INTEGER;
    expect(requireNotificationDigest(input)).toEqual(input);
  });
  it("detects overflow before converting exact currency totals back to numbers", () => {
    const input = notificationDigestFixture();
    input.bills = [
      { ...input.bills[0]!, amount: Number.MAX_SAFE_INTEGER },
      { ...input.bills[0]!, amount: 1 },
    ];
    input.totals = [{ currency: "USD", amount: Number.MAX_SAFE_INTEGER }];
    expect(() => notificationDigestTotals(input.bills)).toThrow(
      "amount_overflow",
    );
    expect(() => requireNotificationDigest(input)).toThrow("amount_overflow");
  });
  it("rejects invented, duplicated, missing or mixed-currency totals", () => {
    for (const totals of [
      [],
      [{ currency: "USD", amount: 2900 }],
      [
        { currency: "USD", amount: 2000 },
        { currency: "USD", amount: 900 },
      ],
      [
        { currency: "USD", amount: 2000 },
        { currency: "EUR", amount: 900 },
      ],
      [
        { currency: "USD", amount: 1999 },
        { currency: "JPY", amount: 900 },
      ],
      [
        { currency: "USD", amount: 2000 },
        { currency: "JPY", amount: 900 },
        { currency: "EUR", amount: 0 },
      ],
    ])
      expect(() =>
        requireNotificationDigest({ ...notificationDigestFixture(), totals }),
      ).toThrow("invalid_input");
  });
  it("never permits an active flow under a historical budget", () => {
    const input = notificationDigestFixture();
    input.bills[0]!.budget.kind = "historical-budget";
    expect(() => requireNotificationDigest(input)).toThrow("invalid_input");
  });
  it.each(
    [
      null,
      [],
      {},
      { version: 2 },
      { version: "1" },
      ...["", "2026-02-29", "0000-01-01", "2026-11-04T00:00:00Z", null].map(
        (digestDate) => ({ ...notificationDigestFixture(), digestDate }),
      ),
      ...[-1, 0.1, Number.MAX_SAFE_INTEGER + 1, Infinity, null, "7"].map(
        (leadDays) => ({ ...notificationDigestFixture(), leadDays }),
      ),
      { ...notificationDigestFixture(), actorId: "synthetic" },
      { ...notificationDigestFixture(), bills: null },
      { ...notificationDigestFixture(), totals: null },
    ].map((input) => ({ input })),
  )("rejects malformed envelope %#", ({ input }) =>
    expect(() => requireNotificationDigest(input)).toThrow("invalid_input"),
  );
  it.each(
    [
      null,
      [],
      {},
      ...[-1, 0.1, Number.MAX_SAFE_INTEGER + 1, NaN, null, "1200"].map(
        (amount) => ({ ...notificationDigestFixture().bills[0], amount }),
      ),
      ...["usd", "ABC", null].map((currency) => ({
        ...notificationDigestFixture().bills[0],
        currency,
      })),
      ...["2026-02-29", null].map((dueDate) => ({
        ...notificationDigestFixture().bills[0],
        dueDate,
      })),
      ...[
        { kind: "budget", id: "bad", name: "Synthetic" },
        {
          kind: "budget",
          id: notificationDigestFixture().bills[0]!.budget.id,
          name: " ",
        },
        {
          kind: "budget",
          id: notificationDigestFixture().bills[0]!.budget.id,
          name: "Synthetic",
          ownerId: "synthetic",
        },
        {
          kind: "foreign",
          id: notificationDigestFixture().bills[0]!.budget.id,
          name: "Synthetic",
        },
        null,
      ].map((budget) => ({ ...notificationDigestFixture().bills[0], budget })),
      {
        ...notificationDigestFixture().bills[0],
        flow: {
          ...notificationDigestFixture().bills[0]!.flow,
          permission: "owner",
        },
      },
      {
        ...notificationDigestFixture().bills[0],
        url: "https://example.invalid",
      },
    ].map((bill) => ({ bill })),
  )("rejects malformed bill boundaries %#", ({ bill }) => {
    expect(() => notificationDigestTotals([bill])).toThrow("invalid_input");
    expect(() =>
      requireNotificationDigest({
        ...notificationDigestFixture(),
        bills: [bill],
      }),
    ).toThrow("invalid_input");
  });
});
