import { z } from "zod";

const licenseInputSchema = z.strictObject({
  ecosystem: z.enum(["npm", "cargo"]),
  name: z.string().min(1),
  version: z.string().min(1),
  integrity: z.string().min(1),
});
export type LicenseInput = z.infer<typeof licenseInputSchema>;
const licenseEntrySchema = licenseInputSchema.extend({
  declaredLicense: z.string().trim().min(1).max(250),
  source: z.enum(["package-manifest", "registry-metadata", "cargo-manifest"]),
});
export const licenseInventorySchema = z.strictObject({
  format: z.literal(1),
  entries: z.array(licenseEntrySchema),
});

export function licenseKey(input: LicenseInput): string {
  return `${input.ecosystem}:${input.name}@${input.version}`;
}

export function lockedLicenseInputs(
  bun: unknown,
  cargo: readonly unknown[],
): LicenseInput[] {
  const lock = z
    .object({ packages: z.record(z.string(), z.array(z.unknown()).min(1)) })
    .parse(bun);
  const entries: LicenseInput[] = [];
  for (const tuple of Object.values(lock.packages)) {
    const address = z.string().parse(tuple[0]);
    if (address.includes("@workspace:")) continue;
    const separator = address.lastIndexOf("@");
    if (separator < 1) throw new Error("Invalid locked npm address");
    entries.push(
      licenseInputSchema.parse({
        ecosystem: "npm",
        name: address.slice(0, separator),
        version: address.slice(separator + 1),
        integrity: z
          .string()
          .regex(/^sha512-/)
          .parse(tuple[3]),
      }),
    );
  }
  for (const input of cargo) {
    const lock = z
      .object({
        package: z.array(
          z.object({
            name: z.string(),
            version: z.string(),
            source: z.string().optional(),
            checksum: z.string().optional(),
          }),
        ),
      })
      .parse(input);
    for (const pkg of lock.package) {
      if (
        !pkg.source &&
        [
          "essential-budget-desktop",
          "essential-budget-native-probe",
          "essential-budget-native",
        ].includes(pkg.name)
      )
        continue;
      if (
        pkg.source !==
          "registry+https://github.com/rust-lang/crates.io-index" ||
        !pkg.checksum
      )
        throw new Error("Unreviewed Cargo source");
      entries.push({
        ecosystem: "cargo",
        name: pkg.name,
        version: pkg.version,
        integrity: `sha256-${pkg.checksum}`,
      });
    }
  }
  const unique = new Map<string, LicenseInput>();
  for (const entry of entries) {
    const key = licenseKey(entry);
    const previous = unique.get(key);
    if (previous && previous.integrity !== entry.integrity)
      throw new Error("Conflicting package integrity");
    unique.set(key, entry);
  }
  return [...unique.values()].sort((a, b) =>
    licenseKey(a).localeCompare(licenseKey(b), "en"),
  );
}

export function licenseInventoryIssues(
  expected: readonly LicenseInput[],
  inventory: z.infer<typeof licenseInventorySchema>,
): string[] {
  const issues: string[] = [];
  const seen = new Set<string>();
  const wanted = new Map(expected.map((entry) => [licenseKey(entry), entry]));
  for (const entry of inventory.entries) {
    const key = licenseKey(entry);
    if (seen.has(key)) issues.push(`duplicate:${key}`);
    seen.add(key);
    const original = wanted.get(key);
    if (!original) issues.push(`stale:${key}`);
    else if (original.integrity !== entry.integrity)
      issues.push(`integrity:${key}`);
    if (/UNLICENSED|SEE LICENSE|UNKNOWN/i.test(entry.declaredLicense))
      issues.push(`review:${key}`);
  }
  for (const key of wanted.keys())
    if (!seen.has(key)) issues.push(`missing:${key}`);
  return issues;
}

export function npmLicenseMetadata(
  input: unknown,
  expected: LicenseInput,
): string {
  const metadata = z
    .object({
      name: z.string(),
      version: z.string(),
      license: z.union([z.string(), z.object({ type: z.string() })]).optional(),
      licenses: z
        .array(z.object({ type: z.string() }))
        .min(1)
        .optional(),
    })
    .parse(input);
  if (metadata.name !== expected.name || metadata.version !== expected.version)
    throw new Error("License metadata identity mismatch");
  const value =
    typeof metadata.license === "string"
      ? metadata.license
      : (metadata.license?.type ??
        metadata.licenses?.map((entry) => entry.type).join(" OR "));
  return z.string().trim().min(1).max(250).parse(value);
}
