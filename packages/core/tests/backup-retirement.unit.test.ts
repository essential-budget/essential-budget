import { describe, expect, it } from "vitest";
import {
  requireBackupRetirement,
  backupRetirementRequestSchema,
  backupRetirementResultSchema,
} from "../src/backup-retirement.js";
import { id } from "./fixtures.js";
const request = { generationId: id(1), limitRows: 256 };
describe("bounded recovery generation retirement contracts", () => {
  it("correlates bounded removal phases and completed metadata unlinking", () => {
    for (const phase of ["data", "catalogs", "pins"]) {
      const result = {
        state: "retirement-progress",
        generationId: id(1),
        phase,
        removedCount: 256,
      };
      expect(requireBackupRetirement(request, result)).toEqual(result);
    }
    const result = { state: "generation-unlinked", generationId: id(1) };
    expect(requireBackupRetirement(request, result)).toEqual(result);
    for (const state of [
      "retirement-unavailable",
      "retirement-blocked",
      "staging-required",
    ])
      expect(requireBackupRetirement(request, { state })).toEqual({ state });
  });
  it("rejects invalid limits, forged authority and unsupported physical deletion claims", () => {
    for (const input of [
      null,
      {},
      { ...request, actorId: id(2) },
      { ...request, limitRows: 0 },
      { ...request, limitRows: 257 },
      { ...request, limitRows: 1.5 },
      { ...request, generationId: "bad" },
    ])
      expect(backupRetirementRequestSchema.safeParse(input).success).toBe(
        false,
      );
    for (const reply of [
      { state: "physically-deleted", generationId: id(1) },
      {
        state: "generation-unlinked",
        generationId: id(1),
        storageAbsent: true,
      },
      {
        state: "retirement-progress",
        generationId: id(1),
        phase: "data",
        removedCount: 0,
      },
      {
        state: "retirement-progress",
        generationId: id(1),
        phase: "root",
        removedCount: 1,
      },
    ])
      expect(backupRetirementResultSchema.safeParse(reply).success).toBe(false);
  });
  it("rejects malformed replies, cross-generation acknowledgements and oversized batches", () => {
    expect(() =>
      requireBackupRetirement(null, { state: "retirement-blocked" }),
    ).toThrow("invalid_input");
    for (const reply of [
      null,
      { state: "generation-unlinked", generationId: id(2) },
      {
        state: "retirement-progress",
        generationId: id(1),
        phase: "data",
        removedCount: 257,
      },
    ])
      expect(() => requireBackupRetirement(request, reply)).toThrow(
        "invalid_input",
      );
    expect(() =>
      requireBackupRetirement(
        { ...request, limitRows: 1 },
        {
          state: "retirement-progress",
          generationId: id(1),
          phase: "data",
          removedCount: 2,
        },
      ),
    ).toThrow("invalid_input");
  });
});
