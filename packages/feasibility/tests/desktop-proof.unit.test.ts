import { describe, expect, it } from "vitest";
import { assertDesktopProof } from "../src/desktop-proof.js";

const identity = {
  schemaVersion: 1 as const,
  runToken: "6a69b94d-4d19-4e9b-8600-6332a074762c",
  sourceSha256: "a".repeat(64),
  instanceId: "123456789",
};
const proof = {
  identity,
  status: "passed",
  interactive: true,
  session: 1,
  exitCode: 0,
};

describe("interactive desktop proof", () => {
  it("accepts the completed owned proof without mutating it", () => {
    const before = structuredClone(proof);
    expect(() => assertDesktopProof(proof, identity)).not.toThrow();
    expect(proof).toEqual(before);
  });

  it.each([
    null,
    {},
    {
      ...proof,
      identity: {
        ...identity,
        runToken: "b6b6417b-a19e-48d1-9097-b0fe4ea22c40",
      },
    },
    { ...proof, identity: { ...identity, sourceSha256: "b".repeat(64) } },
    { ...proof, identity: { ...identity, instanceId: "987654321" } },
    { ...proof, identity: { ...identity, schemaVersion: 2 } },
    { ...proof, identity: { ...identity, sourceSha256: "invalid" } },
    { ...proof, status: "pending" },
    { ...proof, status: "running" },
    { ...proof, status: "failed" },
    { ...proof, interactive: false },
    { ...proof, session: 0 },
    { ...proof, session: -1 },
    { ...proof, session: 1.5 },
    { ...proof, session: "1" },
    { ...proof, exitCode: 7 },
    { ...proof, exitCode: null },
    { ...proof, exitCode: undefined },
    { ...proof, error: "incomplete run" },
  ])("rejects an unsafe, foreign, or incomplete result %#", (value) => {
    expect(() => assertDesktopProof(value, identity)).toThrow();
  });

  it("rejects malformed expected identity", () => {
    expect(() =>
      assertDesktopProof(proof, { ...identity, instanceId: "0" }),
    ).toThrow();
  });
});
