import { z } from "zod";
import { runTokenSchema } from "./disposable-target.js";

export const cloudRunLabel = "essential-budget-native-run";
export const cloudTargetSchema = z.strictObject({
  id: z.string().regex(/^[1-9][0-9]{0,19}$/),
  token: runTokenSchema,
  project: z.string().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/),
  zone: z.string().regex(/^[a-z]+-[a-z]+[0-9]-[a-z]$/),
  deadline: z
    .strictObject({
      startedAt: z.iso.datetime({ offset: true }),
      terminationTime: z.iso.datetime({ offset: true }),
    })
    .optional(),
});
export type CloudTarget = z.infer<typeof cloudTargetSchema>;

const cloudListReceiptSchema = z.strictObject({
  exitCode: z.number().int(),
  stdout: z.string(),
  stderr: z.string(),
});
const namedResourcesSchema = z.array(
  z.looseObject({ name: z.string().min(1) }),
);

/** Empty output proves absence only after a complete, diagnostic-free query. */
export function matchingCloudResources(
  observation: unknown,
  runToken: unknown,
) {
  const token = runTokenSchema.parse(runToken);
  const receipt = cloudListReceiptSchema.parse(observation);
  if (receipt.exitCode !== 0 || receipt.stderr.trim() !== "") {
    throw new Error("Cloud listing is incomplete; observation refused");
  }
  const resources = namedResourcesSchema.parse(JSON.parse(receipt.stdout));
  return resources.filter((resource) => resource.name === `eb-native-${token}`);
}

const instanceSchema = z.object({
  id: z.string(),
  name: z.string(),
  selfLink: z.string(),
  labels: z.record(z.string(), z.string()),
  deletionProtection: z.literal(false),
  serviceAccounts: z.array(z.unknown()).length(0).optional(),
  disks: z.tuple([
    z.object({
      boot: z.literal(true),
      autoDelete: z.literal(true),
      mode: z.literal("READ_WRITE"),
      source: z.string(),
    }),
  ]),
  networkInterfaces: z.tuple([z.object({ network: z.string() })]),
  scheduling: z.object({
    automaticRestart: z.literal(false),
    instanceTerminationAction: z.literal("DELETE"),
    maxRunDuration: z.object({ seconds: z.literal("7200") }).optional(),
    terminationTime: z.iso.datetime({ offset: true }).optional(),
  }),
});

/** Refuse cleanup of anything except this run's isolated, bounded test VM. */
export function assertDisposableCloudTarget(
  observation: unknown,
  expected: CloudTarget,
): void {
  const target = cloudTargetSchema.parse(expected);
  const instance = instanceSchema.parse(observation);
  const schedule = instance.scheduling;
  if (target.deadline) {
    const termination = Date.parse(target.deadline.terminationTime);
    const duration = termination - Date.parse(target.deadline.startedAt);
    if (
      duration <= 0 ||
      duration > 75 * 60 * 1000 ||
      schedule.maxRunDuration !== undefined ||
      schedule.terminationTime === undefined ||
      Date.parse(schedule.terminationTime) !== termination
    ) {
      throw new Error("Disposable cloud deadline mismatch; operation refused");
    }
  } else if (
    schedule.maxRunDuration === undefined ||
    schedule.terminationTime !== undefined
  ) {
    throw new Error("Disposable cloud duration mismatch; operation refused");
  }
  const name = `eb-native-${target.token}`;
  const project = `https://www.googleapis.com/compute/v1/projects/${target.project}`;
  const zone = `${project}/zones/${target.zone}`;
  if (
    instance.id !== target.id ||
    instance.name !== name ||
    instance.selfLink !== `${zone}/instances/${name}` ||
    instance.labels[cloudRunLabel] !== target.token ||
    instance.disks[0].source !== `${zone}/disks/${name}` ||
    instance.networkInterfaces[0].network !==
      `${project}/global/networks/${name}`
  ) {
    throw new Error(
      "Disposable cloud target identity mismatch; operation refused",
    );
  }
}
