import { DomainError } from "@essential-budget/core/primitives";
import {
  jobYieldRequestSchema,
  type JobYieldRequest,
} from "@essential-budget/core/job-execution";
import {
  backupImageResultSchema,
  requireBackupImageMetadata,
  requireBackupImageReceipt,
  type BackupImageWork,
} from "@essential-budget/core/backup-image-work";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import type { ImageMetadata } from "@essential-budget/core/images";
import { interruptible } from "../async-request.js";
export type BackupImagePorts = {
  prepare(claim: JobYieldRequest): Promise<unknown>;
  read(work: BackupImageWork): Promise<unknown>;
  validate(
    bytes: Uint8Array,
    mimeType: string,
  ): Promise<{ metadata: ImageMetadata }>;
  verify(
    claim: JobYieldRequest,
    work: BackupImageWork,
    metadata: ImageMetadata,
  ): Promise<unknown>;
};
/** One captured live image, decoded and hashed before a fenced durable receipt. */
export async function runBackupImageStep(
  input: unknown,
  ports: BackupImagePorts,
  signal: AbortSignal,
) {
  const checked = jobYieldRequestSchema.safeParse(input);
  if (!checked.success) throw platformError("invalid_input");
  const claim = checked.data;
  const call = async <T>(effect: () => Promise<T>) => {
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    const reply = await interruptible(effect(), signal);
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    return reply;
  };
  try {
    if (signal.aborted) return { state: "interrupted" as const };
    const parsed = backupImageResultSchema.safeParse(
      await call(() => ports.prepare({ ...claim })),
    );
    if (!parsed.success || parsed.data.state === "image-verified")
      throw new DomainError("invalid_input");
    const work = parsed.data;
    if (work.state !== "image-ready") return work;
    const bytes = await call(() => ports.read(structuredClone(work)));
    if (
      !(bytes instanceof Uint8Array) ||
      !(bytes.buffer instanceof ArrayBuffer) ||
      bytes.length !== work.metadata.byteSize
    )
      throw new DomainError("invalid_image");
    const actual = await call(() =>
      ports.validate(bytes, work.metadata.mimeType),
    );
    const metadata = requireBackupImageMetadata(actual.metadata, work);
    return requireBackupImageReceipt(
      await call(() =>
        ports.verify({ ...claim }, structuredClone(work), metadata),
      ),
      work,
    );
  } catch (error) {
    if (signal.aborted) return { state: "interrupted" as const };
    if (error instanceof DomainError) throw platformError(error.code);
    const known = platformErrorSchema.safeParse(error);
    if (known.success) throw known.data;
    throw platformError("transport_outcome_unknown");
  }
}
