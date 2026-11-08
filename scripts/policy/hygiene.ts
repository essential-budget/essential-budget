import { createHash } from "node:crypto";
import { z } from "zod";
import type { LicenseInput } from "./licenses.js";

const ruleSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]+$/),
  pattern: z.string().min(1),
  flags: z.enum(["", "i"]),
  paths: z.array(z.string().min(1)).min(1),
  reason: z.string().min(12),
});
const exceptionSchema = z.strictObject({
  rule: z.string(),
  path: z.string(),
  lineSha256: z.string().regex(/^[a-f0-9]{64}$/),
  reason: z.string().min(20),
});
export const hygienePolicySchema = z.strictObject({
  rules: z.array(ruleSchema).min(1),
  brandingFingerprints: z.array(z.string().regex(/^[a-f0-9]{64}$/)),
  exceptions: z.array(exceptionSchema),
  reviewedBinaries: z.array(
    z.strictObject({
      path: z.string(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      reason: z.string().min(20),
      artifactPaths: z
        .array(z.string().regex(/^apps\/(?:web|desktop)\/dist\/[\w.-]+$/))
        .optional(),
    }),
  ),
  reviewedPackageBinaries: z
    .array(
      z.strictObject({
        workspace: z.string().regex(/^(?:apps|packages)\/[a-z0-9-]+$/),
        package: z.string().regex(/^(?:@[a-z0-9-]+\/)?[a-z0-9-]+$/),
        version: z.string().regex(/^\d+\.\d+\.\d+$/),
        integrity: z.string().regex(/^sha512-[A-Za-z0-9+/]+={0,2}$/),
        export: z.string().regex(/^\.\/[a-zA-Z0-9_-]+\.wasm$/),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
        byteSize: z.number().int().positive().safe(),
        notice: z.strictObject({
          path: z.string().regex(/^apps\/web\/public\/[\w-]+\.txt$/),
          sha256: z.string().regex(/^[a-f0-9]{64}$/),
        }),
        artifactPaths: z
          .array(
            z
              .string()
              .regex(/^apps\/(?:web|desktop)\/dist\/assets\/[\w-]+\.wasm$/),
          )
          .min(1),
        reason: z.string().min(20),
      }),
    )
    .default([]),
});
export type HygienePolicy = z.infer<typeof hygienePolicySchema>;

export function reviewedBinaryArtifact(
  path: string,
  sha256: string,
  policy: HygienePolicy,
): boolean {
  return [...policy.reviewedBinaries, ...policy.reviewedPackageBinaries].some(
    (review) =>
      review.sha256 === sha256 && review.artifactPaths?.includes(path) === true,
  );
}

/** Package review binds the installed bytes to the workspace pin and lock integrity. */
export function reviewedPackageBinaryMatches(
  review: HygienePolicy["reviewedPackageBinaries"][number],
  installed: unknown,
  locked: readonly LicenseInput[],
  actual: {
    declaredVersion: unknown;
    sha256: string;
    byteSize: number;
    noticeSha256: string;
    sourceNoticeSha256: string;
  },
): boolean {
  const manifest = z
    .object({ name: z.string(), version: z.string() })
    .safeParse(installed);
  return (
    manifest.success &&
    manifest.data.name === review.package &&
    manifest.data.version === review.version &&
    actual.declaredVersion === review.version &&
    actual.sha256 === review.sha256 &&
    actual.byteSize === review.byteSize &&
    actual.noticeSha256 === review.notice.sha256 &&
    actual.sourceNoticeSha256 === review.notice.sha256 &&
    locked.some(
      (entry) =>
        entry.ecosystem === "npm" &&
        entry.name === review.package &&
        entry.version === review.version &&
        entry.integrity === review.integrity,
    )
  );
}
export type HygieneFinding = {
  rule: string;
  path: string;
  line: number;
  lineSha256: string;
};

export function digestText(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Fingerprints protect retired names without publishing those names in the denylist. */
export function brandingMatches(
  text: string,
  fingerprints: readonly string[],
): boolean {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const wanted = new Set(fingerprints);
  if (!wanted.size) return false;
  for (let start = 0; start < words.length; start++) {
    let joined = "";
    for (let width = 0; width < 4 && start + width < words.length; width++) {
      joined += words[start + width];
      if (wanted.has(digestText(joined))) return true;
    }
  }
  return false;
}

export function scanHygiene(
  path: string,
  source: string,
  policy: HygienePolicy,
  privateTerms: readonly string[] = [],
): HygieneFinding[] {
  const rules = policy.rules.filter((rule) =>
    rule.paths.some((pattern) => new RegExp(pattern).test(path)),
  );
  const findings: HygieneFinding[] = [];
  const lines = source.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const emit = (rule: string) => {
      findings.push({
        rule,
        path,
        line: index + 1,
        lineSha256: digestText(line),
      });
    };
    for (const rule of rules)
      if (new RegExp(rule.pattern, rule.flags).test(line)) emit(rule.id);
    if (brandingMatches(line, policy.brandingFingerprints))
      emit("retired-branding");
    if (
      privateTerms.some(
        (term) =>
          term.length >= 3 && line.toLowerCase().includes(term.toLowerCase()),
      )
    )
      emit("developer-identity");
  }
  return findings;
}

/** Exceptions bind one rule, path and exact line; stale/duplicate exceptions fail closed. */
export function applyHygieneExceptions(
  findings: readonly HygieneFinding[],
  policy: HygienePolicy,
) {
  const issues: string[] = [];
  const remaining = [...findings];
  const seen = new Set<string>();
  for (const exception of policy.exceptions) {
    const key = `${exception.rule}:${exception.path}:${exception.lineSha256}`;
    if (seen.has(key)) {
      issues.push("duplicate-exception");
      continue;
    }
    seen.add(key);
    const matching = remaining.filter(
      (finding) =>
        finding.rule === exception.rule &&
        finding.path === exception.path &&
        finding.lineSha256 === exception.lineSha256,
    );
    if (matching.length !== 1) {
      issues.push(matching.length ? "ambiguous-exception" : "stale-exception");
      continue;
    }
    for (const finding of matching)
      remaining.splice(remaining.indexOf(finding), 1);
  }
  return { findings: remaining, issues };
}

export function packageIdentityIssues(path: string, value: unknown): string[] {
  const manifest = z
    .object({
      name: z.string(),
      private: z.literal(true),
      license: z.literal("MIT"),
    })
    .safeParse(value);
  if (!manifest.success) return ["package-metadata"];
  const expected =
    path === "package.json"
      ? "essential-budget"
      : `@essential-budget/${path.split("/")[1]}`;
  return manifest.data.name === expected ? [] : ["package-identity"];
}
