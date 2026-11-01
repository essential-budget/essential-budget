import { Decrypter, Encrypter } from "age-encryption";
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
