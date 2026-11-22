import { describe, expect, it } from "vitest";
import {
  timezoneChoiceSchema,
  timezoneCommandSchema,
  timezoneReceiptSchema,
  matchesTimezoneReceipt,
} from "../src/timezone.js";
import { timeZoneSchema } from "../src/dates.js";
import { id, freeze } from "./fixtures.js";

const command = {
  command: "timezone.set",
  requestId: id(1),
  expectedVersion: 3,
  timezone: "America/New_York",
};
const receipt = {
  requestId: id(1),
  userId: id(2),
  timezone: "America/New_York",
  settingsVersion: 4,
  scopeRevision: 5,
};
describe("account timezone contract", () => {
  it("preserves every retained choice as a valid named timezone", () => {
    expect(timezoneChoiceSchema.options).toHaveLength(12);
    for (const timezone of timezoneChoiceSchema.options) {
      expect(timeZoneSchema.parse(timezone)).toBe(timezone);
      expect(
        timezoneCommandSchema.parse(freeze({ ...command, timezone })),
      ).toEqual({ ...command, timezone });
    }
  });
  it.each([
    null,
    {},
    { ...command, command: "timezone.reset" },
    { ...command, timezone: "Synthetic/Invalid" },
    { ...command, timezone: "+01:00" },
    { ...command, timezone: "UTC " },
    { ...command, userId: id(3) },
    { ...command, expectedVersion: 0 },
    { ...command, expectedVersion: 1.5 },
    { ...command, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
    { ...command, requestId: "invalid" },
  ])("rejects malformed or caller-owned metadata %j", (input) => {
    expect(timezoneCommandSchema.safeParse(input).success).toBe(false);
    expect(matchesTimezoneReceipt(input, receipt, id(2))).toBe(false);
  });
  it("accepts only this actor's exact request, choice and adjacent committed version", () => {
    expect(timezoneReceiptSchema.parse(freeze(receipt))).toEqual(receipt);
    expect(matchesTimezoneReceipt(command, receipt, id(2))).toBe(true);
    expect(
      matchesTimezoneReceipt(
        command,
        { ...receipt, settingsVersion: 3 },
        id(2),
      ),
    ).toBe(true);
    for (const output of [
      null,
      { ...receipt, requestId: id(9) },
      { ...receipt, userId: id(3) },
      { ...receipt, timezone: "UTC" },
      { ...receipt, settingsVersion: 2 },
      { ...receipt, settingsVersion: 5 },
      { ...receipt, settingsVersion: 0 },
      { ...receipt, scopeRevision: 0 },
      { ...receipt, secret: "unexpected" },
    ])
      expect(matchesTimezoneReceipt(command, output, id(2))).toBe(false);
    expect(matchesTimezoneReceipt(command, receipt, id(3))).toBe(false);
    expect(
      matchesTimezoneReceipt(
        { ...command, expectedVersion: Number.MAX_SAFE_INTEGER },
        { ...receipt, settingsVersion: Number.MAX_SAFE_INTEGER },
        id(2),
      ),
    ).toBe(true);
  });
});
