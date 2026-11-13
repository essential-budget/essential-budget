import { describe, expect, it } from "vitest";
import {
  reportExportInputSchema,
  reportWorkerStartSchema,
  reportWorkerCancelSchema,
  reportWorkerNoticeSchema,
  requireReportWorkerReady,
  requireReportReadScope,
} from "../src/report-export-worker.js";
import { reportManifestMaxBytes } from "../src/report-archive.js";
import { platformError } from "../src/errors.js";
import { id, freeze } from "./fixtures.js";
const key = {
  format: "essential-budget-recovery-key-v1",
  keyId: id(3),
  recipient: "age1" + "q".repeat(58),
  identitySha256: "a".repeat(64),
  encryptedIdentity: btoa(
    `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n` +
      "x".repeat(40),
  ),
};
function command() {
  return reportWorkerStartSchema.parse({
    operation: "start",
    key,
    createdAt: "2026-01-01T00:00:00.000Z",
    job: {
      id: id(4),
      owner: {
        connectionId: id(5),
        instanceId: id(6),
        userId: id(2),
        generation: 1,
        mode: "hosted",
      },
      createdAt: 1000,
      state: "active",
    },
    input: {
      budgetId: id(7),
      scopeRevision: 2,
      kind: "csv",
      table: {
        format: "essential-budget-report-table-v1",
        source: "planner",
        title: "Synthetic report",
        currency: "USD",
        formatLocale: "en-US",
        columns: [{ id: "name", label: "Name", kind: "text" }],
        rows: [
          {
            kind: "record",
            id: "one",
            cells: [{ kind: "text", value: "Café 👛" }],
          },
        ],
      },
    },
  });
}
function ready() {
  const bytes = atob(key.encryptedIdentity).length;
  return {
    jobId: id(4),
    state: "ready",
    kind: "csv",
    offer: { id: id(4), kind: "report", bytes: bytes + 201 + 201 + 580 },
    receipt: {
      bytes: bytes + 201 + 201 + 580,
      sha256: "b".repeat(64),
      key: { bytes, sha256: key.identitySha256 },
      manifest: { bytes: 201, sha256: "c".repeat(64) },
      document: { bytes: 201, sha256: "d".repeat(64) },
    },
  };
}
describe("protected report Worker protocol", () => {
  it("requires a current committed read scope for viewers, editors and owners", () => {
    const captured = command().input;
    const state = {
      budgetId: captured.budgetId,
      scopeRevision: 2,
      latestRevision: 2,
      closed: false,
      status: "ready" as const,
      permission: "view" as const,
      error: null,
      recoveryError: false,
      refreshing: false,
      pending: [],
    };
    for (const permission of ["view", "edit", "owner"] as const)
      expect(() =>
        requireReportReadScope(captured, freeze({ ...state, permission })),
      ).not.toThrow();
    for (const [patch, code] of [
      [{ closed: true }, "cancelled"],
      [{ budgetId: id(99) }, "cancelled"],
      [{ error: platformError("unauthenticated") }, "unauthenticated"],
      [{ recoveryError: true }, "retry_later"],
      [{ permission: null }, "denied"],
      [{ status: "loading" as const }, "retry_later"],
      [{ refreshing: true }, "retry_later"],
      [{ pending: [{}] }, "retry_later"],
      [{ scopeRevision: 3 }, "retry_later"],
      [{ latestRevision: 3 }, "retry_later"],
    ] as const)
      expect(() =>
        requireReportReadScope(captured, { ...state, ...patch }),
      ).toThrow(code);
  });
  it("detaches complete captured CSV and workbook commands without accepting permission or secret fields", () => {
    const original = command();
    const parsed = reportWorkerStartSchema.parse(freeze(original));
    expect(parsed).toEqual(original);
    expect(parsed.input.table.rows).not.toBe(original.input.table.rows);
    const workbook = {
      ...original.input,
      kind: "xlsx",
      labels: {
        worksheet: "Planner",
        income: "Income",
        expense: "Expenses",
        difference: "Difference",
      },
    };
    expect(reportExportInputSchema.parse(workbook).kind).toBe("xlsx");
    for (const patch of [
      { passphrase: "Synthetic forbidden phrase" },
      { credentials: {} },
      { permission: "owner" },
      { filename: "private.csv" },
    ])
      expect(
        reportWorkerStartSchema.safeParse({ ...original, ...patch }).success,
      ).toBe(false);
    expect(
      reportExportInputSchema.safeParse({
        ...original.input,
        permission: "owner",
      }).success,
    ).toBe(false);
    expect(
      reportExportInputSchema.safeParse({ ...workbook, labels: {} }).success,
    ).toBe(false);
    expect(
      reportExportInputSchema.safeParse({ ...original.input, kind: "pdf" })
        .success,
    ).toBe(false);
  });
  it("rejects inactive and foreign-runtime jobs, malformed captures and over-bound metadata", () => {
    const input = command();
    for (const job of [
      { ...input.job, state: "cleanup" },
      { ...input.job, owner: { ...input.job.owner, mode: "local" } },
    ])
      expect(reportWorkerStartSchema.safeParse({ ...input, job }).success).toBe(
        false,
      );
    for (const patch of [
      { budgetId: "invalid" },
      { scopeRevision: -1 },
      { scopeRevision: 0.5 },
      { table: {} },
    ])
      expect(
        reportExportInputSchema.safeParse({ ...input.input, ...patch }).success,
      ).toBe(false);
    expect(
      reportExportInputSchema.safeParse({
        ...input.input,
        table: {
          ...input.input.table,
          title: "x".repeat(reportManifestMaxBytes + 1),
        },
      }).success,
    ).toBe(false);
    expect(
      reportExportInputSchema.safeParse({
        ...input.input,
        table: {
          ...input.input.table,
          title: "x".repeat(reportManifestMaxBytes),
        },
      }).success,
    ).toBe(true);
  });
  it("accepts only a correlated verified report offer", () => {
    expect(
      requireReportWorkerReady(freeze(ready()), freeze(command())),
    ).toEqual(ready());
    const value = ready();
    for (const patch of [
      { state: "progress", jobId: id(4), sequence: 1 },
      { ...value, jobId: id(9) },
      { ...value, kind: "xlsx" },
      { ...value, offer: { ...value.offer, id: id(9) } },
      { ...value, offer: { id: id(4), bytes: value.offer.bytes } },
      { ...value, offer: { ...value.offer, kind: "backup" } },
      { ...value, offer: { ...value.offer, bytes: value.offer.bytes + 1 } },
      {
        ...value,
        receipt: {
          ...value.receipt,
          key: { ...value.receipt.key, sha256: "e".repeat(64) },
        },
      },
      {
        ...value,
        offer: { ...value.offer, bytes: value.offer.bytes + 1 },
        receipt: {
          ...value.receipt,
          bytes: value.receipt.bytes + 1,
          key: { ...value.receipt.key, bytes: value.receipt.key.bytes + 1 },
        },
      },
    ])
      expect(() => requireReportWorkerReady(patch, command())).toThrow();
    expect(() =>
      requireReportWorkerReady({ ...value, receipt: {} }, command()),
    ).toThrow();
  });
  it("requires positive progress, bounded statuses and exact cancellation correlation shapes", () => {
    expect(
      reportWorkerCancelSchema.parse({ operation: "cancel", jobId: id(4) })
        .jobId,
    ).toBe(id(4));
    expect(
      reportWorkerCancelSchema.safeParse({
        operation: "cancel",
        jobId: id(4),
        extra: true,
      }).success,
    ).toBe(false);
    for (const notice of [
      { jobId: id(4), state: "progress", sequence: 1 },
      {
        jobId: id(4),
        state: "complete",
        delivery: "delivered",
        cleanup: "complete",
      },
      {
        jobId: id(4),
        state: "failed",
        error: platformError("cancelled"),
      },
    ])
      expect(reportWorkerNoticeSchema.safeParse(notice).success).toBe(true);
    for (const notice of [
      { jobId: id(4), state: "progress", sequence: 0 },
      {
        jobId: id(4),
        state: "complete",
        delivery: "ready",
        cleanup: "complete",
      },
      { ...ready(), secret: "private" },
    ])
      expect(reportWorkerNoticeSchema.safeParse(notice).success).toBe(false);
  });
});
