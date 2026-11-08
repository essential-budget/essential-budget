import { createHash } from "node:crypto";
import {
  Decrypter,
  Encrypter,
  generateX25519Identity,
  identityToRecipient,
} from "age-encryption";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { prepareSnapshotPart } from "../src/server/backup-part-preparation.js";
import type {
  SnapshotPart,
  SnapshotReadRequest,
} from "@essential-budget/core/backup-snapshot";
const id = "00000000-0000-4000-8000-000000000001";
let identity: string, recipient: string;
beforeAll(async () => {
  identity = await generateX25519Identity();
  recipient = await identityToRecipient(identity);
});
afterEach(() => vi.restoreAllMocks());
const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
function harness(rowCount = 100, limitBytes = 4194304) {
  const input = {
    claim: { jobId: id, claimToken: id, claimFence: 7 },
    snapshot: {
      generationId: id,
      recipient,
      rowCount,
      cursor: { row: 1, byte: 0 },
      offsets: {},
      limitBytes,
    },
  };
  const read = vi.fn<(request: SnapshotReadRequest) => Promise<unknown>>();
  const controller = new AbortController();
  return {
    input,
    read,
    controller,
    run: () => prepareSnapshotPart(input, { read }, controller.signal),
  };
}
function part(
  body: string | Uint8Array,
  patch: Partial<SnapshotPart> = {},
): SnapshotPart {
  const bytes = Buffer.from(body);
  return {
    state: "snapshot-part",
    generationId: id,
    recipient,
    entity: "account",
    offset: 0,
    rows: 1,
    byteCount: bytes.length,
    bytes: bytes.toString("base64"),
    sha256: hash(bytes),
    next: { row: 2, byte: 0 },
    ...patch,
  };
}
async function recover(ciphertext: Uint8Array) {
  const decrypt = new Decrypter();
  decrypt.addIdentity(identity);
  return decrypt.decrypt(ciphertext);
}
describe("bounded snapshot read and encryption orchestration", () => {
  it("encrypts exact combined chunks and returns only the last included source cursor", async () => {
    const h = harness();
    h.read
      .mockResolvedValueOnce(part("a\n"))
      .mockResolvedValueOnce(
        part("b\n", { offset: 2, next: { row: 3, byte: 0 } }),
      )
      .mockResolvedValueOnce(
        part("c\n", { entity: "budget", next: { row: 4, byte: 0 } }),
      );
    const before = structuredClone(h.input);
    const result = await h.run();
    expect(result.state).toBe("prepared");
    if (result.state !== "prepared") throw new Error("missing part");
    expect(
      Buffer.from(await recover(result.encrypted.ciphertext)).toString(),
    ).toBe("a\nb\n");
    expect(result.encrypted.plaintextSha256).toBe(hash(Buffer.from("a\nb\n")));
    expect(result.assembly).toMatchObject({
      entity: "account",
      bytes: 4,
      rows: 2,
      next: { row: 3, byte: 0 },
      reads: 2,
    });
    expect(h.read).toHaveBeenNthCalledWith(3, {
      ...h.input.claim,
      cursor: { row: 3, byte: 0 },
      limitBytes: 4194300,
    });
    expect(h.input).toEqual(before);
  });
  it("encrypts a full 4 MiB fragment without requiring a whole record", async () => {
    const h = harness();
    const bytes = Buffer.alloc(4194304, 97);
    h.read.mockResolvedValueOnce(
      part(bytes, { rows: 0, next: { row: 1, byte: bytes.length } }),
    );
    const result = await h.run();
    if (result.state !== "prepared") throw new Error("missing part");
    expect(
      Buffer.from(await recover(result.encrypted.ciphertext)).equals(bytes),
    ).toBe(true);
    expect(result.assembly).toMatchObject({
      rows: 0,
      bytes: 4194304,
      next: { row: 1, byte: 4194304 },
    });
    expect(h.read).toHaveBeenCalledTimes(1);
  });
  it("preserves split UTF-8 and finishes at the captured terminal row", async () => {
    const h = harness(1);
    const bytes = Buffer.from("🥑\n");
    h.read
      .mockResolvedValueOnce(
        part(bytes.subarray(0, 1), { rows: 0, next: { row: 1, byte: 1 } }),
      )
      .mockResolvedValueOnce(
        part(bytes.subarray(1), { offset: 1, next: null }),
      );
    const result = await h.run();
    if (result.state !== "prepared") throw new Error("missing part");
    expect(
      Buffer.from(await recover(result.encrypted.ciphertext)).equals(bytes),
    ).toBe(true);
    expect(result.assembly.next).toBeNull();
    expect(result.assembly.rows).toBe(1);
    expect(h.read).toHaveBeenCalledTimes(2);
  });
  it("limits one preparation to eight reads and retries from the same input without consuming it", async () => {
    const h = harness();
    h.read.mockImplementation(async ({ cursor }) =>
      part("x\n", {
        offset: 2 * (cursor.row - 1),
        next: { row: cursor.row + 1, byte: 0 },
      }),
    );
    const first = await h.run(),
      second = await h.run();
    if (first.state !== "prepared" || second.state !== "prepared")
      throw new Error("missing part");
    expect(first.assembly).toMatchObject({
      rows: 8,
      bytes: 16,
      reads: 8,
      next: { row: 9, byte: 0 },
    });
    expect(first.encrypted.plaintextSha256).toBe(
      second.encrypted.plaintextSha256,
    );
    expect(first.encrypted.ciphertextSha256).not.toBe(
      second.encrypted.ciphertextSha256,
    );
    expect(h.read).toHaveBeenCalledTimes(16);
    expect(h.read.mock.calls[0]).toEqual(h.read.mock.calls[8]);
  });
  it("discards all partial work on every noncontent disposition", async () => {
    const encrypt = vi.spyOn(Encrypter.prototype, "encrypt");
    for (const state of [
      "lease-lost",
      "cancelled",
      "denied",
      "capture-required",
    ]) {
      const h = harness();
      h.read
        .mockResolvedValueOnce(part("a\n"))
        .mockResolvedValueOnce({ state });
      expect(await h.run()).toEqual({ state });
      expect(h.read).toHaveBeenCalledTimes(2);
    }
    expect(encrypt).not.toHaveBeenCalled();
  });
  it("refuses bad claims, content envelopes and digests without returning partial data", async () => {
    const h = harness();
    await expect(
      prepareSnapshotPart(
        { ...h.input, unexpected: true },
        { read: h.read },
        h.controller.signal,
      ),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.read).not.toHaveBeenCalled();
    for (const value of [
      { state: "denied", bytes: "private" },
      part("a\n", { sha256: "0".repeat(64) }),
      part("a\n", { offset: 1 }),
      part("a\n", { next: null }),
    ]) {
      const bad = harness();
      bad.read.mockResolvedValue(value);
      await expect(bad.run()).rejects.toMatchObject({ retryable: false });
      expect(bad.read).toHaveBeenCalledTimes(1);
    }
  });
  it("sanitizes transport errors and preserves explicit encryption failures", async () => {
    const h = harness();
    h.read.mockRejectedValue(new Error("synthetic private transport"));
    await expect(h.run()).rejects.toEqual({
      code: "recovery_failed",
      parameters: {},
      retryable: false,
    });
    const full = harness(1);
    full.read.mockResolvedValue(part("a\n", { next: null }));
    vi.spyOn(Encrypter.prototype, "encrypt").mockRejectedValueOnce(
      new RangeError("synthetic allocation"),
    );
    await expect(full.run()).rejects.toEqual({
      code: "recovery_memory",
      parameters: {},
      retryable: false,
    });
  });
  it("cancels before reading, during an uncooperative read and on a late read result", async () => {
    const before = harness();
    before.controller.abort();
    expect(await before.run()).toEqual({ state: "interrupted" });
    expect(before.read).not.toHaveBeenCalled();
    const waiting = harness();
    let reject: (error: Error) => void = () => {};
    waiting.read.mockImplementation(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    const pending = waiting.run();
    waiting.controller.abort();
    expect(await pending).toEqual({ state: "interrupted" });
    reject(new Error("late private error"));
    const late = harness();
    late.read.mockImplementation(async () => {
      late.controller.abort();
      return part("a\n");
    });
    expect(await late.run()).toEqual({ state: "interrupted" });
    expect(late.read).toHaveBeenCalledTimes(1);
  });
  it("does not expose prepared bytes if cancellation happens during encryption", async () => {
    const h = harness(1);
    h.read.mockResolvedValue(part("a\n", { next: null }));
    let started: () => void = () => {};
    const begun = new Promise<void>((resolve) => {
      started = resolve;
    });
    let settle: (error: Error) => void = () => {};
    vi.spyOn(Encrypter.prototype, "encrypt").mockImplementation(() => {
      started();
      return new Promise((_, reject) => {
        settle = reject;
      });
    });
    const pending = h.run();
    await begun;
    h.controller.abort();
    expect(await pending).toEqual({ state: "interrupted" });
    settle(new Error("late synthetic encryption failure"));
    expect(h.read).toHaveBeenCalledTimes(1);
  });
});
