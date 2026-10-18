import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id } from "./mutation-fixture.js";

const objectId = id(70);
const seed = `
  INSERT INTO public.file_objects(id,owner_user_id,kind,mime_type,sha256,byte_size,width,height)
    VALUES ('${objectId}','${id(1)}','image','image/png',repeat('a',64),77,3,2);
  INSERT INTO public.upload_staging(object_id,actor_id,expires_at) VALUES ('${objectId}','${id(1)}',CURRENT_TIMESTAMP+interval '15 minutes');`;
const insert = `INSERT INTO storage.objects(bucket_id,name) VALUES ('eb-images','${objectId}')`;
const reject = (statement: string) =>
  `DO $assert$ BEGIN BEGIN ${statement}; EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Expected Storage policy denial'; END $assert$;`;

describe("hosted image policies against synthetic managed-schema contracts", () => {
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
  it("creates a private exact-MIME bucket with the image byte cap", async () => {
    expect(
      JSON.parse(
        await database.sql(
          "SELECT jsonb_build_object('public',public,'limit',file_size_limit,'types',allowed_mime_types) FROM storage.buckets WHERE id='eb-images'",
        ),
      ),
    ).toEqual({
      public: false,
      limit: 2097152,
      types: ["image/png", "image/jpeg", "image/webp"],
    });
    expect(
      await database.sql(
        "SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname LIKE 'eb_images_%'",
      ),
    ).toBe("5");
  });
  it("allows only the owned pending ordinary-upload operation", async () => {
    await database.sql(`BEGIN; ${fixture} ${seed} ${claims(1)} SELECT set_config('synthetic.storage_operation','object.upload',true); ${insert}; RESET ROLE;
      DO $assert$ BEGIN IF (SELECT count(*) FROM storage.objects)<>1 THEN RAISE EXCEPTION 'Upload missing'; END IF; END $assert$; ROLLBACK;`);
  });
  it.each([
    "",
    "object.sign_upload_url",
    "object.upload_signed",
    "object.upload_update",
    "object.copy",
    "object.move",
  ])(
    "refuses Storage operation %s even with a pending object",
    async (operation) => {
      await database.sql(
        `BEGIN; ${fixture} ${seed} ${claims(1)} SELECT set_config('synthetic.storage_operation','${operation}',true); ${reject(insert)} ROLLBACK;`,
      );
    },
  );
  it.each([2, 5, 6])(
    "refuses another person's upload for actor %s",
    async (actor) => {
      await database.sql(
        `BEGIN; ${fixture} ${seed} ${claims(actor)} SELECT set_config('synthetic.storage_operation','object.upload',true); ${reject(insert)} ROLLBACK;`,
      );
    },
  );
  it("does not permit unprepared paths, expired, confirmed or revoked staging", async () => {
    for (const change of [
      "UPDATE public.upload_staging SET created_at=CURRENT_TIMESTAMP-interval '1 hour',expires_at=CURRENT_TIMESTAMP-interval '1 minute'",
      "UPDATE public.file_objects SET state='confirmed',confirmed_at=CURRENT_TIMESTAMP",
      "UPDATE public.file_objects SET state='deleting'",
      `DELETE FROM auth.sessions WHERE user_id='${id(1)}'`,
    ])
      await database.sql(
        `BEGIN; ${fixture} ${seed} ${change}; ${claims(1)} SELECT set_config('synthetic.storage_operation','object.upload',true); ${reject(insert)} ROLLBACK;`,
      );
    await database.sql(`BEGIN; ${fixture} ${seed} ${claims(1)} SELECT set_config('synthetic.storage_operation','object.upload',true);
      ${reject(`INSERT INTO storage.objects(bucket_id,name) VALUES ('eb-images','../${objectId}')`)}
      ${reject(`INSERT INTO storage.objects(bucket_id,name) VALUES ('eb-images','${id(71)}')`)} ROLLBACK;`);
  });
  it("retains no-read/update/delete isolation even alongside a permissive unrelated policy", async () => {
    await database.sql(`BEGIN; ${fixture} ${seed} ${insert};
      CREATE POLICY synthetic_broad_access ON storage.objects TO authenticated USING (true) WITH CHECK (true);
      ${claims(1)} SELECT set_config('synthetic.storage_operation','object.upload',true);
      DO $assert$ BEGIN IF EXISTS(SELECT 1 FROM storage.objects) THEN RAISE EXCEPTION 'Image read exposed'; END IF; END $assert$;
      UPDATE storage.objects SET name='changed'; DELETE FROM storage.objects;
      RESET ROLE; DO $assert$ BEGIN IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE name='${objectId}') THEN RAISE EXCEPTION 'Image modified'; END IF; END $assert$;
      ROLLBACK;`);
  });
  it("preserves unrelated buckets while denying anonymous image insertion", async () => {
    await database.sql(`BEGIN; ${fixture} ${seed}
      INSERT INTO storage.buckets(id,name) VALUES ('synthetic-other','synthetic-other');
      CREATE POLICY synthetic_broad_access ON storage.objects TO authenticated USING (true) WITH CHECK (true);
      ${claims(1)} INSERT INTO storage.objects(bucket_id,name) VALUES ('synthetic-other','allowed');
      DO $assert$ BEGIN IF (SELECT count(*) FROM storage.objects)<>1 THEN RAISE EXCEPTION 'Unrelated bucket changed'; END IF; END $assert$;
      SET LOCAL ROLE anon; ${reject(insert)} ROLLBACK;`);
  });
  it("checks current budget write permission and never trusts managed-object ownership", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.file_objects(id,budget_id,kind,mime_type,sha256,byte_size,width,height)
        VALUES ('${objectId}','${budget}','image','image/png',repeat('a',64),77,3,2);
      INSERT INTO public.upload_staging(object_id,actor_id,expires_at) VALUES ('${objectId}','${id(2)}',CURRENT_TIMESTAMP+interval '15 minutes');
      DELETE FROM public.budget_access WHERE user_id='${id(2)}';
      ${claims(2)} SELECT set_config('synthetic.storage_operation','object.upload',true); ${reject(insert)} ROLLBACK;`);
  });
});
