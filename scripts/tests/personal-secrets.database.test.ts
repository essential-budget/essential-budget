import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  personalSecretStatusSchema,
  personalSecretAuthorizationSchema,
} from "../../packages/core/src/personal-secrets.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";

const cap =
  "jsonb_build_object('authorizationId',current_setting('synthetic.authorization'))";
const store = (value = "synthetic-personal-value") =>
  `public.fn_personal_secret_store(${cap} || ${json({ value })})`;
const issue = (actor = 1, provider = "openai", operation = "store") =>
  `${claims(actor)} SELECT set_config('synthetic.authorization',public.fn_personal_secret_authorize(${json({ provider, operation })})->>'authorizationId',true); RESET ROLE;`;
const service = "SET LOCAL ROLE service_role;";
const check = (condition: string) => `DO $assert$ BEGIN
  IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Synthetic assertion failed'; END IF;
  END $assert$;`;
const reject = (
  expression: string,
  code = "EB_INVALID_INPUT",
  state = "22023",
) => `DO $assert$ BEGIN
  BEGIN PERFORM ${expression}; EXCEPTION WHEN SQLSTATE '${state}' THEN
    IF SQLERRM='${code}' THEN RETURN; END IF; RAISE; END;
  RAISE EXCEPTION 'Expected credential boundary rejection'; END $assert$;`;
const deny = (expression: string) => `DO $assert$ BEGIN
  BEGIN PERFORM ${expression}; EXCEPTION WHEN insufficient_privilege THEN RETURN; END;
  RAISE EXCEPTION 'Expected privilege denial'; END $assert$;`;
const safeLogging = `SET LOCAL log_statement='none'; SET LOCAL log_min_duration_statement=-1;
  SET LOCAL log_min_duration_sample=-1; SET LOCAL log_transaction_sample_rate=0;
  SET LOCAL log_parameter_max_length_on_error=0;
  SET LOCAL pgaudit.log='none'; SET LOCAL pgaudit.log_parameter='off'; SET LOCAL auto_explain.log_min_duration=-1;`;

