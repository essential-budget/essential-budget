import { describe, expect, it } from "vitest";
import { positiveQuantitySchema } from "../src/quantity.js";
import { shoppingCloseoutSnapshotSchema } from "../src/shopping-closeout.js";
describe("exact retained shopping closeout facts", () => {
  it("preserves decimal text and unknown quantities without rounding", () => {
    for (const quantity of [
      "1",
      "0.00000001",
      "0.125",
      "0.12500000",
      "9007199254740991",
      "9007199254740991.00000000",
    ])
      expect(positiveQuantitySchema.parse(quantity)).toBe(quantity);
    for (const quantity of [null, "0.12500000"]) {
      const original = Object.freeze({
        name: "  Synthetic frozen á🍎  ",
        quantity,
      });
      expect(shoppingCloseoutSnapshotSchema.parse(original)).toEqual(original);
    }
  });
  it("rejects malformed, zero, negative, excessive precision and unsafe quantities", () => {
    for (const quantity of [
      0.125,
      null,
      undefined,
      "",
      "0",
      "0.00000000",
      "-1",
      "01",
      " 1",
      "1 ",
      "1.",
      ".5",
      "+1",
      "1e2",
      "Infinity",
      "NaN",
      "0.000000001",
      "1.000000000",
      "9007199254740991.00000001",
      "9007199254740992",
      "99999999999999999",
    ])
      expect(positiveQuantitySchema.safeParse(quantity).success).toBe(false);
  });
  it("requires the complete frozen facts and refuses unrecognized authority or price fields", () => {
    for (const value of [
      null,
      [],
      {},
      { name: "Synthetic" },
      { name: "", quantity: "1" },
      { name: "   ", quantity: "1" },
      { name: "Synthetic\0", quantity: "1" },
      { name: "Synthetic\ud800", quantity: "1" },
      { name: 12, quantity: "1" },
      { name: "Synthetic", quantity: "0" },
      { name: "Synthetic", quantity: "1", receiptId: "unbound" },
      { name: "Synthetic", quantity: "1", amount: 0.1 },
    ])
      expect(shoppingCloseoutSnapshotSchema.safeParse(value).success).toBe(
        false,
      );
  });
});
