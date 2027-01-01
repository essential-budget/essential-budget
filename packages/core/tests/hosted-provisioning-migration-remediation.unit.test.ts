import { expect, it } from "vitest";
import {
  provisioningMigrationRemediation as remediate,
  provisioningMigrationRemediationSteps,
} from "../src/hosted-provisioning-migration-remediation.js";

const shared = {
  id: "0001_shared",
  scope: "shared",
  file: "supabase/migrations/0001_shared.sql",
  sha256: "a".repeat(64),
};
const hosted = {
  id: "0002_hosted",
  scope: "hosted",
  file: "supabase/migrations/0002_hosted.sql",
  sha256: "b".repeat(64),
};
const manifest = { format: 1, postgresMajor: 17, migrations: [shared, hosted] };
const first = {
  id: shared.id,
  ordinal: 1,
  scope: "shared",
  checksum: shared.sha256,
};
const second = {
  id: hosted.id,
  ordinal: 2,
  scope: "hosted",
  checksum: hosted.sha256,
};
const later = {
  id: "0003_later",
  ordinal: 3,
  scope: "hosted",
  checksum: "d".repeat(64),
};
const fresh = {
  postgresMajor: 17,
  installationExists: false,
  ledgerExists: false,
  bridgeExists: true,
  applicationData: false,
  rowsHidden: false,
  ledger: null,
};
function installed(
  migrations: unknown[],
  installation: unknown[] = ["hosted"],
) {
  return {
    ...fresh,
    installationExists: true,
    ledgerExists: true,
    ledger: { installation, migrations },
  };
}

it("offers continue only for a complete ledger, even when the group already holds data", () => {
  const input = installed([first, second]);
  const before = structuredClone(input);
  const result = remediate(manifest, input);
  expect(result).toEqual({ reason: "current", step: "continue" });
  expect(Object.isFrozen(result)).toBe(true);
  expect(input).toEqual(before);
  // A current ledger needs no submission, so neither the bridge nor existing rows can block it.
  expect(
    remediate(manifest, {
      ...installed([first, second]),
      bridgeExists: false,
      applicationData: true,
    }),
  ).toEqual({ reason: "current", step: "continue" });
});

it("offers a retry when migrations are pending and nothing observed would refuse them", () => {
  expect(remediate(manifest, fresh)).toEqual({
    reason: "pending",
    step: "retry",
  });
  expect(remediate(manifest, installed([]))).toEqual({
    reason: "pending",
    step: "retry",
  });
  expect(remediate(manifest, installed([first]))).toEqual({
    reason: "pending",
    step: "retry",
  });
});

it("asks for another project when an unset project already holds application data", () => {
  for (const input of [
    { ...fresh, applicationData: true },
    { ...installed([first]), applicationData: true },
  ])
    expect(remediate(manifest, input)).toEqual({
      reason: "existing-data",
      step: "choose-another-project",
    });
});

it("reports a missing bridge before existing data, and only while migrations are pending", () => {
  expect(
    remediate(manifest, {
      ...fresh,
      bridgeExists: false,
      applicationData: true,
    }),
  ).toEqual({ reason: "setup-bridge-missing", step: "unavailable" });
  expect(
    remediate(manifest, { ...installed([first]), bridgeExists: false }),
  ).toEqual({
    reason: "setup-bridge-missing",
    step: "unavailable",
  });
});

it("separates an older database, which a new project fixes, from a newer one, which an update may", () => {
  expect(
    remediate(manifest, { ...installed([second]), postgresMajor: 16 }),
  ).toEqual({
    reason: "database-too-old",
    step: "choose-another-project",
  });
  expect(remediate(manifest, { ...fresh, postgresMajor: 18 })).toEqual({
    reason: "database-too-new",
    step: "update-app",
  });
});

it("reports a half-present installation, a missing or duplicated installation row and a local database", () => {
  for (const input of [
    { ...fresh, installationExists: true },
    { ...fresh, ledgerExists: true },
    installed([first], []),
    installed([first], ["hosted", "hosted"]),
  ])
    expect(remediate(manifest, input)).toEqual({
      reason: "incomplete-installation",
      step: "unavailable",
    });
  expect(remediate(manifest, installed([first], ["local"]))).toEqual({
    reason: "wrong-installation",
    step: "choose-another-project",
  });
});

