import { createHash } from "node:crypto";
import { z } from "zod";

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
});
export type HygienePolicy = z.infer<typeof hygienePolicySchema>;

export function reviewedBinaryArtifact(
  path: string,
  sha256: string,
  policy: HygienePolicy,
): boolean {
  return policy.reviewedBinaries.some(
    (review) =>
      review.sha256 === sha256 && review.artifactPaths?.includes(path) === true,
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
