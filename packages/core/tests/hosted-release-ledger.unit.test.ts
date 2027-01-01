import { expect, it } from "vitest";
import {
  classifyHostedRelease as classify,
  hostedReleaseLedgerMigration,
  hostedReleaseRecordEntry as recordEntry,
  hostedReleaseUnknownReasons,
} from "../src/hosted-release-ledger.js";

const digest = (character: string) => character.repeat(64);
const migrations = ["0001_shared", "0002_hosted", "0003_hosted"].map(
  (id, index) => ({
    id,
    scope: index === 0 ? ("shared" as const) : ("hosted" as const),
    file: `supabase/migrations/${id}.sql`,
    sha256: digest(String(index + 1)),
  }),
);
const manifest = { format: 1, postgresMajor: 17, migrations };
const build = {
  buildId: digest("a"),
  migrations: manifest,
  fingerprint: digest("f"),
};
const later = {
  id: "0004_hosted",
  ordinal: 4,
  scope: "hosted" as const,
  checksum: digest("4"),
};
const ledger = (count: number) =>
  migrations.slice(0, count).map((entry, index) => ({
    id: entry.id,
    ordinal: index + 1,
    scope: entry.scope,
    checksum: entry.sha256,
  }));
const release = (
  ordinal: number,
  buildId: string,
  migrationCount: number,
  functionFingerprint = digest("e"),
) => ({ ordinal, buildId, migrationCount, functionFingerprint });
const observation = (overrides: Record<string, unknown> = {}) => ({
  postgresMajor: 17,
  installation: ["hosted"],
  migrations: ledger(3),
  originBuildId: digest("a"),
  releases: [release(1, digest("a"), 3, digest("f"))],
  ...overrides,
});
const recorded = (buildId: string, count: number, fingerprint: string) => ({
  basis: "recorded",
  buildId,
  migrationCount: count,
  functionFingerprint: fingerprint,
});
const inferred = (buildId: string, count: number) => ({
  basis: "inferred",
  buildId,
  migrationCount: count,
  functionFingerprint: null,
});

it("records this build's ID, hosted migration count and runtime fingerprint as the first row", () => {
  const entry = recordEntry(build);
  expect(entry).toEqual({
    ordinal: 1,
    buildId: digest("a"),
    migrationCount: 3,
    functionFingerprint: digest("f"),
  });
  expect(Object.isFrozen(entry)).toBe(true);
  // A malformed build, or a manifest that is not a valid hosted selection, is refused.
  for (const input of [
    null,
    { ...build, buildId: "A".repeat(64) },
    { ...build, fingerprint: "short" },
    { ...build, extra: true },
    { ...build, migrations: { ...manifest, migrations: [migrations[1]] } },
  ])
    expect(() => recordEntry(input)).toThrow();
});

it("is current when the last recorded release is this build with its migrations and functions", () => {
  const value = classify(build, observation());
  expect(value).toEqual({
    status: "current",
    reason: null,
    active: recorded(digest("a"), 3, digest("f")),
  });
  for (const part of [value, value.active])
    expect(Object.isFrozen(part)).toBe(true);
  // Only the last row is the active release.
  expect(
    classify(
      build,
      observation({
        originBuildId: digest("b"),
        releases: [
          release(1, digest("b"), 2),
          release(2, digest("a"), 3, digest("f")),
        ],
      }),
    ).status,
  ).toBe("current");
});

it("infers the creation build only for a group without the ledger table", () => {
  expect(classify(build, observation({ releases: null }))).toEqual({
    status: "current",
    reason: null,
    active: inferred(digest("a"), 3),
  });
  // An empty table was created by a ledger-era build whose setup never reached its last step.
  for (const overrides of [
    {},
    { originBuildId: digest("b") },
    { originBuildId: digest("b"), migrations: ledger(2) },
  ])
    expect(
      classify(build, observation({ ...overrides, releases: [] })),
    ).toEqual({ status: "unknown", reason: "incomplete-setup", active: null });
});

it("is older when a group runs an earlier build whose migrations are a strict prefix", () => {
  expect(
    classify(
      build,
      observation({
        migrations: ledger(2),
        originBuildId: digest("b"),
        releases: [release(1, digest("b"), 2)],
      }),
    ),
  ).toEqual({
    status: "older",
    reason: null,
    active: recorded(digest("b"), 2, digest("e")),
  });
  expect(
    classify(
      build,
      observation({
        migrations: ledger(2),
        originBuildId: digest("b"),
        releases: null,
      }),
    ),
  ).toEqual({
    status: "older",
    reason: null,
    active: inferred(digest("b"), 2),
  });
});

it("is newer when a group's history extends this build's selection", () => {
  expect(
    classify(
      build,
      observation({
        migrations: [...ledger(3), later],
        originBuildId: digest("c"),
        releases: [release(1, digest("c"), 4)],
      }),
    ),
  ).toEqual({
    status: "newer",
    reason: null,
    active: recorded(digest("c"), 4, digest("e")),
  });
  expect(
    classify(
      build,
      observation({
        migrations: [...ledger(3), later],
        originBuildId: digest("c"),
        releases: null,
      }),
    ),
  ).toEqual({
    status: "newer",
    reason: null,
    active: inferred(digest("c"), 4),
  });
});

