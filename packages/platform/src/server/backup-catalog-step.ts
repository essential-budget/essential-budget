import { DomainError } from "@essential-budget/core/primitives";
import {
  jobYieldRequestSchema,
  type JobYieldRequest,
} from "@essential-budget/core/job-execution";
import {
  catalogResultSchema,
  decodePreparedCatalog,
  requireCatalogReceipt,
} from "@essential-budget/core/backup-catalog-work";
import {
  requireBackupInspection,
  type BackupCipherReference,
} from "@essential-budget/core/backup-object";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { interruptible } from "../async-request.js";
import { encryptPortableBytes } from "../portable-encryption.js";

export type CatalogUploadPorts = {
  prepare(claim: JobYieldRequest): Promise<unknown>;
  reserve(
    claim: JobYieldRequest,
    reference: BackupCipherReference,
  ): Promise<unknown>;
  verify(
    claim: JobYieldRequest,
    reference: BackupCipherReference,
  ): Promise<unknown>;
  abandon(
    claim: JobYieldRequest,
    reference: BackupCipherReference,
  ): Promise<unknown>;
  storage: {
    upload(reference: BackupCipherReference, bytes: Uint8Array): Promise<void>;
    inspect(reference: BackupCipherReference): Promise<unknown>;
  };
};
/** One bounded page/root operation. An existing reservation is inspected before any new encryption. */
export async function runCatalogUploadStep(
  input: unknown,
  ports: CatalogUploadPorts,
  signal: AbortSignal,
) {
  const parsed = jobYieldRequestSchema.safeParse(input);
  if (!parsed.success) throw platformError("invalid_input");
  const claim = parsed.data;
  const call = async <T>(effect: () => Promise<T>) => {
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    const result = await interruptible(effect(), signal);
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    return result;
  };
  try {
    if (signal.aborted) return { state: "interrupted" as const };
    const read = catalogResultSchema.safeParse(
      await call(() => ports.prepare({ ...claim })),
    );
    if (!read.success) throw new DomainError("invalid_input");
    const work = read.data;
    if (!("id" in work)) return work;
    if (work.state !== "catalog-prepared" && work.state !== "catalog-reserved")
      throw new DomainError("invalid_input");
    let reference: BackupCipherReference;
    if (work.state === "catalog-prepared") {
      const prepared = await call(() => decodePreparedCatalog(work));
      let encrypted: Awaited<ReturnType<typeof encryptPortableBytes>>;
      try {
        encrypted = await call(() =>
          encryptPortableBytes({
            recipient: work.recipient,
            plaintext: prepared.plaintext,
          }),
        );
      } finally {
        prepared.plaintext.fill(0);
      }
      reference = {
        id: work.id,
        generationId: work.generationId,
        ciphertextBytes: encrypted.ciphertextBytes,
        ciphertextSha256: encrypted.ciphertextSha256,
      };
      const reserved = requireCatalogReceipt(
        await call(() =>
          ports.reserve({ ...claim }, structuredClone(reference)),
        ),
        work,
        reference,
      );
      if (reserved.state !== "catalog-reserved") return reserved;
      try {
        await call(() =>
          ports.storage.upload(
            structuredClone(reference),
            encrypted.ciphertext,
          ),
        );
      } catch {
        if (signal.aborted) return { state: "interrupted" as const };
      }
    } else {
      reference = {
        id: work.id,
        generationId: work.generationId,
        ciphertextBytes: work.ciphertextBytes,
        ciphertextSha256: work.ciphertextSha256,
      };
    }
    const inspected = requireBackupInspection(
      await call(() => ports.storage.inspect(structuredClone(reference))),
      reference,
    );
    if (inspected.state === "verified") {
      const result = requireCatalogReceipt(
        await call(() =>
          ports.verify({ ...claim }, structuredClone(reference)),
        ),
        work,
        reference,
      );
      if (result.state === "catalog-reserved")
        throw new DomainError("invalid_input");
      return result;
    }
    const result = requireCatalogReceipt(
      await call(() => ports.abandon({ ...claim }, structuredClone(reference))),
      work,
      reference,
    );
    if (result.state === "catalog-reserved")
      throw new DomainError("invalid_input");
    return result.state === "catalog-verified"
      ? { state: "reconcile-required" as const }
      : result;
  } catch (error) {
    if (signal.aborted) return { state: "interrupted" as const };
    if (error instanceof DomainError) throw platformError(error.code);
    const known = platformErrorSchema.safeParse(error);
    if (known.success) throw known.data;
    throw platformError("transport_outcome_unknown");
  }
}
