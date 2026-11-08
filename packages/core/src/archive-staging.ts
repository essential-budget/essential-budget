import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { sameSession, sessionContextSchema } from "./platform-context.js";
import { portableEntryNameSchema } from "./portable-manifest.js";
import { archiveStorageFailure } from "./archive-storage.js";
import { platformError, platformErrorSchema } from "./errors.js";

export const archiveCleanupBatchSize = 256;
export const archiveJobPageSize = 64;
export const archiveJobSchema = z.strictObject({
  id: uuidSchema,
  owner: sessionContextSchema,
  createdAt: countSchema,
  state: z.enum(["active", "cleanup"]),
});
export type ArchiveJob = z.infer<typeof archiveJobSchema>;
export const archiveNameReservationSchema = z.strictObject({
  jobId: uuidSchema,
  name: portableEntryNameSchema,
});

/** Technical ownership only; never database authorization or financial contents. */
export function captureArchiveJob(input: unknown): Readonly<ArchiveJob> {
  const job = archiveJobSchema.parse(input);
  Object.freeze(job.owner);
  return Object.freeze(job);
}

/** Bind every mutation to the same job incarnation and owning session. */
export function requireArchiveJob(
  actual: unknown,
  expected: Readonly<ArchiveJob>,
  operation: "reserve" | "cleanup" | "finish",
): Readonly<ArchiveJob> {
  if (actual === undefined) throw new DomainError("cancelled");
  const job = captureArchiveJob(actual),
    target = captureArchiveJob(expected);
  if (
    job.id !== target.id ||
    job.createdAt !== target.createdAt ||
    !sameSession(job.owner, target.owner)
  )
    throw new DomainError("cancelled");
  if (
    (operation === "reserve" && job.state !== "active") ||
    (operation === "finish" && job.state !== "cleanup")
  )
    throw new DomainError("cancelled");
  return job;
}

/** Preserve known local failures without surfacing native database diagnostics. */
export function archiveIndexFailure(input: unknown) {
  const known = platformErrorSchema.safeParse(input);
  return platformError(
    input instanceof DomainError
      ? input.code
      : known.success
        ? known.data.code
        : archiveStorageFailure(input),
  );
}
