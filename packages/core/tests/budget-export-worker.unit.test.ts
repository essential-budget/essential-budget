import { describe, expect, it } from "vitest";
import {
  budgetWorkerStartSchema,
  budgetExportInputSchema,
  budgetWorkerCancelSchema,
  budgetWorkerReplySchema,
  budgetWorkerNoticeSchema,
  requireBudgetWorkerRequest,
  requireBudgetWorkerReply,
  requireBudgetWorkerReady,
} from "../src/budget-export-worker.js";
import {
  budgetPortableKinds,
  personalPortableKinds,
  portablePartMaxBytes,
} from "../src/portable-manifest.js";
import { portableCiphertextSize } from "../src/portable-cipher.js";
import { platformError } from "../src/errors.js";
import { id } from "./fixtures.js";
const hash = "a".repeat(64);
const identity = { downloadId: id(1), generationId: id(2) };
const pageRequest = { ...identity, operation: "page", cursor: null, limit: 3 };
const key = {
  keyId: id(3),
  recipient: "age1" + "q".repeat(58),
  identitySha256: hash,
};
const contents = {
  ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
  budget: 1,
  "budget-guard": 1,
};
const context = {
  state: "export-context",
  downloadId: id(1),
  manifest: {
    format: "essential-budget-hosted-v1",
    contentVersion: 1,
    scope: "budget",
    generationId: id(2),
    sourceId: id(4),
    sourceRevision: 0,
    capturedAt: "2026-11-01T12:00:00.000Z",
    currencyLocked: true,
    key,
    firstPage: { id: id(5), ciphertextBytes: 512, ciphertextSha256: hash },
    pageCount: 1,
    dataPartCount: 4,
    imageCount: 0,
    rowCount: 2,
    byteCount: 200,
    contents,
  },
};
const header = `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`;
const held = {
  state: "download-ready",
  ...identity,
  requestId: id(6),
  budgetId: id(4),
  capturedAt: context.manifest.capturedAt,
  expiresAt: "2026-11-01T12:02:00.000Z",
  rowCount: 2,
  byteCount: 200,
  imageCount: 0,
  material: {
    ...key,
    format: "essential-budget-recovery-key-v1",
    encryptedIdentity: btoa(header + "x".repeat(107)),
  },
  root: { id: id(7), ciphertextBytes: 512, ciphertextSha256: hash },
};

