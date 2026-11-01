import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decodeSnapshotPart,
  snapshotReadRequestSchema,
  snapshotReadResultSchema,
  type SnapshotPart,
  type SnapshotReadContext,
} from "../src/backup-snapshot.js";
const generationId = "00000000-0000-4000-8000-000000000001";
const recipient = "age1" + "q".repeat(58);
const context: SnapshotReadContext = {
  generationId,
  recipient,
  rowCount: 3,
  cursor: { row: 1, byte: 0 },
  limitBytes: 4194304,
  offsets: {},
};
const part = (
  body: Uint8Array | string = "a\n",
  patch: Partial<SnapshotPart> = {},
): SnapshotPart => {
  const bytes =
    typeof body === "string" ? Buffer.from(body) : Buffer.from(body);
  return {
    state: "snapshot-part",
    generationId,
    recipient,
    entity: "account",
    offset: 0,
    rows: 1,
    byteCount: bytes.length,
    bytes: bytes.toString("base64"),
    sha256: createHash("sha256").update(bytes).digest("hex"),
    next: { row: 2, byte: 0 },
    ...patch,
  };
};
describe("immutable snapshot fragment trust boundary", () => {
  it("validates strict fenced requests and explicit noncontent states", () => {
    const request = {
      jobId: generationId,
      claimToken: generationId,
      claimFence: 1,
      cursor: { row: 1, byte: 0 },
      limitBytes: 4194304,
    };
    expect(snapshotReadRequestSchema.parse(request)).toEqual(request);
    for (const change of [
      { claimFence: 0 },
      { limitBytes: 0 },
      { limitBytes: 4194305 },
      { cursor: { row: 0, byte: 0 } },
      { actorId: generationId },
    ])
      expect(
        snapshotReadRequestSchema.safeParse({ ...request, ...change }).success,
      ).toBe(false);
    for (const state of [
      "lease-lost",
      "cancelled",
      "denied",
      "capture-required",
    ])
      expect(snapshotReadResultSchema.parse({ state })).toEqual({ state });
    expect(
      snapshotReadResultSchema.safeParse({ state: "denied", bytes: "private" })
        .success,
    ).toBe(false);
    expect(
      snapshotReadResultSchema.safeParse({ state: "unknown" }).success,
    ).toBe(false);
  });
  it("owns exact verified bytes without mutating the fragment or expected cursor", async () => {
    const input = part("a\nb\n", { rows: 2, next: { row: 3, byte: 0 } });
    const before = structuredClone({ input, context });
    const decoded = await decodeSnapshotPart(input, context);
    expect(decoded.part).toEqual(input);
    expect(Buffer.from(decoded.bytes).toString()).toBe("a\nb\n");
    decoded.bytes.fill(0);
    expect({ input, context }).toEqual(before);
    const last = part("a\n", { next: null });
    expect(
      (await decodeSnapshotPart(last, { ...context, rowCount: 1 })).part.next,
    ).toBeNull();
  });
  it("accepts unfinished rows, a completed row followed by a fragment, and split UTF-8", async () => {
    expect(
      (
        await decodeSnapshotPart(
          part("abc", { rows: 0, next: { row: 1, byte: 3 } }),
          context,
        )
      ).bytes,
    ).toEqual(Uint8Array.from([97, 98, 99]));
    const continued = part("c\nx", { offset: 2, next: { row: 2, byte: 1 } });
    expect(
      (
        await decodeSnapshotPart(continued, {
          ...context,
          cursor: { row: 1, byte: 2 },
          offsets: { account: 2 },
        })
      ).part.rows,
    ).toBe(1);
    const split = part(Uint8Array.from([240]), {
      rows: 0,
      next: { row: 1, byte: 1 },
    });
    expect((await decodeSnapshotPart(split, context)).bytes[0]).toBe(240);
    const following = part(Uint8Array.from([159, 165, 145]), {
      offset: 1,
      rows: 0,
      next: { row: 1, byte: 4 },
    });
    expect(
      (
        await decodeSnapshotPart(following, {
          ...context,
          cursor: { row: 1, byte: 1 },
          offsets: { account: 1 },
        })
      ).bytes,
    ).toEqual(Uint8Array.from([159, 165, 145]));
  });
  it("rejects malformed envelopes and contexts before decoding", async () => {
    for (const input of [
      null,
      { ...part(), unexpected: true },
      { ...part(), byteCount: 0 },
      { ...part(), bytes: "A".repeat(5592409) },
      { ...part(), entity: "user-settings" },
    ])
      await expect(decodeSnapshotPart(input, context)).rejects.toMatchObject({
        code: "invalid_input",
      });
    for (const expectation of [
      null,
      { ...context, rowCount: 0 },
      { ...context, cursor: { row: 4, byte: 0 } },
      { ...context, offsets: { unknown: 0 } },
    ])
      await expect(
        decodeSnapshotPart(part(), expectation),
      ).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("binds generation, captured recipient, byte budget, exact offsets and safe totals", async () => {
    for (const [input, expectation] of [
      [
        part("a\n", { generationId: "00000000-0000-4000-8000-000000000002" }),
        context,
      ],
      [part("a\n", { recipient: "age1" + "p".repeat(58) }), context],
      [part(), { ...context, limitBytes: 1 }],
      [part("a\n", { offset: 1 }), context],
      [
        part("a\n", { offset: Number.MAX_SAFE_INTEGER }),
        { ...context, offsets: { account: Number.MAX_SAFE_INTEGER } },
      ],
    ])
      await expect(
        decodeSnapshotPart(input, expectation),
      ).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("rejects invalid/noncanonical base64, byte-count mismatch and altered digests", async () => {
    for (const input of [
      part("a", { bytes: "!!!!" }),
      part("a", { bytes: "YR==" }),
      part("a\n", { byteCount: 1 }),
      part("a\n", { sha256: "0".repeat(64) }),
    ])
      await expect(decodeSnapshotPart(input, context)).rejects.toMatchObject({
        code: "invalid_input",
      });
  });
  it("rejects mismatched record counts, cursors, premature ends and bytes beyond the final row", async () => {
    for (const [input, expectation] of [
      [part("a\n", { rows: 0 }), context],
      [part("a", { rows: 0, next: null }), context],
      [part("a\n", { next: null }), context],
      [part(), { ...context, rowCount: 1 }],
      [part("a\n", { next: { row: 3, byte: 0 } }), context],
      [part("a\n", { next: { row: 2, byte: 1 } }), context],
      [
        part("a\nb", { next: { row: 2, byte: 1 } }),
        { ...context, rowCount: 1 },
      ],
    ])
      await expect(
        decodeSnapshotPart(input, expectation),
      ).rejects.toMatchObject({ code: "invalid_input" });
  });
});
