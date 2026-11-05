import { z } from "zod";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { DomainError } from "@essential-budget/core/primitives";

const byteCount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const sampleSchema = z.strictObject({
  totalBytes: byteCount.positive(),
  availableBytes: byteCount,
  sampledAt: byteCount.positive(),
});
type HostedDatabaseCapacity = z.infer<typeof sampleSchema>;
const relevant =
  /^(node_filesystem_(?:avail_bytes|size_bytes|readonly|device_error)|node_time_seconds)(?=[{ \t]|$)/;
const sample =
  /^([a-z_]+)\{(.*)\}[ \t]+([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?:[ \t]+(\d+))?$/;

export function hostedCapacityUrl(reference: string): string {
  return `${hostedFileOrigin(reference)}/customer/v1/privileged/metrics`;
}

function labels(input: string): Map<string, string> {
  const source = input.trim();
  const pairs = new Map<string, string>();
  const pattern =
    /[ \t]*([a-zA-Z_][a-zA-Z_0-9]*)[ \t]*=[ \t]*("(?:\\["\\n]|[^"\\\p{Cc}])*")[ \t]*(?:,|$)/guy;
  let consumed = 0;
  for (const match of source.matchAll(pattern)) {
    const key = match[1]!;
    if (pairs.has(key)) throw new DomainError("invalid_input");
    pairs.set(key, z.string().parse(JSON.parse(match[2]!)));
    consumed = match.index + match[0].length;
  }
  if (consumed !== source.length || pairs.size > 32)
    throw new DomainError("invalid_input");
  return pairs;
}

function requireFresh(stamp: number, now: number): void {
  if (
    !Number.isSafeInteger(stamp) ||
    stamp <= 0 ||
    stamp < now - 120000 ||
    stamp > now + 10000
  )
    throw new DomainError("invalid_input");
}

/** Database volume only. Object-storage billing allowances are not filesystem capacity. */
export function requireHostedDatabaseCapacity(
  reference: string,
  input: unknown,
  now: number,
): HostedDatabaseCapacity {
  hostedCapacityUrl(reference);
  if (
    typeof input !== "string" ||
    input.length > 2 * 1024 * 1024 ||
    !input.endsWith("\n") ||
    !Number.isSafeInteger(now) ||
    now <= 0
  )
    throw new DomainError("invalid_input");
  const readings = new Map<string, { value: number; labels: string }>();
  let instance: string | undefined;
  for (const source of input.split("\n")) {
    const line = source.trim();
    if (!relevant.test(line)) continue;
    const parsed = sample.exec(line);
    if (!parsed) throw new DomainError("invalid_input");
    const name = parsed[1]!,
      dimensions = labels(parsed[2]!);
    if (
      dimensions.get("supabase_project_ref") !== reference ||
      dimensions.get("service_type") !== "db"
    )
      throw new DomainError("invalid_input");
    if (
      name !== "node_time_seconds" &&
      dimensions.get("mountpoint") !== "/data"
    )
      continue;
    const identifier = dimensions.get("supabase_identifier");
    if (
      !identifier ||
      (instance !== undefined && instance !== identifier) ||
      readings.has(name)
    )
      throw new DomainError("invalid_input");
    instance = identifier;
    if (parsed[4] !== undefined) requireFresh(Number(parsed[4]), now);
    readings.set(name, {
      value: Number(parsed[3]),
      labels: JSON.stringify([...dimensions].sort()),
    });
  }
  const available = readings.get("node_filesystem_avail_bytes"),
    size = readings.get("node_filesystem_size_bytes"),
    readonly = readings.get("node_filesystem_readonly"),
    error = readings.get("node_filesystem_device_error"),
    time = readings.get("node_time_seconds");
  if (
    !available ||
    !size ||
    !readonly ||
    !error ||
    !time ||
    available.labels !== size.labels ||
    available.labels !== readonly.labels ||
    available.labels !== error.labels ||
    readonly.value !== 0 ||
    error.value !== 0 ||
    available.value > size.value
  )
    throw new DomainError("invalid_input");
  const result = sampleSchema.safeParse({
    availableBytes: available.value,
    totalBytes: size.value,
    sampledAt: Math.floor(time.value * 1000),
  });
  if (!result.success) throw new DomainError("invalid_input");
  requireFresh(result.data.sampledAt, now);
  return result.data;
}
