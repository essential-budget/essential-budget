import { describe, expect, it } from "vitest";
import {
  requireBackupDiscard,
  backupDiscardRequestSchema,
  backupDiscardResultSchema,
} from "../src/backup-discard.js";
import { id } from "./fixtures.js";
const request = { generationId: id(1), limitRows: 256 };
describe("bounded unsuccessful generation discard contracts", () => {
  it("correlates bounded removal phases and completed metadata unlinking", () => {
    for (const phase of ["staging", "data", "catalogs", "pins"]) {
      const result = {
        state: "discard-progress",
        generationId: id(1),
        phase,
        removedCount: 256,
      };
      expect(requireBackupDiscard(request, result)).toEqual(result);
    }
    const result = { state: "generation-unlinked", generationId: id(1) };
    expect(requireBackupDiscard(request, result)).toEqual(result);
    for (const state of ["discard-unavailable", "discard-blocked"])
      expect(requireBackupDiscard(request, { state })).toEqual({ state });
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
      expect(backupDiscardRequestSchema.safeParse(input).success).toBe(false);
    for (const reply of [
      { state: "physically-deleted", generationId: id(1) },
      {
        state: "generation-unlinked",
        generationId: id(1),
        storageAbsent: true,
      },
      {
        state: "discard-progress",
        generationId: id(1),
        phase: "data",
        removedCount: 0,
      },
      {
        state: "discard-progress",
        generationId: id(1),
        phase: "root",
        removedCount: 1,
      },
    ])
      expect(backupDiscardResultSchema.safeParse(reply).success).toBe(false);
  });
  it("rejects malformed replies, cross-generation acknowledgements and oversized batches", () => {
    expect(() =>
      requireBackupDiscard(null, { state: "discard-blocked" }),
    ).toThrow("invalid_input");
    for (const reply of [
      null,
      { state: "generation-unlinked", generationId: id(2) },
      {
        state: "discard-progress",
        generationId: id(1),
        phase: "data",
        removedCount: 257,
      },
    ])
      expect(() => requireBackupDiscard(request, reply)).toThrow(
        "invalid_input",
      );
    expect(() =>
      requireBackupDiscard(
        { ...request, limitRows: 1 },
        {
          state: "discard-progress",
          generationId: id(1),
          phase: "data",
          removedCount: 2,
        },
      ),
    ).toThrow("invalid_input");
  });
});
