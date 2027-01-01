import { expect, it } from "vitest";
import {
  compareMigrationLedger as compare,
  selectMigrations,
  reconcileMigrationLedger as reconcile,
} from "../src/database-migrations.js";

const shared = {
  id: "0001_shared",
  scope: "shared" as const,
  file: "supabase/migrations/0001_shared.sql",
  sha256: "a".repeat(64),
};
const hosted = {
  id: "0002_hosted",
  scope: "hosted" as const,
  file: "supabase/migrations/0002_hosted.sql",
  sha256: "b".repeat(64),
};
const manifest = { format: 1, postgresMajor: 17, migrations: [shared, hosted] };
const first = {
  id: shared.id,
  ordinal: 1,
  scope: shared.scope,
  checksum: shared.sha256,
};
const second = {
  id: hosted.id,
  ordinal: 2,
  scope: hosted.scope,
  checksum: hosted.sha256,
};
const ledger = {
  postgresMajor: 17,
  mode: "hosted",
  migrations: [first, second],
};

it("shares local/hosted selection without changing the manifest or selected inputs", () => {
  const input = structuredClone(manifest);
  expect(selectMigrations(input, "local")).toEqual([shared]);
  expect(selectMigrations(input, "hosted")).toEqual([shared, hosted]);
  expect(input).toEqual(manifest);
});
it.each([
  { ...manifest, postgresMajor: 18 },
  { ...manifest, migrations: [hosted] },
  { ...manifest, migrations: [shared, shared] },
  { ...manifest, migrations: [hosted, shared] },
  { ...manifest, migrations: [{ ...shared, file: hosted.file }] },
  { ...manifest, migrations: [{ ...shared, file: "../outside.sql" }] },
  { ...manifest, migrations: [] },
])(
  "rejects unsupported, ambiguous or wrongly located build migrations %#",
  (input) => {
    expect(() => selectMigrations(input, "local")).toThrow();
  },
);
it("reconciles an exact committed prefix, complete history and an empty ledger", () => {
  expect(reconcile(manifest, "hosted", ledger)).toEqual({
    status: "current",
    appliedCount: 2,
    pending: [],
  });
  expect(
    reconcile(manifest, "hosted", { ...ledger, migrations: [first] }),
  ).toEqual({ status: "pending", appliedCount: 1, pending: [hosted] });
  const input = structuredClone(manifest);
  const result = reconcile(input, "hosted", { ...ledger, migrations: [] });
  expect(result).toEqual({
    status: "pending",
    appliedCount: 0,
    pending: [shared, hosted],
  });
  input.migrations[0]!.sha256 = "c".repeat(64);
  expect(result.pending[0]!.sha256).toBe(shared.sha256);
  for (const value of [result, result.pending, ...result.pending])
    expect(Object.isFrozen(value)).toBe(true);
  expect(
    reconcile(manifest, "local", {
      ...ledger,
      mode: "local",
      migrations: [first],
    }),
  ).toEqual({ status: "current", appliedCount: 1, pending: [] });
});
it.each([
  null,
  { ...ledger, postgresMajor: 18 },
  { ...ledger, mode: "local" },
  { ...ledger, migrations: [first, second, { ...second, ordinal: 3 }] },
  { ...ledger, migrations: [{ ...first, ordinal: 2 }] },
  { ...ledger, migrations: [{ ...first, id: "0001_other" }] },
  { ...ledger, migrations: [{ ...first, scope: "hosted" }] },
  { ...ledger, migrations: [{ ...first, checksum: "c".repeat(64) }] },
  { ...ledger, migrations: [second, first] },
  { ...ledger, migrations: [first, first] },
  { ...ledger, migrations: [{ ...first, private: "unaccepted" }] },
  { ...ledger, migrations: [{ ...first, ordinal: 0 }] },
])(
  "refuses malformed, reordered, unknown, changed or incompatible history %#",
  (input) => {
    expect(() => reconcile(manifest, "hosted", input)).toThrow(
      "capability_unavailable",
    );
  },
);

const later = {
  id: "0003_later",
  ordinal: 3,
  scope: "hosted" as const,
  checksum: "d".repeat(64),
};
it("compares an applied ledger with a selection as a prefix, a later release or a change", () => {
  const selected = selectMigrations(manifest, "hosted");
  expect(compare(selected, [])).toBe("prefix");
  expect(compare(selected, [first])).toBe("prefix");
  expect(compare(selected, [first, second])).toBe("prefix");
  expect(compare(selected, [first, second, later])).toBe("newer");
  expect(
    compare(selected, [
      first,
      second,
      later,
      { ...later, id: "0004_latest", ordinal: 4 },
    ]),
  ).toBe("newer");
  expect(
    compare(selectMigrations({ ...manifest, migrations: [shared] }, "hosted"), [
      first,
      second,
    ]),
  ).toBe("newer");
  expect(() =>
    reconcile(manifest, "hosted", {
      ...ledger,
      migrations: [first, second, later],
    }),
  ).toThrow("capability_unavailable");
});
it.each([
  [[{ ...first, ordinal: 2 }]],
  [[{ ...first, id: "0001_other" }]],
  [[{ ...first, scope: "hosted" as const }]],
  [[{ ...first, checksum: "c".repeat(64) }]],
  [[second, first]],
  [[first, second, { ...later, ordinal: 4 }]],
  [[first, second, { ...later, id: "0002_hosted" }]],
  [[first, second, { ...later, id: "0001_earlier" }]],
])(
  "reports a modified, reordered, gapped or out-of-order history as changed %#",
  (applied) => {
    expect(compare(selectMigrations(manifest, "hosted"), applied)).toBe(
      "changed",
    );
  },
);
