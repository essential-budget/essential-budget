import { describe, expect, it } from "vitest";
import { runtimeSchema } from "../src/runtime.js";

describe("client runtime boundary", () => {
  it("accepts the two approved client targets", () => {
    expect(runtimeSchema.parse("web")).toBe("web");
    expect(runtimeSchema.parse("desktop")).toBe("desktop");
  });
  it("refuses unknown targets and non-string configuration", () => {
    for (const input of [undefined, null, {}, 1, "", "native", "WEB"])
      expect(runtimeSchema.safeParse(input).success).toBe(false);
  });
});