const command = budgetWorkerStartSchema.parse({
  operation: "start",
  lease: held,
  context,
  job: {
    id: id(8),
    owner: {
      connectionId: id(9),
      instanceId: id(10),
      userId: id(11),
      generation: 1,
      mode: "hosted",
    },
    createdAt: 1000,
    state: "active",
  },
});
const metadata = {
  jobId: id(8),
  sequence: 1,
  operation: "metadata",
  request: pageRequest,
};
const download = {
  jobId: id(8),
  sequence: 2,
  operation: "download",
  reference: {
    id: id(12),
    generationId: id(2),
    ciphertextBytes: 300,
    ciphertextSha256: hash,
  },
};
const image = {
  ...download,
  reference: {
    operation: "image",
    generationId: id(2),
    objectId: id(13),
    metadata: {
      mimeType: "image/png",
      byteSize: 3,
      sha256: hash,
      width: 1,
      height: 1,
    },
  },
};
const page = {
  state: "export-page",
  ...identity,
  cursor: null,
  entries: [
    {
      kind: "data",
      position: 1,
      id: id(14),
      entity: "budget",
      offset: 0,
      rows: 1,
      plaintextBytes: 100,
      plaintextSha256: hash,
      ciphertextBytes: 300,
      ciphertextSha256: hash,
    },
  ],
  next: null,
};
const notice = {
  state: "ready",
  jobId: id(8),
  offer: { id: id(8), bytes: 5000 },
  manifest: {
    format: "essential-budget-portable-v1",
    contentVersion: 1,
    scope: "budget",
    generationId: id(2),
    sourceId: id(4),
    createdAt: held.capturedAt,
    currencyLocked: true,
    key,
    firstPage: { id: id(15), ciphertextBytes: 1000, ciphertextSha256: hash },
    pageCount: 1,
    partCount: 4,
    imageCount: 0,
    contents,
  },
};
describe("budget export Worker boundaries", () => {
  it("binds active hosted ownership and exact captured metadata without credentials", () => {
    expect(budgetWorkerStartSchema.parse(command)).toEqual(command);
    for (const change of [
      { job: { ...command.job, state: "cleanup" } },
      {
        job: { ...command.job, owner: { ...command.job.owner, mode: "local" } },
      },
      { context: { ...context, downloadId: id(99) } },
      {
        context: {
          ...context,
          manifest: { ...context.manifest, sourceId: id(99) },
        },
      },
      { accessToken: "synthetic" },
      { passphrase: "synthetic" },
    ])
      expect(
        budgetWorkerStartSchema.safeParse({ ...command, ...change }).success,
      ).toBe(false);
    expect(
      budgetExportInputSchema.parse({ budgetId: id(4), generationId: id(2) }),
    ).toEqual({ budgetId: id(4), generationId: id(2) });
    expect(
      budgetExportInputSchema.safeParse({
        budgetId: id(4),
        generationId: id(2),
        passphrase: "synthetic",
      }).success,
    ).toBe(false);
    expect(
      budgetWorkerCancelSchema.parse({ operation: "cancel", jobId: id(8) })
        .jobId,
    ).toBe(id(8));
  });
  it("admits sequential reads for only the held generation", () => {
    expect(requireBudgetWorkerRequest(metadata, command, 1)).toEqual(metadata);
    expect(requireBudgetWorkerRequest(download, command, 2)).toEqual(download);
    expect(requireBudgetWorkerRequest(image, command, 2)).toEqual(image);
    for (const value of [
      null,
      { ...metadata, jobId: id(99) },
      { ...metadata, sequence: 2 },
      { ...metadata, sequence: 0 },
      { ...metadata, request: { ...pageRequest, operation: "context" } },
      { ...metadata, request: { ...pageRequest, downloadId: id(99) } },
      { ...metadata, request: { ...pageRequest, generationId: id(99) } },
    ])
      expect(() => requireBudgetWorkerRequest(value, command, 1)).toThrow();
    expect(() =>
      requireBudgetWorkerRequest(
        {
          ...download,
          reference: { ...download.reference, generationId: id(99) },
        },
        command,
        2,
      ),
    ).toThrow();
    expect(() =>
      requireBudgetWorkerRequest(
        metadata,
        command,
        Number.MAX_SAFE_INTEGER + 1,
      ),
    ).toThrow();
  });
  it("correlates metadata, exact transfer lengths and failures without mutating bytes", () => {
    const requested = requireBudgetWorkerRequest(metadata, command, 1),
      requestedDownload = requireBudgetWorkerRequest(download, command, 2),
      requestedImage = requireBudgetWorkerRequest(image, command, 2),
      row = { jobId: id(8), sequence: 1, state: "metadata", result: page },
      data = {
        jobId: id(8),
        sequence: 2,
        state: "download",
        bytes: new Uint8Array(300).fill(7),
      },
      picture = { ...data, bytes: new Uint8Array([1, 2, 3]) };
    expect(requireBudgetWorkerReply(row, requested)).toEqual(row);
    expect(requireBudgetWorkerReply(data, requestedDownload)).toEqual(data);
    expect(requireBudgetWorkerReply(picture, requestedImage)).toEqual(picture);
    expect(data.bytes.every((byte) => byte === 7)).toBe(true);
    expect(picture.bytes).toEqual(new Uint8Array([1, 2, 3]));
    const failed = {
      jobId: id(8),
      sequence: 1,
      state: "failed",
      error: platformError("denied"),
    };
    expect(requireBudgetWorkerReply(failed, requested)).toEqual(failed);
    for (const value of [
      null,
      { ...row, jobId: id(99) },
      { ...row, sequence: 2 },
      { ...row, result: { ...page, generationId: id(99) } },
      { ...data, sequence: 1 },
    ])
      expect(() => requireBudgetWorkerReply(value, requested)).toThrow();
    for (const value of [
      { ...row, sequence: 2 },
      { ...picture, bytes: new Uint8Array(2) },
    ])
      expect(() => requireBudgetWorkerReply(value, requestedImage)).toThrow();
    for (const bytes of [
      new Uint8Array(0),
      new Uint8Array(portableCiphertextSize(portablePartMaxBytes) + 1),
      new Uint8Array(new SharedArrayBuffer(3)),
    ])
      expect(
        budgetWorkerReplySchema.safeParse({ ...picture, bytes }).success,
      ).toBe(false);
  });
  it("binds verified delivery to every captured root field and entity count", () => {
    expect(requireBudgetWorkerReady(notice, command)).toEqual(notice);
    for (const value of [
      null,
      { state: "progress", jobId: id(8), sequence: 1 },
      { ...notice, jobId: id(99) },
      { ...notice, offer: { id: id(99), bytes: 5000 } },
    ])
      expect(() => requireBudgetWorkerReady(value, command)).toThrow();
    for (const change of [
      {
        scope: "personal-assets",
        currencyLocked: undefined,
        contents: {
          ...Object.fromEntries(personalPortableKinds.map((kind) => [kind, 0])),
          "user-settings": 1,
        },
      },
      { sourceId: id(99) },
      { generationId: id(99) },
      { createdAt: "2026-11-02T12:00:00.000Z" },
      { currencyLocked: false },
      { imageCount: 1, contents: { ...contents, "file-object": 1 } },
      { partCount: 5 },
      { pageCount: 2 },
      { key: { ...key, keyId: id(99) } },
      { key: { ...key, recipient: "age1" + "p".repeat(58) } },
      { key: { ...key, identitySha256: "b".repeat(64) } },
      { contents: { ...contents, account: 1 } },
    ]) {
      const manifest: { [key: string]: unknown } = {
        ...notice.manifest,
        ...change,
      };
      if (manifest.scope === "personal-assets") delete manifest.currencyLocked;
      expect(() =>
        requireBudgetWorkerReady({ ...notice, manifest }, command),
      ).toThrow();
    }
    expect(
      budgetWorkerNoticeSchema.safeParse({
        jobId: id(8),
        state: "complete",
        delivery: "delivered",
        cleanup: "pending",
      }).success,
    ).toBe(true);
    expect(
      budgetWorkerNoticeSchema.safeParse({
        jobId: id(8),
        state: "failed",
        error: platformError("recovery_storage"),
      }).success,
    ).toBe(true);
  });
});
