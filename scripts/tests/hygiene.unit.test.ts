import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  applyHygieneExceptions,
  brandingMatches,
  digestText,
  hygienePolicySchema,
  packageIdentityIssues,
  scanHygiene,
  reviewedBinaryArtifact,
  reviewedPackageBinaryMatches,
} from "../policy/hygiene.js";

const policy = hygienePolicySchema.parse({
  rules: [
    {
      id: "retired-fixture",
      pattern: "obsolete_identifier",
      flags: "i",
      paths: ["^apps/"],
      reason: "Synthetic precise identifier restriction",
    },
  ],
  brandingFingerprints: [digestText("retiredfixturebrand")],
  exceptions: [],
  reviewedBinaries: [],
});

it("binds bundled package bytes to the exact lock, workspace pin and artifact path", () => {
  const reviewed = hygienePolicySchema.parse({
    ...policy,
    reviewedPackageBinaries: [
      {
        workspace: "packages/platform",
        package: "@synthetic/decoder",
        version: "1.2.3",
        integrity: "sha512-YQ==",
        export: "./decoder.wasm",
        sha256: "3".repeat(64),
        byteSize: 100,
        notice: {
          path: "apps/web/public/decoder-notices.txt",
          sha256: "5".repeat(64),
        },
        artifactPaths: ["apps/web/dist/assets/decoder-a123.wasm"],
        reason: "Synthetic exact package binary review",
      },
    ],
  });
  const review = reviewed.reviewedPackageBinaries[0]!,
    installed = { name: review.package, version: review.version },
    actual = {
      declaredVersion: review.version,
      sha256: review.sha256,
      byteSize: review.byteSize,
      noticeSha256: review.notice.sha256,
      sourceNoticeSha256: review.notice.sha256,
    };
  const locked = {
    ecosystem: "npm" as const,
    name: review.package,
    version: review.version,
    integrity: review.integrity,
  };
  expect(
    reviewedPackageBinaryMatches(review, installed, [locked], actual),
  ).toBe(true);
  for (const manifest of [
    null,
    { ...installed, name: "other" },
    { ...installed, version: "1.2.4" },
  ])
    expect(
      reviewedPackageBinaryMatches(review, manifest, [locked], actual),
    ).toBe(false);
  for (const changed of [
    { ...actual, declaredVersion: "^1.2.3" },
    { ...actual, sha256: "4".repeat(64) },
    { ...actual, byteSize: 101 },
    { ...actual, noticeSha256: "6".repeat(64) },
    { ...actual, sourceNoticeSha256: "6".repeat(64) },
  ])
    expect(
      reviewedPackageBinaryMatches(review, installed, [locked], changed),
    ).toBe(false);
  for (const entry of [
    { ...locked, ecosystem: "cargo" as const },
    { ...locked, name: "other" },
    { ...locked, version: "1.2.4" },
    { ...locked, integrity: "sha512-Yg==" },
  ])
    expect(
      reviewedPackageBinaryMatches(review, installed, [entry], actual),
    ).toBe(false);
  expect(reviewedPackageBinaryMatches(review, installed, [], actual)).toBe(
    false,
  );
  expect(
    reviewedBinaryArtifact(review.artifactPaths[0]!, review.sha256, reviewed),
  ).toBe(true);
  expect(
    reviewedBinaryArtifact(
      "apps/web/dist/assets/other.wasm",
      review.sha256,
      reviewed,
    ),
  ).toBe(false);
  expect(
    reviewedBinaryArtifact(review.artifactPaths[0]!, "4".repeat(64), reviewed),
  ).toBe(false);
  for (const altered of [
    { workspace: "../platform" },
    { package: "../decoder" },
    { version: "^1.2.3" },
    { integrity: "unpinned" },
    { export: "./../secret.wasm" },
    { byteSize: 0 },
    { artifactPaths: ["apps/web/dist/assets/../secret.wasm"] },
    { artifactPaths: [] },
    { notice: { ...review.notice, path: "apps/web/public/../secret.txt" } },
  ])
    expect(
      hygienePolicySchema.safeParse({
        ...reviewed,
        reviewedPackageBinaries: [{ ...review, ...altered }],
      }).success,
    ).toBe(false);
});

