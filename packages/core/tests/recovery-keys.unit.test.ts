import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decodeRecoveryIdentity,
  parseRecoveryPrivateIdentity,
  recoveryPassphraseSchema,
  encodeRecoveryIdentity,
  isRecoveryIdentityFile,
  recoveryIdentitySha256,
  recoveryKeyMaterialSchema,
  recoveryEnrollmentInputSchema,
  recoveryVerificationInputSchema,
  recoveryRewrapInputSchema,
  recoveryCryptoRequestSchema,
  recoveryCryptoReplySchema,
  matchesRecoveryReply,
} from "../src/recovery-keys.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const recipient = "age1" + "q".repeat(58);
const header = `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`;
const bytes = new Uint8Array([
  ...new TextEncoder().encode(header),
  ...new Uint8Array(107),
]);
const encoded = btoa(String.fromCharCode(...bytes));
const material = {
  format: "essential-budget-recovery-key-v1",
  keyId: id,
  recipient,
  encryptedIdentity: encoded,
  identitySha256: "a".repeat(64),
};
const enrollment = {
  passphrase: " synthetic creek moon maple lantern ",
  confirmation: " synthetic creek moon maple lantern ",
  independentRecoveryConfirmed: true,
};

describe("portable encrypted recovery identity boundary", () => {
  it("accepts exactly one private identity line and preserves existing passphrases", () => {
    const identity = "AGE-SECRET-KEY-1" + "A".repeat(58);
    expect(
      parseRecoveryPrivateIdentity(new TextEncoder().encode(identity + "\n")),
    ).toBe(identity);
    for (const text of [
      identity,
      identity + "\r\n",
      identity + "\n\n",
      " " + identity + "\n",
      identity.toLowerCase() + "\n",
      identity + "extra\n",
      "\uFEFF" + identity + "\n",
    ])
      expect(() =>
        parseRecoveryPrivateIdentity(new TextEncoder().encode(text)),
      ).toThrow("recovery_invalid");
    expect(() => parseRecoveryPrivateIdentity(new Uint8Array([255]))).toThrow();
    expect(recoveryPassphraseSchema.parse(" x ")).toBe(" x ");
    expect(recoveryPassphraseSchema.parse("x".repeat(4096))).toHaveLength(4096);
    for (const input of ["", "x".repeat(4097), null])
      expect(recoveryPassphraseSchema.safeParse(input).success).toBe(false);
  });
  it("accepts only one canonical cost-18 scrypt stanza before a bounded binary payload", () => {
    expect(isRecoveryIdentityFile(bytes)).toBe(true);
    const longest = new Uint8Array(4096);
    longest.set(bytes);
    expect(isRecoveryIdentityFile(longest)).toBe(true);
    for (const value of [
      new Uint8Array(),
      new Uint8Array(4097),
      bytes.subarray(0, header.length + 32),
      new TextEncoder().encode(header),
      new TextEncoder().encode(
        header.replace(" 18\n", " 17\n") + "x".repeat(107),
      ),
      new TextEncoder().encode(
        header.replace(" 18\n", " 20\n") + "x".repeat(107),
      ),
      new TextEncoder().encode(
        header.replace(" 18\n", " 018\n") + "x".repeat(107),
      ),
      new TextEncoder().encode(
        header.replace(" 18\n", " 999999999\n") + "x".repeat(107),
      ),
      new TextEncoder().encode(
        header.replace("scrypt", "X25519") + "x".repeat(107),
      ),
      new TextEncoder().encode(
        header.replace("A 18", "B 18") + "x".repeat(107),
      ),
      new TextEncoder().encode(
        header.replace("A 18", "A= 18") + "x".repeat(107),
      ),
      new TextEncoder().encode(
        header.replace("A\n---", "B\n---") + "x".repeat(107),
      ),
      new TextEncoder().encode(
        header.replace("--- ", "-> scrypt extra 18\n--- ") + "x".repeat(107),
      ),
      new TextEncoder().encode(
        header.replace("v1\n", "v1\r\n") + "x".repeat(107),
      ),
    ])
      expect(isRecoveryIdentityFile(value)).toBe(false);
    // Syntax acceptance is deliberately not a cryptographic-authentication claim.
    expect(isRecoveryIdentityFile(bytes.slice(0, header.length + 33))).toBe(
      true,
    );
  });

  it("round trips binary without aliases, mutation or raw decoder errors", async () => {
    const before = bytes.slice();
    expect(encodeRecoveryIdentity(bytes)).toBe(encoded);
    expect(decodeRecoveryIdentity(encoded)).toEqual(bytes);
    expect(await recoveryIdentitySha256(bytes)).toBe(
      createHash("sha256").update(bytes).digest("hex"),
    );
    expect(bytes).toEqual(before);
    const invalid = [
      "private secret",
      "!",
      encoded + "\n",
      encoded.slice(0, -1),
      "a".repeat(5465),
      btoa("not an age identity"),
    ];
    for (const value of invalid)
      expect(() => decodeRecoveryIdentity(value)).toThrow(/^invalid_input$/);
    expect(() => encodeRecoveryIdentity(new Uint8Array())).toThrow(
      /^invalid_input$/,
    );
    await expect(recoveryIdentitySha256(new Uint8Array())).rejects.toThrow(
      /^invalid_input$/,
    );
  });

  it("keeps persistent material strict and excludes plaintext identity and passphrases", () => {
    expect(recoveryKeyMaterialSchema.parse(material)).toEqual(material);
    for (const patch of [
      { format: "unknown" },
      { keyId: "invalid" },
      { recipient: "age1pq1" + "q".repeat(58) },
      { recipient: recipient.toUpperCase() },
      { encryptedIdentity: "invalid" },
      { encryptedIdentity: "x".repeat(5465) },
      { identitySha256: "A".repeat(64) },
      { identity: "private" },
      { passphrase: "private" },
      { workFactor: 17 },
    ])
      expect(
        recoveryKeyMaterialSchema.safeParse({ ...material, ...patch }).success,
      ).toBe(false);
  });

  it("preserves exact secret text while distinguishing enrollment and existing recovery", () => {
    expect(recoveryEnrollmentInputSchema.parse(enrollment)).toEqual(enrollment);
    for (const patch of [
      { passphrase: "x".repeat(4097), confirmation: "x".repeat(4097) },
      { passphrase: "short", confirmation: "short" },
      { passphrase: " ".repeat(25), confirmation: " ".repeat(25) },
      { passphrase: "x".repeat(25), confirmation: "x".repeat(25) },
      { confirmation: enrollment.passphrase.trim() },
      {
        passphrase: enrollment.passphrase + "\n",
        confirmation: enrollment.passphrase + "\n",
      },
      {
        passphrase: enrollment.passphrase + "\u007f",
        confirmation: enrollment.passphrase + "\u007f",
      },
      { independentRecoveryConfirmed: false },
      { skipVerification: true },
    ])
      expect(
        recoveryEnrollmentInputSchema.safeParse({ ...enrollment, ...patch })
          .success,
      ).toBe(false);
    expect(
      recoveryVerificationInputSchema.parse({ material, passphrase: "x" })
        .passphrase,
    ).toBe("x");
    for (const passphrase of ["", "x".repeat(4097)])
      expect(
        recoveryVerificationInputSchema.safeParse({ material, passphrase })
          .success,
      ).toBe(false);
  });

  it("correlates operation, request and recovered key without accepting extra output", () => {
    const prepare = recoveryCryptoRequestSchema.parse({
      requestId: id,
      operation: "prepare",
      input: enrollment,
    });
    const verify = recoveryCryptoRequestSchema.parse({
      requestId: id,
      operation: "verify",
      input: { material, passphrase: "x" },
    });
    const prepared = recoveryCryptoReplySchema.parse({
      requestId: id,
      state: "prepared",
      material,
    });
    const verified = recoveryCryptoReplySchema.parse({
      requestId: id,
      state: "verified",
      keyId: id,
      recipient,
    });
    if (verified.state !== "verified")
      throw new Error("Expected verified fixture");
    expect(matchesRecoveryReply(prepare, prepared)).toBe(true);
    expect(matchesRecoveryReply(verify, verified)).toBe(true);
    expect(matchesRecoveryReply(prepare, verified)).toBe(false);
    expect(matchesRecoveryReply(verify, prepared)).toBe(false);
    expect(
      matchesRecoveryReply(prepare, { ...prepared, requestId: other }),
    ).toBe(false);
    expect(matchesRecoveryReply(verify, { ...verified, keyId: other })).toBe(
      false,
    );
    expect(
      matchesRecoveryReply(verify, {
        ...verified,
        recipient: "age1" + "p".repeat(58),
      }),
    ).toBe(false);
    for (const code of [
      "invalid_input",
      "recovery_invalid",
      "recovery_memory",
      "recovery_failed",
    ])
      expect(
        matchesRecoveryReply(
          prepare,
          recoveryCryptoReplySchema.parse({
            requestId: id,
            state: "failed",
            code,
          }),
        ),
      ).toBe(true);
    for (const input of [
      { ...verified, identity: "private" },
      { ...verified, passphrase: "private" },
      { state: "ready" },
    ])
      expect(recoveryCryptoReplySchema.safeParse(input).success).toBe(false);
  });
});

