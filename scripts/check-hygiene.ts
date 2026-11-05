import { readFileSync, readdirSync, statSync, lstatSync } from "node:fs";
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { relative, resolve, join } from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import { z } from "zod";
import { lockedLicenseInputs } from "./policy/licenses.js";
import {
  hygienePolicySchema,
  scanHygiene,
  applyHygieneExceptions,
  packageIdentityIssues,
  reviewedBinaryArtifact,
  reviewedPackageBinaryMatches,
  type HygieneFinding,
} from "./policy/hygiene.js";

const policy = hygienePolicySchema.parse(
  JSON.parse(readFileSync("hygiene-policy.json", "utf8")),
);
const privateTerms: string[] = [];
for (const key of ["user.name", "user.email", "github.user"]) {
  const result = spawnSync("git", ["config", "--get", key], {
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  const value = result.stdout.trim();
  if (
    value &&
    ![
      "Essential Budget Maintainers",
      "maintainers@essential-budget.invalid",
    ].includes(value)
  )
    privateTerms.push(value);
}
const files = [
  ...new Set(
    execFileSync(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
      { encoding: "utf8" },
    )
      .split("\0")
      .filter(Boolean),
  ),
].sort();
const findings: HygieneFinding[] = [];
const identities: string[] = [];
for (const file of files) {
  if (lstatSync(file).isSymbolicLink())
    throw new Error("Source symlinks require explicit review");
  const content = readFileSync(file);
  findings.push(...scanHygiene(file, file, policy, privateTerms));
  if (
    (content.includes(0) || !isUtf8(content)) &&
    !policy.reviewedBinaries.some(
      (review) =>
        review.path === file &&
        review.sha256 === createHash("sha256").update(content).digest("hex"),
    )
  )
    throw new Error("Tracked binary requires an exact artifact review receipt");
  findings.push(
    ...scanHygiene(file, content.toString("utf8"), policy, privateTerms),
  );
  if (
    file === "package.json" ||
    /^(?:apps|packages)\/[^/]+\/package\.json$/.test(file)
  )
    identities.push(
      ...packageIdentityIssues(file, JSON.parse(content.toString("utf8"))),
    );
}
const reviewed = applyHygieneExceptions(findings, policy);
if (policy.reviewedBinaries.some((review) => !files.includes(review.path)))
  throw new Error("Stale binary review receipt");
if (policy.reviewedPackageBinaries.length) {
  const decoded = ts.parseConfigFileTextToJson(
    "bun.lock",
    readFileSync("bun.lock", "utf8"),
  );
  if (decoded.error) throw new Error("Cannot parse pinned binary lock input");
  const locked = lockedLicenseInputs(decoded.config, []);
  for (const review of policy.reviewedPackageBinaries) {
    const workspace = join(review.workspace, "package.json");
    if (!files.includes(workspace) || !files.includes(review.notice.path))
      throw new Error("Binary review requires a tracked workspace");
    const dependency = z
      .object({ dependencies: z.record(z.string(), z.string()) })
      .parse(JSON.parse(readFileSync(workspace, "utf8")));
    const installed: unknown = JSON.parse(
      readFileSync(
        join(review.workspace, "node_modules", review.package, "package.json"),
        "utf8",
      ),
    );
    const require = createRequire(resolve(workspace));
    const content = readFileSync(
      require.resolve(review.package + review.export.slice(1)),
    );
    if (
      !reviewedPackageBinaryMatches(review, installed, locked, {
        declaredVersion: dependency.dependencies[review.package],
        sha256: createHash("sha256").update(content).digest("hex"),
        byteSize: content.length,
        noticeSha256: createHash("sha256")
          .update(
            readFileSync(
              join(review.workspace, "node_modules", review.package, "NOTICE"),
            ),
          )
          .digest("hex"),
        sourceNoticeSha256: createHash("sha256")
          .update(readFileSync(review.notice.path))
          .digest("hex"),
      })
    )
      throw new Error("Installed binary differs from its exact package review");
  }
}
const artifactRoots = process.argv.slice(2);
let artifacts = 0;
const scanArtifact = (directory: string) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isSymbolicLink())
      throw new Error("Artifact symlinks require explicit review");
    if (entry.isDirectory()) scanArtifact(file);
    else {
      const content = readFileSync(file);
      if (content.includes(0) || !isUtf8(content)) {
        if (
          !reviewedBinaryArtifact(
            relative(process.cwd(), file),
            createHash("sha256").update(content).digest("hex"),
            policy,
          )
        )
          throw new Error(
            "Binary artifact requires the native/image privacy review",
          );
        artifacts++;
        continue;
      }
      // Reuse production patterns for generated build text, with no exception inheritance.
      const artifactPath = "apps/artifact/" + relative(process.cwd(), file);
      reviewed.findings.push(
        ...scanHygiene(artifactPath, artifactPath, policy, privateTerms),
        ...scanHygiene(
          artifactPath,
          content.toString("utf8"),
          policy,
          privateTerms,
        ),
      );
      artifacts++;
    }
  }
};
for (const root of artifactRoots) {
  if (
    ![
      "apps/web/dist",
      "apps/desktop/dist",
      "packages/platform/edge/dist",
    ].includes(root) ||
    lstatSync(root).isSymbolicLink() ||
    !statSync(resolve(root)).isDirectory()
  )
    throw new Error(
      "Only existing reviewed text build outputs are accepted by this text-artifact gate",
    );
  scanArtifact(root);
}
if (reviewed.findings.length || reviewed.issues.length || identities.length) {
  // Never print matching content, personal terms or token values.
  console.error("Hygiene rejection:", {
    rules: [...new Set(reviewed.findings.map((finding) => finding.rule))],
    findings: reviewed.findings.length,
    exceptionIssues: reviewed.issues,
    identityIssues: identities,
  });
  process.exitCode = 1;
} else
  console.log(
    `Hygiene passes: ${files.length} source files, ${artifacts} build artifacts, ${policy.exceptions.length} exact exceptions`,
  );
