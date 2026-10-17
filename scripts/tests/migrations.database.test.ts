import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction, type Migration } from "../policy/migrations.js";

describe("shared migration transaction on real PostgreSQL 17", () => {
  let database: DisposableDatabase;
  const { manifest, sources } = readMigrations(process.cwd());
  const sql = migrationTransaction(manifest, "local", sources);
  beforeAll(async () => {
    database = await DisposableDatabase.create();
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("initializes and repeats without changing ledger timestamps, with only the shared extension", async () => {
    await database.sql(sql);
    const before = await database.sql(
      "SELECT jsonb_agg(to_jsonb(m) ORDER BY ordinal) FROM eb_private.schema_migrations m",
    );
    await Promise.all([database.sql(sql), database.sql(sql)]);
    expect(
      await database.sql(
        "SELECT jsonb_agg(to_jsonb(m) ORDER BY ordinal) FROM eb_private.schema_migrations m",
      ),
    ).toBe(before);
    expect(
      await database.sql(
        "SELECT string_agg(extname, ',' ORDER BY extname) FROM pg_extension",
      ),
    ).toBe("pg_trgm,plpgsql");
    expect(await database.sql("SELECT count(*) FROM public.currencies")).toBe(
      String(Intl.supportedValuesOf("currency").length),
    );
    expect(
      await database.sql("SELECT count(*) FROM pg_class WHERE relkind = 'p'"),
    ).toBe("0");
  });

  it("matches the RFC UUIDv7 vector and checks timestamp/variant bounds", async () => {
    expect(
      await database.sql(
        "SELECT eb_private.fn_uuid_v7_parts(1645557742000, '00000000-0000-4cc3-98c4-dc0c0c07398f')",
      ),
    ).toBe("017f22e2-79b0-7cc3-98c4-dc0c0c07398f");
    expect(
      await database.sql(
        "SELECT eb_private.fn_uuid_v7_parts(0, '00000000-0000-4000-8000-000000000000')",
      ),
    ).toBe("00000000-0000-7000-8000-000000000000");
    expect(
      await database.sql(
        "SELECT eb_private.fn_uuid_v7_parts(281474976710655, 'ffffffff-ffff-4fff-bfff-ffffffffffff')",
      ),
    ).toBe("ffffffff-ffff-7fff-bfff-ffffffffffff");
    for (const value of ["-1", "281474976710656"])
      await expect(
        database.sql(
          `SELECT eb_private.fn_uuid_v7_parts(${value}, '00000000-0000-4000-8000-000000000000')`,
        ),
      ).rejects.toThrow();
    await expect(
      database.sql(
        "SELECT eb_private.fn_uuid_v7_parts(0, '00000000-0000-4000-0000-000000000000')",
      ),
    ).rejects.toThrow();
    expect(
      await database.sql(
        "SELECT eb_private.fn_uuid_v7_parts(NULL, NULL) IS NULL",
      ),
    ).toBe("t");
    expect(
      await database.sql(`WITH ids AS MATERIALIZED (SELECT public.fn_uuid_v7() id FROM generate_series(1, 10000))
      SELECT count(DISTINCT id) = 10000 AND bool_and(id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') FROM ids`),
    ).toBe("t");
  });

  it("applies nested migration delimiters and quoted literals without breaking the wrapper", async () => {
    const isolated = await DisposableDatabase.create();
    try {
      const nested =
        "CREATE TABLE public.literal_control (value text); INSERT INTO public.literal_control VALUES ('$migration$ and ''quoted''');";
      const migration: Migration = {
        id: "0001_literal",
        scope: "shared",
        file: "supabase/migrations/0001_literal.sql",
        sha256: createHash("sha256").update(nested).digest("hex"),
      };
      await isolated.sql(
        migrationTransaction(
          { format: 1, postgresMajor: 17, migrations: [migration] },
          "local",
          { [migration.file]: nested },
        ),
      );
      expect(
        await isolated.sql("SELECT value FROM public.literal_control"),
      ).toBe("$migration$ and 'quoted'");
    } finally {
      await isolated.dispose();
    }
  });

  it("rejects wrong targets and ledger tampering without changing committed state", async () => {
    await expect(
      database.sql(migrationTransaction(manifest, "hosted", sources)),
    ).rejects.toThrow();
    await database.sql(
      "UPDATE eb_private.schema_migrations SET checksum = repeat('0', 64) WHERE ordinal = 1",
    );
    await expect(database.sql(sql)).rejects.toThrow();
    const first = manifest.migrations[0]!;
    await database.sql(
      `UPDATE eb_private.schema_migrations SET checksum = '${first.sha256}' WHERE ordinal = 1`,
    );
    await database.sql(
      "INSERT INTO eb_private.schema_migrations VALUES ('9999_unknown', 99, 'shared', repeat('a',64), CURRENT_TIMESTAMP)",
    );
    await expect(database.sql(sql)).rejects.toThrow();
    await database.sql(
      "DELETE FROM eb_private.schema_migrations WHERE ordinal = 99",
    );
    await database.sql(
      "UPDATE eb_private.schema_migrations SET ordinal = 999 WHERE ordinal = 2",
    );
    await expect(database.sql(sql)).rejects.toThrow();
    await database.sql(
      "UPDATE eb_private.schema_migrations SET ordinal = 2 WHERE ordinal = 999",
    );
    await database.sql(sql);
  });

  it("rolls back failed DDL and refuses new migrations once user data exists", async () => {
    const extraSql =
      "CREATE TABLE public.rollback_sentinel (id integer); SELECT 1 / 0;";
    const extra: Migration = {
      id: "0998_rollback",
      scope: "shared",
      file: "supabase/migrations/0998_rollback.sql",
      sha256: createHash("sha256").update(extraSql).digest("hex"),
    };
    const extraManifest = {
      ...manifest,
      migrations: [...manifest.migrations, extra],
    };
    await expect(
      database.sql(
        migrationTransaction(extraManifest, "local", {
          ...sources,
          [extra.file]: extraSql,
        }),
      ),
    ).rejects.toThrow();
    expect(
      await database.sql(
        "SELECT to_regclass('public.rollback_sentinel') IS NULL",
      ),
    ).toBe("t");
    expect(
      await database.sql("SELECT count(*) FROM eb_private.schema_migrations"),
    ).toBe(
      String(
        manifest.migrations.filter((migration) => migration.scope === "shared")
          .length,
      ),
    );
    await database.sql(
      "INSERT INTO public.users (id) VALUES ('00000000-0000-4000-8000-000000000001')",
    );
    await database.sql(sql);
    const pending = "CREATE TABLE public.blocked_upgrade (id integer);";
    const upgrade = {
      ...extra,
      sha256: createHash("sha256").update(pending).digest("hex"),
    };
    await expect(
      database.sql(
        migrationTransaction(
          { ...manifest, migrations: [...manifest.migrations, upgrade] },
          "local",
          { ...sources, [upgrade.file]: pending },
        ),
      ),
    ).rejects.toThrow();
    expect(
      await database.sql(
        "SELECT to_regclass('public.blocked_upgrade') IS NULL",
      ),
    ).toBe("t");
  });
});
