import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { recoveryRecipientSchema } from "./recovery-keys.js";
import {
  backupCipherReferenceSchema,
  type BackupCipherReference,
} from "./backup-object.js";
import {
  portableBytesSha256,
  portableCiphertextSize,
} from "./portable-cipher.js";
import {
  hostedCatalogPageSchema,
  hostedCatalogManifestSchema,
} from "./backup-catalog.js";
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const common = {
  id: uuidSchema,
  generationId: uuidSchema,
  position: countSchema,
  recipient: recoveryRecipientSchema,
  plaintextBytes: countSchema.positive().max(262144),
  plaintextSha256: digest,
};
const prepared = z.strictObject({
  ...common,
  state: z.literal("catalog-prepared"),
  bytes: z
    .string()
    .min(4)
    .max(4 * Math.ceil(262144 / 3)),
  ciphertextBytes: z.null(),
  ciphertextSha256: z.null(),
});
const reserved = z
  .strictObject({
    ...common,
    state: z.enum(["catalog-reserved", "catalog-verified"]),
    bytes: z.null(),
    ciphertextBytes: countSchema.min(201).max(4195512),
    ciphertextSha256: digest,
  })
  .refine(
    (value) =>
      value.ciphertextBytes === portableCiphertextSize(value.plaintextBytes),
  );
const abandoned = z
  .strictObject({
    ...common,
    state: z.literal("catalog-abandoned"),
    bytes: z.null(),
    ciphertextBytes: countSchema.min(201).max(4195512).nullable(),
    ciphertextSha256: digest.nullable(),
  })
  .refine((value) =>
    value.ciphertextBytes === null
      ? value.ciphertextSha256 === null
      : value.ciphertextSha256 !== null &&
        value.ciphertextBytes === portableCiphertextSize(value.plaintextBytes),
  );
export const catalogWorkSchema = z.discriminatedUnion("state", [
  prepared,
  reserved,
  abandoned,
]);
export const catalogResultSchema = z.union([
  catalogWorkSchema,
  z.strictObject({
    state: z.literal("catalog-complete"),
    generationId: uuidSchema,
    root: backupCipherReferenceSchema.omit({ generationId: true }),
  }),
  z.strictObject({
    state: z.enum([
      "lease-lost",
      "cancelled",
      "denied",
      "capture-required",
      "generation-closed",
      "data-required",
      "catalog-missing",
    ]),
  }),
]);
export type CatalogWork = z.infer<typeof catalogWorkSchema>;
/** The authoritative source's exact bytes, including JSON spacing, are the encryption input. */
export async function decodePreparedCatalog(input: unknown) {
  const parsed = prepared.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const work = parsed.data;
  let plaintext: Uint8Array<ArrayBuffer>;
  let body: unknown;
  try {
    const binary = atob(work.bytes);
    if (btoa(binary) !== work.bytes || binary.length !== work.plaintextBytes)
      throw new Error("catalog-bytes");
    plaintext = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    body = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(plaintext),
    );
  } catch {
    throw new DomainError("invalid_input");
  }
  if ((await portableBytesSha256(plaintext)) !== work.plaintextSha256)
    throw new DomainError("invalid_input");
  if (work.position === 0) {
    const manifest = hostedCatalogManifestSchema.safeParse(body);
    if (
      !manifest.success ||
      manifest.data.generationId !== work.generationId ||
      manifest.data.firstPage.id === work.id ||
      manifest.data.key.recipient !== work.recipient
    )
      throw new DomainError("invalid_input");
    return { work, body: manifest.data, plaintext };
  }
  const page = hostedCatalogPageSchema.safeParse(body);
  if (
    !page.success ||
    page.data.generationId !== work.generationId ||
    page.data.id !== work.id ||
    page.data.position !== work.position
  )
    throw new DomainError("invalid_input");
  return { work, body: page.data, plaintext };
}

/** Every transition keeps the captured source identity and exact reserved ciphertext. */
export function requireCatalogReceipt(
  input: unknown,
  expected: CatalogWork,
  cipher: BackupCipherReference,
) {
  const checked = catalogResultSchema.safeParse(input);
  if (
    !checked.success ||
    cipher.id !== expected.id ||
    cipher.generationId !== expected.generationId
  )
    throw new DomainError("invalid_input");
  const result = checked.data;
  if (
    result.state === "catalog-prepared" ||
    result.state === "catalog-complete"
  )
    throw new DomainError("invalid_input");
  if (
    "id" in result &&
    (result.id !== expected.id ||
      result.generationId !== expected.generationId ||
      result.position !== expected.position ||
      result.recipient !== expected.recipient ||
      result.plaintextBytes !== expected.plaintextBytes ||
      result.plaintextSha256 !== expected.plaintextSha256 ||
      (result.ciphertextBytes !== null &&
        (result.ciphertextBytes !== cipher.ciphertextBytes ||
          result.ciphertextSha256 !== cipher.ciphertextSha256)))
  )
    throw new DomainError("invalid_input");
  return result;
}
