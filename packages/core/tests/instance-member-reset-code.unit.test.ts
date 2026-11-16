import { describe, expect, it } from "vitest";
import {
  instanceMemberResetCode as format,
  parseInstanceMemberResetCode as parse,
} from "../src/instance-member-reset-code.js";
const value = {
  projectReference: "a".repeat(20),
  resetId: "00000000-0000-4000-8000-000000000002",
  token: "ab".repeat(32),
};
const canonical = `eb-reset-v1:${value.projectReference}:${value.resetId}:${value.token}`;
describe("manually transferred project-bound reset code", () => {
  it("round-trips canonical material and detaches immutable transient output", () => {
    const input = { ...value };
    expect(format(input)).toBe(canonical);
    const parsed = parse(` \n${canonical}\t `, value.projectReference);
    input.token = "cd".repeat(32);
    expect(parsed).toEqual(value);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(canonical).not.toMatch(/[/?#]/);
  });
  it.each([
    null,
    {},
    { ...value, password: "private" },
    { ...value, projectReference: "bad" },
    { ...value, resetId: "bad" },
    { ...value, token: "short" },
  ])("refuses malformed issuance material %# without echoing it", (input) => {
    expect(() => format(input)).toThrowError("invalid_input");
    try {
      format(input);
    } catch (error) {
      expect(JSON.stringify(error)).not.toContain(value.token);
    }
  });
  it.each([
    null,
    {},
    "x".repeat(257),
    "",
    canonical.replace("eb-reset-v1", "eb-reset-v2"),
    canonical + ":extra",
    canonical.replace(value.resetId, "invalid"),
    canonical.replace(value.token, "short"),
    canonical.replace(value.token, value.token.toUpperCase()),
    canonical.replace(
      value.token,
      value.token.slice(0, 30) + " " + value.token.slice(30),
    ),
    canonical.replace(value.projectReference, "b".repeat(20)),
    "https://example.test/#" + canonical,
  ])(
    "refuses malformed or foreign codes %# without echoing material",
    (input) => {
      expect(() => parse(input, value.projectReference)).toThrowError(
        "invalid_input",
      );
      try {
        parse(input, value.projectReference);
      } catch (error) {
        expect(JSON.stringify(error)).not.toContain(value.token);
      }
    },
  );
  it("requires a validated selected project before decoding capability material", () => {
    expect(() => parse(canonical, "bad")).toThrowError("invalid_input");
    expect(() => parse(canonical, null)).toThrowError("invalid_input");
  });
});
