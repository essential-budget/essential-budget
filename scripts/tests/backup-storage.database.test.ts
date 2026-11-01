import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, claims, id } from "./mutation-fixture.js";
const key = `${id(90)}/${id(91)}.age`;
const refuse = (statement: string) =>
  `DO $assert$ BEGIN BEGIN ${statement}; EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Expected backup Storage refusal'; END $assert$;`;
describe("private hosted backup bucket policies", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("keeps ciphertext private with the exact bounded binary MIME and maximum part size", async () => {
    expect(
      JSON.parse(
        await database.sql(
          "SELECT jsonb_build_object('public',public,'limit',file_size_limit,'types',allowed_mime_types) FROM storage.buckets WHERE id='eb-backups'",
        ),
      ),
    ).toEqual({
      public: false,
      limit: 4195512,
      types: ["application/octet-stream"],
    });
    expect(
      await database.sql(
        "SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname LIKE 'eb_backups_%' AND permissive='RESTRICTIVE'",
      ),
    ).toBe("4");
  });
  for (const actor of [1, 2, 5, 6])
    it(`denies direct access for actor ${actor} despite a permissive broad policy`, async () => {
      await database.sql(`BEGIN; ${fixture}
      INSERT INTO storage.objects(bucket_id,name) VALUES('eb-backups','${key}');
      CREATE POLICY synthetic_backup_broad ON storage.objects TO authenticated USING(true) WITH CHECK(true);
      ${claims(actor)}
      ${refuse(`INSERT INTO storage.objects(bucket_id,name) VALUES('eb-backups','${id(90)}/${id(92)}.age')`)}
      DO $assert$ BEGIN IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='eb-backups') THEN RAISE EXCEPTION 'Private object exposed'; END IF; END $assert$;
      UPDATE storage.objects SET name='changed' WHERE bucket_id='eb-backups'; DELETE FROM storage.objects WHERE bucket_id='eb-backups';
      RESET ROLE; DO $assert$ BEGIN IF (SELECT count(*) FROM storage.objects WHERE bucket_id='eb-backups' AND name='${key}')<>1 THEN RAISE EXCEPTION 'Private object changed'; END IF; END $assert$;
      ROLLBACK;`);
    });
  it("denies anonymous writes and reads even when another policy is globally permissive", async () => {
    await database.sql(`BEGIN; INSERT INTO storage.objects(bucket_id,name) VALUES('eb-backups','${key}');
      CREATE POLICY synthetic_backup_broad ON storage.objects TO anon USING(true) WITH CHECK(true);
      SET LOCAL ROLE anon; ${refuse(`INSERT INTO storage.objects(bucket_id,name) VALUES('eb-backups','other')`)}
      DO $assert$ BEGIN IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='eb-backups') THEN RAISE EXCEPTION 'Anonymous read exposed'; END IF; END $assert$;
      UPDATE storage.objects SET name='changed' WHERE bucket_id='eb-backups'; DELETE FROM storage.objects WHERE bucket_id='eb-backups';
      RESET ROLE; DO $assert$ BEGIN IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='eb-backups' AND name='${key}') THEN RAISE EXCEPTION 'Anonymous modification'; END IF; END $assert$;
      ROLLBACK;`);
  });
  it("preserves unrelated buckets but rejects moving an object into backup storage", async () => {
    await database.sql(`BEGIN; ${fixture} INSERT INTO storage.buckets(id,name) VALUES('synthetic-other','synthetic-other');
      CREATE POLICY synthetic_backup_broad ON storage.objects TO authenticated USING(true) WITH CHECK(true);
      ${claims(1)} INSERT INTO storage.objects(bucket_id,name) VALUES('synthetic-other','allowed');
      ${refuse("UPDATE storage.objects SET bucket_id='eb-backups' WHERE bucket_id='synthetic-other'")}
      DO $assert$ BEGIN IF (SELECT count(*) FROM storage.objects WHERE bucket_id='synthetic-other')<>1 THEN RAISE EXCEPTION 'Unrelated bucket changed'; END IF; END $assert$;
      ROLLBACK;`);
  });
});
