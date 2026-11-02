import { describe, expect, it } from "vitest";
import {
  budgetPortableKinds,
  portablePartMaxBytes,
  portablePartSchema,
} from "../src/portable-manifest.js";
import {
  parsePortableJson,
  requirePortableRecoveryRoot,
  requirePortableRecoveryImage,
} from "../src/portable-recovery.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const digest = "a".repeat(64),
  recipient = "age1" + "q".repeat(58);
const root = {
  format: "essential-budget-portable-v1",
  contentVersion: 1,
  generationId: id(1),
  sourceId: id(2),
  createdAt: "2026-11-01T00:00:00.000Z",
  scope: "budget",
  currencyLocked: false,
  key: { keyId: id(3), recipient, identitySha256: digest },
  firstPage: { id: id(4), ciphertextBytes: 512, ciphertextSha256: digest },
  pageCount: 1,
  partCount: 2,
  imageCount: 0,
  contents: {
    ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
    budget: 1,
    "budget-guard": 1,
  },
};
describe("authenticated portable plaintext boundaries", () => {
  it("accepts bounded strict UTF-8 JSON and refuses empty, oversized, malformed and replacement-decoded data", () => {
    expect(
      parsePortableJson(new TextEncoder().encode('{"label":"árbol"}')),
    ).toEqual({ label: "árbol" });
    expect(
      parsePortableJson(
        new TextEncoder().encode("0" + " ".repeat(portablePartMaxBytes - 1)),
      ),
    ).toBe(0);
    for (const bytes of [
      new Uint8Array(),
      new Uint8Array(portablePartMaxBytes + 1),
      new TextEncoder().encode('{"a":'),
      new Uint8Array([34, 255, 34]),
      new TextEncoder().encode("\uFEFF0"),
    ])
      expect(() => parsePortableJson(bytes)).toThrow();
  });
  it("binds exact key recipient, key digest and actual archive inventory before accepting a root", () => {
    expect(requirePortableRecoveryRoot(root, recipient, digest, 5)).toEqual(
      root,
    );
    for (const [who, hash, count] of [
      [recipient + "x", digest, 5],
      [recipient, "b".repeat(64), 5],
      [recipient, digest, 6],
      [recipient, digest, 4],
    ] as const)
      expect(() => requirePortableRecoveryRoot(root, who, hash, count)).toThrow(
        "recovery_invalid",
      );
    expect(() =>
      requirePortableRecoveryRoot(
        { ...root, extra: true },
        recipient,
        digest,
        5,
      ),
    ).toThrow();
  });
  it("requires exact trusted decoded metadata, including actual dimensions and content digest", () => {
    const metadata = {
      mimeType: "image/png",
      byteSize: 100,
      sha256: digest,
      width: 3,
      height: 2,
    };
    const part = portablePartSchema.parse({
      kind: "image",
      id: id(5),
      objectId: id(6),
      metadata,
      plaintextBytes: 100,
      plaintextSha256: digest,
      ciphertextBytes: 300,
      ciphertextSha256: digest,
    });
    if (part.kind !== "image") throw new Error("Synthetic image expected");
    expect(() => requirePortableRecoveryImage(part, metadata)).not.toThrow();
    for (const patch of [
      { mimeType: "image/jpeg" },
      { byteSize: 101 },
      { sha256: "b".repeat(64) },
      { width: 4 },
      { height: 3 },
      { width: 0 },
      { extra: true },
    ])
      expect(() =>
        requirePortableRecoveryImage(part, { ...metadata, ...patch }),
      ).toThrow();
  });
});
