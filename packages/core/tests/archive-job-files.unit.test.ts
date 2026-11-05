import { describe, expect, it } from "vitest";
import {
  archiveStagingDirectory,
  archiveOwnerFile,
  archiveOwnerMaxBytes,
  archiveDataFileSchema,
  archiveJobEntrySchema,
  archiveJobDirectory,
  archiveJobDirectoryId,
  archiveJobLockName,
  encodeArchiveJobOwner,
  decodeArchiveJobOwner,
} from "../src/archive-job-files.js";
const id = "00000000-0000-4000-8000-000000000001";
const job = {
  id,
  owner: {
    connectionId: id,
    mode: "hosted",
    generation: 1,
    instanceId: id,
    userId: id,
  },
  createdAt: 1000,
  state: "active",
};
describe("owned archive file policy", () => {
  it("keeps paths opaque and separates job locks from unrelated origin work", () => {
    expect(archiveJobDirectory(id)).toBe("job-" + id);
    expect(archiveJobDirectoryId("job-" + id)).toBe(id);
    expect(archiveJobLockName(id)).toBe(
      "essential-budget:archive-job:v1:" + id,
    );
    for (const value of [
      null,
      {},
      id,
      "foreign",
      "job-../foreign",
      "job-" + id + "/file",
      "job-INVALID",
    ])
      expect(archiveJobDirectoryId(value)).toBeNull();
    expect(() => archiveJobDirectory("../foreign")).toThrow();
    expect(() => archiveJobLockName("../foreign")).toThrow();
    expect(archiveStagingDirectory).toBe("essential-budget-archive-staging-v1");
    expect(archiveOwnerFile).toBe("owner.ebas");
    expect(archiveOwnerMaxBytes).toBe(512);
    expect(archiveDataFileSchema.options).toEqual([
      "archive.zip",
      "directory.bin",
      "receipts.bin",
      "parts.bin",
    ]);
    expect(archiveDataFileSchema.safeParse("owner.ebas").success).toBe(false);
    expect(
      archiveJobEntrySchema.parse({ name: "owner.ebas", kind: "file" }).name,
    ).toBe("owner.ebas");
    expect(
      archiveJobEntrySchema.safeParse({
        name: "archive.zip",
        kind: "directory",
      }).success,
    ).toBe(false);
    expect(
      archiveJobEntrySchema.safeParse({ name: "foreign.txt", kind: "file" })
        .success,
    ).toBe(false);
  });
  it("round trips canonical scoped metadata within its fixed bound", () => {
    const bytes = encodeArchiveJobOwner(job),
      recovered = decodeArchiveJobOwner(bytes, archiveJobDirectory(id));
    expect(recovered).toEqual(job);
    expect(Object.isFrozen(recovered)).toBe(true);
    expect(Object.isFrozen(recovered.owner)).toBe(true);
    bytes.fill(0);
    expect(recovered.id).toBe(id);
    const maximum = {
      ...job,
      createdAt: Number.MAX_SAFE_INTEGER,
      owner: { ...job.owner, generation: Number.MAX_SAFE_INTEGER },
    };
    const encoded = encodeArchiveJobOwner(maximum);
    expect(encoded.length).toBeLessThanOrEqual(512);
    expect(decodeArchiveJobOwner(encoded, archiveJobDirectory(id))).toEqual(
      maximum,
    );
    expect(() => encodeArchiveJobOwner({ ...job, state: "cleanup" })).toThrow(
      "invalid_input",
    );
  });
  it("refuses malformed, oversized, shared or noncanonical marker bytes", () => {
    const bytes = encodeArchiveJobOwner(job),
      directory = archiveJobDirectory(id),
      text = new TextDecoder().decode(bytes);
    for (const value of [
      null,
      "marker",
      new Uint8Array(new SharedArrayBuffer(1)),
      new Uint8Array(513),
      new Uint8Array([]),
      new Uint8Array([255]),
      new TextEncoder().encode("EBAS2\n" + text.slice(6)),
      new TextEncoder().encode("EBAS1\n{"),
      new TextEncoder().encode(text + "\n"),
      new TextEncoder().encode("\ufeff" + text),
      new TextEncoder().encode(
        "EBAS1\n" + JSON.stringify({ ...job, secret: "forbidden" }),
      ),
      new TextEncoder().encode(
        "EBAS1\n" + JSON.stringify({ ...job, state: "cleanup" }),
      ),
    ])
      expect(() => decodeArchiveJobOwner(value, directory)).toThrow();
    expect(() =>
      decodeArchiveJobOwner(bytes, "job-00000000-0000-4000-8000-000000000002"),
    ).toThrow();
    expect(() => decodeArchiveJobOwner(bytes, "../foreign")).toThrow();
    // Equivalent JSON with a different key order has the same length but is not canonical.
    const reordered = new TextEncoder().encode(
      "EBAS1\n" +
        JSON.stringify({
          owner: job.owner,
          id: job.id,
          createdAt: job.createdAt,
          state: job.state,
        }),
    );
    expect(reordered.length).toBe(bytes.length);
    expect(() => decodeArchiveJobOwner(reordered, directory)).toThrow();
  });
});
