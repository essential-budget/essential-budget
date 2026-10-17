import { describe, expect, it } from "vitest";
import {
  canonicalizeEntity,
  EntityHasher,
  hashEntity,
  isValidUuid,
  areValidUuids,
  uuidSchema,
  domainErrorCodeSchema,
  DomainError,
} from "../src/index.js";
import { freeze, id } from "./fixtures.js";

describe("portable identity contracts", () => {
  it("validates canonical UUIDs and known error codes", () => {
    expect(isValidUuid(id(1))).toBe(true);
    expect(isValidUuid("invalid")).toBe(false);
    expect(areValidUuids([id(1), id(2)])).toBe(true);
    expect(areValidUuids([id(1), null])).toBe(false);
    expect(areValidUuids(id(1))).toBe(false);
    expect(
      uuidSchema.safeParse("0199a134-a801-7000-8000-000000000001").success,
    ).toBe(true);
    expect(
      uuidSchema.safeParse("0199A134-A801-7000-8000-000000000001").success,
    ).toBe(false);
    expect(domainErrorCodeSchema.parse("amount_overflow")).toBe(
      "amount_overflow",
    );
    expect(new DomainError("invalid_input").name).toBe("DomainError");
  });
  it("hashes known canonical bytes with a versioned SHA-256 contract", async () => {
    expect(await EntityHasher.hash({ b: 2, a: 1 })).toBe(
      "sha256-v1:c32abf801622c5afd6bcbae4a29d36501d6292bdd1f96b84c722d3e44247f0c6",
    );
    expect(await hashEntity({ a: 1, b: 2 })).toBe(
      await hashEntity({ b: 2, a: 1 }),
    );
    expect(await hashEntity({ a: null })).not.toBe(await hashEntity({}));
  });
  it("preserves empty fields, multiplicity and sibling values with explicit omissions", () => {
    const value = freeze({
      account: { balance: 50, name: "Checking" },
      a: [null, "", [], true, 1, 1],
      z: false,
    });
    expect(canonicalizeEntity(value, [["account", "balance"]])).toBe(
      '{"a":[null,"",[],true,1,1],"account":{"name":"Checking"},"z":false}',
    );
    expect(canonicalizeEntity(value, [["account"]])).toContain('"a"');
    expect(canonicalizeEntity({ "a.b": 2, a: { b: 1 } }, [["a", "b"]])).toBe(
      '{"a":{},"a.b":2}',
    );
    const noPrototype: object = Object.create(null);
    expect(canonicalizeEntity(noPrototype)).toBe("{}");
    expect(canonicalizeEntity(JSON.parse('{"__proto__":{"x":1}}'))).toBe(
      '{"__proto__":{"x":1}}',
    );
  });
  it("refuses non-wire values, cycles, holes, unsafe numbers and excessive nesting", () => {
    const cyclic: unknown[] = [];
    cyclic.push(cyclic);
    for (const value of [
      undefined,
      NaN,
      Infinity,
      1.25,
      9007199254740992,
      1n,
      () => 0,
      new Date(),
      new Map(),
      new Array(1),
      new Array(10001).fill(1),
      cyclic,
    ])
      expect(() => canonicalizeEntity(value)).toThrow();
  });
});
