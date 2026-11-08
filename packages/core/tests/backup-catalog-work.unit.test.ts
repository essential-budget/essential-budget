import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  catalogWorkSchema,
  catalogResultSchema,
  decodePreparedCatalog,
  requireCatalogReceipt,
} from "../src/backup-catalog-work.js";
import { budgetPortableKinds } from "../src/portable-manifest.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sha = "a".repeat(64),
  recipient = "age1" + "q".repeat(58);
const page = {
  format: "essential-budget-hosted-page-v1",
  generationId: id(1),
  id: id(2),
  position: 1,
  nextPage: null,
  entries: [
    {
      kind: "image-reference",
      objectId: id(3),
      metadata: {
        mimeType: "image/png",
        byteSize: 100,
        sha256: sha,
        width: 5,
        height: 5,
      },
    },
  ],
};
const root = {
  format: "essential-budget-hosted-v1",
  contentVersion: 1,
  scope: "budget",
  generationId: id(1),
  sourceId: id(8),
  sourceRevision: 0,
  capturedAt: "2026-11-01T00:00:00.000Z",
  currencyLocked: true,
  key: { keyId: id(9), recipient, identitySha256: sha },
  firstPage: { id: id(2), ciphertextBytes: 512, ciphertextSha256: sha },
  pageCount: 1,
  dataPartCount: 2,
  imageCount: 0,
  rowCount: 2,
  byteCount: 200,
  contents: {
    ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
    budget: 1,
    "budget-guard": 1,
  },
};
function input(
  body: unknown = page,
  position = 1,
  bytes = Buffer.from(JSON.stringify(body, null, 2)),
) {
  return {
    state: "catalog-prepared",
    id: position === 0 ? id(4) : id(2),
    generationId: id(1),
    position,
    recipient,
    plaintextBytes: bytes.length,
    plaintextSha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: bytes.toString("base64"),
    ciphertextBytes: null,
    ciphertextSha256: null,
  };
}
describe("strict authoritative catalog work boundaries", () => {
  it("preserves exact source JSON bytes and correlated prepared page/root metadata", async () => {
    for (const [body, position] of [
      [page, 1],
      [root, 0],
    ] as const) {
      const raw = input(body, position);
      const result = await decodePreparedCatalog(raw);
      expect(result.work).toEqual(raw);
      expect(result.body).toEqual(body);
      expect(new TextDecoder().decode(result.plaintext)).toBe(
        JSON.stringify(body, null, 2),
      );
    }
    const raw = input();
    const pending = decodePreparedCatalog(raw);
    raw.id = id(10);
    raw.bytes = "AAAA";
    expect((await pending).work.id).toBe(id(2));
  });
  it("rejects malformed encoding, counts, hashes, UTF-8 and JSON before encryption", async () => {
    const raw = input();
    for (const patch of [
      { bytes: "%%%%" },
      { bytes: raw.bytes + "\n" },
      { plaintextBytes: raw.plaintextBytes + 1 },
      { plaintextSha256: "b".repeat(64) },
      { state: "catalog-reserved" },
      { passphrase: "synthetic" },
      { plaintextBytes: 262145 },
    ])
      await expect(decodePreparedCatalog({ ...raw, ...patch })).rejects.toThrow(
        "invalid_input",
      );
    for (const bytes of [Buffer.from([0xff]), Buffer.from("{")])
      await expect(
        decodePreparedCatalog(input(null, 1, bytes)),
      ).rejects.toThrow("invalid_input");
  });
  it("binds decoded scope, opaque page identity, position and root recipient", async () => {
    for (const [body, position] of [
      [root, 1],
      [page, 0],
      [{ ...page, generationId: id(10) }, 1],
      [{ ...page, id: id(10) }, 1],
      [{ ...page, position: 2 }, 1],
      [{ ...root, generationId: id(10) }, 0],
      [{ ...root, firstPage: { ...root.firstPage, id: id(4) } }, 0],
      [
        { ...root, key: { ...root.key, recipient: "age1" + "p".repeat(58) } },
        0,
      ],
      [{ ...page, untrusted: true }, 1],
    ] as const)
      await expect(
        decodePreparedCatalog(input(body, position)),
      ).rejects.toThrow("invalid_input");
  });
  it("distinguishes prepared, reserved, verified and both abandoned states with exact cipher pairing", () => {
    const prepared = input();
    expect(catalogWorkSchema.parse(prepared)).toEqual(prepared);
    const ciphertextBytes =
      184 +
      prepared.plaintextBytes +
      16 * Math.ceil(prepared.plaintextBytes / 65536);
    const reserved = {
      ...prepared,
      state: "catalog-reserved",
      bytes: null,
      ciphertextBytes,
      ciphertextSha256: sha,
    };
    for (const state of [
      "catalog-reserved",
      "catalog-verified",
      "catalog-abandoned",
    ])
      expect(catalogWorkSchema.safeParse({ ...reserved, state }).success).toBe(
        true,
      );
    expect(
      catalogWorkSchema.safeParse({
        ...prepared,
        state: "catalog-abandoned",
        bytes: null,
      }).success,
    ).toBe(true);
    for (const patch of [
      { ciphertextBytes: 201 },
      { bytes: prepared.bytes },
      { ciphertextBytes: null },
      { ciphertextSha256: null },
      { ciphertextBytes: 4195513 },
      { state: "unexpected" },
    ])
      expect(
        catalogWorkSchema.safeParse({ ...reserved, ...patch }).success,
      ).toBe(false);
    for (const patch of [
      { ciphertextBytes: null },
      { ciphertextSha256: null },
      { ciphertextBytes: 201 },
    ])
      expect(
        catalogWorkSchema.safeParse({
          ...reserved,
          state: "catalog-abandoned",
          ...patch,
        }).success,
      ).toBe(false);
    expect(
      catalogWorkSchema.safeParse({ ...prepared, ciphertextBytes }).success,
    ).toBe(false);
  });
  it("keeps complete and refusal replies distinct without admitting extra metadata", () => {
    const complete = {
      state: "catalog-complete",
      generationId: id(1),
      root: { id: id(2), ciphertextBytes: 512, ciphertextSha256: sha },
    };
    expect(catalogResultSchema.parse(complete)).toEqual(complete);
    for (const state of [
      "lease-lost",
      "cancelled",
      "denied",
      "capture-required",
      "generation-closed",
      "data-required",
      "catalog-missing",
    ])
      expect(catalogResultSchema.parse({ state })).toEqual({ state });
    for (const result of [
      { state: "unknown" },
      { ...complete, credentials: "synthetic" },
      { ...complete, root: { ...complete.root, ciphertextBytes: 200 } },
      { state: "denied", bytes: "AAAA" },
    ])
      expect(catalogResultSchema.safeParse(result).success).toBe(false);
  });
  it("correlates every captured field and ciphertext before accepting a transition", () => {
    const expected = catalogWorkSchema.parse(input());
    const cipher = {
      id: expected.id,
      generationId: expected.generationId,
      ciphertextBytes:
        184 +
        expected.plaintextBytes +
        16 * Math.ceil(expected.plaintextBytes / 65536),
      ciphertextSha256: sha,
    };
    const reserved = {
      ...expected,
      ...cipher,
      state: "catalog-reserved",
      bytes: null,
    };
    expect(requireCatalogReceipt(reserved, expected, cipher)).toEqual(reserved);
    expect(
      requireCatalogReceipt({ state: "denied" }, expected, cipher),
    ).toEqual({ state: "denied" });
    expect(
      requireCatalogReceipt(
        { ...expected, state: "catalog-abandoned", bytes: null },
        expected,
        cipher,
      ).state,
    ).toBe("catalog-abandoned");
    for (const patch of [
      { id: id(10) },
      { generationId: id(10) },
      { position: 2 },
      { recipient: "age1" + "p".repeat(58) },
      {
        plaintextBytes: expected.plaintextBytes + 1,
        ciphertextBytes: cipher.ciphertextBytes + 1,
      },
      { plaintextSha256: "b".repeat(64) },
      { ciphertextSha256: "b".repeat(64) },
    ])
      expect(() =>
        requireCatalogReceipt({ ...reserved, ...patch }, expected, cipher),
      ).toThrow("invalid_input");
    for (const reference of [
      { ...cipher, id: id(10) },
      { ...cipher, generationId: id(10) },
      { ...cipher, ciphertextBytes: cipher.ciphertextBytes + 1 },
    ])
      expect(() =>
        requireCatalogReceipt(reserved, expected, reference),
      ).toThrow("invalid_input");
    for (const reply of [
      null,
      expected,
      {
        state: "catalog-complete",
        generationId: id(1),
        root: { id: id(2), ciphertextBytes: 512, ciphertextSha256: sha },
      },
    ])
      expect(() => requireCatalogReceipt(reply, expected, cipher)).toThrow(
        "invalid_input",
      );
  });
});