it("requires a distinct confirmed replacement phrase while preserving the existing identity", () => {
  const input = { material, passphrase: " old ", replacement: enrollment };
  expect(recoveryRewrapInputSchema.parse(input)).toEqual(input);
  for (const invalid of [
    { ...input, passphrase: "" },
    { ...input, passphrase: enrollment.passphrase },
    { ...input, material: { ...material, keyId: "invalid" } },
    { ...input, replacement: { ...enrollment, confirmation: "wrong" } },
    {
      ...input,
      replacement: { ...enrollment, independentRecoveryConfirmed: false },
    },
    {
      ...input,
      replacement: {
        ...enrollment,
        passphrase: "short",
        confirmation: "short",
      },
    },
    { ...input, identity: "private" },
  ])
    expect(recoveryRewrapInputSchema.safeParse(invalid).success).toBe(false);
  expect(input.passphrase).toBe(" old ");
});
it("binds rewrapped output to the same key and recipient with changed encrypted bytes and digest", () => {
  const request = recoveryCryptoRequestSchema.parse({
    requestId: id,
    operation: "rewrap",
    input: { material, passphrase: "old", replacement: enrollment },
  });
  const changed = bytes.slice();
  changed[changed.length - 1] = 1;
  const reply = recoveryCryptoReplySchema.parse({
    requestId: id,
    state: "rewrapped",
    material: {
      ...material,
      encryptedIdentity: encodeRecoveryIdentity(changed),
      identitySha256: "b".repeat(64),
    },
  });
  if (reply.state !== "rewrapped")
    throw new Error("Expected rewrapped fixture");
  expect(matchesRecoveryReply(request, reply)).toBe(true);
  expect(matchesRecoveryReply(request, { ...reply, requestId: other })).toBe(
    false,
  );
  expect(
    matchesRecoveryReply(request, {
      requestId: id,
      state: "prepared",
      material: reply.material,
    }),
  ).toBe(false);
  for (const patch of [
    { keyId: other },
    { recipient: "age1" + "p".repeat(58) },
    { encryptedIdentity: material.encryptedIdentity },
    { identitySha256: material.identitySha256 },
  ])
    expect(
      matchesRecoveryReply(request, {
        ...reply,
        material: { ...reply.material, ...patch },
      }),
    ).toBe(false);
  expect(
    recoveryCryptoReplySchema.safeParse({ ...reply, passphrase: "private" })
      .success,
  ).toBe(false);
  expect(material.encryptedIdentity).toBe(encoded);
});
