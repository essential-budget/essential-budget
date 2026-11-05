import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { bootstrapSchema } from "../../packages/core/src/bootstrap.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";

const identifier = z.string().regex(/^[a-z][a-z0-9_]*$/);
const principalName = z.enum([
  "unauthenticated",
  "unapproved",
  "unrelated",
  "view",
  "edit",
  "owner",
  "instance-administrator",
  "service-provisioning",
  "local-app",
]);
const resourceName = z.string().regex(/^(public|eb_private)\.[a-z][a-z0-9_]*$/);
const mode = z.enum(["local", "hosted"]);
const matrix = z
  .strictObject({
    format: z.literal(1),
    stage: z.literal("policies-in-progress"),
    principals: z.array(
      z.strictObject({ name: principalName, databaseRole: identifier, mode }),
    ),
    tables: z.array(
      z.strictObject({
        name: resourceName,
        resourcePolicy: z.string().min(1),
        presentIn: z.array(mode),
        directRead: z.array(principalName),
        directWrite: z.array(principalName),
      }),
    ),
    functions: z.array(
      z.strictObject({
        name: resourceName,
        presentIn: z.array(mode),
        execute: z.array(principalName),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync("supabase/access-matrix.json", "utf8")));
const uuid = (number: number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const userNames = [
  "unapproved",
  "unrelated",
  "view",
  "edit",
  "owner",
  "instance-administrator",
];
const budget = uuid(100);
const deny = (sql: string) => `DO $denied$ BEGIN
  BEGIN ${sql}; EXCEPTION WHEN insufficient_privilege THEN RETURN; END;
  RAISE EXCEPTION 'Expected privilege denial'; END $denied$;`;

describe("complete installed-resource privilege matrix", () => {
  let local: DisposableDatabase;
  let hosted: DisposableDatabase;
  beforeAll(async () => {
    const { manifest, sources } = readMigrations(process.cwd());
    local = await DisposableDatabase.create();
    await local.sql("GRANT CREATE ON DATABASE eb_feasibility TO PUBLIC");
    await local.sql(migrationTransaction(manifest, "local", sources));
    await local.sql(
      "SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity()",
    );
    hosted = await DisposableDatabase.create();
    await hosted.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    await hosted.sql(`CREATE SCHEMA extensions;
      GRANT CREATE ON DATABASE eb_feasibility TO PUBLIC, anon, authenticated, service_role;
      GRANT CREATE ON SCHEMA public, extensions TO PUBLIC, anon, authenticated, service_role;`);
    await hosted.sql(migrationTransaction(manifest, "hosted", sources));
    for (const [index, name] of userNames.entries()) {
      const id = uuid(index + 1);
      await hosted.sql(`INSERT INTO auth.users (id) VALUES ('${id}');
        INSERT INTO auth.sessions (id, user_id) VALUES ('${uuid(index + 11)}', '${id}');
        ${name === "unapproved" ? "" : `INSERT INTO public.instance_members (user_id, role) VALUES ('${id}', '${name === "instance-administrator" ? "administrator" : "member"}');`}`);
    }
    await hosted.sql(`INSERT INTO public.budgets (id, name, currency) VALUES ('${budget}', 'Synthetic matrix budget', 'JPY');
      INSERT INTO public.budget_access (budget_id, user_id, role) VALUES ('${budget}', '${uuid(3)}', 'view'), ('${budget}', '${uuid(4)}', 'edit'), ('${budget}', '${uuid(5)}', 'owner');`);
  });
  afterAll(async () => {
    if (local) await local.dispose();
    if (hosted) await hosted.dispose();
  });

  it("enumerates every principal, table and routine without duplicate or omitted rows", async () => {
    expect(matrix.principals.map((p) => p.name).sort()).toEqual(
      [...principalName.options].sort(),
    );
    expect(new Set(matrix.tables.map((t) => t.name)).size).toBe(
      matrix.tables.length,
    );
    expect(new Set(matrix.functions.map((f) => f.name)).size).toBe(
      matrix.functions.length,
    );
    for (const [runtime, database] of [
      ["local", local],
      ["hosted", hosted],
    ] as const) {
      expect(
        JSON.parse(
          await database.sql(`SELECT jsonb_agg(n.nspname || '.' || c.relname ORDER BY n.nspname, c.relname)
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname IN ('public','eb_private') AND c.relkind IN ('r','p','v','m')`),
        ),
      ).toEqual(
        matrix.tables
          .filter((t) => t.presentIn.includes(runtime))
          .map((t) => t.name)
          .sort(),
      );
      expect(
        JSON.parse(
          await database.sql(`SELECT jsonb_agg(n.nspname || '.' || p.proname ORDER BY n.nspname, p.proname)
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public','eb_private')`),
        ),
      ).toEqual(
        matrix.functions
          .filter((f) => f.presentIn.includes(runtime))
          .map((f) => f.name)
          .sort(),
      );
      expect(
        await database.sql(`SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname IN ('public','eb_private') AND p.prosecdef AND NOT COALESCE(p.proconfig @> ARRAY['search_path=pg_catalog'], false)`),
      ).toBe("0");
    }
  });

  it.each(matrix.principals)(
    "enforces all direct grants and schema restrictions for $name",
    async (principal) => {
      const database = principal.mode === "local" ? local : hosted;
      const rows = z
        .array(
          z.strictObject({
            name: z.string(),
            read: z.boolean(),
            write: z.boolean(),
          }),
        )
        .parse(
          JSON.parse(
            await database.sql(`
      SELECT jsonb_agg(jsonb_build_object('name', n.nspname || '.' || c.relname,
        'read', has_table_privilege('${principal.databaseRole}', c.oid, 'SELECT'),
        'write', has_table_privilege('${principal.databaseRole}', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) ORDER BY n.nspname, c.relname)
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('public','eb_private') AND c.relkind IN ('r','p','v','m')`),
          ),
        );
      expect(rows).toEqual(
        matrix.tables
          .filter((t) => t.presentIn.includes(principal.mode))
          .map((t) => ({
            name: t.name,
            read: t.directRead.includes(principal.name),
            write: t.directWrite.includes(principal.name),
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
      const functions = z
        .array(z.strictObject({ name: z.string(), execute: z.boolean() }))
        .parse(
          JSON.parse(
            await database.sql(`
      SELECT jsonb_agg(jsonb_build_object('name', n.nspname || '.' || p.proname,
        'execute', has_function_privilege('${principal.databaseRole}', p.oid, 'EXECUTE')) ORDER BY n.nspname, p.proname)
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public','eb_private')`),
          ),
        );
      expect(functions).toEqual(
        matrix.functions
          .filter((f) => f.presentIn.includes(principal.mode))
          .map((f) => ({
            name: f.name,
            execute: f.execute.includes(principal.name),
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
      const actor = userNames.indexOf(principal.name);
      const claims =
        actor < 0
          ? "{}"
          : JSON.stringify({
              role: "authenticated",
              sub: uuid(actor + 1),
              session_id: uuid(actor + 11),
            });
      await database.sql(`BEGIN; SET LOCAL ROLE ${principal.databaseRole};
      SELECT set_config('request.jwt.claims', '${claims}', true);
      ${matrix.tables
        .filter((t) => t.presentIn.includes(principal.mode))
        .map(
          (table) =>
            deny(`PERFORM 1 FROM ${table.name} LIMIT 0`) +
            deny(`DELETE FROM ${table.name} WHERE false`),
        )
        .join("\n")}
      ${deny("CREATE TABLE public.synthetic_injection (id integer)")}
      ${deny("CREATE TABLE extensions.synthetic_injection (id integer)")}
      ${deny("CREATE SCHEMA synthetic_injection")}
      ROLLBACK;`);
    },
  );

  it.each(userNames)("scopes the bootstrap response for %s", async (name) => {
    const index = userNames.indexOf(name);
    const claims = JSON.stringify({
      role: "authenticated",
      sub: uuid(index + 1),
      session_id: uuid(index + 11),
    });
    const output = await hosted.sql(`BEGIN; SET LOCAL ROLE authenticated;
      SET LOCAL search_path = pg_temp, public;
      SELECT set_config('request.jwt.claims', '${claims}', true);
      SELECT public.fn_session_bootstrap(); ROLLBACK;`);
    const response = bootstrapSchema.parse(
      JSON.parse(output.split("\n").at(-2) ?? ""),
    );
    if (name === "unapproved") {
      expect(response.state).toBe("membership-required");
      return;
    }
    expect(response.state).toBe("ready");
    if (response.state !== "ready")
      throw new Error("Expected authorized bootstrap state");
    expect(response.instanceRole).toBe(
      name === "instance-administrator" ? "administrator" : "member",
    );
    expect(response.budgets).toEqual(
      ["view", "edit", "owner"].includes(name)
        ? [
            {
              id: budget,
              name: "Synthetic matrix budget",
              currency: "JPY",
              permission: name,
              version: 1,
            },
          ]
        : [],
    );
  });
});