it("limits AppImage upstream artifact exceptions to their reviewed file and exact URLs", () => {
  const path = "config/linux-appimage-tools.json";
  const source = readFileSync(path, "utf8");
  const actual = hygienePolicySchema.parse(
    JSON.parse(readFileSync("hygiene-policy.json", "utf8")),
  );
  const reviewed = {
    ...actual,
    exceptions: actual.exceptions.filter((entry) => entry.path === path),
  };
  expect(reviewed.exceptions).toHaveLength(4);
  const findings = scanHygiene(path, source, reviewed);
  expect(findings).toHaveLength(4);
  expect(applyHygieneExceptions(findings, reviewed)).toEqual({
    findings: [],
    issues: [],
  });
  const relocated = scanHygiene(
    "config/unreviewed-tools.json",
    source,
    reviewed,
  );
  expect(applyHygieneExceptions(relocated, reviewed).findings).toHaveLength(4);
  const changed = scanHygiene(
    path,
    source.replaceAll(
      "continuous/runtime-aarch64",
      "unreviewed/runtime-aarch64",
    ),
    reviewed,
  );
  expect(applyHygieneExceptions(changed, reviewed)).toMatchObject({
    findings: [expect.objectContaining({ rule: "github-account-url" })],
    issues: ["stale-exception"],
  });
});

it("requires an exact artifact destination and reviewed bytes for public binary assets", () => {
  const reviewed = hygienePolicySchema.parse({
    ...policy,
    reviewedBinaries: [
      {
        path: "apps/web/public/logo.png",
        sha256: "1".repeat(64),
        reason: "Synthetic byte-exact asset review fixture",
        artifactPaths: ["apps/web/dist/logo.png", "apps/desktop/dist/logo.png"],
      },
      {
        path: "fixture.png",
        sha256: "2".repeat(64),
        reason: "Source-only binary review does not authorize distribution",
      },
    ],
  });
  expect(
    reviewedBinaryArtifact("apps/web/dist/logo.png", "1".repeat(64), reviewed),
  ).toBe(true);
  expect(
    reviewedBinaryArtifact(
      "apps/desktop/dist/logo.png",
      "1".repeat(64),
      reviewed,
    ),
  ).toBe(true);
  expect(
    reviewedBinaryArtifact("apps/web/dist/logo.png", "2".repeat(64), reviewed),
  ).toBe(false);
  expect(
    reviewedBinaryArtifact("apps/web/dist/other.png", "1".repeat(64), reviewed),
  ).toBe(false);
  expect(reviewedBinaryArtifact("fixture.png", "2".repeat(64), reviewed)).toBe(
    false,
  );
  expect(
    reviewedBinaryArtifact("apps/web/dist/logo.png", "1".repeat(64), policy),
  ).toBe(false);
  expect(
    hygienePolicySchema.safeParse({
      ...reviewed,
      reviewedBinaries: [
        {
          ...reviewed.reviewedBinaries[0],
          artifactPaths: ["apps/web/dist/../secret.png"],
        },
      ],
    }).success,
  ).toBe(false);
});
it("finds exact branding words across punctuation without publishing identities", () => {
  expect(
    brandingMatches("Retired Fixture-Brand", policy.brandingFingerprints),
  ).toBe(true);
  expect(
    brandingMatches("RetiredFixtureBrand", policy.brandingFingerprints),
  ).toBe(true);
  expect(brandingMatches("the other brand", policy.brandingFingerprints)).toBe(
    false,
  );
  expect(brandingMatches("", policy.brandingFingerprints)).toBe(false);
  expect(brandingMatches("words", [])).toBe(false);
});
it("scopes retired identifiers while scanning identity/branding everywhere", () => {
  const findings = scanHygiene(
    "apps/web/example.ts",
    "OBSOLETE_IDENTIFIER\r\nRetired Fixture Brand\nSynthetic Person",
    policy,
    ["a", "synthetic person"],
  );
  expect(findings.map(({ rule, line }) => ({ rule, line }))).toEqual([
    { rule: "retired-fixture", line: 1 },
    { rule: "retired-branding", line: 2 },
    { rule: "developer-identity", line: 3 },
  ]);
  expect(scanHygiene("docs/example.md", "obsolete_identifier", policy)).toEqual(
    [],
  );
  expect(
    scanHygiene("apps/web/example.ts", "supported identifier", policy, ["x"]),
  ).toEqual([]);
});
it("requires exact rule/path/line exceptions and rejects stale or duplicate entries", () => {
  const findings = scanHygiene(
    "apps/web/example.ts",
    "obsolete_identifier",
    policy,
  );
  const exception = {
    rule: "retired-fixture",
    path: "apps/web/example.ts",
    lineSha256: digestText("obsolete_identifier"),
    reason: "Exact synthetic fixture for the rejection control",
  };
  expect(
    applyHygieneExceptions(findings, { ...policy, exceptions: [exception] }),
  ).toEqual({ findings: [], issues: [] });
  expect(
    applyHygieneExceptions(findings, {
      ...policy,
      exceptions: [exception, exception],
    }).issues,
  ).toEqual(["duplicate-exception"]);
  expect(
    applyHygieneExceptions(findings, {
      ...policy,
      exceptions: [{ ...exception, lineSha256: digestText("changed") }],
    }).issues,
  ).toEqual(["stale-exception"]);
  expect(
    applyHygieneExceptions(findings, {
      ...policy,
      exceptions: [{ ...exception, path: "apps/elsewhere.ts" }],
    }).findings,
  ).toEqual(findings);
  expect(
    applyHygieneExceptions(findings, {
      ...policy,
      exceptions: [{ ...exception, rule: "different" }],
    }).findings,
  ).toEqual(findings);
  expect(
    applyHygieneExceptions([...findings, ...findings], {
      ...policy,
      exceptions: [exception],
    }).issues,
  ).toEqual(["ambiguous-exception"]);
});

