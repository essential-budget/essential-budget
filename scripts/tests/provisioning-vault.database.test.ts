import { beforeEach, afterEach, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import {
  parseProvisioningOrigin,
  type ProvisioningOrigin,
} from "../../packages/core/src/hosted-provisioning-origin.js";
import { createProvisioningVaultPolicy } from "../../packages/platform/src/server/provisioning-vault-policy.js";
import {
  provisioningOriginInitializer,
  provisioningOriginRead,
  provisioningOriginClaim,
} from "../../packages/platform/src/provisioning-origin-sql.js";
import {
  record,
  credential,
  intent,
} from "../../packages/platform/tests/provisioning-migration-fixture.js";
import { createProvisioningVaultCoordinator } from "../../packages/platform/src/server/provisioning-vault-coordinator.js";
import { currentProject } from "../../packages/platform/tests/provisioning-migration-fixture.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
const keys = {
    publishableKey: "sb_publishable_" + "p".repeat(32),
    secretKey: "sb_secret_" + "s".repeat(32),
  },
  other = { ...keys, secretKey: "sb_secret_" + "r".repeat(32) };
const bodySchema = z.strictObject({
  query: z.string(),
  parameters: z.array(z.string()),
  read_only: z.boolean(),
  disable_statement_timeout: z.literal(false),
});
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
let database: DisposableDatabase,
  origin: ProvisioningOrigin,
  policy: ReturnType<typeof createProvisioningVaultPolicy>;
beforeEach(async () => {
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  await database.sql("ALTER ROLE service_role BYPASSRLS");
  await database.sql(provisioningOriginInitializer);
  const first = parseProvisioningOrigin(
    JSON.parse(
      await database.sql(
        `SELECT jsonb_agg(row) FROM (${provisioningOriginRead}) row`,
      ),
    ),
  );
  origin = parseProvisioningOrigin(
    JSON.parse(
      await database.sql(`\\set QUIET on
 PREPARE vault_origin_claim(uuid,jsonb,jsonb) AS WITH claimed AS (${provisioningOriginClaim}) SELECT jsonb_agg(row) FROM claimed row;
 EXECUTE vault_origin_claim(${[first.originId, JSON.stringify(record.intent), JSON.stringify(record.project)].map(quote).join(",")});`),
    ),
  );
  const build = readMigrations(process.cwd());
  await database.sql(
    migrationTransaction(build.manifest, "hosted", build.sources),
  );
  policy = createProvisioningVaultPolicy({
    buildId: intent.buildId,
    migrations: build.manifest,
  });
});
afterEach(async () => {
  if (database) await database.dispose();
});
async function write(selected = keys, expected = origin) {
  const body = bodySchema.parse(
    JSON.parse(
      policy.configureRequest(expected, record, selected, credential).body,
    ),
  );
  expect(body.read_only).toBe(false);
  return database.sql(`\\set QUIET on
 PREPARE vault_configure(text,jsonb) AS ${body.query};
 EXECUTE vault_configure(${body.parameters.map(quote).join(",")});`);
}
async function snapshot() {
  return JSON.parse(
    await database.sql(`SELECT jsonb_build_object(
 'configuration',(SELECT to_jsonb(d) FROM eb_private.hosted_dispatch d),
 'vault',(SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM vault.secrets v),
 'values',(SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM vault.synthetic_values v))`),
  ) as unknown;
}
async function refused(
  expected: string,
  selected = keys,
  expectedOrigin = origin,
  prefix = "",
) {
  const body = bodySchema.parse(
    JSON.parse(
      policy.configureRequest(expectedOrigin, record, selected, credential)
        .body,
    ),
  );
  expect(
    await database.sql(`\\set QUIET on
 ${prefix}
 CREATE FUNCTION pg_temp.vault_refusal(q text,b jsonb,expected text) RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $refusal$
 BEGIN
  BEGIN PERFORM eb_setup.apply_migrations(q,b); EXCEPTION WHEN OTHERS THEN
   IF SQLERRM=expected THEN RETURN true; END IF;
   RAISE EXCEPTION 'Unexpected Vault setup refusal';
  END;
  RAISE EXCEPTION 'Expected Vault setup refusal';
 END $refusal$;
 PREPARE vault_refusal(text,jsonb,text) AS SELECT pg_temp.vault_refusal($1,$2,$3);
 EXECUTE vault_refusal(${[...body.parameters, expected].map(quote).join(",")});`),
  ).toBe("t");
}
it("checks safe logging and creates one disabled configuration with verified Vault content", async () => {
  const body = bodySchema.parse(
    JSON.parse(policy.preflightRequest(origin, record, credential).body),
  );
  expect(body.read_only).toBe(true);
  expect(body.parameters).toEqual([]);
  expect(await database.sql(body.query)).toBe("t");
  expect(await write()).toBe("t");
  expect(
    JSON.parse(
      await database.sql(`SELECT jsonb_build_array(
 (SELECT count(*) FROM vault.secrets),(SELECT secret='synthetic-opaque-placeholder' FROM vault.secrets),
 (SELECT decrypted_secret=${quote(keys.secretKey)} FROM vault.decrypted_secrets),
 (SELECT NOT enabled AND cron_job_id IS NULL AND project_reference=${quote(record.project.reference)} FROM eb_private.hosted_dispatch))`),
    ),
  ).toEqual([1, true, true, true]);
});
it("exact replay after an unobserved commit preserves the original Vault row and configuration", async () => {
  await write();
  const before = await snapshot();
  expect(await write()).toBe("t");
  expect(await snapshot()).toEqual(before);
});
it("matching active configuration is observed without being disabled or rotated", async () => {
  await write();
  await database.sql(
    "UPDATE eb_private.hosted_dispatch SET enabled=true,cron_job_id=42",
  );
  const before = await snapshot();
  expect(await write()).toBe("t");
  expect(await snapshot()).toEqual(before);
});
it.each(["secret", "public", "project"] as const)(
  "conflicting %s configuration is preserved and returns explicit uncertainty",
  async (kind) => {
    await write();
    if (kind === "project")
      await database.sql(
        "UPDATE eb_private.hosted_dispatch SET project_reference='bcdefghijklmnopqrstu'",
      );
    const before = await snapshot(),
      selected =
        kind === "secret"
          ? other
          : kind === "public"
            ? { ...keys, publishableKey: "sb_publishable_" + "q".repeat(32) }
            : keys;
    expect(await write(selected)).toBe("f");
    expect(await snapshot()).toEqual(before);
  },
);
it("two simultaneous initializers share one committed Vault secret", async () => {
  expect(await Promise.all([write(), write()])).toEqual(["t", "t"]);
  expect(await database.sql("SELECT count(*) FROM vault.secrets")).toBe("1");
});
it("competing different credentials cannot overwrite the first committed configuration", async () => {
  expect((await Promise.all([write(), write(other)])).sort()).toEqual([
    "f",
    "t",
  ]);
  expect(await database.sql("SELECT count(*) FROM vault.secrets")).toBe("1");
});
it("a previously provisioned instance with missing configuration cannot be adopted as initial setup", async () => {
  await database.sql(
    "UPDATE eb_private.identity_state SET first_owner_id='00000000-0000-4000-8000-000000000008',provisioned_at=CURRENT_TIMESTAMP",
  );
  expect(await write()).toBe("f");
  expect(await database.sql("SELECT count(*) FROM vault.secrets")).toBe("0");
});
it("changed original nonce is refused inside the write transaction", async () => {
  await refused("EB_PROVISIONING_ORIGIN_MISMATCH", keys, {
    ...origin,
    originId: "00000000-0000-4000-8000-000000000004",
  });
  expect(await database.sql("SELECT count(*) FROM vault.secrets")).toBe("0");
});
it.each(["ledger", "installation"] as const)(
  "changed %s is refused before secret storage",
  async (kind) => {
    await database.sql(
      kind === "ledger"
        ? "UPDATE eb_private.schema_migrations SET checksum=repeat('c',64) WHERE ordinal=1"
        : "UPDATE eb_private.installation SET mode='local'",
    );
    await refused("EB_PROVISIONING_LEDGER_MISMATCH");
    expect(await database.sql("SELECT count(*) FROM vault.secrets")).toBe("0");
  },
);
it("unsafe logging is checked again in the transaction after an earlier preflight", async () => {
  await refused(
    "EB_SECRET_LOGGING_UNSAFE",
    keys,
    origin,
    "SET log_parameter_max_length_on_error=1;",
  );
  expect(await database.sql("SELECT count(*) FROM vault.secrets")).toBe("0");
});
it("a failed Vault update rolls back the placeholder and all configuration", async () => {
  await database.sql(`CREATE FUNCTION vault.synthetic_fail() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'synthetic failure'; END$$;
 CREATE TRIGGER synthetic_fail BEFORE UPDATE ON vault.synthetic_values FOR EACH ROW EXECUTE FUNCTION vault.synthetic_fail();`);
  await refused("EB_SECRET_UNAVAILABLE");
  expect(await snapshot()).toEqual({
    configuration: null,
    vault: null,
    values: null,
  });
});
it("ordinary authenticated, anonymous and service callers cannot execute the private setup bridge", async () => {
  for (const role of ["anon", "authenticated", "service_role"])
    expect(
      await database.sql(
        `SELECT has_function_privilege('${role}','eb_setup.apply_migrations(text,jsonb)','EXECUTE') OR has_schema_privilege('${role}','eb_setup','USAGE')`,
      ),
    ).toBe("f");
});

it("missing decrypted content is retained as a conflict instead of inventing or rotating a secret", async () => {
  await write();
  await database.sql("DELETE FROM vault.synthetic_values");
  const before = await snapshot();
  expect(await write()).toBe("f");
  expect(await snapshot()).toEqual(before);
});
it("successful helper acknowledgments cannot bypass actual Vault readback", async () => {
  await database.sql(`CREATE FUNCTION vault.synthetic_wrong_value() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.value:='synthetic-wrong-value'; RETURN NEW; END$$;
 CREATE TRIGGER synthetic_wrong_value BEFORE UPDATE ON vault.synthetic_values FOR EACH ROW EXECUTE FUNCTION vault.synthetic_wrong_value();`);
  await refused("EB_PROVISIONING_VAULT_UNCONFIRMED");
  expect(await snapshot()).toEqual({
    configuration: null,
    vault: null,
    values: null,
  });
});
it("the real coordinator recovers a lost committed SQL reply without another Vault row or public secret", async () => {
  let loseReply = true,
    writes = 0;
  const build = readMigrations(process.cwd()),
    controller = new AbortController();
  const coordinator = createProvisioningVaultCoordinator(
    { buildId: intent.buildId, migrations: build.manifest },
    {},
    {
      async fetch(url, init) {
        let result: unknown, status: number;
        if (url.endsWith("/api-keys?reveal=true")) {
          result = [
            {
              name: "default",
              type: "publishable",
              api_key: keys.publishableKey,
            },
            { name: "default", type: "secret", api_key: keys.secretKey },
          ];
          status = 200;
        } else if (init.method === "GET") {
          result = currentProject;
          status = 200;
        } else {
          const body = bodySchema.parse(JSON.parse(String(init.body)));
          status = 201;
          if (body.read_only) {
            expect(body.parameters).toEqual([]);
            result = JSON.parse(
              await database.sql(
                `SELECT COALESCE(jsonb_agg(row),'[]'::jsonb) FROM (${body.query}) row`,
              ),
            );
          } else {
            writes++;
            result = JSON.parse(
              await database.sql(`\\set QUIET on
     PREPARE vault_json(text,jsonb) AS SELECT jsonb_agg(row) FROM (${body.query}) row;
     EXECUTE vault_json(${body.parameters.map(quote).join(",")});`),
            );
            if (loseReply) throw new Error("synthetic lost acknowledgment");
          }
        }
        const response = Response.json(result, { status });
        Object.defineProperty(response, "url", { value: url });
        return response;
      },
    },
    controller.signal,
  );
  try {
    await expect(
      coordinator.configure(
        origin,
        record,
        credential,
        new AbortController().signal,
      ),
    ).rejects.toThrow("retry_later");
    const before = await snapshot();
    loseReply = false;
    const result = await coordinator.configure(
      origin,
      record,
      credential,
      new AbortController().signal,
    );
    expect(result).toEqual({
      origin,
      publishableKey: keys.publishableKey,
      configured: true,
    });
    expect(JSON.stringify(result)).not.toContain(keys.secretKey);
    expect(await snapshot()).toEqual(before);
    expect(writes).toBe(2);
  } finally {
    controller.abort();
  }
});
