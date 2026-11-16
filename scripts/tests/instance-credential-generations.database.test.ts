import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { fixture, id } from "./mutation-fixture.js";

const table = "eb_private.instance_credential_generations";
const first = id(1),
  second = id(2);
const authFixture = () =>
  readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8");
const state = (user = first) => `SELECT jsonb_build_object(
  'generation',(SELECT generation FROM ${table} WHERE user_id='${user}'),
  'password',(SELECT encrypted_password FROM auth.users WHERE id='${user}'),
  'users',(SELECT count(*) FROM auth.users WHERE id='${user}'))`;
const reject = (
  statement: string,
  condition = "check_violation",
) => `DO $test$ BEGIN
  BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN RETURN; END;
  RAISE EXCEPTION 'Expected credential generation rejection'; END $test$;`;

describe("private Auth credential generations", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(authFixture());
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  async function run(sql: string, expression = state()) {
    const result = await database.sql(
      `BEGIN; ${sql}; ${expression}; ROLLBACK;`,
    );
    return JSON.parse(result.split("\n").at(-2) ?? "");
  }

  it("records creation without admitting membership or storing credentials", async () => {
    expect(
      await run(
        `INSERT INTO auth.users(id,encrypted_password) VALUES('${first}','synthetic-first')`,
        `SELECT jsonb_build_object('row',(SELECT to_jsonb(g) FROM ${table} g WHERE user_id='${first}'),
      'members',(SELECT count(*) FROM public.instance_members))`,
      ),
    ).toEqual({ row: { user_id: first, generation: 1 }, members: 0 });
  });

  it.each([
    ["NULL", "'synthetic-first'"],
    ["'synthetic-first'", "NULL"],
    ["'synthetic-first'", "'synthetic-reencrypted'"],
  ])(
    "advances on a byte change from %s to %s",
    async (original, replacement) => {
      expect(
        await run(
          `INSERT INTO auth.users(id,encrypted_password) VALUES('${first}',${original});
      UPDATE auth.users SET encrypted_password=${replacement} WHERE id='${first}'`,
          `SELECT generation FROM ${table} WHERE user_id='${first}'`,
        ),
      ).toBe(2);
    },
  );

  it.each(["NULL", "'synthetic-first'"])(
    "ignores a same-value credential update for %s",
    async (value) => {
      expect(
        await run(
          `INSERT INTO auth.users(id,encrypted_password) VALUES('${first}',${value});
      UPDATE auth.users SET encrypted_password=encrypted_password WHERE id='${first}'`,
          `SELECT generation FROM ${table} WHERE user_id='${first}'`,
        ),
      ).toBe(1);
    },
  );

  it("never reuses a generation when credentials return to an earlier value", async () => {
    expect(
      await run(`INSERT INTO auth.users(id,encrypted_password) VALUES('${first}','synthetic-first');
      UPDATE auth.users SET encrypted_password='synthetic-second' WHERE id='${first}';
      UPDATE auth.users SET encrypted_password='synthetic-first' WHERE id='${first}'`),
    ).toEqual({ generation: 3, password: "synthetic-first", users: 1 });
  });

  it("observes each affected identity and ignores zero-row writes", async () => {
    expect(
      await run(
        `INSERT INTO auth.users(id) VALUES('${first}'),('${second}');
      UPDATE auth.users SET encrypted_password='synthetic-first';
      UPDATE auth.users SET encrypted_password='synthetic-unused' WHERE id='${id(99)}';
      DELETE FROM auth.users WHERE id='${id(99)}'`,
        `SELECT jsonb_agg(generation ORDER BY user_id) FROM ${table}`,
      ),
    ).toEqual([2, 2]);
  });

  it("keeps identity, membership and session changes separate from credential changes", async () => {
    expect(
      await run(
        `${fixture}
      UPDATE public.instance_members SET version=version+1 WHERE user_id='${second}';
      UPDATE auth.users SET email='synthetic@example.test',raw_app_meta_data='{"synthetic":true}',
        raw_user_meta_data='{"synthetic":true}',banned_until=clock_timestamp()+interval '1 hour' WHERE id='${second}';
      DELETE FROM public.instance_members WHERE user_id='${second}';
      DELETE FROM auth.sessions WHERE user_id='${second}'`,
        `SELECT generation FROM ${table} WHERE user_id='${second}'`,
      ),
    ).toBe(1);
  });

  it("retains a deletion tombstone and advances again on recreation of the same UUID", async () => {
    expect(
      await run(`INSERT INTO auth.users(id,encrypted_password) VALUES('${first}','synthetic-first');
      DELETE FROM auth.users WHERE id='${first}'`),
    ).toEqual({ generation: 2, password: null, users: 0 });
    // Existing personal revision history independently refuses UUID reuse.
    // Remove that projection only in this owned fixture to exercise the credential
    // tombstone even if an administrative lifecycle permits recreation later.
    expect(
      await run(`INSERT INTO auth.users(id,encrypted_password) VALUES('${first}','synthetic-first');
      DELETE FROM auth.users WHERE id='${first}';
      ${reject(`INSERT INTO auth.users(id) VALUES('${first}')`, "unique_violation")}
      DELETE FROM public.scope_revisions WHERE kind='personal' AND id='${first}';
      INSERT INTO auth.users(id,encrypted_password) VALUES('${first}','synthetic-first')`),
    ).toEqual({ generation: 3, password: "synthetic-first", users: 1 });
  });

  it.each([
    [
      "UPDATE auth.users SET encrypted_password='synthetic-second'",
      { generation: 1, password: "synthetic-first", users: 1 },
    ],
    [
      "DELETE FROM auth.users",
      { generation: 1, password: "synthetic-first", users: 1 },
    ],
  ])(
    "rolls back both the credential and generation for %s",
    async (change, expected) => {
      expect(
        await run(`INSERT INTO auth.users(id,encrypted_password) VALUES('${first}','synthetic-first');
      SAVEPOINT before_change; ${change}; ROLLBACK TO before_change`),
      ).toEqual(expected);
    },
  );

  it("does not leave a generation for a rolled-back creation", async () => {
    expect(
      await run(`SAVEPOINT before_change; INSERT INTO auth.users(id) VALUES('${first}');
      ROLLBACK TO before_change`),
    ).toEqual({ generation: null, password: null, users: 0 });
  });

  it("preserves owner deletion guards and rolls back observer effects", async () => {
    expect(
      await run(
        `${fixture}DELETE FROM public.instance_members WHERE user_id='${id(5)}';
        ${reject(`DELETE FROM auth.users WHERE id='${first}'`)}`,
      ),
    ).toEqual({ generation: 1, password: null, users: 1 });
  });

  it("accepts the maximum safe generation and rolls back an overflowing password write", async () => {
    expect(
      await run(`INSERT INTO auth.users(id,encrypted_password) VALUES('${first}','synthetic-first');
      UPDATE ${table} SET generation=9007199254740990 WHERE user_id='${first}';
      UPDATE auth.users SET encrypted_password='synthetic-second' WHERE id='${first}';
      ${reject(`UPDATE auth.users SET encrypted_password='synthetic-third' WHERE id='${first}'`)}`),
    ).toEqual({
      generation: 9007199254740991,
      password: "synthetic-second",
      users: 1,
    });
  });

  it("refuses overflowing deletion without losing the identity", async () => {
    expect(
      await run(`INSERT INTO auth.users(id,encrypted_password) VALUES('${first}','synthetic-first');
      UPDATE ${table} SET generation=9007199254740991 WHERE user_id='${first}';
      ${reject(`DELETE FROM auth.users WHERE id='${first}'`)}`),
    ).toEqual({
      generation: 9007199254740991,
      password: "synthetic-first",
      users: 1,
    });
  });

  it.each(["0", "-1", "9007199254740992", "NULL"])(
    "rejects invalid private generation %s",
    async (value) => {
      expect(
        await run(`INSERT INTO auth.users(id) VALUES('${first}');
      ${reject(`UPDATE ${table} SET generation=${value}`, value === "NULL" ? "not_null_violation" : "check_violation")}`),
      ).toEqual({ generation: 1, password: null, users: 1 });
    },
  );

  it.each(["anon", "authenticated", "service_role"])(
    "denies %s direct counter access and observer execution",
    async (role) => {
      expect(
        await run(`INSERT INTO auth.users(id) VALUES('${first}');
      GRANT USAGE ON SCHEMA eb_private TO ${role}; SET LOCAL ROLE ${role};
      ${["SELECT * FROM", "INSERT INTO", "UPDATE", "DELETE FROM", "TRUNCATE"]
        .map((operation) => {
          const statement =
            operation === "INSERT INTO"
              ? `INSERT INTO ${table}(user_id) VALUES('${second}')`
              : operation === "UPDATE"
                ? `UPDATE ${table} SET generation=1`
                : `${operation} ${table}`;
          return reject(statement, "insufficient_privilege");
        })
        .join("\n")}
      ${reject("PERFORM eb_private.fn_record_auth_credential_generation()", "insufficient_privilege")}
      RESET ROLE`),
      ).toEqual({ generation: 1, password: null, users: 1 });
    },
  );

  it("exposes only UUID and safe generation, with a hardened private observer", async () => {
    expect(
      JSON.parse(
        await database.sql(`SELECT jsonb_build_object(
      'columns',(SELECT jsonb_agg(column_name ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema='eb_private' AND table_name='instance_credential_generations'),
      'foreignKeys',(SELECT count(*) FROM pg_constraint WHERE conrelid='${table}'::regclass AND contype='f'),
      'definer',(SELECT prosecdef FROM pg_proc WHERE oid='eb_private.fn_record_auth_credential_generation()'::regprocedure),
      'configuration',(SELECT to_jsonb(proconfig) FROM pg_proc WHERE oid='eb_private.fn_record_auth_credential_generation()'::regprocedure))`),
      ),
    ).toEqual({
      columns: ["user_id", "generation"],
      foreignKeys: 0,
      definer: true,
      configuration: ["search_path=pg_catalog"],
    });
  });

  it("runs lifecycle observers for an Auth table writer without private schema or function grants", async () => {
    expect(
      await run(
        `CREATE ROLE synthetic_auth_writer;
        GRANT USAGE ON SCHEMA auth TO synthetic_auth_writer;
        GRANT SELECT,INSERT,UPDATE,DELETE ON auth.users TO synthetic_auth_writer;
        SET LOCAL ROLE synthetic_auth_writer;
        INSERT INTO auth.users(id,encrypted_password) VALUES('${first}','synthetic-first');
        UPDATE auth.users SET encrypted_password='synthetic-second' WHERE id='${first}';
        DELETE FROM auth.users WHERE id='${first}'; RESET ROLE`,
        `SELECT jsonb_build_object('generation',(SELECT generation FROM ${table} WHERE user_id='${first}'),
        'schema',has_schema_privilege('synthetic_auth_writer','eb_private','USAGE'),
        'function',has_function_privilege('synthetic_auth_writer','eb_private.fn_record_auth_credential_generation()','EXECUTE'))`,
      ),
    ).toEqual({ generation: 3, schema: false, function: false });
  });

  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "serializes concurrent password changes under %s",
    async (isolation) => {
      const user = id(isolation === "READ COMMITTED" ? 900 : 901);
      await database.sql(`INSERT INTO auth.users(id) VALUES('${user}')`);
      const results = await synchronizedSql(
        database,
        isolation,
        ["synthetic-first", "synthetic-second"].map((password) => ({
          prepare: `CREATE FUNCTION pg_temp.change_credential() RETURNS text LANGUAGE plpgsql AS $test$
        BEGIN UPDATE auth.users SET encrypted_password='${password}' WHERE id='${user}'; RETURN 'committed';
        EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $test$;`,
          run: "SELECT pg_temp.change_credential()",
        })),
      );
      expect(results.sort()).toEqual(
        isolation === "READ COMMITTED"
          ? ["committed", "committed"]
          : ["committed", "stale-snapshot"],
      );
      expect(
        await database.sql(
          `SELECT generation FROM ${table} WHERE user_id='${user}'`,
        ),
      ).toBe(isolation === "READ COMMITTED" ? "3" : "2");
    },
  );
});