it.each([
  ["database-major", { postgresMajor: 18 }],
  ["wrong-installation", { installation: [] }],
  ["wrong-installation", { installation: ["local"] }],
  ["wrong-installation", { installation: ["hosted", "hosted"] }],
  ["incomplete-setup", { migrations: [], releases: null }],
  [
    "changed-history",
    { migrations: [{ ...ledger(1)[0]!, checksum: digest("9") }] },
  ],
  [
    "changed-history",
    { migrations: [{ ...ledger(1)[0]!, id: "foreign migration" }] },
  ],
  ["changed-releases", { releases: [release(2, digest("a"), 3)] }],
  [
    "changed-releases",
    { releases: [release(1, digest("b"), 2), release(3, digest("a"), 3)] },
  ],
  // Recorded counts never decrease, and the first row is the origin's creation build.
  [
    "changed-releases",
    {
      originBuildId: digest("b"),
      releases: [release(1, digest("b"), 3), release(2, digest("a"), 2)],
    },
  ],
  ["changed-releases", { originBuildId: digest("b") }],
  ["changed-releases", { originBuildId: null }],
  ["changed-releases", { originBuildId: "not a build" }],
  ["no-release", { releases: null, originBuildId: null }],
  ["no-release", { releases: null, originBuildId: "not a build" }],
] as const)("is unknown (%s) %#", (reason, overrides) => {
  expect(classify(build, observation(overrides))).toEqual({
    status: "unknown",
    reason,
    active: null,
  });
});

it.each([
  [
    "a recorded count that differs from the applied history",
    { originBuildId: digest("b"), releases: [release(1, digest("b"), 2)] },
    recorded(digest("b"), 2, digest("e")),
  ],
  [
    "this build recorded with other functions",
    { releases: [release(1, digest("a"), 3, digest("e"))] },
    recorded(digest("a"), 3, digest("e")),
  ],
  [
    "this build recorded with fewer migrations",
    { migrations: ledger(2), releases: [release(1, digest("a"), 2)] },
    recorded(digest("a"), 2, digest("e")),
  ],
  [
    "this build recorded over a newer history",
    {
      migrations: [...ledger(3), later],
      releases: [release(1, digest("a"), 4)],
    },
    recorded(digest("a"), 4, digest("e")),
  ],
  [
    "this build inferred over fewer migrations",
    { migrations: ledger(2), releases: null },
    inferred(digest("a"), 2),
  ],
])("is unknown (inconsistent) for %s", (_name, overrides, active) => {
  expect(classify(build, observation(overrides))).toEqual({
    status: "unknown",
    reason: "inconsistent",
    active,
  });
});

it("refuses a missing ledger table once the history has created it", () => {
  const withLedger = {
    ...build,
    migrations: {
      ...manifest,
      migrations: [
        migrations[0]!,
        {
          id: hostedReleaseLedgerMigration,
          scope: "hosted" as const,
          file: `supabase/migrations/${hostedReleaseLedgerMigration}.sql`,
          sha256: digest("5"),
        },
      ],
    },
  };
  const history = [
    ledger(1)[0]!,
    {
      id: hostedReleaseLedgerMigration,
      ordinal: 2,
      scope: "hosted" as const,
      checksum: digest("5"),
    },
  ];
  expect(
    classify(withLedger, observation({ migrations: history, releases: null })),
  ).toEqual({ status: "unknown", reason: "changed-releases", active: null });
  expect(
    classify(
      withLedger,
      observation({
        migrations: history,
        releases: [release(1, digest("a"), 2, digest("f"))],
      }),
    ).status,
  ).toBe("current");
});

it("cannot order another build with exactly this build's migrations", () => {
  expect(
    classify(
      build,
      observation({
        originBuildId: digest("b"),
        releases: [release(1, digest("b"), 3)],
      }),
    ),
  ).toEqual({
    status: "unknown",
    reason: "indistinct-build",
    active: recorded(digest("b"), 3, digest("e")),
  });
});

it("refuses a malformed observation as unavailable and a malformed build as invalid", () => {
  for (const input of [
    null,
    { ...observation(), extra: true },
    observation({ releases: [{ ...release(1, digest("a"), 3), extra: 1 }] }),
    observation({ releases: [release(1, "A".repeat(64), 3)] }),
    observation({ releases: [release(0, digest("a"), 3)] }),
    observation({ originBuildId: 7 }),
    observation({ installation: ["other"] }),
  ])
    expect(() => classify(build, input)).toThrow(/^capability_unavailable$/);
  expect(() => classify({ ...build, buildId: "x" }, observation())).toThrow();
});

it("names every unknown reason it can return", () => {
  expect(hostedReleaseUnknownReasons).toEqual([
    "database-major",
    "wrong-installation",
    "incomplete-setup",
    "changed-history",
    "changed-releases",
    "no-release",
    "inconsistent",
    "indistinct-build",
  ]);
});
