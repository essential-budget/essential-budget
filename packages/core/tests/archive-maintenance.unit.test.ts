import { expect, it } from "vitest";
import {
  archiveMaintenanceCommandSchema,
  requireArchiveMaintenanceNotice,
} from "../src/archive-maintenance.js";
import { platformError } from "../src/errors.js";
const requestId = "00000000-0000-4000-8000-000000000001",
  command = { requestId, sequence: 1 };
it("correlates every acknowledged cleanup result without transporting job or user data", () => {
  for (const notice of [
    ...["complete", "busy", "pending", "foreign", "more"].map((outcome) => ({
      ...command,
      state: "progress",
      outcome,
    })),
    { ...command, state: "complete" },
    { ...command, state: "failed", error: platformError("recovery_storage") },
  ])
    expect(requireArchiveMaintenanceNotice(command, notice)).toEqual(notice);
});
it("refuses stale, reordered or malformed results and invalid sequence bounds", () => {
  for (const notice of [
    {
      ...command,
      state: "complete",
      requestId: "00000000-0000-4000-8000-000000000002",
    },
    { ...command, state: "complete", sequence: 2 },
    { ...command, state: "complete", jobId: requestId },
    { ...command, state: "progress", outcome: "deleted" },
    null,
  ])
    expect(() => requireArchiveMaintenanceNotice(command, notice)).toThrow();
  for (const sequence of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
    expect(
      archiveMaintenanceCommandSchema.safeParse({ requestId, sequence })
        .success,
    ).toBe(false);
  expect(() =>
    requireArchiveMaintenanceNotice(
      { ...command, sequence: 0 },
      { ...command, state: "complete" },
    ),
  ).toThrow();
});
