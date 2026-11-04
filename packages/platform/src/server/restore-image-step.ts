import { DomainError } from "@essential-budget/core/primitives";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import type { ImageMetadata } from "@essential-budget/core/images";
import { interruptible } from "../async-request.js";
import {
  restoreImageRequestSchema,
  requireRestoreImageWork,
  requireRestoreImageMetadata,
  requireRestoreImageReceipt,
  type RestoreImageRequest,
  type RestoreImageWork,
} from "@essential-budget/core/portable-restore-image";
export type RestoreImagePorts = {
  reserve(request: RestoreImageRequest): Promise<unknown>;
  read(work: RestoreImageWork): Promise<unknown>;
  source(request: RestoreImageRequest): Promise<unknown>;
  upload(work: RestoreImageWork, bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  validate(
    bytes: Uint8Array,
    mimeType: string,
  ): Promise<{ metadata: ImageMetadata }>;
  verify(
    request: RestoreImageRequest,
    metadata: ImageMetadata,
  ): Promise<unknown>;
  now(): number;
};
/** One immutable reserved image; every successful new attestation follows actual stored-byte decoding. */
export async function runRestoreImageStep(
  input: unknown,
  ports: RestoreImagePorts,
  signal: AbortSignal,
) {
  const parsed = restoreImageRequestSchema.safeParse(input);
  if (!parsed.success) throw platformError("invalid_input");
  const request = parsed.data;
  const call = async <T>(effect: () => Promise<T>) => {
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    const reply = await interruptible(effect(), signal);
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    return reply;
  };
  try {
    if (signal.aborted) return { state: "interrupted" as const };
    const work = requireRestoreImageWork(
      await call(() => ports.reserve({ ...request })),
      request,
      ports.now(),
    );
    if (work.state === "image-verified") return work;
    const current = () => requireRestoreImageWork(work, request, ports.now());
    const snapshot = (value: unknown) => {
      if (
        !(value instanceof Uint8Array) ||
        !(value.buffer instanceof ArrayBuffer) ||
        value.byteLength !== work.metadata.byteSize
      )
        throw new DomainError("invalid_image");
      return new Uint8Array(
        value.buffer,
        value.byteOffset,
        value.byteLength,
      ).slice();
    };
    const validate = async (bytes: Uint8Array<ArrayBuffer>) => {
      current();
      const actual = await call(() =>
        ports.validate(bytes.slice(), work.metadata.mimeType),
      );
      current();
      return requireRestoreImageMetadata(actual.metadata, work.metadata);
    };
    let stored = await call(() => ports.read(structuredClone(current())));
    if (stored === null) {
      current();
      const bytes = snapshot(await call(() => ports.source({ ...request })));
      await validate(bytes);
      try {
        await call(() => ports.upload(structuredClone(current()), bytes));
      } catch (error) {
        if (signal.aborted) throw error;
      }
      // A failed upload reply is ambiguous. Only exact durable readback can recover.
      stored = await call(() => ports.read(structuredClone(current())));
    }
    if (stored === null) throw new DomainError("file_unavailable");
    const actual = await validate(snapshot(stored));
    current();
    return requireRestoreImageReceipt(
      await call(() => ports.verify({ ...request }, actual)),
      work,
      ports.now(),
    );
  } catch (error) {
    if (signal.aborted) return { state: "interrupted" as const };
    if (error instanceof DomainError) throw platformError(error.code);
    const known = platformErrorSchema.safeParse(error);
    if (known.success) throw known.data;
    throw platformError("transport_outcome_unknown");
  }
}
