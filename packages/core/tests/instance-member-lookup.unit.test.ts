import { describe, expect, it } from "vitest";
import {
  instanceMemberLookupRequestSchema,
  instanceMemberLookupResultSchema,
  matchesInstanceMemberLookupResult,
  parseInstanceMemberLookupRequest,
  parseInstanceMemberLookupResult,
} from "../src/instance-member-lookup.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const request = { email: "member@example.test" };
const found = {
  actorId: id(1),
  instanceId: id(2),
  email: request.email,
  status: "found",
  target: {
    userId: id(3),
    userVersion: 4,
    membershipVersion: 5,
    email: request.email,
    role: "member",
    active: true,
  },
};

describe("current instance member lookup contract", () => {
  it("normalizes one requested address and returns detached immutable selection", () => {
    const input = { email: "  Member@Example.Test  " };
    const result = parseInstanceMemberLookupRequest(input);
    expect(result).toEqual(request);
    expect(Object.isFrozen(result)).toBe(true);
    input.email = "changed@example.test";
    expect(result).toEqual(request);
  });

  it.each([
    null,
    [],
    {},
    { email: null },
    { email: 1 },
    { email: "" },
    { email: "not-an-address" },
    { email: "member@example.test,second@example.test" },
    { email: "member@example.test\r\nBcc:second@example.test" },
    { ...request, actorId: id(4) },
    { ...request, instanceId: id(5) },
    { ...request, password: "synthetic secret" },
    { ...request, targetId: id(6) },
  ])("rejects malformed or authority-bearing lookup input %#", (input) => {
    expect(instanceMemberLookupRequestSchema.safeParse(input).success).toBe(
      false,
    );
    expect(() => parseInstanceMemberLookupRequest(input)).toThrowError(
      "invalid_input",
    );
  });

  it("preserves the email length boundary without truncating input", () => {
    const email =
      "x".repeat(64) +
      "@" +
      "y".repeat(63) +
      "." +
      "z".repeat(63) +
      "." +
      "q".repeat(56) +
      ".test";
    expect(email.length).toBe(254);
    expect(parseInstanceMemberLookupRequest({ email }).email).toBe(email);
    expect(() =>
      parseInstanceMemberLookupRequest({ email: email + "x" }),
    ).toThrowError("invalid_input");
  });

  it.each(["member", "administrator"])(
    "retains current %s role without inferring reset permission",
    (role) => {
      const input = {
        ...found,
        target: { ...found.target, role, active: false },
      };
      const result = parseInstanceMemberLookupResult(input);
      expect(result).toEqual(input);
      expect(Object.isFrozen(result)).toBe(true);
      if (result.status !== "found")
        throw new Error("Expected synthetic member");
      expect(Object.isFrozen(result.target)).toBe(true);
      input.target.email = "changed@example.test";
      expect(result.target.email).toBe(request.email);
      expect(result.target.active).toBe(false);
    },
  );

  it.each(["not-found", "ambiguous"])(
    "keeps authorized %s distinct without revealing an identity",
    (status) => {
      const result = {
        actorId: id(1),
        instanceId: id(2),
        email: request.email,
        status,
      };
      expect(parseInstanceMemberLookupResult(result)).toEqual(result);
      expect(
        matchesInstanceMemberLookupResult(request, result, id(1), id(2)),
      ).toBe(true);
      expect(
        instanceMemberLookupResultSchema.safeParse({
          ...result,
          target: found.target,
        }).success,
      ).toBe(false);
    },
  );

  it.each([
    null,
    { ...found, actorId: "wrong" },
    { ...found, instanceId: "wrong" },
    { ...found, email: "MEMBER@example.test" },
    { ...found, email: " member@example.test" },
    { ...found, status: "denied" },
    { ...found, status: "not-found" },
    { ...found, target: null },
    { ...found, target: { ...found.target, email: "other@example.test" } },
    { ...found, target: { ...found.target, email: "MEMBER@example.test" } },
    { ...found, target: { ...found.target, userId: "wrong" } },
    { ...found, target: { ...found.target, role: "owner" } },
    { ...found, target: { ...found.target, active: 1 } },
    { ...found, target: { ...found.target, userVersion: 0 } },
    { ...found, target: { ...found.target, membershipVersion: 1.5 } },
    {
      ...found,
      target: { ...found.target, userVersion: Number.MAX_SAFE_INTEGER + 1 },
    },
    { ...found, target: { ...found.target, membershipVersion: "5" } },
    { ...found, target: { ...found.target, password: "synthetic secret" } },
    { ...found, credentials: "synthetic secret" },
    { ...found, budgets: [] },
  ])("rejects malformed, foreign or private result fields %#", (input) => {
    expect(instanceMemberLookupResultSchema.safeParse(input).success).toBe(
      false,
    );
    expect(() => parseInstanceMemberLookupResult(input)).toThrowError(
      "invalid_input",
    );
  });

  it("matches exact current identity and the normalized request", () => {
    expect(
      matchesInstanceMemberLookupResult(
        { email: " MEMBER@EXAMPLE.TEST " },
        found,
        id(1),
        id(2),
      ),
    ).toBe(true);
    expect(parseInstanceMemberLookupResult(found)).toEqual(found);
  });

  it.each([
    [null, found, id(1), id(2)],
    [request, null, id(1), id(2)],
    [request, found, "invalid", id(2)],
    [request, found, id(1), "invalid"],
    [request, found, id(4), id(2)],
    [request, found, id(1), id(5)],
    [{ email: "other@example.test" }, found, id(1), id(2)],
  ])(
    "rejects changed request or identity correlation %#",
    (input, result, actor, instance) => {
      expect(
        matchesInstanceMemberLookupResult(input, result, actor, instance),
      ).toBe(false);
    },
  );

  it("sanitizes parser errors without retaining addresses, private values or causes", () => {
    for (const parse of [
      parseInstanceMemberLookupRequest,
      parseInstanceMemberLookupResult,
    ]) {
      try {
        parse({
          email: "private@example.test",
          secret: "synthetic private value",
        });
        throw new Error("Expected refusal");
      } catch (error) {
        expect(error).toMatchObject({
          code: "invalid_input",
          message: "invalid_input",
        });
        expect(error).not.toHaveProperty("cause");
        expect(JSON.stringify(error)).not.toMatch(
          /private@example|synthetic private/,
        );
      }
    }
  });
});
