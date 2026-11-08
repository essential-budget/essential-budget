import {
  snapshotPreparationSchema,
  startSnapshotAssembly,
  nextSnapshotRead,
  appendSnapshotFragment,
  type SnapshotAssembly,
} from "@essential-budget/core/backup-part";
import {
  snapshotReadResultSchema,
  decodeSnapshotPart,
  type SnapshotReadRequest,
  type SnapshotReadResult,
} from "@essential-budget/core/backup-snapshot";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { interruptible } from "../async-request.js";
import { encryptPortableBytes } from "../portable-encryption.js";

type Encryption = Awaited<ReturnType<typeof encryptPortableBytes>>;
export type SnapshotPreparationResult =
  | { state: "prepared"; assembly: SnapshotAssembly; encrypted: Encryption }
  | Exclude<SnapshotReadResult, { state: "snapshot-part" }>
  | { state: "interrupted" };

/** Reads have no consume side effect. Only a later fenced durable receipt may advance progress. */
export async function prepareSnapshotPart(
  input: unknown,
  ports: { read(request: SnapshotReadRequest): Promise<unknown> },
  signal: AbortSignal,
): Promise<SnapshotPreparationResult> {
  const parsed = snapshotPreparationSchema.safeParse(input);
  if (!parsed.success) throw platformError("invalid_input");
  let buffer: Uint8Array | undefined;
  try {
    let assembly = startSnapshotAssembly(parsed.data.snapshot);
    if (signal.aborted) return { state: "interrupted" };
    buffer = new Uint8Array(parsed.data.snapshot.limitBytes);
    for (;;) {
      const context = nextSnapshotRead(assembly);
      if (context === null) break;
      if (signal.aborted) return { state: "interrupted" };
      const received = await interruptible(
        ports.read({
          ...parsed.data.claim,
          cursor: { ...context.cursor },
          limitBytes: context.limitBytes,
        }),
        signal,
      );
      if (signal.aborted) return { state: "interrupted" };
      const result = snapshotReadResultSchema.safeParse(received);
      if (!result.success) throw platformError("invalid_input");
      if (result.data.state !== "snapshot-part") return result.data;
      const decoded = await interruptible(
        decodeSnapshotPart(result.data, context).then((decoded) => {
          if (signal.aborted) decoded.bytes.fill(0);
          return decoded;
        }),
        signal,
      );
      if (signal.aborted) return { state: "interrupted" };
      const advanced = appendSnapshotFragment(assembly, decoded.part);
      if (advanced.accepted) buffer.set(decoded.bytes, assembly.bytes);
      decoded.bytes.fill(0);
      assembly = advanced.assembly;
    }
    const encrypted = await interruptible(
      encryptPortableBytes({
        recipient: parsed.data.snapshot.recipient,
        plaintext: buffer.subarray(0, assembly.bytes),
      }),
      signal,
    );
    if (signal.aborted) return { state: "interrupted" };
    return { state: "prepared", assembly, encrypted };
  } catch (error) {
    if (signal.aborted) return { state: "interrupted" };
    const known = platformErrorSchema.safeParse(error);
    if (known.success) throw known.data;
    throw platformError("recovery_failed");
  } finally {
    buffer?.fill(0);
  }
}
