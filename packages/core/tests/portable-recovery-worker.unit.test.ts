import { describe, expect, it } from "vitest";
import {
  recoveryWorkerStartSchema,
  recoveryWorkerCancelSchema,
  recoveryWorkerRequestSchema,
  recoveryWorkerReplySchema,
  recoveryWorkerNoticeSchema,
  requireSameRecoveryManifest,
  requireRecoveryWorkerRequest,
  requireRecoveryWorkerReply,
  requireRecoveryWorkerComplete,
} from "../src/portable-recovery-worker.js";
import {
  portableManifestSchema,
  personalPortableKinds,
} from "../src/portable-manifest.js";
import { IMAGE_MAX_BYTES } from "../src/images.js";
import { platformError } from "../src/errors.js";
import { id } from "./fixtures.js";
const manifest = portableManifestSchema.parse({
  format: "essential-budget-portable-v1",
  contentVersion: 1,
  generationId: id(1),
  sourceId: id(2),
  createdAt: "2026-11-04T00:00:00.000Z",
  scope: "personal-assets",
  key: {
    keyId: id(3),
    recipient: "age1" + "q".repeat(58),
    identitySha256: "a".repeat(64),
  },
  firstPage: {
    id: id(4),
    ciphertextBytes: 100,
    ciphertextSha256: "b".repeat(64),
  },
  pageCount: 1,
  partCount: 4,
  imageCount: 1,
  contents: {
    ...Object.fromEntries(personalPortableKinds.map((kind) => [kind, 0])),
    "user-settings": 1,
    "file-object": 1,
  },
});
const start = recoveryWorkerStartSchema.parse({
  operation: "start",
  phase: "stage",
  passphrase: "Synthetic recovery phrase for portable fixture",
  job: {
    id: id(5),
    owner: {
      connectionId: id(6),
      instanceId: id(7),
      userId: id(8),
      generation: 1,
      mode: "hosted",
    },
    createdAt: 1000,
    state: "active",
  },
});
const images = recoveryWorkerStartSchema.parse({
  ...start,
  phase: "images",
  stageId: id(9),
  expected: manifest,
});
const header = { jobId: start.job.id, sequence: 1 };
const received = { ...header, operation: "manifest", manifest };
const append = {
  ...header,
  operation: "append",
  request: {
    operation: "append",
    stageId: id(9),
    entity: "user-settings",
    offset: 0,
    payload: "eA==",
  },
};
const rows = { ...header, operation: "rows-ready" };
const image = {
  ...header,
  operation: "image",
  bytes: new Uint8Array([1]),
  part: {
    kind: "image",
    id: id(10),
    objectId: id(11),
    plaintextBytes: 1,
    plaintextSha256: "a".repeat(64),
    ciphertextBytes: 100,
    ciphertextSha256: "b".repeat(64),
    metadata: {
      mimeType: "image/png",
      byteSize: 1,
      sha256: "a".repeat(64),
      width: 1,
      height: 1,
    },
  },
};
const accepted = { ...header, state: "accepted", stageId: id(9) };
const acknowledged = { ...header, state: "acknowledged" };
const failed = {
  ...header,
  state: "failed",
  error: platformError("cancelled"),
};
const complete = {
  jobId: start.job.id,
  state: "complete",
  manifest,
  entries: 7,
  pages: 1,
  parts: 4,
  images: 1,
  cleanup: "complete",
};
describe("disposable portable recovery messages", () => {
  it("keeps input ephemeral and binds active hosted technical ownership", () => {
    expect(recoveryWorkerStartSchema.parse(start)).toEqual(start);
    expect(recoveryWorkerStartSchema.parse(images)).toEqual(images);
    expect(
      recoveryWorkerCancelSchema.parse({
        operation: "cancel",
        jobId: start.job.id,
      }),
    ).toEqual({ operation: "cancel", jobId: start.job.id });
    for (const input of [
      { ...start, credentials: "synthetic" },
      { ...start, job: { ...start.job, state: "cleanup" } },
      {
        ...start,
        job: { ...start.job, owner: { ...start.job.owner, mode: "local" } },
      },
      { ...images, expected: null },
      { ...images, stageId: undefined },
    ])
      expect(recoveryWorkerStartSchema.safeParse(input).success).toBe(false);
  });
  it("binds repeated reads to all authenticated root fields and semantic contents", () => {
    const reordered = {
      ...manifest,
      contents: Object.fromEntries(Object.entries(manifest.contents).reverse()),
    };
    expect(requireSameRecoveryManifest(manifest, reordered)).toEqual(manifest);
    for (const patch of [
      { generationId: id(99) },
      { sourceId: id(99) },
      { createdAt: "2026-11-05T00:00:00.000Z" },
      { key: { ...manifest.key, keyId: id(99) } },
      {
        firstPage: { ...manifest.firstPage, ciphertextSha256: "c".repeat(64) },
      },
      { contents: { ...manifest.contents, "user-theme": 1 } },
    ])
      expect(() =>
        requireSameRecoveryManifest(manifest, { ...manifest, ...patch }),
      ).toThrow("recovery_invalid");
    expect(() => requireSameRecoveryManifest({}, manifest)).toThrow();
  });
  it("allows only sequential preparation of the held stage and image upload after rows", () => {
    expect(
      requireRecoveryWorkerRequest(received, start, 1, "manifest"),
    ).toEqual(received);
    expect(
      requireRecoveryWorkerRequest(received, images, 1, "manifest"),
    ).toEqual(received);
    expect(
      requireRecoveryWorkerRequest(append, start, 1, "rows", id(9)),
    ).toEqual(append);
    expect(requireRecoveryWorkerRequest(rows, start, 1, "rows", id(9))).toEqual(
      rows,
    );
    expect(
      requireRecoveryWorkerRequest(rows, images, 1, "rows", id(9)),
    ).toEqual(rows);
    const original = image.bytes.slice();
    expect(
      requireRecoveryWorkerRequest(image, images, 1, "images", id(9)),
    ).toEqual(image);
    expect(image.bytes).toEqual(original);
    for (const patch of [{ jobId: id(99) }, { sequence: 2 }])
      expect(() =>
        requireRecoveryWorkerRequest(
          { ...received, ...patch },
          start,
          1,
          "manifest",
        ),
      ).toThrow("recovery_invalid");
    expect(() =>
      requireRecoveryWorkerRequest(received, start, 0, "manifest"),
    ).toThrow();
    expect(() =>
      requireRecoveryWorkerRequest(received, start, 1, "rows", id(9)),
    ).toThrow("recovery_invalid");
    expect(() =>
      requireRecoveryWorkerRequest(
        { ...received, manifest: { ...manifest, sourceId: id(99) } },
        images,
        1,
        "manifest",
      ),
    ).toThrow("recovery_invalid");
    expect(() => requireRecoveryWorkerRequest(rows, start, 1, "rows")).toThrow(
      "recovery_invalid",
    );
    expect(() =>
      requireRecoveryWorkerRequest(rows, start, 1, "manifest", id(9)),
    ).toThrow("recovery_invalid");
    expect(() =>
      requireRecoveryWorkerRequest(rows, images, 1, "rows", id(99)),
    ).toThrow("recovery_invalid");
    expect(() =>
      requireRecoveryWorkerRequest(rows, start, 1, "images", id(9)),
    ).toThrow("recovery_invalid");
    expect(() =>
      requireRecoveryWorkerRequest(append, images, 1, "rows", id(9)),
    ).toThrow("recovery_invalid");
    expect(() =>
      requireRecoveryWorkerRequest(append, start, 1, "images", id(9)),
    ).toThrow("recovery_invalid");
    expect(() =>
      requireRecoveryWorkerRequest(append, start, 1, "rows", id(99)),
    ).toThrow("recovery_invalid");
    expect(() =>
      requireRecoveryWorkerRequest(image, start, 1, "images", id(9)),
    ).toThrow("recovery_invalid");
    expect(() =>
      requireRecoveryWorkerRequest(image, images, 1, "rows", id(9)),
    ).toThrow("recovery_invalid");
  });
  it("refuses arbitrary stage operations, foreign bytes, oversized transfers and credentials", () => {
    for (const request of [
      { operation: "discard", stageId: id(9) },
      { operation: "project", stageId: id(9), offset: 0 },
    ])
      expect(
        recoveryWorkerRequestSchema.safeParse({ ...append, request }).success,
      ).toBe(false);
    for (const bytes of [
      new Uint8Array(),
      new Uint8Array(2),
      new Uint8Array(IMAGE_MAX_BYTES + 1),
      new Uint8Array(new SharedArrayBuffer(1)),
      [1],
    ])
      expect(
        recoveryWorkerRequestSchema.safeParse({ ...image, bytes }).success,
      ).toBe(false);
    expect(
      recoveryWorkerRequestSchema.safeParse({
        ...image,
        part: { ...image.part, kind: "data" },
      }).success,
    ).toBe(false);
    expect(
      recoveryWorkerRequestSchema.safeParse({
        ...rows,
        accessToken: "synthetic",
      }).success,
    ).toBe(false);
  });
  it("correlates every reply and does not accept acknowledgment as a stage admission", () => {
    const manifestRequest = recoveryWorkerRequestSchema.parse(received),
      appendRequest = recoveryWorkerRequestSchema.parse(append);
    expect(
      requireRecoveryWorkerReply(accepted, manifestRequest, start),
    ).toEqual(accepted);
    expect(
      requireRecoveryWorkerReply(accepted, manifestRequest, images),
    ).toEqual(accepted);
    expect(
      requireRecoveryWorkerReply(acknowledged, appendRequest, start),
    ).toEqual(acknowledged);
    expect(requireRecoveryWorkerReply(failed, appendRequest, start)).toEqual(
      failed,
    );
    expect(() =>
      requireRecoveryWorkerReply(
        accepted,
        { ...manifestRequest, jobId: id(99) },
        start,
      ),
    ).toThrow("recovery_invalid");
    for (const patch of [{ jobId: id(99) }, { sequence: 2 }])
      expect(() =>
        requireRecoveryWorkerReply(
          { ...accepted, ...patch },
          manifestRequest,
          start,
        ),
      ).toThrow("recovery_invalid");
    expect(() =>
      requireRecoveryWorkerReply(
        { ...accepted, stageId: id(99) },
        manifestRequest,
        images,
      ),
    ).toThrow("recovery_invalid");
    expect(() =>
      requireRecoveryWorkerReply(acknowledged, manifestRequest, start),
    ).toThrow("recovery_invalid");
    expect(() =>
      requireRecoveryWorkerReply(accepted, appendRequest, start),
    ).toThrow("recovery_invalid");
    expect(
      recoveryWorkerReplySchema.safeParse({
        ...acknowledged,
        passphrase: "synthetic",
      }).success,
    ).toBe(false);
  });
  it("accepts an image acknowledgment after its validated buffer transfers ownership", () => {
    const request = recoveryWorkerRequestSchema.parse({
      ...image,
      bytes: new Uint8Array([7]),
    });
    if (request.operation !== "image")
      throw new Error("Expected image request");
    const delivered = structuredClone(request, {
      transfer: [request.bytes.buffer],
    });
    expect(request.bytes.byteLength).toBe(0);
    expect(delivered.bytes).toEqual(new Uint8Array([7]));
    expect(requireRecoveryWorkerReply(acknowledged, request, images)).toEqual(
      acknowledged,
    );
  });
  it("requires exact completion accounting and reports cleanup separately", () => {
    for (const cleanup of ["complete", "pending", "foreign"])
      expect(
        requireRecoveryWorkerComplete(
          { ...complete, cleanup },
          start.job.id,
          manifest,
        ),
      ).toMatchObject({ cleanup });
    expect(
      recoveryWorkerNoticeSchema.safeParse({
        jobId: start.job.id,
        state: "progress",
        sequence: 1,
        phase: "copying",
      }).success,
    ).toBe(true);
    expect(() =>
      requireRecoveryWorkerComplete(
        {
          jobId: start.job.id,
          state: "failed",
          error: platformError("cancelled"),
        },
        start.job.id,
        manifest,
      ),
    ).toThrow("recovery_invalid");
    for (const patch of [
      { jobId: id(99) },
      { entries: 8 },
      { pages: 2 },
      { parts: 3 },
      { images: 0 },
    ])
      expect(() =>
        requireRecoveryWorkerComplete(
          { ...complete, ...patch },
          start.job.id,
          manifest,
        ),
      ).toThrow("recovery_invalid");
  });
});
