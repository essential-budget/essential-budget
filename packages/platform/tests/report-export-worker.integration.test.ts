import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runReportExportWorker } from "../src/report-export-worker.js";
import { openBrowserReportArchive } from "../src/browser-report-archive.js";
import {
  reportWorkerStartSchema,
  type ReportWorkerNotice,
} from "@essential-budget/core/report-export-worker";
import { platformError } from "@essential-budget/core/errors";
import { archiveDeliveryReplySchema } from "@essential-budget/core/archive-delivery";
import type { ArchiveJobEnvironment } from "../src/browser-archive-job-ports.js";
import type { ArchiveDeliveryPort } from "../src/archive-delivery-ports.js";
import {
  workbookFixtureTable,
  workbookFixtureLabels,
} from "./report-workbook-fixture.js";

vi.mock("../src/browser-report-archive.js", () => ({
  openBrowserReportArchive: vi.fn(),
}));
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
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
const cleanups: (() => void)[] = [];
beforeEach(() => {
  vi.mocked(openBrowserReportArchive).mockReset();
});
afterEach(() => {
  for (const close of cleanups.splice(0)) close();
  vi.restoreAllMocks();
});
function fixture(kind: "csv" | "xlsx" = "csv") {
  const ports: ArchiveDeliveryPort[] = [];
  const channel = () => {
    const value = new MessageChannel();
    ports.push(value.port1, value.port2);
    return value;
  };
  const control = channel(),
    lifetime = new AbortController(),
    notices: ReportWorkerNotice[] = [],
    plaintext: Uint8Array[] = [],
    loans: Uint8Array[] = [];
  const command = reportWorkerStartSchema.parse({
    operation: "start",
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
      scopeRevision: 4,
      kind,
      table: workbookFixtureTable(),
      ...(kind === "xlsx" ? { labels: workbookFixtureLabels } : {}),
    },
    key,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  const keyBytes = atob(key.encryptedIdentity).length,
    bytes = keyBytes + 201 + 201 + 580;
  const receipt = {
    bytes,
    sha256: "b".repeat(64),
    key: { bytes: keyBytes, sha256: key.identitySha256 },
    manifest: { bytes: 201, sha256: "c".repeat(64) },
    document: { bytes: 201, sha256: "d".repeat(64) },
  };
  const dispose = vi.fn<() => Promise<"complete" | "pending" | "foreign">>(
    async () => "complete",
  );
  const source = {
    byteLength: bytes,
    read: vi.fn(async (range: { offset: number; length: number }) =>
      new Uint8Array(range.length).fill(7),
    ),
  };
  vi.mocked(openBrowserReportArchive).mockImplementation(
    async (_environment, _job, input, signal) => {
      for (;;) {
        const chunk = await input.read(signal);
        if (chunk === null) break;
        if (!(chunk instanceof Uint8Array))
          throw new Error("Unexpected fixture chunk");
        loans.push(chunk);
        plaintext.push(chunk.slice());
        input.progress?.();
      }
      return {
        byteLength: bytes,
        receipt,
        source: { ...source, dispose: async () => "confirmed" as const },
        signal,
        dispose,
      };
    },
  );
  const unavailable = () => {
    throw new Error("Unexpected native storage access in lifecycle fixture");
  };
  const environment: ArchiveJobEnvironment = {
    storage: { getDirectory: unavailable },
    locks: { request: unavailable },
    indexedDB: { open: unavailable },
  };
  let now = 0;
  let onReady: (
    notice: Extract<ReportWorkerNotice, { state: "ready" }>,
    port: ArchiveDeliveryPort,
  ) => void = () => {};
  const post = vi.fn(
    (
      notice: ReportWorkerNotice,
      transferred: readonly ArchiveDeliveryPort[] = [],
    ) => {
      notices.push(notice);
      if (notice.state === "ready") onReady(notice, transferred[0]!);
    },
  );
  function start(action: typeof onReady) {
    onReady = action;
    return runReportExportWorker({
      command,
      environment,
      control: control.port1,
      signal: lifetime.signal,
      createChannel: channel,
      now: () => {
        now += 600;
        return now;
      },
      post,
    });
  }
  cleanups.push(() => {
    lifetime.abort();
    for (const port of ports) port.close();
  });
  return {
    command,
    control,
    lifetime,
    notices,
    plaintext,
    loans,
    dispose,
    source,
    post,
    start,
    bytes,
  };
}
describe("report Worker document and archive lifetime", () => {
  it.each(["csv", "xlsx"] as const)(
    "prepares %s, offers only the report profile and cleans after real port delivery",
    async (kind) => {
      const f = fixture(kind);
      let received = 0;
      await f.start((notice, port) => {
        port.addEventListener("message", (event) => {
          if (
            !("data" in event) ||
            typeof event.data !== "object" ||
            event.data === null
          )
            throw new Error("Malformed fixture delivery");
          const chunk = archiveDeliveryReplySchema.parse(event.data);
          if (chunk.state !== "chunk") throw chunk.error;
          expect(chunk.offset).toBe(received);
          expect(chunk.bytes.every((byte) => byte === 7)).toBe(true);
          received += chunk.bytes.length;
          port.postMessage(
            received === notice.offer.bytes
              ? { operation: "complete", id: notice.offer.id }
              : { operation: "read", id: notice.offer.id, offset: received },
          );
        });
        port.start();
        port.postMessage({ operation: "read", id: notice.offer.id, offset: 0 });
      });
      expect(received).toBe(f.bytes);
      expect(f.dispose).toHaveBeenCalledOnce();
      expect(f.source.read).toHaveBeenCalledOnce();
      expect(
        f.notices.filter((notice) => notice.state === "ready"),
      ).toMatchObject([{ kind, offer: { kind: "report" } }]);
      expect(f.notices.at(-1)).toEqual({
        jobId: f.command.job.id,
        state: "complete",
        delivery: "delivered",
        cleanup: "complete",
      });
      expect(
        f.notices
          .filter((notice) => notice.state === "progress")
          .map((notice) => notice.sequence),
      ).toEqual([1, 2]);
      expect(f.loans.length).toBeGreaterThan(0);
      expect(f.loans.every((loan) => loan.every((byte) => byte === 0))).toBe(
        true,
      );
      const plaintext = new Uint8Array(Buffer.concat(f.plaintext));
      if (kind === "csv")
        expect(new TextDecoder().decode(plaintext)).toContain(
          '"\'=1+1",0.00,"Jan 2, 2026"',
        );
      else
        expect(plaintext.subarray(0, 4)).toEqual(
          new Uint8Array([80, 75, 3, 4]),
        );
    },
  );
  it("reports delivery cancellation and retries only an uncertain cleanup", async () => {
    const f = fixture();
    f.dispose.mockResolvedValueOnce("pending");
    await f.start((notice, port) => {
      port.postMessage({ operation: "cancel", id: notice.offer.id });
    });
    expect(f.notices.at(-1)).toEqual({
      jobId: f.command.job.id,
      state: "complete",
      delivery: "cancelled",
      cleanup: "pending",
    });
    expect(f.dispose).toHaveBeenCalledTimes(2);
  });
  it.each(["session", "control", "foreign", "malformed"] as const)(
    "cancels ready ownership through %s messages and closes staging",
    async (boundary) => {
      const f = fixture();
      await expect(
        f.start(() => {
          if (boundary === "session") f.lifetime.abort();
          else
            f.control.port2.postMessage(
              boundary === "malformed"
                ? { operation: "cancel", secret: "Synthetic private detail" }
                : {
                    operation: "cancel",
                    jobId: boundary === "foreign" ? id(99) : f.command.job.id,
                  },
            );
        }),
      ).rejects.toEqual(
        platformError(
          boundary === "foreign" || boundary === "malformed"
            ? "recovery_invalid"
            : "cancelled",
        ),
      );
      expect(f.dispose).toHaveBeenCalledOnce();
      expect(f.notices.some((notice) => notice.state === "complete")).toBe(
        false,
      );
    },
  );
  it("does not start document or archive work after pre-cancellation", async () => {
    const f = fixture();
    f.lifetime.abort();
    await expect(f.start(() => {})).rejects.toEqual(platformError("cancelled"));
    expect(openBrowserReportArchive).not.toHaveBeenCalled();
    expect(f.notices).toHaveLength(0);
  });
  it("clears owned document loans if the archive or progress observer fails", async () => {
    for (const boundary of ["archive", "progress"] as const) {
      const f = fixture();
      if (boundary === "archive")
        vi.mocked(openBrowserReportArchive).mockImplementationOnce(
          async (_env, _job, input, signal) => {
            const chunk = await input.read(signal);
            if (chunk instanceof Uint8Array) f.loans.push(chunk);
            throw platformError("recovery_storage");
          },
        );
      else
        f.post.mockImplementationOnce(() => {
          throw new Error("Synthetic private observer detail");
        });
      await expect(f.start(() => {})).rejects.toEqual(
        platformError(
          boundary === "archive" ? "recovery_storage" : "recovery_failed",
        ),
      );
      expect(f.loans.length).toBeGreaterThan(0);
      expect(f.loans.every((loan) => loan.every((byte) => byte === 0))).toBe(
        true,
      );
      expect(f.dispose).not.toHaveBeenCalled();
    }
  });
  it("disposes a verified archive if transferring the ready port fails", async () => {
    const f = fixture();
    f.post.mockImplementation((notice) => {
      if (notice.state === "ready")
        throw new RangeError("Synthetic transfer allocation detail");
    });
    await expect(f.start(() => {})).rejects.toEqual(
      platformError("recovery_memory"),
    );
    expect(f.dispose).toHaveBeenCalledOnce();
  });
});
