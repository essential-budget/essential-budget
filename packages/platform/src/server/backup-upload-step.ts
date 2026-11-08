import { requireBackupInspection } from "@essential-budget/core/backup-object";
import { DomainError } from "@essential-budget/core/primitives";
import {
  jobYieldRequestSchema,
  type JobYieldRequest,
} from "@essential-budget/core/job-execution";
import {
  createSnapshotUploadDescriptor,
  type SnapshotUploadDescriptor,
} from "@essential-budget/core/backup-upload";
import {
  decodeSnapshotUploadContext,
  snapshotUploadTransitionSchema,
  matchesUploadContext,
  requireUploadReceipt,
  type SnapshotUploadTransition,
} from "@essential-budget/core/backup-upload-context";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import type { SnapshotReadRequest } from "@essential-budget/core/backup-snapshot";
import { portablePartMaxBytes } from "@essential-budget/core/portable-manifest";
import { interruptible } from "../async-request.js";
import { prepareSnapshotPart } from "./backup-part-preparation.js";

export type SnapshotUploadPorts = {
  context(claim: JobYieldRequest): Promise<unknown>;
  read(request: SnapshotReadRequest): Promise<unknown>;
  reserve(
    claim: JobYieldRequest,
    descriptor: SnapshotUploadDescriptor,
  ): Promise<unknown>;
  verify(
    claim: JobYieldRequest,
    descriptor: SnapshotUploadDescriptor,
  ): Promise<unknown>;
  abandon(
    claim: JobYieldRequest,
    descriptor: SnapshotUploadDescriptor,
  ): Promise<unknown>;
  storage: {
    upload(
      descriptor: SnapshotUploadDescriptor,
      bytes: Uint8Array,
    ): Promise<void>;
    inspect(descriptor: SnapshotUploadDescriptor): Promise<unknown>;
  };
  newId(): string;
};
type Result =
  | SnapshotUploadTransition
  | { state: "data-complete"; generationId: string; partCount: number }
  | { state: "interrupted" | "reconcile-required" };

/** One bounded work unit. Uncertain replies retain their durable reservation for reconciliation. */
export async function runSnapshotUploadStep(
  input: unknown,
  ports: SnapshotUploadPorts,
  signal: AbortSignal,
): Promise<Result> {
  const checked = jobYieldRequestSchema.safeParse(input);
  if (!checked.success) throw platformError("invalid_input");
  const claim = checked.data;
  const call = async <T>(operation: () => Promise<T>) => {
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    const value = await interruptible(operation(), signal);
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    return value;
  };
  try {
    if (signal.aborted) return { state: "interrupted" };
    const received = await call(() => ports.context({ ...claim }));
    const context = await call(() => decodeSnapshotUploadContext(received));
    if (context.state !== "upload-context") return context;
    let receipt = context.pending;
    if (receipt === null) {
      if (context.cursor === null)
        return {
          state: "data-complete",
          generationId: context.generationId,
          partCount: context.partCount,
        };
      const prepared = await prepareSnapshotPart(
        {
          claim,
          snapshot: {
            generationId: context.generationId,
            recipient: context.material.recipient,
            rowCount: context.rowCount,
            cursor: context.cursor,
            offsets: context.offsets,
            limitBytes: portablePartMaxBytes,
          },
        },
        { read: (request) => ports.read(request) },
        signal,
      );
      if (prepared.state !== "prepared") return prepared;
      if (signal.aborted) return { state: "interrupted" };
      const descriptor = createSnapshotUploadDescriptor(
        ports.newId(),
        prepared.assembly,
        prepared.encrypted,
      );
      const position = context.partCount + 1;
      if (!matchesUploadContext(context, descriptor, position))
        throw new DomainError("invalid_input");
      const reserved = snapshotUploadTransitionSchema.safeParse(
        await call(() =>
          ports.reserve({ ...claim }, structuredClone(descriptor)),
        ),
      );
      if (!reserved.success) throw new DomainError("invalid_input");
      if (reserved.data.state === "upload-pending") {
        if (
          !matchesUploadContext(
            context,
            reserved.data.descriptor,
            reserved.data.position,
          )
        )
          throw new DomainError("invalid_input");
        return { state: "reconcile-required" };
      }
      const result = requireUploadReceipt(reserved.data, descriptor, position);
      if (result.state !== "upload-reserved") return result;
      receipt = { position, descriptor };
      try {
        await call(() =>
          ports.storage.upload(
            structuredClone(descriptor),
            prepared.encrypted.ciphertext,
          ),
        );
      } catch {
        // A lost acknowledgement can still leave the exact immutable bytes stored.
        // Read them once; never repeat this POST or infer absence from its failure.
        if (signal.aborted) return { state: "interrupted" };
      }
    }
    const { descriptor, position } = receipt;
    const inspected = requireBackupInspection(
      await call(() => ports.storage.inspect(structuredClone(descriptor))),
      descriptor,
    );
    if (signal.aborted) return { state: "interrupted" };
    if (inspected.state === "verified") {
      const result = requireUploadReceipt(
        await call(() =>
          ports.verify({ ...claim }, structuredClone(descriptor)),
        ),
        descriptor,
        position,
      );
      if (
        result.state === "upload-reserved" ||
        result.state === "upload-pending"
      )
        throw new DomainError("invalid_input");
      return result;
    }
    const result = requireUploadReceipt(
      await call(() =>
        ports.abandon({ ...claim }, structuredClone(descriptor)),
      ),
      descriptor,
      position,
    );
    if (result.state === "upload-reserved" || result.state === "upload-pending")
      throw new DomainError("invalid_input");
    return result.state === "upload-verified"
      ? { state: "reconcile-required" }
      : result;
  } catch (error) {
    if (signal.aborted) return { state: "interrupted" };
    if (error instanceof DomainError) throw platformError(error.code);
    const known = platformErrorSchema.safeParse(error);
    if (known.success) throw known.data;
    throw platformError("transport_outcome_unknown");
  }
}
