import {
  Decrypter,
  Encrypter,
  type ReadableStreamWithSize,
} from "age-encryption";
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeRecoveryIdentity,
  recoveryIdentitySha256,
  type RecoveryKeyMaterial,
} from "@essential-budget/core/recovery-keys";
import { executeRecoveryCrypto } from "../src/recovery-crypto.js";

const requestId = "00000000-0000-4000-8000-000000000001";
const passphrase = "synthetic creek maple moon lantern";
const prepare = {
  requestId,
  operation: "prepare",
  input: {
    passphrase,
    confirmation: passphrase,
    independentRecoveryConfirmed: true,
  },
};
let material: RecoveryKeyMaterial;
beforeAll(async () => {
  const reply = await executeRecoveryCrypto(prepare);
  expect(reply.state).toBe("prepared");
  if (reply.state !== "prepared")
    throw new Error("Synthetic enrollment failed");
  material = reply.material;
}, 30000);
afterEach(() => vi.restoreAllMocks());

describe("real portable recovery crypto", () => {
  it("recovers using only encrypted material and passphrase without emitting plaintext", async () => {
    const reply = await executeRecoveryCrypto({
      requestId,
      operation: "verify",
      input: { material, passphrase },
    });
    expect(reply).toEqual({
      requestId,
      state: "verified",
      keyId: material.keyId,
      recipient: material.recipient,
    });
    expect(JSON.stringify(material)).not.toContain(passphrase);
    expect(JSON.stringify(material)).not.toContain("AGE-SECRET-KEY-");
  }, 30000);

  it("refuses wrong passphrases, corruption and mismatched public recipients", async () => {
    const bytes = decodeRecoveryIdentity(material.encryptedIdentity);
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 1;
    const corrupted = {
      ...material,
      encryptedIdentity: btoa(String.fromCharCode(...bytes)),
      identitySha256: await recoveryIdentitySha256(bytes),
    };
    for (const input of [
      { material, passphrase: "wrong" },
      { material: { ...material, identitySha256: "0".repeat(64) }, passphrase },
      { material: corrupted, passphrase },
      {
        material: { ...material, recipient: "age1" + "q".repeat(58) },
        passphrase,
      },
    ])
      expect(
        await executeRecoveryCrypto({ requestId, operation: "verify", input }),
      ).toEqual({ requestId, state: "failed", code: "recovery_invalid" });
  }, 30000);

  it("rejects untrusted cost escalation before calling expensive decryption", async () => {
    const decrypt = vi.spyOn(Decrypter.prototype, "decrypt");
    const bytes = decodeRecoveryIdentity(material.encryptedIdentity);
    const header = new TextDecoder().decode(bytes.subarray(0, 80));
    const offset = header.indexOf(" 18\n");
    expect(offset).toBeGreaterThan(0);
    bytes[offset + 1] = "9".charCodeAt(0);
    await expect(
      executeRecoveryCrypto({
        requestId,
        operation: "verify",
        input: {
          material: {
            ...material,
            encryptedIdentity: btoa(String.fromCharCode(...bytes)),
          },
          passphrase,
        },
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(decrypt).not.toHaveBeenCalled();
  });

  it("reports sanitized allocation and crypto failures without weakening cost", async () => {
    const encrypt = vi.spyOn(Encrypter.prototype, "encrypt");
    encrypt.mockRejectedValueOnce(
      new RangeError("synthetic private allocation detail"),
    );
    expect(await executeRecoveryCrypto(prepare)).toEqual({
      requestId,
      state: "failed",
      code: "recovery_memory",
    });
    encrypt.mockRejectedValueOnce(new Error("synthetic private crypto detail"));
    expect(await executeRecoveryCrypto(prepare)).toEqual({
      requestId,
      state: "failed",
      code: "recovery_failed",
    });
  });
});

function decryptBytes(...values: Uint8Array[]) {
  function read(file: Uint8Array, format?: "uint8array"): Promise<Uint8Array>;
  function read(file: Uint8Array, format: "text"): Promise<string>;
  function read(
    file: ReadableStream<Uint8Array>,
  ): Promise<ReadableStreamWithSize>;
  async function read(
    file: Uint8Array | ReadableStream<Uint8Array>,
    format?: "text" | "uint8array",
  ): Promise<Uint8Array | string | ReadableStreamWithSize> {
    if (!(file instanceof Uint8Array) || format === "text")
      throw new Error("Unexpected synthetic crypto call");
    const value = values.shift();
    if (!value) throw new Error("Unexpected additional decryption");
    return value;
  }
  return read;
}

const nextPassphrase = "  synthetic cedar autumn silver meadow  ";
const rewrap = () => ({
  requestId,
  operation: "rewrap",
  input: {
    material,
    passphrase,
    replacement: {
      passphrase: nextPassphrase,
      confirmation: nextPassphrase,
      independentRecoveryConfirmed: true,
    },
  },
});
it("rewraps the same identity and preserves old and new independent recovery sets", async () => {
  const before = structuredClone(material);
  const reply = await executeRecoveryCrypto(rewrap());
  expect(reply.state).toBe("rewrapped");
  if (reply.state !== "rewrapped")
    throw new Error("Expected actual rewrapped identity");
  expect(reply.material.keyId).toBe(material.keyId);
  expect(reply.material.recipient).toBe(material.recipient);
  expect(reply.material.identitySha256).not.toBe(material.identitySha256);
  expect(reply.material.encryptedIdentity).not.toBe(material.encryptedIdentity);
  const archived = new Encrypter();
  archived.addRecipient(material.recipient);
  const plaintext = new TextEncoder().encode(
    "Synthetic immutable archive before passphrase rotation.",
  );
  const ciphertext = await archived.encrypt(plaintext);
  let prior: string | undefined;
  for (const [key, phrase] of [
    [material, passphrase],
    [reply.material, nextPassphrase],
  ] as const) {
    const reader = new Decrypter();
    reader.addPassphrase(phrase);
    const identity = (
      await reader.decrypt(
        decodeRecoveryIdentity(key.encryptedIdentity),
        "text",
      )
    ).trim();
    if (prior) expect(identity).toBe(prior);
    prior = identity;
    const archive = new Decrypter();
    archive.addIdentity(identity);
    expect(await archive.decrypt(ciphertext)).toEqual(plaintext);
    expect(
      await executeRecoveryCrypto({
        requestId,
        operation: "verify",
        input: {
          material: key,
          passphrase: key === material ? nextPassphrase : passphrase,
        },
      }),
    ).toEqual({ requestId, state: "failed", code: "recovery_invalid" });
  }
  for (const secret of [passphrase, nextPassphrase, "AGE-SECRET-KEY-"])
    expect(JSON.stringify(reply)).not.toContain(secret);
  expect(material).toEqual(before);
}, 30000);
it("refuses wrong existing phrases and damaged or foreign identities before re-encryption", async () => {
  const encrypt = vi.spyOn(Encrypter.prototype, "encrypt");
  for (const input of [
    { ...rewrap().input, passphrase: "wrong" },
    {
      ...rewrap().input,
      material: { ...material, identitySha256: "0".repeat(64) },
    },
    {
      ...rewrap().input,
      material: { ...material, recipient: "age1" + "q".repeat(58) },
    },
  ])
    expect(
      await executeRecoveryCrypto({ requestId, operation: "rewrap", input }),
    ).toEqual({ requestId, state: "failed", code: "recovery_invalid" });
  expect(encrypt).not.toHaveBeenCalled();
}, 30000);
it("clears both recovered buffers when the replacement verification disagrees", async () => {
  const reader = new Decrypter();
  reader.addPassphrase(passphrase);
  const recovered = await reader.decrypt(
    decodeRecoveryIdentity(material.encryptedIdentity),
  );
  const changed = recovered.slice();
  changed[0] = 0;
  vi.spyOn(Decrypter.prototype, "decrypt")
    .mockImplementationOnce(decryptBytes(recovered))
    .mockImplementationOnce(decryptBytes(changed));
  expect(await executeRecoveryCrypto(rewrap())).toEqual({
    requestId,
    state: "failed",
    code: "recovery_failed",
  });
  expect(recovered.every((byte) => byte === 0)).toBe(true);
  expect(changed.every((byte) => byte === 0)).toBe(true);
}, 30000);
it("clears the old identity after allocation or replacement encryption failure", async () => {
  const reader = new Decrypter();
  reader.addPassphrase(passphrase);
  const original = await reader.decrypt(
    decodeRecoveryIdentity(material.encryptedIdentity),
  );
  try {
    for (const error of [
      new RangeError("synthetic allocation detail"),
      new Error("synthetic encryption detail"),
    ]) {
      const recovered = original.slice();
      vi.spyOn(Decrypter.prototype, "decrypt").mockImplementationOnce(
        decryptBytes(recovered),
      );
      vi.spyOn(Encrypter.prototype, "encrypt").mockRejectedValueOnce(error);
      expect(await executeRecoveryCrypto(rewrap())).toEqual({
        requestId,
        state: "failed",
        code:
          error instanceof RangeError ? "recovery_memory" : "recovery_failed",
      });
      expect(recovered.every((byte) => byte === 0)).toBe(true);
      vi.restoreAllMocks();
    }
  } finally {
    original.fill(0);
  }
}, 30000);
