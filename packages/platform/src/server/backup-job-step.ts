import { DomainError } from "@essential-budget/core/primitives";
import {
  jobYieldRequestSchema,
  type JobYieldRequest,
} from "@essential-budget/core/job-execution";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import {
  requireBackupJob,
  requireBackupJobTransition,
  type BackupJobRequest,
} from "@essential-budget/core/backup-job";
import {
  runSnapshotUploadStep,
  type SnapshotUploadPorts,
} from "./backup-upload-step.js";
import {
  runCatalogUploadStep,
  type CatalogUploadPorts,
} from "./backup-catalog-step.js";
import {
  runBackupImageStep,
  type BackupImagePorts,
} from "./backup-image-step.js";
import { interruptible } from "../async-request.js";
type Ports = SnapshotUploadPorts & {
  catalog: CatalogUploadPorts;
  images: BackupImagePorts;
  job(request: BackupJobRequest): Promise<unknown>;
};
export async function runBackupJobStep(
  input: unknown,
  ports: Ports,
  signal: AbortSignal,
) {
  const checked = jobYieldRequestSchema.safeParse(input);
  if (!checked.success) throw platformError("invalid_input");
  const claim: JobYieldRequest = checked.data;
  const step = async (request: BackupJobRequest) => {
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    const reply = await interruptible(ports.job(request), signal);
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    return requireBackupJob(request, reply);
  };
  try {
    const before = await step({ ...claim, operation: "next" });
    if (before.state === "backup-capacity")
      return { state: "interrupted" as const };
    if (before.state !== "backup-work") return before;
    try {
      const result =
        before.phase === "data"
          ? await runSnapshotUploadStep(claim, ports, signal)
          : before.phase === "catalog"
            ? await runCatalogUploadStep(claim, ports.catalog, signal)
            : await runBackupImageStep(claim, ports.images, signal);
      if (
        result.state === "interrupted" ||
        result.state === "reconcile-required"
      )
        return { state: "interrupted" as const };
      // Even a step reporting completion cannot declare the whole generation published.
    } catch (error) {
      if (signal.aborted) return { state: "interrupted" as const };
      const known = platformErrorSchema.safeParse(error);
      // Only established missing/corrupt live-image results are permanent here.
      // Malformed service receipts and ambiguous transport remain replayable uncertainty.
      if (
        before.phase !== "image" ||
        !known.success ||
        (known.data.code !== "invalid_image" &&
          known.data.code !== "file_unavailable")
      )
        return { state: "interrupted" as const };
      return requireBackupJobTransition(
        before,
        await step({ ...claim, operation: "fail", errorCode: known.data.code }),
      );
    }
    const after = requireBackupJobTransition(
      before,
      await step({ ...claim, operation: "next" }),
    );
    return after.state === "backup-work"
      ? {
          state: "backup-progress" as const,
          jobId: after.jobId,
          generationId: after.generationId,
          progressDone: after.progressDone,
        }
      : after;
  } catch {
    return { state: "interrupted" as const };
  }
}
