import { describe, expect, it } from "vitest";
import { evaluateArchiveCapacity } from "../src/archive-capacity.js";

describe("archive capacity preflight", () => {
  const bytes = 1_000_000_000;
  const margin = 16 * 1024 * 1024;

  it("distinguishes absent estimation support from known insufficient space", () => {
    expect(evaluateArchiveCapacity(null, bytes)).toBe("unknown");
    expect(evaluateArchiveCapacity({ quota: 0, usage: 0 }, bytes)).toBe(
      "insufficient",
    );
  });

  it("counts existing usage and preserves the required safety margin", () => {
    const usage = 200_000_000;
    expect(
      evaluateArchiveCapacity({ quota: usage + bytes + margin, usage }, bytes),
    ).toBe("available");
    expect(
      evaluateArchiveCapacity(
        { quota: usage + bytes + margin - 1, usage },
        bytes,
      ),
    ).toBe("insufficient");
    expect(evaluateArchiveCapacity({ quota: 100, usage: 101 }, 1)).toBe(
      "insufficient",
    );
  });

  it("accepts additional browser usage details without relying on them", () => {
    expect(
      evaluateArchiveCapacity(
        { quota: 2_000_000_000, usage: 0, usageDetails: { fileSystem: 0 } },
        bytes,
      ),
    ).toBe("available");
  });

  it.each([
    undefined,
    {},
    { quota: bytes + margin },
    { usage: 0 },
    { quota: "2000000000", usage: 0 },
    { quota: Infinity, usage: 0 },
    { quota: NaN, usage: 0 },
    { quota: -1, usage: 0 },
    { quota: 2_000_000_000, usage: -1 },
  ])("refuses malformed estimates: %j", (estimate) => {
    expect(evaluateArchiveCapacity(estimate, bytes)).toBe("insufficient");
  });

  it.each([0, -1, 1.5, 1_000_000_001, Infinity, NaN])(
    "rejects invalid archive sizes even without estimates: %s",
    (invalid) => {
      expect(() => evaluateArchiveCapacity(null, invalid)).toThrow();
    },
  );
});
