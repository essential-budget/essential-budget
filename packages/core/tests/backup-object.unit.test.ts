import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { validateSnapshotObject } from "../src/backup-object.js";
const id = "00000000-0000-4000-8000-000000000001";
const header = new TextEncoder().encode(
  `age-encryption.org/v1\n-> X25519 ${"A".repeat(43)}\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`,
);
function fixture(plaintextBytes = 1, ciphertextBytes = 201) {
  const bytes = new Uint8Array(ciphertextBytes);
  bytes.set(header);
  const descriptor = {
    id,
    generationId: id,
    entity: "account",
    offset: 0,
    rows: 0,
    start: { row: 1, byte: 0 },
    next: { row: 1, byte: plaintextBytes },
    plaintextBytes,
    plaintextSha256: "a".repeat(64),
    ciphertextBytes,
    ciphertextSha256: createHash("sha256").update(bytes).digest("hex"),
  };
  return { bytes, descriptor };
}
describe("actual immutable object byte validation", () => {
  it("checks exact independent digests across ciphertext chunk boundaries", async () => {
    for (const [plain, cipher] of [
      [1, 201],
      [65536, 65736],
      [65537, 65753],
      [4194304, 4195512],
    ] as const) {
      const input = fixture(plain, cipher);
      const checked = await validateSnapshotObject(
        input.descriptor,
        input.bytes,
      );
      expect(
        Buffer.from(checked.ciphertext).equals(Buffer.from(input.bytes)),
      ).toBe(true);
      expect(checked.descriptor).toEqual(input.descriptor);
    }
  });
  it("owns both bytes and metadata before awaiting the digest", async () => {
    const input = fixture();
    const before = structuredClone(input);
    const pending = validateSnapshotObject(input.descriptor, input.bytes);
    input.bytes.fill(0);
    input.descriptor.id = "00000000-0000-4000-8000-000000000002";
    const result = await pending;
    expect(
      Buffer.from(result.ciphertext).equals(Buffer.from(before.bytes)),
    ).toBe(true);
    expect(result.descriptor).toEqual(before.descriptor);
  });
  it("refuses untrusted descriptors, unsafe buffers, changed bytes and malformed headers", async () => {
    const input = fixture();
    const detached = new Uint8Array(201);
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    for (const bytes of [
      null,
      [],
      new Uint8Array(),
      new Uint8Array(202),
      new Uint8Array(new SharedArrayBuffer(201)),
      detached,
    ])
      await expect(
        validateSnapshotObject(input.descriptor, bytes),
      ).rejects.toThrow("invalid_input");
    await expect(validateSnapshotObject(null, input.bytes)).rejects.toThrow(
      "invalid_input",
    );
    const changed = input.bytes.slice();
    changed[200] = 1;
    await expect(
      validateSnapshotObject(input.descriptor, changed),
    ).rejects.toThrow("invalid_input");
    const malformed = input.bytes.slice();
    malformed[0] = 0;
    await expect(
      validateSnapshotObject(input.descriptor, malformed),
    ).rejects.toThrow("invalid_input");
  });
});
