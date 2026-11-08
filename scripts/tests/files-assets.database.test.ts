import { afterAll, beforeAll, describe, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";

const fixture = `
  INSERT INTO public.users (id) VALUES
    ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002');
  INSERT INTO public.file_objects (id, owner_user_id, kind, mime_type, sha256, byte_size, width, height) VALUES
    ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000001', 'image', 'image/png', repeat('a',64), 2097152, 4096, 4096),
    ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000002', 'image', 'image/png', repeat('b',64), 512, 32, 32);
      UPDATE public.file_objects SET state='confirmed',confirmed_at=CURRENT_TIMESTAMP WHERE state='pending';
`;
const reject = (statement: string, condition: string) => `
  DO $assert$ BEGIN
    BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN RETURN; END;
    RAISE EXCEPTION 'Expected constraint rejection';
  END $assert$;
`;
const imageInput = {
  owner_user_id: "'00000000-0000-4000-8000-000000000001'",
  budget_id: "NULL",
  kind: "'image'",
  mime_type: "'image/png'",
  sha256: "repeat('a',64)",
  byte_size: "2097152",
  width: "4096",
  height: "4096",
  state: "'pending'",
};
const rejectImageConstraint = (
  patch: Partial<Record<keyof typeof imageInput, string>>,
  constraint: string,
) => {
  // Build-owned synthetic SQL literals only. INSERT bypasses the UPDATE guard
  // so each named storage constraint must independently reject its fixture.
  const fields = { ...imageInput, ...patch };
  return `DO $assert$ DECLARE actual text; BEGIN
    BEGIN INSERT INTO public.file_objects(${Object.keys(fields).join(",")}) VALUES (${Object.values(fields).join(",")});
    EXCEPTION WHEN check_violation THEN
      GET STACKED DIAGNOSTICS actual=CONSTRAINT_NAME;
      IF actual='${constraint}' THEN RETURN; END IF; RAISE;
    END; RAISE EXCEPTION 'Expected named image constraint rejection';
  END $assert$;`;
};

describe("file, personal asset and recovery metadata", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("enforces declared image bounds and one explicit owner namespace", async () => {
    await database.sql(`BEGIN; ${fixture}
      ${rejectImageConstraint({ byte_size: "2097153" }, "ck_file_objects_image")}
      ${rejectImageConstraint({ width: "0" }, "ck_file_objects_image")}
      ${rejectImageConstraint({ height: "NULL" }, "ck_file_objects_image")}
      ${rejectImageConstraint({ mime_type: "'image/svg+xml'" }, "ck_file_objects_image")}
      ${rejectImageConstraint({ kind: "'document'", width: "NULL", height: "NULL" }, "ck_file_objects_image")}
      ${rejectImageConstraint({ owner_user_id: "NULL" }, "ck_file_objects_owner")}
      ${rejectImageConstraint({ budget_id: "'00000000-0000-4000-8000-000000000099'" }, "ck_file_objects_owner")}
      ${rejectImageConstraint({ state: "'confirmed'" }, "ck_file_objects_confirmation")}
      ${rejectImageConstraint({ width: "16385", height: "1" }, "ck_file_objects_image_extent")}
      ${rejectImageConstraint({ width: "4097" }, "ck_file_objects_image_extent")}
      ROLLBACK;`);
  });

  it("rejects another person's image, icon set and theme references", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.icon_sets (id, owner_user_id, name) VALUES
        ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000001', 'Synthetic icons');
      INSERT INTO public.icon_set_items (id, owner_user_id, icon_set_id, key, name, object_id) VALUES
        ('00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000020', 'synthetic', 'Synthetic icon', '00000000-0000-4000-8000-000000000010');
      ${reject("UPDATE public.icon_set_items SET object_id = '00000000-0000-4000-8000-000000000011'", "foreign_key_violation")}
      ${reject("UPDATE public.icon_set_items SET owner_user_id = '00000000-0000-4000-8000-000000000002'", "foreign_key_violation")}
      ${reject("UPDATE public.icon_set_items SET status = 'generated'", "check_violation")}
      INSERT INTO public.user_themes (id, owner_user_id, name, theme_data) VALUES
        ('00000000-0000-4000-8000-000000000040', '00000000-0000-4000-8000-000000000001', 'Synthetic theme', '{}');
      INSERT INTO public.user_settings (user_id) VALUES ('00000000-0000-4000-8000-000000000002');
      ${reject("UPDATE public.user_settings SET theme_id = '00000000-0000-4000-8000-000000000040'", "foreign_key_violation")}
      ${reject("UPDATE public.user_settings SET icon_set_id = '00000000-0000-4000-8000-000000000020'", "foreign_key_violation")}
      ROLLBACK;`);
  });

  it("retains pinned objects and required bases while rejecting foreign backup scope", async () => {
    // These are synthetic metadata receipts, not a claim to verify archive bytes or recovery.
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.file_objects (id, owner_user_id, kind, mime_type, sha256, byte_size) VALUES
        ('00000000-0000-4000-8000-000000000050', '00000000-0000-4000-8000-000000000001', 'archive-part', 'application/octet-stream', repeat('c',64), 1024);
      UPDATE public.file_objects SET state='confirmed',confirmed_at=CURRENT_TIMESTAMP WHERE state='pending';
      INSERT INTO public.backup_generations (id, owner_user_id, scope, kind, format_version, schema_checksum, key_fingerprint, manifest_object_id, manifest_sha256, state, verified_at) VALUES
        ('00000000-0000-4000-8000-000000000060', '00000000-0000-4000-8000-000000000001', 'local-instance', 'full', 1, repeat('d',64), repeat('e',64), '00000000-0000-4000-8000-000000000050', repeat('c',64), 'verified', CURRENT_TIMESTAMP);
      INSERT INTO public.backup_generations (id, owner_user_id, scope, kind, format_version, schema_checksum, key_fingerprint, parent_id) VALUES
        ('00000000-0000-4000-8000-000000000061', '00000000-0000-4000-8000-000000000001', 'local-instance', 'incremental', 1, repeat('d',64), repeat('e',64), '00000000-0000-4000-8000-000000000060');
      INSERT INTO public.object_pins (object_id, kind, generation_id) VALUES
        ('00000000-0000-4000-8000-000000000010', 'backup', '00000000-0000-4000-8000-000000000060');
      ${reject("DELETE FROM public.file_objects WHERE id = '00000000-0000-4000-8000-000000000010'", "foreign_key_violation")}
      ${reject("DELETE FROM public.backup_generations WHERE id = '00000000-0000-4000-8000-000000000060'", "foreign_key_violation")}
      ${reject("UPDATE public.backup_generations SET owner_user_id = '00000000-0000-4000-8000-000000000002' WHERE id = '00000000-0000-4000-8000-000000000061'", "foreign_key_violation")}
      ${reject("UPDATE public.backup_generations SET manifest_object_id = '00000000-0000-4000-8000-000000000011' WHERE id = '00000000-0000-4000-8000-000000000060'", "foreign_key_violation")}
      ${reject("UPDATE public.backup_generations SET parent_id = NULL WHERE kind = 'incremental'", "check_violation")}
      DELETE FROM public.users WHERE id = '00000000-0000-4000-8000-000000000001';
      DO $assert$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.file_objects WHERE id = '00000000-0000-4000-8000-000000000010' AND owner_user_id = '00000000-0000-4000-8000-000000000001')
          OR (SELECT count(*) FROM public.object_pins) <> 1 THEN RAISE EXCEPTION 'Pinned recovery metadata was lost'; END IF;
      END $assert$;
      ROLLBACK;`);
  });
});
