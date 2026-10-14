import { z } from "zod";

export const runTokenSchema = z.uuid();
export const containerIdSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const databaseName = "eb_feasibility";
export const databaseUser = "eb_test";
export const runLabel = "org.essential-budget.feasibility-run";
export const imageReference =
  "postgres@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826";

export const targetSchema = z.strictObject({
  id: containerIdSchema,
  token: runTokenSchema,
});
export type DisposableTarget = z.infer<typeof targetSchema>;

// Docker's response is untrusted, including its labels, mounts and networking.
const inspectionSchema = z
  .array(
    z.object({
      Id: containerIdSchema,
      Name: z.string(),
      Config: z.object({
        Image: z.literal(imageReference),
        Labels: z.record(z.string(), z.string()),
      }),
      HostConfig: z.object({
        NetworkMode: z.literal("none"),
        Privileged: z.literal(false),
        PortBindings: z.union([z.null(), z.strictObject({})]),
        Tmpfs: z.strictObject({
          "/var/lib/postgresql/data": z.literal("rw,noexec,nosuid,size=256m"),
        }),
      }),
      Mounts: z.array(z.unknown()).length(0),
    }),
  )
  .length(1);

/** Refuse destruction unless this exact run owns an isolated disposable target. */
export function assertDisposableTarget(
  inspection: unknown,
  expected: DisposableTarget,
): void {
  const target = targetSchema.parse(expected);
  const [container] = inspectionSchema.parse(inspection);
  if (
    container?.Id !== target.id ||
    container.Name !== `/eb-feasibility-${target.token}` ||
    container.Config.Labels[runLabel] !== target.token
  ) {
    throw new Error("Disposable target identity mismatch; operation refused");
  }
}
