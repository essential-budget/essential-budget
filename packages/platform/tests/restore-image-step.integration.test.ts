import { initializeImageTestValidator } from "./image-validator-fixture.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { validateImageBytes } from "../src/server/image-validation.js";
import {
  runRestoreImageStep,
  type RestoreImagePorts,
} from "../src/server/restore-image-step.js";
import { type RestoreImageWork } from "@essential-budget/core/portable-restore-image";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const bytes = new Uint8Array(
  readFileSync(new URL("./fixtures/images/rgb.png", import.meta.url)),
);
const metadata = {
  mimeType: "image/png" as const,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  byteSize: bytes.length,
  width: 3,
  height: 2,
};
const request = { stageId: id(1), sourceObjectId: id(2) };
beforeAll(async () => {
  await initializeImageTestValidator();
});
function harness() {
  const controller = new AbortController();
  const work: RestoreImageWork = {
    ...request,
    state: "image-reserved",
    objectId: id(3),
    metadata: { ...metadata },
    leaseExpiresAt: "2026-01-02T03:04:05.000Z",
  };
  const state: {
    stored: unknown;
    source: unknown;
    now: number;
    receipt: unknown;
    committed: boolean;
  } = {
    stored: null,
    source: bytes.slice(),
    now: Date.parse("2026-01-02T03:00:00.000Z"),
    receipt: null,
    committed: false,
  };
  const ports: RestoreImagePorts = {
    reserve: vi.fn(async () => ({
      ...work,
      state: state.committed ? "image-verified" : work.state,
    })),
    read: vi.fn(async () => state.stored),
    source: vi.fn(async () => state.source),
    upload: vi.fn(async (_work, input) => {
      state.stored = input.slice();
    }),
    validate: vi.fn(validateImageBytes),
    verify: vi.fn(async (_request, actual) => {
      expect(actual).toEqual(work.metadata);
      state.committed = true;
      return state.receipt ?? { ...work, state: "image-verified" };
    }),
    now: () => state.now,
  };
  return {
    controller,
    work,
    state,
    ports,
    run: () => runRestoreImageStep(request, ports, controller.signal),
  };
}
describe("restored immutable image byte step", () => {
  it("decodes source and stored pixels before attestation, then resumes the committed receipt", async () => {
    const h = harness();
    expect(await h.run()).toEqual({ ...h.work, state: "image-verified" });
    expect(h.ports.validate).toHaveBeenCalledTimes(2);
    expect(h.ports.upload).toHaveBeenCalledTimes(1);
    expect(h.ports.read).toHaveBeenCalledTimes(2);
    expect(await h.run()).toEqual({ ...h.work, state: "image-verified" });
    expect(h.ports.read).toHaveBeenCalledTimes(2);
  });
  it("recovers an upload whose successful response was lost from actual durable readback", async () => {
    const h = harness();
    h.ports.upload = vi.fn(async (_work, input) => {
      h.state.stored = input.slice();
      throw new Error("Synthetic lost upload reply");
    });
    expect((await h.run()).state).toBe("image-verified");
    expect(h.ports.upload).toHaveBeenCalledTimes(1);
  });
  it("resumes already stored immutable bytes without reading or uploading the source again", async () => {
    const h = harness();
    h.state.stored = bytes.slice();
    expect((await h.run()).state).toBe("image-verified");
    expect(h.ports.source).not.toHaveBeenCalled();
    expect(h.ports.upload).not.toHaveBeenCalled();
    expect(h.ports.validate).toHaveBeenCalledTimes(1);
  });
  it("retains a committed verification if its response is lost", async () => {
    const h = harness();
    const verify = h.ports.verify;
    h.ports.verify = async (...args) => {
      await verify(...args);
      throw new Error("Synthetic lost verification response");
    };
    await expect(h.run()).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    expect((await h.run()).state).toBe("image-verified");
    expect(h.ports.upload).toHaveBeenCalledTimes(1);
  });
  it("does not attest a failed upload with no durable object or overwrite a corrupt object", async () => {
    const h = harness();
    h.ports.upload = async () => {
      throw new Error("Synthetic upload failure");
    };
    await expect(h.run()).rejects.toEqual(platformError("file_unavailable"));
    expect(h.ports.verify).not.toHaveBeenCalled();
    const corrupt = harness();
    corrupt.state.stored = bytes.slice();
    (corrupt.state.stored as Uint8Array).fill(0, 20, bytes.length - 12);
    await expect(corrupt.run()).rejects.toEqual(platformError("invalid_image"));
    expect(corrupt.ports.upload).not.toHaveBeenCalled();
    expect(corrupt.ports.verify).not.toHaveBeenCalled();
  });
  it("rejects missing, shared, oversized and wrong-sized source buffers before upload", async () => {
    for (const value of [
      null,
      "not bytes",
      new Uint8Array(2097153),
      bytes.slice(1),
      new Uint8Array(new SharedArrayBuffer(bytes.length)),
    ]) {
      const h = harness();
      h.state.source = value;
      await expect(h.run()).rejects.toEqual(platformError("invalid_image"));
      expect(h.ports.upload).not.toHaveBeenCalled();
      expect(h.ports.verify).not.toHaveBeenCalled();
    }
  });
  it("rejects every mismatching metadata field and altered stored pixels", async () => {
    for (const patch of [
      { sha256: "b".repeat(64) },
      { width: 4 },
      { height: 3 },
      { mimeType: "image/jpeg" as const },
      { byteSize: bytes.length + 1 },
    ]) {
      const h = harness();
      Object.assign(h.work.metadata, patch);
      await expect(h.run()).rejects.toEqual(platformError("invalid_image"));
      expect(h.ports.upload).not.toHaveBeenCalled();
    }
    const h = harness();
    h.ports.upload = async (_work, input) => {
      const bad = input.slice();
      bad.fill(0, 20, bad.length - 12);
      h.state.stored = bad;
    };
    await expect(h.run()).rejects.toEqual(platformError("invalid_image"));
    expect(h.ports.verify).not.toHaveBeenCalled();
  });
  it("snapshots source bytes and isolates mutable ports from the work and upload", async () => {
    const h = harness();
    h.ports.validate = async (input, mime) => {
      const result = await validateImageBytes(input, mime);
      input.fill(0);
      (h.state.source as Uint8Array).fill(0);
      return result;
    };
    h.ports.upload = async (work, input) => {
      work.metadata.sha256 = "b".repeat(64);
      work.objectId = id(99);
      h.state.stored = input.slice();
    };
    expect((await h.run()).state).toBe("image-verified");
    expect(h.state.stored).toEqual(bytes);
  });
  it("checks authority before effects and after slow reads and verification", async () => {
    const expired = harness();
    expired.state.now = Date.parse(expired.work.leaseExpiresAt);
    await expect(expired.run()).rejects.toEqual(
      platformError("recovery_failed"),
    );
    expect(expired.ports.read).not.toHaveBeenCalled();
    const slow = harness();
    slow.ports.source = async () => {
      slow.state.now = Date.parse(slow.work.leaseExpiresAt);
      return bytes;
    };
    await expect(slow.run()).rejects.toEqual(platformError("recovery_failed"));
    expect(slow.ports.upload).not.toHaveBeenCalled();
    const late = harness();
    const verify = late.ports.verify;
    late.ports.verify = async (...args) => {
      const reply = await verify(...args);
      late.state.now = Date.parse(late.work.leaseExpiresAt);
      return reply;
    };
    await expect(late.run()).rejects.toEqual(platformError("recovery_failed"));
  });
  it("rejects mismatched work or receipts without claiming completion", async () => {
    for (const reply of [
      null,
      { state: "image-reserved" },
      { ...harness().work, stageId: id(99) },
      { ...harness().work, sourceObjectId: id(99) },
      { ...harness().work, objectId: id(2) },
    ]) {
      const h = harness();
      h.ports.reserve = async () => reply;
      await expect(h.run()).rejects.toEqual(platformError("invalid_input"));
      expect(h.ports.read).not.toHaveBeenCalled();
    }
    for (const patch of [
      { state: "image-reserved" },
      { objectId: id(99) },
      { leaseExpiresAt: "2026-01-02T03:04:06.000Z" },
    ]) {
      const h = harness();
      h.state.receipt = { ...h.work, state: "image-verified", ...patch };
      await expect(h.run()).rejects.toEqual(platformError("invalid_input"));
    }
  });
  it("observes interruption and late failures without sending another effect", async () => {
    const before = harness();
    before.controller.abort();
    expect(await before.run()).toEqual({ state: "interrupted" });
    expect(before.ports.reserve).not.toHaveBeenCalled();
    const h = harness();
    let reject: (reason: Error) => void = () => {};
    let start: () => void = () => {};
    const began = new Promise<void>((resolve) => {
      start = resolve;
    });
    h.ports.upload = () =>
      new Promise<void>((_, fail) => {
        reject = fail;
        start();
      });
    const pending = h.run();
    await began;
    h.controller.abort();
    expect(await pending).toEqual({ state: "interrupted" });
    reject(new Error("Synthetic late upload failure"));
    await Promise.resolve();
    expect(h.ports.verify).not.toHaveBeenCalled();
    expect(h.ports.read).toHaveBeenCalledTimes(1);
  });
  it("sanitizes unknown failures and retains structured domain failures", async () => {
    const h = harness();
    h.ports.reserve = async () => {
      throw new Error("Synthetic private diagnostic");
    };
    await expect(h.run()).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    const known = harness();
    known.ports.reserve = async () => {
      throw platformError("retry_later");
    };
    await expect(known.run()).rejects.toEqual(platformError("retry_later"));
    await expect(
      runRestoreImageStep({}, h.ports, h.controller.signal),
    ).rejects.toEqual(platformError("invalid_input"));
  });
});
