import { expect, it } from "vitest";
import { DomainError } from "@essential-budget/core/primitives";
import { platformError } from "@essential-budget/core/errors";
import {
  mutationFailure,
  mutationResourceKey,
  nextMutationPending,
} from "../src/mutation-policy.js";
it("namespaces the full entity key rather than only its last identifier", () => {
  expect(mutationResourceKey("budget", "group:one:item")).not.toBe(
    mutationResourceKey("budget", "group:two:item"),
  );
  for (const [type, key] of [
    ["bad:type", "item"],
    ["budget", ""],
    ["budget", "x".repeat(2049)],
    ["budget", "a\0b"],
    ["budget", "a\u007fb"],
  ])
    expect(() => mutationResourceKey(type!, key!)).toThrow(
      expect.objectContaining({ code: "invalid_input" }),
    );
});
it("bounds queued work without imposing a data quota", () => {
  expect(nextMutationPending(0)).toBe(1);
  expect(nextMutationPending(127)).toBe(128);
  expect(() => nextMutationPending(128)).toThrow(
    expect.objectContaining({ code: "retry_later" }),
  );
  for (const value of [-1, 0.5, Infinity])
    expect(() => nextMutationPending(value)).toThrow(
      expect.objectContaining({ code: "invalid_input" }),
    );
});
it("retains declared failures and classifies unconfirmed dispatched failures conservatively", () => {
  expect(mutationFailure(platformError("denied"), true, false).code).toBe(
    "denied",
  );
  expect(
    mutationFailure(new DomainError("version_conflict"), true, false).code,
  ).toBe("version_conflict");
  expect(mutationFailure(new Error("private detail"), true, false).code).toBe(
    "transport_outcome_unknown",
  );
  expect(mutationFailure(new Error("private detail"), false, true).code).toBe(
    "cancelled",
  );
  expect(mutationFailure(new Error("private detail"), false, false).code).toBe(
    "invalid_input",
  );
});