describe("hosted personal secret ownership and service-only consumption", () => {
  let database: DisposableDatabase;
  const install = async (target: DisposableDatabase) => {
    await target.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await target.sql(migrationTransaction(manifest, "hosted", sources));
  };
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await install(database);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const run = (sql: string) =>
    database.sql(`BEGIN; ${safeLogging} ${fixture} ${sql} ROLLBACK;`);

  it.each([
    "GRANT USAGE ON SCHEMA vault TO anon",
    "GRANT USAGE ON SCHEMA vault TO authenticated",
    "GRANT SELECT ON vault.secrets TO anon",
    "GRANT SELECT(secret) ON vault.secrets TO authenticated",
    "GRANT EXECUTE ON FUNCTION vault.create_secret(text,text,text,uuid) TO authenticated",
    "GRANT CREATE ON SCHEMA vault TO service_role",
    "CREATE FUNCTION vault.synthetic_unreviewed() RETURNS integer LANGUAGE sql AS 'SELECT 1'; REVOKE ALL ON FUNCTION vault.synthetic_unreviewed() FROM PUBLIC; GRANT EXECUTE ON FUNCTION vault.synthetic_unreviewed() TO service_role",
  ])(
    "refuses unexpected managed Vault grants before installation case %#",
    async (change) => {
      const migration = readFileSync(
        "supabase/migrations/0037_hosted_personal_secrets.sql",
        "utf8",
      );
      await run(`${change}; DO $test$ BEGIN BEGIN EXECUTE $migration$${migration}$migration$;
      EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM='EB_VAULT_GRANTS_UNAVAILABLE' THEN RETURN; END IF; RAISE; END;
      RAISE EXCEPTION 'Unexpected Vault grants accepted'; END $test$;`);
    },
  );
  it.each([
    "DROP VIEW vault.decrypted_secrets",
    "DROP FUNCTION vault.create_secret(text,text,text,uuid)",
    "DROP FUNCTION vault.update_secret(uuid,text,text,text,uuid)",
  ])("refuses absent managed Vault prerequisites case %#", async (change) => {
    const migration = readFileSync(
      "supabase/migrations/0037_hosted_personal_secrets.sql",
      "utf8",
    );
    await run(`${change}; DO $test$ BEGIN BEGIN EXECUTE $migration$${migration}$migration$;
      EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM='EB_VAULT_UNAVAILABLE' THEN RETURN; END IF; RAISE; END;
      RAISE EXCEPTION 'Missing Vault prerequisite accepted'; END $test$;`);
  });
  it("returns strict metadata with a one-minute authorization and no Vault reference", async () => {
    const output = await run(
      `${claims()} SELECT public.fn_personal_secret_status('{"provider":"openai"}');`,
    );
    expect(
      personalSecretStatusSchema.parse(
        JSON.parse(output.split("\n").at(-2) ?? ""),
      ),
    ).toEqual({ provider: "openai", configured: false, updatedAt: null });
    const authorization = await run(
      `${claims()} SELECT public.fn_personal_secret_authorize('{"provider":"gemini","operation":"use"}');`,
    );
    expect(
      personalSecretAuthorizationSchema.parse(
        JSON.parse(authorization.split("\n").at(-2) ?? ""),
      ),
    ).toMatchObject({ provider: "gemini", operation: "use" });
    await run(
      `${issue()} ${check("(SELECT expires_at BETWEEN clock_timestamp()+interval '50 seconds' AND clock_timestamp()+interval '60 seconds' FROM eb_private.personal_secret_authorizations)")}`,
    );
  });
  it.each([1, 2, 4, 5, 6])(
    "keeps person %s separate regardless of budget or instance role",
    async (actor) => {
      await run(`${issue(actor)} ${service} SELECT ${store()}; RESET ROLE;
      ${check(`(SELECT owner_user_id='${id(actor)}' AND provider='openai' FROM eb_private.personal_secret_bindings)`)}
      ${issue(actor, "openai", "use")} ${service}
      ${check(`public.fn_personal_secret_use(${cap})='synthetic-personal-value'`)} RESET ROLE;
      ${issue(actor === 1 ? 2 : 1, "openai", "use")} ${service}
      ${reject(`public.fn_personal_secret_use(${cap})`, "EB_SECRET_REQUIRED", "P0001")}`);
    },
  );
  it("rotates one provider without changing its binding or another provider and consumes successful authorizations once", async () => {
    await run(`${issue()} ${service} SELECT ${store()};
      ${reject(store(), "EB_SECRET_AUTHORIZATION", "42501")} RESET ROLE;
      SELECT set_config('synthetic.vault', (SELECT vault_id::text FROM eb_private.personal_secret_bindings),true);
      ${issue(1, "anthropic")} ${service} SELECT ${store("synthetic-other-provider")}; RESET ROLE;
      ${issue()} ${service} SELECT ${store("synthetic-rotated")}; RESET ROLE;
      ${check("(SELECT vault_id::text=current_setting('synthetic.vault') FROM eb_private.personal_secret_bindings WHERE provider='openai')")}
      ${check("(SELECT count(*)=2 FROM vault.secrets)")}
      ${issue(1, "openai", "use")} ${service} ${check(`public.fn_personal_secret_use(${cap})='synthetic-rotated'`)}
      ${reject(`public.fn_personal_secret_use(${cap})`, "EB_SECRET_AUTHORIZATION", "42501")} RESET ROLE;
      ${issue(1, "anthropic", "use")} ${service} ${check(`public.fn_personal_secret_use(${cap})='synthetic-other-provider'`)}`);
  });
  it("uses a fixed nonsecret creation placeholder and commits no generic mutation receipts or events", async () => {
    await run(`CREATE FUNCTION pg_temp.guard_placeholder() RETURNS trigger LANGUAGE plpgsql AS $test$
      BEGIN IF TG_OP='INSERT' AND NEW.secret<>'pending-secret' THEN RAISE EXCEPTION 'Credential inserted before encryption'; END IF; RETURN NEW; END $test$;
      CREATE TRIGGER synthetic_placeholder BEFORE INSERT ON vault.secrets FOR EACH ROW EXECUTE FUNCTION pg_temp.guard_placeholder();
      ${issue()} ${service} SELECT ${store()}; RESET ROLE;
      ${check("(SELECT count(*)=1 FROM vault.secrets WHERE secret='synthetic-opaque-placeholder')")}
      ${check("(SELECT count(*)=0 FROM public.mutation_receipts)")}
      ${check("(SELECT count(*)=0 FROM public.scope_changes)")}`);
  });
  it("rolls back failed first writes, rotations and outer transactions without consuming the authorization", async () => {
    await run(`CREATE FUNCTION pg_temp.fail_secret_update() RETURNS trigger LANGUAGE plpgsql AS $test$ BEGIN RAISE EXCEPTION 'synthetic internal detail'; END $test$;
      ${issue()}
      CREATE TRIGGER synthetic_failure BEFORE UPDATE ON vault.synthetic_values FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_secret_update();
      ${service} ${reject(store(), "EB_SECRET_UNAVAILABLE", "55000")} RESET ROLE;
      ${check("(SELECT count(*)=0 FROM vault.secrets)")}
      ${check("(SELECT count(*)=0 FROM eb_private.personal_secret_bindings)")}
      ${check("(SELECT count(*)=1 FROM eb_private.personal_secret_authorizations)")}
      DROP TRIGGER synthetic_failure ON vault.synthetic_values;
      ${service} SELECT ${store()}; RESET ROLE;
      ${issue()}
      CREATE TRIGGER synthetic_failure BEFORE UPDATE ON vault.synthetic_values FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_secret_update();
      ${service} ${reject(store("synthetic-replacement"), "EB_SECRET_UNAVAILABLE", "55000")} RESET ROLE;
      ${check("(SELECT value='synthetic-personal-value' FROM vault.synthetic_values)")}
      ${check("(SELECT count(*)=1 FROM eb_private.personal_secret_authorizations)")}`);
    await run(`${issue()} SAVEPOINT synthetic_savepoint; ${service} SELECT ${store()}; RESET ROLE;
      ROLLBACK TO synthetic_savepoint;
      ${check("(SELECT count(*)=0 FROM vault.secrets)")}
      ${check("(SELECT count(*)=1 FROM eb_private.personal_secret_authorizations)")}`);
    expect(await database.sql("SELECT count(*) FROM vault.secrets")).toBe("0");
  });
  it.each(["throw", "missing"])(
    "sanitizes a failed or missing Vault view result: %s",
    async (failure) => {
      await run(`${issue()} ${service} SELECT ${store()}; RESET ROLE;
      CREATE FUNCTION pg_temp.fail_vault_read() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN RAISE EXCEPTION 'synthetic private detail'; END $test$;
      CREATE OR REPLACE VIEW vault.decrypted_secrets AS SELECT s.id,${failure === "throw" ? "pg_temp.fail_vault_read()" : "v.value"} AS decrypted_secret
        FROM vault.secrets s JOIN vault.synthetic_values v USING(id) ${failure === "missing" ? "WHERE false" : ""};
      ${issue(1, "openai", "use")} ${service}
      ${reject(`public.fn_personal_secret_use(${cap})`, "EB_SECRET_UNAVAILABLE", "55000")} RESET ROLE;
      ${check("(SELECT count(*)=1 FROM eb_private.personal_secret_authorizations)")}
      ${check("(SELECT value='synthetic-personal-value' FROM vault.synthetic_values)")}`);
    },
  );
  it("removes only the authorized binding, cascades user removal, and leaves unrelated Vault namespaces intact", async () => {
    await run(`SELECT vault.create_secret('synthetic-unrelated');
      ${issue()} ${service} SELECT ${store()}; RESET ROLE;
      ${issue(2)} ${service} SELECT ${store("synthetic-second-person")}; RESET ROLE;
      ${issue(1, "openai", "remove")} ${service}
      ${check(`public.fn_personal_secret_remove(${cap})='{"provider":"openai","configured":false,"updatedAt":null}'::jsonb`)}
      ${reject(`public.fn_personal_secret_remove(${cap})`, "EB_SECRET_AUTHORIZATION", "42501")} RESET ROLE;
      ${check("(SELECT count(*)=2 FROM vault.secrets)")}
      DELETE FROM public.users WHERE id='${id(2)}';
      ${check("(SELECT count(*)=1 FROM vault.secrets)")}
      ${check("(SELECT value='synthetic-unrelated' FROM vault.synthetic_values)")}
      ${issue(1, "openai", "remove")} ${service}
      ${check(`public.fn_personal_secret_remove(${cap})->>'configured'='false'`)}`);
  });
  it("does not let a service caller substitute identity, provider, operation or Vault reference", async () => {
    await run(`${issue()} ${service}
      ${reject(`public.fn_personal_secret_use(${cap})`, "EB_SECRET_AUTHORIZATION", "42501")}
      ${reject(`public.fn_personal_secret_remove(${cap})`, "EB_SECRET_AUTHORIZATION", "42501")}
      ${["actorId", "provider", "vaultId", "operation"].map((key) => reject(`public.fn_personal_secret_store(${cap} || ${json({ value: "synthetic", [key]: "synthetic" })})`)).join("\n")}
      ${reject(`public.fn_personal_secret_use(${json({ authorizationId: id(999) })})`, "EB_SECRET_AUTHORIZATION", "42501")}
      ${reject(`public.fn_personal_secret_use('{"authorizationId":"invalid"}')`)}
      ${reject(`public.fn_personal_secret_remove('{}')`)}
      RESET ROLE; ${check("(SELECT count(*)=1 FROM eb_private.personal_secret_authorizations)")}`);
  });
  it.each(["", "x".repeat(8193), "a b", "a\n", "\t", "é", "\x7f", null, 1])(
    "rejects malformed opaque credential case %#",
    async (value) => {
      await run(`${issue()} ${service} ${reject(`public.fn_personal_secret_store(${cap} || ${json({ value })})`)} RESET ROLE;
      ${check("(SELECT count(*)=0 FROM vault.secrets)")}
      ${check("(SELECT count(*)=1 FROM eb_private.personal_secret_authorizations)")}`);
    },
  );
  it("accepts the maximum printable ASCII value exactly and rejects malformed authorization requests", async () => {
    await run(`${issue()} ${service} SELECT ${store("x".repeat(8192))}; RESET ROLE;
      ${check("(SELECT length(value)=8192 FROM vault.synthetic_values)")}
      ${claims()}
      ${[null, {}, { provider: 1 }, { provider: "invalid" }, { provider: "openai", actorId: id(2) }].map((request) => reject(`public.fn_personal_secret_status(${json(request)})`)).join("\n")}
      ${[null, {}, { provider: "openai", operation: 1 }, { provider: "openai", operation: "read" }, { provider: "openai", operation: "use", sessionId: id(101) }].map((request) => reject(`public.fn_personal_secret_authorize(${json(request)})`)).join("\n")}`);
  });
  it.each([
    "UPDATE eb_private.personal_secret_authorizations SET expires_at=clock_timestamp()",
    `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(1)}'`,
    `DELETE FROM auth.sessions WHERE id='${id(101)}'`,
    `UPDATE auth.sessions SET not_after=clock_timestamp() WHERE id='${id(101)}'`,
    `UPDATE auth.sessions SET user_id='${id(2)}' WHERE id='${id(101)}'`,
    `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 day' WHERE id='${id(1)}'`,
    `UPDATE auth.users SET deleted_at=clock_timestamp() WHERE id='${id(1)}'`,
    `DELETE FROM public.instance_members WHERE user_id='${id(1)}'`,
  ])(
    "revalidates current identity and session before consumption case %#",
    async (change) => {
      await run(`${issue()} ${change}; ${service} ${reject(store(), "EB_SECRET_AUTHORIZATION", "42501")} RESET ROLE;
      ${check("(SELECT count(*)=0 FROM vault.secrets)")}`);
    },
  );
  it("rejects unapproved or signed-out callers before issuing authority", async () => {
    await run(
      `${claims(3)} ${reject('public.fn_personal_secret_authorize(\'{"provider":"openai","operation":"store"}\')', "EB_MEMBERSHIP_REQUIRED", "42501")}`,
    );
    await run(`DELETE FROM auth.sessions WHERE id='${id(101)}'; ${claims()}
      ${reject('public.fn_personal_secret_status(\'{"provider":"openai"}\')', "EB_UNAUTHENTICATED", "42501")}`);
  });
  it.each(["anon", "authenticated"])(
    "denies all raw Vault access to %s",
    async (role) => {
      await run(`${check(`NOT has_schema_privilege('${role}','vault','USAGE')`)}
      ${check(`NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='vault' AND c.relkind IN ('r','v') AND has_table_privilege('${role}',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))`)}
      ${check(`NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='vault' AND has_function_privilege('${role}',p.oid,'EXECUTE'))`)}
      SET LOCAL ROLE ${role}; ${deny("1 FROM vault.decrypted_secrets")}
      ${deny("vault.create_secret('synthetic')")}`);
    },
  );
  it("keeps managed Vault access explicit for the trusted service principal", async () => {
    await run(`${service}
      ${check("has_schema_privilege(current_user,'vault','USAGE')")}
      ${check("NOT has_schema_privilege(current_user,'vault','CREATE')")}
      ${check("has_function_privilege(current_user,'vault.create_secret(text,text,text,uuid)','EXECUTE')")}
      ${check("has_function_privilege(current_user,'vault.update_secret(uuid,text,text,text,uuid)','EXECUTE')")}
      SELECT 1 FROM vault.decrypted_secrets LIMIT 0;`);
  });
  it("denies browser secret consumption and service authority minting even with forged JWT claims", async () => {
    await run(`${issue()} ${claims()}
      ${deny(store())} ${deny(`public.fn_personal_secret_use(${cap})`)} ${deny(`public.fn_personal_secret_remove(${cap})`)}
      ${deny("public.fn_secret_service_ready()")}
      ${deny("public.fn_personal_secret_prune()")}
      ${service} ${deny('public.fn_personal_secret_authorize(\'{"provider":"openai","operation":"use"}\')')}
      ${deny('public.fn_personal_secret_status(\'{"provider":"openai"}\')')}`);
  });
  it.each([
    "log_parameter_max_length_on_error=-1",
    "log_statement='all'",
    "log_statement='mod'",
    "log_min_duration_statement=0",
    "log_min_duration_sample=0",
    "log_transaction_sample_rate=0.1",
    "pgaudit.log='read'",
    "pgaudit.log_parameter='on'",
    "auto_explain.log_min_duration=0",
  ])(
    "refuses unsafe request logging before touching Vault case %#",
    async (setting) => {
      await run(`${issue()} ${service} ${check("public.fn_secret_service_ready()")}; RESET ROLE;
      SET LOCAL ${setting}; ${service} ${check("NOT public.fn_secret_service_ready()")}
      ${reject(store(), "EB_SECRET_LOGGING_UNSAFE", "55000")} RESET ROLE;
      ${check("(SELECT count(*)=0 FROM vault.secrets)")}
      ${check("(SELECT count(*)=1 FROM eb_private.personal_secret_authorizations)")}`);
    },
  );
  it("prunes only bounded expired authorizations and retains live authorizations", async () => {
    await run(`INSERT INTO eb_private.personal_secret_authorizations(actor_id,session_id,provider,operation,expires_at)
      SELECT '${id(2)}','${id(102)}','gemini','use',clock_timestamp()-interval '1 minute' FROM generate_series(1,1101);
      ${issue(2, "gemini", "use")}
      ${check("(SELECT count(*)=1002 FROM eb_private.personal_secret_authorizations)")}
      ${service} ${check("public.fn_personal_secret_prune()=1000")}
      ${check("public.fn_personal_secret_prune()=1")}
      ${check("public.fn_personal_secret_prune()=0")} RESET ROLE;
      ${check("(SELECT count(*)=1 FROM eb_private.personal_secret_authorizations)")}`);
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`orders session revocation against consumption under ${isolation}`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await install(isolated);
        await isolated.sql(`${fixture} INSERT INTO eb_private.personal_secret_authorizations(id,actor_id,session_id,provider,operation,expires_at)
          VALUES('${id(900)}','${id(2)}','${id(102)}','openai','store',clock_timestamp()+interval '1 minute');`);
        const results = await synchronizedSql(isolated, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.consume() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_personal_secret_store(${json({ authorizationId: id(900), value: "synthetic-race" })}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN insufficient_privilege THEN IF SQLERRM='EB_SECRET_AUTHORIZATION' THEN RETURN 'denied'; END IF; RAISE; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.consume() TO service_role;`,
            run: `${safeLogging} ${service} SELECT pg_temp.consume()`,
          },
          {
            prepare: `CREATE FUNCTION pg_temp.revoke_session() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN DELETE FROM auth.sessions WHERE id='${id(102)}'; RETURN 'revoked'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $test$;`,
            run: "SELECT pg_temp.revoke_session()",
          },
        ]);
        if (isolation === "READ COMMITTED") {
          expect(results[1]).toBe("revoked");
          expect(["committed", "denied"]).toContain(results[0]);
        } else
          expect([
            ["committed", "stale-snapshot"],
            ["stale-snapshot", "revoked"],
          ]).toContainEqual(results);
        expect(await isolated.sql("SELECT count(*) FROM vault.secrets")).toBe(
          results[0] === "committed" ? "1" : "0",
        );
        expect(
          await isolated.sql(
            "SELECT count(*) FROM eb_private.personal_secret_authorizations",
          ),
        ).toBe("0");
      } finally {
        await isolated.dispose();
      }
    });
    it(`serializes duplicate consumption under ${isolation}`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await install(isolated);
        await isolated.sql(`${fixture} INSERT INTO eb_private.personal_secret_authorizations(id,actor_id,session_id,provider,operation,expires_at)
          VALUES('${id(900)}','${id(1)}','${id(101)}','openai','store',clock_timestamp()+interval '1 minute');`);
        const results = await synchronizedSql(
          isolated,
          isolation,
          [1, 2].map((n) => ({
            prepare: `CREATE FUNCTION pg_temp.consume() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_personal_secret_store(${json({ authorizationId: id(900), value: `synthetic-${n}` })}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN insufficient_privilege THEN IF SQLERRM='EB_SECRET_AUTHORIZATION' THEN RETURN 'denied'; END IF; RAISE; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.consume() TO service_role;`,
            run: `${safeLogging} ${service} SELECT pg_temp.consume()`,
          })),
        );
        expect(results.filter((result) => result === "committed")).toHaveLength(
          1,
        );
        expect(results).toContain(
          isolation === "READ COMMITTED" ? "denied" : "stale-snapshot",
        );
        expect(await isolated.sql("SELECT count(*) FROM vault.secrets")).toBe(
          "1",
        );
        expect(
          await isolated.sql(
            "SELECT count(*) FROM eb_private.personal_secret_authorizations",
          ),
        ).toBe("0");
      } finally {
        await isolated.dispose();
      }
    });
  }
});
