import { describe, expect, it } from "vitest";
import {
  personalWorkerStartSchema,
  personalExportInputSchema,
  personalWorkerCancelSchema,
  personalWorkerReplySchema,
  personalWorkerNoticeSchema,
  requirePersonalWorkerRequest,
  requirePersonalWorkerReply,
  requirePersonalWorkerReady,
} from "../src/personal-export-worker.js";
import {
  personalPortableKinds,
  budgetPortableKinds,
} from "../src/portable-manifest.js";
import { platformError } from "../src/errors.js";
import { IMAGE_MAX_BYTES } from "../src/images.js";
import { id } from "./fixtures.js";
const material = {
  format: "essential-budget-recovery-key-v1",
  keyId: id(3),
  recipient: "age1" + "q".repeat(58),
  identitySha256: "a".repeat(64),
  encryptedIdentity: btoa(
    `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n` +
      "x".repeat(40),
  ),
};
const command = personalWorkerStartSchema.parse({
  operation: "start",
  material,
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
  capture: {
    exportId: id(1),
    sourceId: id(2),
    scope: "personal-assets",
    capturedAt: "2026-01-01T00:00:00.000Z",
    expiresAt: "2026-01-01T01:00:00.000Z",
    rowCount: 2,
    byteCount: 200,
    imageCount: 1,
    contents: {
      ...Object.fromEntries(personalPortableKinds.map((kind) => [kind, 0])),
      "user-settings": 1,
      "file-object": 1,
    },
  },
});
const read = {
  jobId: command.job.id,
  sequence: 1,
  operation: "read",
  request: {
    operation: "read",
    exportId: id(1),
    cursor: { row: 1, byte: 0 },
    limitBytes: 4194304,
  },
};
const image = {
  jobId: command.job.id,
  sequence: 2,
  operation: "image",
  image: {
    objectId: id(7),
    metadata: {
      mimeType: "image/png",
      sha256: "a".repeat(64),
      byteSize: 3,
      width: 1,
      height: 1,
    },
  },
};
const part = {
  operation: "read",
  exportId: id(1),
  entity: "user-settings",
  offset: 0,
  rows: 1,
  byteCount: 2,
  bytes: "eAo=",
  sha256: "a".repeat(64),
  next: null,
};
const notice = {
  state: "ready",
  jobId: command.job.id,
  offer: { id: command.job.id, bytes: 5000 },
  manifest: {
    format: "essential-budget-portable-v1",
    contentVersion: 1,
    scope: "personal-assets",
    generationId: id(1),
    sourceId: id(2),
    createdAt: command.capture.capturedAt,
    key: {
      keyId: material.keyId,
      recipient: material.recipient,
      identitySha256: material.identitySha256,
    },
    firstPage: {
      id: id(8),
      ciphertextBytes: 1000,
      ciphertextSha256: "b".repeat(64),
    },
    pageCount: 1,
    partCount: 3,
    imageCount: 1,
    contents: command.capture.contents,
  },
};
describe("personal export Worker boundaries", () => {
  it("binds active hosted ownership and excludes credentials and passphrases", () => {
    expect(personalWorkerStartSchema.parse(command)).toEqual(command);
    for (const job of [
      { ...command.job, state: "cleanup" },
      { ...command.job, owner: { ...command.job.owner, mode: "local" } },
      { ...command.job, owner: { ...command.job.owner, userId: id(9) } },
    ])
      expect(
        personalWorkerStartSchema.safeParse({ ...command, job }).success,
      ).toBe(false);
    for (const extra of [
      { passphrase: "synthetic" },
      { accessToken: "synthetic" },
      { secretKey: "synthetic" },
    ])
      expect(
        personalWorkerStartSchema.safeParse({ ...command, ...extra }).success,
      ).toBe(false);
    expect(
      personalExportInputSchema.parse({ material, devicePreferences: null }),
    ).toEqual({ material, devicePreferences: null });
    expect(
      personalExportInputSchema.safeParse({
        material,
        devicePreferences: null,
        passphrase: "synthetic",
      }).success,
    ).toBe(false);
    expect(
      personalWorkerCancelSchema.parse({ operation: "cancel", jobId: id(4) })
        .jobId,
    ).toBe(id(4));
  });
  it("admits sequential capture reads and exact image metadata without worker writes", () => {
    expect(requirePersonalWorkerRequest(read, command, 1)).toEqual(read);
    expect(requirePersonalWorkerRequest(image, command, 2)).toEqual(image);
    for (const value of [
      null,
      { ...read, jobId: id(9) },
      { ...read, sequence: 2 },
      { ...read, sequence: 0 },
      { ...read, request: { operation: "discard", exportId: id(1) } },
      { ...read, request: { ...read.request, exportId: id(9) } },
    ])
      expect(() => requirePersonalWorkerRequest(value, command, 1)).toThrow();
    expect(() =>
      requirePersonalWorkerRequest(read, command, Number.MAX_SAFE_INTEGER + 1),
    ).toThrow();
  });
  it("correlates replies, exact byte bounds and failed operations", () => {
    const requested = requirePersonalWorkerRequest(read, command, 1),
      requestedImage = requirePersonalWorkerRequest(image, command, 2),
      row = { jobId: id(4), sequence: 1, state: "read", part },
      bytes = new Uint8Array([1, 2, 3]),
      picture = { jobId: id(4), sequence: 2, state: "image", bytes };
    expect(requirePersonalWorkerReply(row, requested, id(2))).toEqual(row);
    expect(requirePersonalWorkerReply(picture, requestedImage, id(2))).toEqual(
      picture,
    );
    expect(bytes).toEqual(new Uint8Array([1, 2, 3]));
    const failed = {
      jobId: id(4),
      sequence: 1,
      state: "failed",
      error: platformError("denied"),
    };
    expect(requirePersonalWorkerReply(failed, requested, id(2))).toEqual(
      failed,
    );
    for (const value of [
      null,
      { ...row, jobId: id(9) },
      { ...row, sequence: 2 },
      { ...row, part: { ...part, exportId: id(9) } },
      { ...picture, sequence: 1 },
    ])
      expect(() =>
        requirePersonalWorkerReply(value, requested, id(2)),
      ).toThrow();
    for (const value of [
      { ...row, sequence: 2 },
      { ...picture, bytes: new Uint8Array(2) },
    ])
      expect(() =>
        requirePersonalWorkerReply(value, requestedImage, id(2)),
      ).toThrow();
    for (const value of [
      new Uint8Array(0),
      new Uint8Array(IMAGE_MAX_BYTES + 1),
      new Uint8Array(new SharedArrayBuffer(3)),
    ])
      expect(
        personalWorkerReplySchema.safeParse({ ...picture, bytes: value })
          .success,
      ).toBe(false);
  });
  it("binds the fully verified offer to the exact capture and selected key", () => {
    expect(requirePersonalWorkerReady(notice, command)).toEqual(notice);
    for (const value of [
      null,
      { state: "progress", jobId: id(4), sequence: 1 },
      { ...notice, jobId: id(9) },
      { ...notice, offer: { id: id(9), bytes: 5000 } },
    ])
      expect(() => requirePersonalWorkerReady(value, command)).toThrow();
    for (const change of [
      { generationId: id(9) },
      { sourceId: id(9) },
      { createdAt: "2026-01-02T00:00:00.000Z" },
      {
        imageCount: 0,
        contents: { ...notice.manifest.contents, "file-object": 0 },
      },
      { key: { ...notice.manifest.key, keyId: id(9) } },
      { key: { ...notice.manifest.key, recipient: "age1" + "p".repeat(58) } },
      { key: { ...notice.manifest.key, identitySha256: "c".repeat(64) } },
      {
        contents: {
          ...notice.manifest.contents,
          "file-object": 1,
          notification: 1,
        },
        partCount: 4,
      },
      {
        scope: "budget",
        currencyLocked: false,
        imageCount: 0,
        contents: {
          ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
          budget: 1,
          "budget-guard": 1,
        },
      },
    ])
      expect(() =>
        requirePersonalWorkerReady(
          { ...notice, manifest: { ...notice.manifest, ...change } },
          command,
        ),
      ).toThrow();
    expect(
      personalWorkerNoticeSchema.safeParse({
        jobId: id(4),
        state: "complete",
        delivery: "delivered",
        cleanup: "pending",
      }).success,
    ).toBe(true);
    expect(
      personalWorkerNoticeSchema.safeParse({
        jobId: id(4),
        state: "failed",
        error: platformError("recovery_storage"),
      }).success,
    ).toBe(true);
  });
});