it("enforces the real privacy/credential/retired-feature rules without blanket word bans", () => {
  const actual = hygienePolicySchema.parse(
    JSON.parse(readFileSync("hygiene-policy.json", "utf8")),
  );
  const samples = [
    ["local-machine-path", ["", "Users", "synthetic", "file"].join("/")],
    ["local-machine-path", ["C:", "Users", "synthetic", "file"].join("\\")],
    ["private-key", ["-----BEGIN", "PRIVATE KEY-----"].join(" ")],
    ["credential-token", "sb_secret_" + "S".repeat(25)],
    [
      "signed-token",
      ["eyJ" + "A".repeat(15), "B".repeat(15), "C".repeat(15)].join("."),
    ],
    [
      "database-password-url",
      ["postgresql://synthetic", "synthetic@localhost"].join(":"),
    ],
    ["cloud-access-key", "AKIA" + "A".repeat(16)],
    ["development-provenance", ["Generated", "by an", "assistant"].join(" ")],
    ["development-provenance", ["generated", "by:"].join("-")],
    [
      "github-account-url",
      "https://github.com/" + "synthetic-person/synthetic",
    ],
    ["retired-feature", ["usage", "credits"].join("_")],
  ];
  for (const [rule, text] of samples)
    expect(
      scanHygiene("apps/web/example.ts", text!, actual).some(
        (finding) => finding.rule === rule,
      ),
    ).toBe(true);
  expect(
    scanHygiene(
      "apps/web/package.json",
      JSON.stringify({ ["pl" + "aid"]: "1.0.0" }),
      actual,
    ).map((finding) => finding.rule),
  ).toContain("retired-dependency");
  expect(
    scanHygiene(
      "apps/web/example.ts",
      "credit account; realtime subscription; budget plans; application model; provider model; scope: public",
      actual,
    ),
  ).toEqual([]);
  expect(
    scanHygiene(
      "docs/retained.md",
      ["usage", "credits"].join("_") + " are removed",
      actual,
    ),
  ).toEqual([]);
  expect(
    scanHygiene("docs/source.md", "https://github.com/supabase/auth", actual),
  ).toEqual([]);
  expect(
    scanHygiene(
      "apps/artifact/index.js",
      '"https://github.com/date-fns/date-fns/blob/master/docs/unicodeTokens.md"',
      actual,
    ),
  ).toEqual([]);
  expect(
    scanHygiene(
      "apps/artifact/index.js",
      "https://" + "github.com/date-fns/unreviewed",
      actual,
    ).map((finding) => finding.rule),
  ).toContain("github-account-url");
});
it("validates clean workspace identities without permitting public publication", () => {
  expect(
    packageIdentityIssues("package.json", {
      name: "essential-budget",
      private: true,
      license: "MIT",
    }),
  ).toEqual([]);
  expect(
    packageIdentityIssues("apps/web/package.json", {
      name: "@essential-budget/web",
      private: true,
      license: "MIT",
    }),
  ).toEqual([]);
  expect(
    packageIdentityIssues("apps/web/package.json", {
      name: "other",
      private: true,
      license: "MIT",
    }),
  ).toEqual(["package-identity"]);
  expect(
    packageIdentityIssues("package.json", {
      name: "essential-budget",
      private: false,
    }),
  ).toEqual(["package-metadata"]);
});