it("preserves counters when the complete installed manifest replays", async () => {
  const database = await DisposableDatabase.create();
  try {
    await database.sql(authFixture());
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(
      `INSERT INTO auth.users(id) VALUES('${first}'); UPDATE auth.users SET encrypted_password='synthetic-change'`,
    );
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    expect(
      await database.sql(
        `SELECT generation FROM ${table} WHERE user_id='${first}'`,
      ),
    ).toBe("2");
  } finally {
    await database.dispose();
  }
});

it("seeds existing identities transactionally while preserving the verified-backup bootstrap guard", async () => {
  const database = await DisposableDatabase.create();
  try {
    await database.sql(authFixture());
    const { manifest, sources } = readMigrations(process.cwd());
    const prior = {
      ...manifest,
      migrations: manifest.migrations.filter((m) => m.id < "0195"),
    };
    await database.sql(migrationTransaction(prior, "hosted", sources));
    await database.sql(
      `INSERT INTO auth.users(id,encrypted_password) VALUES('${first}','synthetic-existing'),('${second}',NULL)`,
    );
    await expect(
      database.sql(migrationTransaction(manifest, "hosted", sources)),
    ).rejects.toThrow();
    const added = manifest.migrations.find(
      (m) => m.id === "0195_instance_credential_generations",
    );
    if (!added) throw new Error("Missing credential generation migration");
    // Only the checksum-verified body runs on this positively identified disposable
    // fixture. This is not the production verified-backup upgrade workflow.
    const source = sources[added.file];
    if (!source) throw new Error("Missing credential generation source");
    await database.sql(`BEGIN;${source}ROLLBACK;`);
    expect(await database.sql(`SELECT to_regclass('${table}') IS NULL`)).toBe(
      "t",
    );
    await database.sql(`BEGIN;${source}COMMIT;`);
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_agg(generation ORDER BY user_id) FROM ${table}`,
        ),
      ),
    ).toEqual([1, 1]);
    await database.sql(
      `UPDATE auth.users SET encrypted_password='synthetic-replaced' WHERE id='${first}'`,
    );
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_agg(generation ORDER BY user_id) FROM ${table}`,
        ),
      ),
    ).toEqual([2, 1]);
  } finally {
    await database.dispose();
  }
});

it("leaves the local database independent of hosted Auth credential observers", async () => {
  const database = await DisposableDatabase.create();
  try {
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
    expect(
      await database.sql(`SELECT to_regclass('${table}') IS NULL AND to_regnamespace('auth') IS NULL
      AND to_regprocedure('eb_private.fn_record_auth_credential_generation()') IS NULL`),
    ).toBe("t");
  } finally {
    await database.dispose();
  }
});
