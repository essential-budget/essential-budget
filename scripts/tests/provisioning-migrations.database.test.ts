import { createHash } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createProvisioningMigrationReader } from "../../packages/platform/src/provisioning-migration-reader.js";
import { migrationTransaction } from "../policy/migrations.js";

const firstSql = "CREATE TABLE public.first_probe (id integer PRIMARY KEY);";
const secondSql = "CREATE TABLE public.second_probe (id integer PRIMARY KEY);";
const entries = [firstSql, secondSql].map((sql, index) => {
  const id = index === 0 ? "0001_first" : "0002_second";
  return {
    id,
    scope: "shared" as const,
    file: `supabase/migrations/${id}.sql`,
    sha256: createHash("sha256").update(sql).digest("hex"),
  };
});
const manifest = { format: 1, postgresMajor: 17, migrations: entries };
const sources = { [entries[0]!.file]: firstSql, [entries[1]!.file]: secondSql };
const credential = { managementToken: "sbp_fc_synthetic_only" },
  ref = "abcdefghijklmnopqrst";
const bodySchema = z.strictObject({
  query: z.string().min(1),
  read_only: z.literal(true),
  disable_statement_timeout: z.literal(false),
});
let database: DisposableDatabase;
const calls: RequestInit[] = [];
const reader = createProvisioningMigrationReader(
  manifest,
  {},
  {
    async fetch(url, init) {
      expect(url).toBe(
        "https://api.supabase.com/v1/projects/" + ref + "/database/query",
      );
      expect(init.method).toBe("POST");
      expect(init.headers).toMatchObject({
        Authorization: "Bearer " + credential.managementToken,
      });
      calls.push(init);
      const body = bodySchema.parse(JSON.parse(String(init.body)));
      // Actual database reads run in a read-only transaction with a bounded server deadline.
      const rows = await database.sql(`\\set QUIET on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SELECT COALESCE(jsonb_agg(result), '[]'::jsonb) FROM (${body.query}) result;
COMMIT;`);
      const response = Response.json(JSON.parse(rows), { status: 201 });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  },
);
const read = () => reader.read(ref, credential, new AbortController().signal);
beforeAll(async () => {
  database = await DisposableDatabase.create();
});
afterAll(async () => {
  if (database) await database.dispose();
});

it("reports an absent application ledger without creating any schema or table", async () => {
  expect(await read()).toEqual({ status: "uninitialized" });
  expect(calls).toHaveLength(1);
  expect(
    await database.sql("SELECT to_regnamespace('eb_private') IS NULL"),
  ).toBe("t");
});
it("reads a real committed prefix and reconciles the exact full manifest after application", async () => {
  await database.sql(
    migrationTransaction(
      { ...manifest, migrations: [entries[0]!] },
      "hosted",
      sources,
    ),
  );
  expect(await read()).toEqual({
    status: "pending",
    appliedCount: 1,
    pending: [entries[1]],
  });
  await database.sql(migrationTransaction(manifest, "hosted", sources));
  expect(await read()).toEqual({
    status: "current",
    appliedCount: 2,
    pending: [],
  });
  const before = await database.sql(
    "SELECT jsonb_agg(to_jsonb(m) ORDER BY ordinal) FROM eb_private.schema_migrations m",
  );
  await read();
  expect(
    await database.sql(
      "SELECT jsonb_agg(to_jsonb(m) ORDER BY ordinal) FROM eb_private.schema_migrations m",
    ),
  ).toBe(before);
});
it("refuses a different installation mode without changing its rows", async () => {
  await database.sql("UPDATE eb_private.installation SET mode = 'local'");
  try {
    await expect(read()).rejects.toThrow("capability_unavailable");
  } finally {
    await database.sql("UPDATE eb_private.installation SET mode = 'hosted'");
  }
});
it("refuses a changed committed checksum and retains the evidence", async () => {
  await database.sql(
    "UPDATE eb_private.schema_migrations SET checksum = repeat('c',64) WHERE ordinal = 1",
  );
  try {
    await expect(read()).rejects.toThrow("capability_unavailable");
    expect(
      await database.sql(
        "SELECT checksum FROM eb_private.schema_migrations WHERE ordinal = 1",
      ),
    ).toBe("c".repeat(64));
  } finally {
    await database.sql(
      `UPDATE eb_private.schema_migrations SET checksum = '${entries[0]!.sha256}' WHERE ordinal = 1`,
    );
  }
});
it("refuses partial catalog evidence instead of reporting an empty installation", async () => {
  await database.sql(
    "ALTER TABLE eb_private.schema_migrations RENAME TO saved_schema_migrations",
  );
  try {
    await expect(read()).rejects.toThrow("capability_unavailable");
  } finally {
    await database.sql(
      "ALTER TABLE eb_private.saved_schema_migrations RENAME TO schema_migrations",
    );
  }
  expect(await read()).toMatchObject({ status: "current" });
  expect(calls.every((call) => call.signal?.aborted)).toBe(true);
});
