import { describe, expect, it } from "vitest";
import {
  initialBalanceFeedback,
  receiptBalanceChanges,
  queueBalanceFeedback,
  flushBalanceFeedback,
  type BalanceChange,
} from "../src/balance-feedback.js";
import { result } from "./transaction-receipt-fixture.js";
import { id } from "./fixtures.js";

const change = (patch: Partial<BalanceChange> = {}): BalanceChange => ({
  accountId: id(3),
  name: "Synthetic account",
  before: 1000,
  after: 975,
  version: 2,
  ...patch,
});
describe("committed balance feedback", () => {
  it("requires scoped valid receipts and optional safe pre-write facts", () => {
    const receipt = result();
    expect(receiptBalanceChanges(id(20), receipt)).toEqual([]);
    const current = {
      ...receipt,
      entities: receipt.entities.map((entry) =>
        entry.kind === "account" ? { ...entry, balanceBefore: 1000 } : entry,
      ),
    };
    expect(receiptBalanceChanges(id(20), current)).toEqual([
      change({ name: "Synthetic current" }),
    ]);
    expect(() => receiptBalanceChanges("invalid", current)).toThrow();
    expect(() => receiptBalanceChanges(id(21), current)).toThrow();
    expect(() =>
      receiptBalanceChanges(id(20), {
        ...current,
        entities: current.entities.map((entry) =>
          entry.kind === "account" ? { ...entry, balanceBefore: 0.1 } : entry,
        ),
      }),
    ).toThrow();
    expect(() => receiptBalanceChanges(id(20), {})).toThrow();
  });
  it("leaves an empty state unchanged", () => {
    const state = initialBalanceFeedback();
    expect(queueBalanceFeedback(state, [])).toBe(state);
    expect(flushBalanceFeedback(state)).toEqual({ state, changes: [] });
  });
  it("combines several accounts and preserves earliest before/latest after", () => {
    const original = initialBalanceFeedback();
    const first = queueBalanceFeedback(original, [
      change(),
      change({ accountId: id(4), before: 2000, after: 2025 }),
    ]);
    const second = queueBalanceFeedback(first, [
      change({ before: 975, after: 900, version: 3, name: "Renamed" }),
    ]);
    expect(original).toEqual(initialBalanceFeedback());
    expect(first.pending[0]?.after).toBe(975);
    const flushed = flushBalanceFeedback(second);
    expect(flushed.changes).toEqual([
      change({ after: 900, version: 3, name: "Renamed" }),
      change({ accountId: id(4), before: 2000, after: 2025 }),
    ]);
    expect(flushed.state.pending).toEqual([]);
    expect(flushed.state.delivered).toEqual({ [id(3)]: 3, [id(4)]: 2 });
  });
  it("orders delayed replies by account version and ignores repeats within a burst", () => {
    const latest = change({
      before: 950,
      after: 925,
      version: 4,
      name: "Latest",
    });
    const initial = queueBalanceFeedback(initialBalanceFeedback(), [latest]);
    const ordered = queueBalanceFeedback(initial, [
      change(),
      change({ before: 975, after: 950, version: 3 }),
    ]);
    expect(flushBalanceFeedback(ordered).changes).toEqual([
      change({ after: 925, version: 4, name: "Latest" }),
    ]);
    expect(
      queueBalanceFeedback(ordered, [
        latest,
        change(),
        change({ before: 975, after: 950, version: 3 }),
      ]),
    ).toBe(ordered);
  });
  it("suppresses exact or older replay after presentation while admitting newer facts", () => {
    const delivered = flushBalanceFeedback(
      queueBalanceFeedback(initialBalanceFeedback(), [change()]),
    ).state;
    expect(
      queueBalanceFeedback(delivered, [change(), change({ version: 1 })]),
    ).toBe(delivered);
    const next = queueBalanceFeedback(delivered, [
      change({ before: 975, after: 950, version: 3 }),
    ]);
    expect(flushBalanceFeedback(next).changes).toEqual([
      change({ before: 975, after: 950, version: 3 }),
    ]);
  });
  it("consumes net-zero versions and keeps safe endpoints without subtracting them", () => {
    let state = queueBalanceFeedback(initialBalanceFeedback(), [change()]);
    state = queueBalanceFeedback(state, [
      change({ before: 975, after: 1000, version: 3 }),
    ]);
    const zero = flushBalanceFeedback(state);
    expect(zero.changes).toEqual([]);
    expect(queueBalanceFeedback(zero.state, [change()])).toBe(zero.state);
    const extremes = change({
      before: -Number.MAX_SAFE_INTEGER,
      after: Number.MAX_SAFE_INTEGER,
      version: 4,
    });
    expect(
      flushBalanceFeedback(queueBalanceFeedback(zero.state, [extremes]))
        .changes,
    ).toEqual([extremes]);
  });
});
