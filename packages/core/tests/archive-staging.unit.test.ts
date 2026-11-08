import { describe, expect, it } from "vitest";
import {
  archiveCleanupBatchSize,
  archiveJobPageSize,
  archiveJobSchema,
  archiveNameReservationSchema,
  captureArchiveJob,
  requireArchiveJob,
  archiveIndexFailure,
} from "../src/archive-staging.js";
import { DomainError } from "../src/primitives.js";
import { platformError } from "../src/errors.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const input = () => ({
  id: id(1),
  owner: {
    connectionId: id(2),
    generation: 1,
    mode: "hosted" as const,
    instanceId: id(3),
    userId: id(4),
  },
  createdAt: 1000,
  state: "active" as const,
});
describe("technical archive staging policy", () => {
  it("preserves known failure codes and sanitizes native diagnostics", () => {
    expect(archiveIndexFailure(new DomainError("cancelled"))).toEqual(
      platformError("cancelled"),
    );
    expect(archiveIndexFailure(platformError("retry_later"))).toEqual(
      platformError("retry_later"),
    );
    expect(
      archiveIndexFailure(
        new DOMException("Synthetic quota", "QuotaExceededError"),
      ),
    ).toEqual(platformError("recovery_storage"));
    expect(
      archiveIndexFailure(new Error("synthetic private diagnostics")),
    ).toEqual(platformError("recovery_failed"));
  });
  it("owns frozen strict technical metadata without secret or financial extensions", () => {
    const value = input(),
      job = captureArchiveJob(value);
    value.owner.userId = id(9);
    value.createdAt = 2000;
    expect(job.owner.userId).toBe(id(4));
    expect(job.createdAt).toBe(1000);
    expect(Object.isFrozen(job)).toBe(true);
    expect(Object.isFrozen(job.owner)).toBe(true);
    for (const patch of [
      { passphrase: "synthetic forbidden" },
      { id: "../foreign" },
      { createdAt: -1 },
      { createdAt: Number.MAX_SAFE_INTEGER + 1 },
      { state: "done" },
    ])
      expect(archiveJobSchema.safeParse({ ...input(), ...patch }).success).toBe(
        false,
      );
    expect(
      archiveJobSchema.safeParse({
        ...input(),
        owner: { ...input().owner, secret: "forbidden" },
      }).success,
    ).toBe(false);
    expect(archiveCleanupBatchSize).toBe(256);
    expect(archiveJobPageSize).toBe(64);
  });
  it("binds all identity fields and the job incarnation before mutation", () => {
    const job = captureArchiveJob(input());
    expect(requireArchiveJob(input(), job, "reserve")).toEqual(job);
    for (const value of [
      { ...input(), id: id(8) },
      { ...input(), createdAt: 1001 },
      ...[
        { connectionId: id(8) },
        { generation: 2 },
        { mode: "local" },
        { instanceId: id(8) },
        { userId: id(8) },
      ].map((patch) => ({ ...input(), owner: { ...input().owner, ...patch } })),
    ])
      expect(() => requireArchiveJob(value, job, "cleanup")).toThrow(
        "cancelled",
      );
    expect(() => requireArchiveJob(undefined, job, "reserve")).toThrow();
  });
  it("stops new reservations at cleanup and requires cleanup before final removal", () => {
    const job = captureArchiveJob(input()),
      cleanup = { ...job, state: "cleanup" };
    expect(requireArchiveJob(input(), job, "cleanup").state).toBe("active");
    expect(requireArchiveJob(cleanup, job, "cleanup").state).toBe("cleanup");
    expect(requireArchiveJob(cleanup, job, "finish").state).toBe("cleanup");
    expect(() => requireArchiveJob(cleanup, job, "reserve")).toThrow(
      "cancelled",
    );
    expect(() => requireArchiveJob(input(), job, "finish")).toThrow(
      "cancelled",
    );
  });
  it("accepts only canonical opaque archive entry keys", () => {
    for (const name of ["key.age", "manifest.age", id(8) + ".age"])
      expect(
        archiveNameReservationSchema.parse({ jobId: id(1), name }).name,
      ).toBe(name);
    for (const name of [
      "../key.age",
      "private.json",
      id(8).toUpperCase() + ".AGE",
      "key.age/",
      "",
    ])
      expect(
        archiveNameReservationSchema.safeParse({ jobId: id(1), name }).success,
      ).toBe(false);
    expect(
      archiveNameReservationSchema.safeParse({
        jobId: "foreign",
        name: "key.age",
      }).success,
    ).toBe(false);
    expect(
      archiveNameReservationSchema.safeParse({
        jobId: id(1),
        name: "key.age",
        contents: "forbidden",
      }).success,
    ).toBe(false);
  });
});
