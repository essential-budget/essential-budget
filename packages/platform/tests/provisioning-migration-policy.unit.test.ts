import { expect, it } from "vitest";
import {
  provisioningMigrationRead as read,
  provisioningMigrationCatalog as catalog,
  provisioningMigrationResult as result,
} from "../src/provisioning-migration-policy.js";
const ref = "abcdefghijklmnopqrst",
  credential = { managementToken: "sbp_fc_synthetic_only" };
const migration = {
  id: "0001_shared",
  scope: "shared",
  file: "supabase/migrations/0001_shared.sql",
  sha256: "a".repeat(64),
};
const manifest = { format: 1, postgresMajor: 17, migrations: [migration] };
const row = {
  postgres_major: 17,
  installation_exists: true,
  ledger_exists: true,
};
const ledger = {
  postgresMajor: 17,
  installation: [{ singleton: true, mode: "hosted" }],
  migrations: [
    {
      id: migration.id,
      ordinal: 1,
      scope: "shared",
      checksum: migration.sha256,
    },
  ],
};

it.each(["catalog", "ledger"])(
  "constructs only the fixed %s read without caller SQL or unbounded server timeout",
  (operation) => {
    const request = read({ projectReference: ref, operation }, credential);
    expect(request.url).toBe(
      "https://api.supabase.com/v1/projects/" + ref + "/database/query",
    );
    expect(request.method).toBe("POST");
    expect(request.headers).toEqual({
      Authorization: "Bearer sbp_fc_synthetic_only",
      Accept: "application/json",
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    const body: unknown = JSON.parse(request.body);
    expect(body).toMatchObject({
      query: expect.stringContaining(
        operation === "catalog"
          ? "pg_catalog.to_regclass"
          : "FROM eb_private.schema_migrations",
      ),
      read_only: true,
      disable_statement_timeout: false,
    });
    expect(Object.keys(body as object).sort()).toEqual([
      "disable_statement_timeout",
      "query",
      "read_only",
    ]);
    expect(Object.isFrozen(request)).toBe(true);
    expect(Object.isFrozen(request.headers)).toBe(true);
  },
);
it.each([
  { projectReference: "../other", operation: "catalog" },
  { projectReference: ref, operation: "delete" },
  { projectReference: ref, operation: "ledger", query: "DROP TABLE unrelated" },
  null,
])("rejects arbitrary targets, operations and SQL %#", (request) => {
  expect(() => read(request, credential)).toThrow("invalid_input");
});
it("distinguishes both absent tables from an existing ledger", () => {
  expect(catalog([row], 17)).toEqual({ initialized: true });
  const absent = catalog(
    [{ ...row, installation_exists: false, ledger_exists: false }],
    17,
  );
  expect(absent).toEqual({ initialized: false });
  expect(Object.isFrozen(absent)).toBe(true);
  expect(result(manifest, [{ ledger }])).toEqual({
    status: "current",
    appliedCount: 1,
    pending: [],
  });
});
it.each([
  [],
  [row, row],
  null,
  [{ ...row, postgres_major: 18 }],
  [{ ...row, installation_exists: false }],
  [{ ...row, ledger_exists: false }],
  [{ ...row, ledger_exists: "true" }],
])("refuses incompatible, partial or malformed catalogs %#", (input) => {
  expect(() => catalog(input, 17)).toThrow("capability_unavailable");
});
it.each([
  [],
  [{ ledger }, { ledger }],
  null,
  [{ ledger: { ...ledger, installation: [] } }],
  [
    {
      ledger: {
        ...ledger,
        installation: [{ singleton: false, mode: "hosted" }],
      },
    },
  ],
  [
    {
      ledger: { ...ledger, installation: [{ singleton: true, mode: "local" }] },
    },
  ],
  [
    {
      ledger: {
        ...ledger,
        installation: [...ledger.installation, ...ledger.installation],
      },
    },
  ],
  [{ ledger: { ...ledger, migrations: null } }],
])(
  "rejects malformed and wrongly scoped remote ledger responses %#",
  (input) => {
    expect(() => result(manifest, input)).toThrow("capability_unavailable");
  },
);
