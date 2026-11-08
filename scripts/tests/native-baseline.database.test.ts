import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { bootstrapSchema } from "../../packages/core/src/bootstrap.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import {
  migrationTransaction,
  selectMigrations,
} from "../policy/migrations.js";

const execute = promisify(execFile);
const root = process.cwd();
const emitter = resolve(root, "scripts/build-local-baseline.ts");
const { manifest, sources } = readMigrations(root);

describe("compiled desktop local baseline", () => {
  let database: DisposableDatabase;
  let sql: string;
  beforeAll(async () => {
    const result = await execute(
      "cargo",
      [
        "run",
        "--quiet",
        "--manifest-path",
        "apps/desktop/src-tauri/Cargo.toml",
        "--locked",
        "--offline",
        "--no-default-features",
        "--features",
        "resource-tools,local-baseline",
        "--bin",
        "essential-budget-resources",
        "--",
        "local-baseline",
      ],
      { cwd: root, timeout: 300_000, maxBuffer: 2 * 1024 * 1024 },
    );
    sql = z
      .strictObject({ sql: z.string().min(1) })
      .parse(JSON.parse(result.stdout)).sql;
    database = await DisposableDatabase.create();
    await database.sql(sql);
  }, 300_000);
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("embeds the exact shared generator output and applies only its checked local ledger", async () => {
    expect(sql).toBe(migrationTransaction(manifest, "local", sources));
    expect(
      JSON.parse(
        await database.sql(`SELECT jsonb_agg(
          jsonb_build_object('id', id, 'scope', scope, 'sha256', checksum)
          ORDER BY ordinal) FROM eb_private.schema_migrations`),
      ),
    ).toEqual(
      selectMigrations(manifest, "local").map(({ id, scope, sha256 }) => ({
        id,
        scope,
        sha256,
      })),
    );
    expect(await database.sql("SELECT mode FROM eb_private.installation")).toBe(
      "local",
    );
    expect(
      await database.sql(
        "SELECT string_agg(extname, ',' ORDER BY extname) FROM pg_extension",
      ),
    ).toBe("pg_trgm,plpgsql");
    expect(
      await database.sql(
        "SELECT rolcanlogin OR rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = 'eb_local_app'",
      ),
    ).toBe("f");
  });

  it("replays without replacing identity or acknowledging recovery enrollment", async () => {
    await database.sql(
      "SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity()",
    );
    const bootstrap = async () =>
      bootstrapSchema.parse(
        JSON.parse(
          (
            await database.sql(
              "SET ROLE eb_local_app; SELECT public.fn_session_bootstrap()",
            )
          )
            .split("\n")
            .at(-1) ?? "",
        ),
      );
    const before = await bootstrap();
    expect(before).toMatchObject({
      state: "ready",
      localRecoveryRequired: true,
      welcomeComplete: false,
      budgets: [],
    });
    const ledger = await database.sql(
      "SELECT jsonb_agg(to_jsonb(m) ORDER BY ordinal) FROM eb_private.schema_migrations m",
    );
    await database.sql(sql);
    expect(await bootstrap()).toEqual(before);
    expect(
      await database.sql(
        "SELECT jsonb_agg(to_jsonb(m) ORDER BY ordinal) FROM eb_private.schema_migrations m",
      ),
    ).toBe(ledger);
  });
});

describe("native baseline emission boundary", () => {
  it.each(["modified", "missing", "unlisted"] as const)(
    "rejects %s migration inputs before emitting any SQL",
    async (failure) => {
      const fixture = mkdtempSync(join(tmpdir(), "eb-baseline-input-"));
      try {
        cpSync(join(root, "supabase"), join(fixture, "supabase"), {
          recursive: true,
        });
        const first = manifest.migrations[0]!;
        if (failure === "modified")
          writeFileSync(join(fixture, first.file), "SELECT 1;");
        else if (failure === "missing") rmSync(join(fixture, first.file));
        else
          writeFileSync(
            join(fixture, "supabase/migrations/9999_unlisted.sql"),
            "SELECT 1;",
          );
        await expect(
          execute("bun", ["run", "--silent", emitter], {
            cwd: fixture,
            timeout: 30_000,
            maxBuffer: 2 * 1024 * 1024,
          }),
        ).rejects.toMatchObject({ code: 1, stdout: "" });
      } finally {
        rmSync(fixture, { recursive: true, force: true });
      }
    },
  );
});