it("asks for an update when a later release already migrated the project", () => {
  expect(remediate(manifest, installed([first, second, later]))).toEqual({
    reason: "newer-history",
    step: "update-app",
  });
});

it.each([
  [[{ ...first, checksum: "c".repeat(64) }]],
  [[{ ...first, ordinal: 2 }]],
  [[second]],
  [[first, { ...later, ordinal: 2 }]],
  [[first, second, { ...later, ordinal: 4 }]],
])(
  "reports a changed, gapped or foreign history as unavailable %#",
  (migrations) => {
    expect(remediate(manifest, installed(migrations))).toEqual({
      reason: "changed-history",
      step: "unavailable",
    });
  },
);

it("names the earliest cause when several are present", () => {
  const everything = {
    ...installed([{ ...first, checksum: "c".repeat(64) }], ["local"]),
    bridgeExists: false,
    applicationData: true,
  };
  expect(remediate(manifest, { ...everything, postgresMajor: 16 }).reason).toBe(
    "database-too-old",
  );
  expect(remediate(manifest, everything).reason).toBe("wrong-installation");
  expect(
    remediate(manifest, {
      ...everything,
      ledger: { ...everything.ledger, installation: ["hosted"] },
    }).reason,
  ).toBe("changed-history");
});

it("pins one step for every reason, and every step is one a screen knows", () => {
  const seen = new Map<string, string>();
  for (const input of [
    installed([first, second]),
    fresh,
    { ...fresh, postgresMajor: 18 },
    installed([first, second, later]),
    { ...fresh, postgresMajor: 16 },
    installed([first], ["local"]),
    { ...fresh, applicationData: true },
    { ...fresh, ledgerExists: true },
    installed([second]),
    { ...fresh, bridgeExists: false },
    { ...fresh, rowsHidden: true },
  ]) {
    const { reason, step } = remediate(manifest, input);
    seen.set(reason, step);
  }
  expect(Object.fromEntries(seen)).toEqual({
    current: "continue",
    pending: "retry",
    "database-too-new": "update-app",
    "newer-history": "update-app",
    "database-too-old": "choose-another-project",
    "wrong-installation": "choose-another-project",
    "existing-data": "choose-another-project",
    "hidden-data": "choose-another-project",
    "incomplete-installation": "unavailable",
    "changed-history": "unavailable",
    "setup-bridge-missing": "unavailable",
  });
  for (const step of seen.values())
    expect(provisioningMigrationRemediationSteps).toContain(step);
});

it.each([
  null,
  {},
  { ...fresh, ledger: { installation: ["hosted"], migrations: [] } },
  { ...installed([first]), ledger: null },
  {
    ...fresh,
    installationExists: true,
    ledger: { installation: [], migrations: [] },
  },
  { ...fresh, extra: true },
  { ...fresh, postgresMajor: 0 },
  { ...fresh, applicationData: "no" },
  { ...fresh, rowsHidden: undefined },
  installed([{ ...first, id: "x".repeat(1025) }]),
  installed([{ ...first, private: "unaccepted" }]),
  installed([first], ["remote"]),
])(
  "refuses a malformed observation rather than guessing a cause %#",
  (input) => {
    expect(() => remediate(manifest, input)).toThrow("capability_unavailable");
  },
);

it("refuses an invalid build manifest", () => {
  expect(() => remediate({ ...manifest, postgresMajor: 16 }, fresh)).toThrow();
});

it("does not offer a retry when row security may hide rows the submitting role would see", () => {
  expect(remediate(manifest, { ...fresh, rowsHidden: true })).toEqual({
    reason: "hidden-data",
    step: "choose-another-project",
  });
  expect(
    remediate(manifest, { ...fresh, rowsHidden: true, applicationData: true })
      .reason,
  ).toBe("existing-data");
  expect(
    remediate(manifest, { ...installed([first, second]), rowsHidden: true }),
  ).toEqual({ reason: "current", step: "continue" });
});

it("names a ledger with an ID no release uses as a changed history", () => {
  for (const id of ["init", ""])
    expect(remediate(manifest, installed([{ ...first, id }]))).toEqual({
      reason: "changed-history",
      step: "unavailable",
    });
});
