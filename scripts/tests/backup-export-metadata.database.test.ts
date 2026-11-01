import { readFileSync } from "node:fs";
import {
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
  describe,
  expect,
  it,
} from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json, budget, claims } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  completeSnapshotData,
  completeSnapshotCatalogs,
  refuse,
  imageSeed,
} from "./backup-snapshot-fixture.js";
import {
  requireBackupDownloadLease,
  type BackupDownloadReady,
} from "../../packages/core/src/backup-download-lease.js";
import {
  requireBackupExportResult,
  requireBackupExportContext,
  type BackupExportRequest,
  type BackupExportEntry,
  type BackupExportCursor,
} from "../../packages/core/src/backup-export-metadata.js";
import { budgetPortableKinds } from "../../packages/core/src/portable-manifest.js";
const command = (request: unknown) =>
  `public.fn_backup_download_metadata(${json(request)})`;
const context = (held: BackupDownloadReady): BackupExportRequest => ({
  operation: "context",
  downloadId: held.downloadId,
  generationId: held.generationId,
});
const page = (
  held: BackupDownloadReady,
  cursor: BackupExportCursor | null = null,
  limit = 2,
): BackupExportRequest => ({
  operation: "page",
  downloadId: held.downloadId,
  generationId: held.generationId,
  cursor,
  limit,
});
describe("retained owner-held export metadata and bounded reverse pages", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const value = async (body: string): Promise<unknown> =>
    JSON.parse((await sql(body)).split("\n").at(-1) ?? "");
  const read = async (request: BackupExportRequest, actor = 1) =>
    requireBackupExportResult(
      request,
      await value(`BEGIN;${claims(actor)}SELECT ${command(request)};COMMIT;`),
    );
  const ready = async () => {
    await sql(`SELECT public.fn_backup_worker(${json({ operation: "capture", jobId: job, claimToken: token, claimFence: 1 })});${completeSnapshotData}${completeSnapshotCatalogs}
      DO $images$ DECLARE work jsonb;BEGIN LOOP
        work:=eb_private.fn_backup_image_prepare('${job}','${token}',1);
        EXIT WHEN work->>'state'='images-complete';
        IF work->>'state'<>'image-ready' THEN RAISE EXCEPTION 'Expected synthetic image work';END IF;
        PERFORM eb_private.fn_backup_image_verify('${job}','${token}',1,(work->>'position')::bigint,(work->>'objectId')::uuid,work->'metadata');
      END LOOP;PERFORM eb_private.fn_backup_publish('${job}','${token}',1);END $images$;`);
    const generationId = String(
      await value(
        `SELECT to_jsonb(generation_id) FROM eb_private.backup_snapshots;`,
      ),
    );
    const request = {
      operation: "begin",
      requestId: id(90),
      budgetId: budget,
      generationId,
    };
    const result = requireBackupDownloadLease(
      request,
      await value(
        `BEGIN;${claims()}SELECT public.fn_backup_download(${json(request)});COMMIT;`,
      ),
    );
    if (result.state !== "download-ready")
      throw new Error("Expected held publication");
    return result;
  };
  const walk = async (held: BackupDownloadReady, limit = 2) => {
    const entries: BackupExportEntry[] = [];
    let cursor: BackupExportCursor | null = null;
    for (let n = 0; n < 300; n++) {
      const result = await read(page(held, cursor, limit));
      if (result.state !== "export-page")
        throw new Error("Expected export page");
      entries.push(...result.entries);
      cursor = result.next;
      if (cursor === null) return entries;
    }
    throw new Error("Synthetic traversal exceeded bound");
  };
  beforeAll(async () => {
    const { manifest, sources } = readMigrations(process.cwd());
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await sql(fixture);
  });
  beforeEach(async () => {
    await sql(
      `${seed}UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '5 minutes';`,
    );
  });
  afterEach(async () => {
    await sql(
      `DELETE FROM public.object_pins WHERE kind='download';DELETE FROM eb_private.backup_downloads;DELETE FROM public.backup_current;DELETE FROM public.backup_generations;DELETE FROM public.job_attempts;DELETE FROM public.jobs;DELETE FROM eb_private.budget_recovery_keys;DELETE FROM public.file_objects;DELETE FROM public.accounts;DELETE FROM public.import_batches;`,
    );
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("preserves every captured context field and descriptor after bounded plaintext purge", async () => {
    await sql(imageSeed);
    const held = await ready();
    const before = requireBackupExportContext(held, await read(context(held))),
      entries = await walk(held);
    expect(Object.keys(before.manifest.contents).sort()).toEqual(
      [...budgetPortableKinds].sort(),
    );
    expect(before.manifest.contents.attribution).toBe(0);
    await sql(
      `DO $purge$ DECLARE reply jsonb;BEGIN LOOP reply:=eb_private.fn_backup_snapshot_purge('${held.generationId}',256);EXIT WHEN (reply->>'complete')::boolean;END LOOP;END $purge$;`,
    );
    expect(
      await value(
        "SELECT to_jsonb(count(*)) FROM eb_private.backup_snapshot_rows;",
      ),
    ).toBe(0);
    expect(await read(context(held))).toEqual(before);
    expect(await walk(held)).toEqual(entries);
    expect(
      await value(
        `SELECT to_jsonb(expires_at='${held.expiresAt}'::timestamptz) FROM eb_private.backup_downloads WHERE id='${held.downloadId}';`,
      ),
    ).toBe(true);
  });
  it("traverses decreasing image UUIDs and contiguous data positions across page boundaries", async () => {
    await sql(
      imageSeed +
        imageSeed.replaceAll(id(82), id(85)) +
        imageSeed.replaceAll(id(82), id(86)),
    );
    const held = await ready(),
      entries = await walk(held);
    expect(
      entries
        .filter((e) => e.kind === "image-reference")
        .map((e) => e.objectId),
    ).toEqual([id(86), id(85), id(82)]);
    const positions = entries
      .filter((e) => e.kind === "data")
      .map((e) => e.position);
    expect(positions).toEqual(
      Array.from({ length: positions.length }, (_, i) => positions.length - i),
    );
    const last = await read(page(held, { kind: "data", position: 1 }));
    expect(last).toMatchObject({
      state: "export-page",
      entries: [],
      next: null,
    });
  });
  it("bounds large captured-image pagination at 256 without skipping the data boundary", async () => {
    await sql(`INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at)
      SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${budget}','image','confirmed','image/png',repeat('a',64),100,5,5,clock_timestamp() FROM generate_series(1000,1268) n;`);
    const held = await ready(),
      first = await read(page(held, null, 256));
    if (first.state !== "export-page") throw new Error("Expected page");
    expect(first.entries).toHaveLength(256);
    expect(first.next).toEqual({ kind: "image", objectId: id(1013) });
    const entries = await walk(held, 256),
      metadata = requireBackupExportContext(held, await read(context(held)));
    expect(entries).toHaveLength(metadata.manifest.dataPartCount + 269);
    expect(
      new Set(
        entries
          .filter((e) => e.kind === "image-reference")
          .map((e) => e.objectId),
      ).size,
    ).toBe(269);
  });
  it("includes zero-row fragments in byte totals and reconstructs exhaustive row counts", async () => {
    await sql(
      `INSERT INTO public.import_batches(id,budget_id,source_account_key,source_kind,currency,options) VALUES('${id(87)}','${budget}','synthetic-export-large','manual','JPY',jsonb_build_object('synthetic',repeat('x',5*1024*1024)));`,
    );
    const held = await ready(),
      metadata = requireBackupExportContext(held, await read(context(held))),
      entries = await walk(held);
    const data = entries.filter((e) => e.kind === "data");
    expect(data.some((e) => e.rows === 0 && e.plaintextBytes === 4194304)).toBe(
      true,
    );
    expect(data.reduce((n, e) => n + e.rows, 0)).toBe(held.rowCount);
    expect(data.reduce((n, e) => n + e.plaintextBytes, 0)).toBe(held.byteCount);
    expect(metadata.manifest.contents["import-batch"]).toBe(1);
  });
  it("requires the actor's own hold without co-owner or instance-administrator bypass", async () => {
    const held = await ready();
    for (const actor of [2, 4, 5, 6])
      expect(await read(context(held), actor)).toEqual({
        state: "download-unavailable",
      });
    await sql(
      `BEGIN;${claims(3)}${refuse(`PERFORM ${command(context(held))}`, "42501", "EB_MEMBERSHIP_REQUIRED")}ROLLBACK;`,
    );
    const request = {
      operation: "begin",
      requestId: id(91),
      budgetId: budget,
      generationId: held.generationId,
    };
    const other = requireBackupDownloadLease(
      request,
      await value(
        `BEGIN;${claims(4)}SELECT public.fn_backup_download(${json(request)});COMMIT;`,
      ),
    );
    if (other.state !== "download-ready") throw new Error("Expected own hold");
    expect(
      requireBackupExportContext(other, await read(context(other), 4)).manifest
        .generationId,
    ).toBe(held.generationId);
  });
  it("rechecks ownership, membership, active session and bans for each metadata request", async () => {
    const held = await ready();
    for (const [change, message] of [
      [
        `UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}' AND budget_id='${budget}';`,
        "EB_DENIED",
      ],
      [
        `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
        "EB_MEMBERSHIP_REQUIRED",
      ],
      [
        `DELETE FROM auth.sessions WHERE id='${id(101)}';`,
        "EB_UNAUTHENTICATED",
      ],
      [
        `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id='${id(1)}';`,
        "EB_UNAUTHENTICATED",
      ],
    ] as const)
      for (const request of [context(held), page(held)])
        await sql(
          `BEGIN;${change}${claims()}${refuse(`PERFORM ${command(request)}`, "42501", message)}ROLLBACK;`,
        );
  });
  it("returns no metadata after hold expiry or confirmed release", async () => {
    const held = await ready(),
      ended = {
        state: "download-ended",
        downloadId: held.downloadId,
        requestId: held.requestId,
      };
    expect(
      await value(
        `BEGIN;UPDATE eb_private.backup_downloads SET created_at=clock_timestamp()-interval '2 minutes',expires_at=clock_timestamp()-interval '1 second';${claims()}SELECT ${command(context(held))};ROLLBACK;`,
      ),
    ).toEqual(ended);
    await sql(
      `BEGIN;${claims()}SELECT public.fn_backup_download(${json({ operation: "release", downloadId: held.downloadId })});COMMIT;`,
    );
    expect(await read(context(held))).toEqual(ended);
    expect(await read(page(held))).toEqual(ended);
  });
  it("rejects malformed limits, identities, extra fields and unheld or missing cursors", async () => {
    await sql(imageSeed);
    const held = await ready();
    for (const request of [
      null,
      {},
      { ...context(held), actorId: id(1) },
      { ...context(held), generationId: id(99) },
      { ...page(held), limit: 0 },
      { ...page(held), limit: 257 },
      { ...page(held), limit: 1.1 },
      { ...page(held), cursor: {} },
      { ...page(held), cursor: { kind: "image", objectId: id(99) } },
      { ...page(held), cursor: { kind: "image", objectId: "bad" } },
      { ...page(held), cursor: { kind: "data", position: 0 } },
      { ...page(held), cursor: { kind: "data", position: 999 } },
      { ...page(held), cursor: { kind: "data", position: 1, extra: true } },
      { ...page(held), cursor: { kind: "unknown" } },
    ])
      await sql(
        `BEGIN;${claims()}${refuse(`PERFORM ${command(request)}`, "22023", "EB_INVALID_INPUT")}ROLLBACK;`,
      );
    expect(await read({ ...context(held), downloadId: id(99) })).toEqual({
      state: "download-unavailable",
    });
  });
  it("refuses incomplete retained context instead of inventing counts or dropping images", async () => {
    await sql(imageSeed);
    const held = await ready();
    for (const change of [
      `UPDATE eb_private.backup_upload_progress SET completed_rows=completed_rows+1;`,
      `DELETE FROM public.object_pins WHERE kind='backup';`,
      `UPDATE eb_private.backup_upload_parts SET descriptor=jsonb_set(descriptor,'{rows}','0') WHERE descriptor->>'entity'='budget';`,
      `UPDATE eb_private.backup_catalog_objects SET state='abandoned',verified_at=NULL WHERE position=1;`,
    ])
      expect(
        await value(
          `BEGIN;${change}${claims()}SELECT ${command(context(held))};ROLLBACK;`,
        ),
      ).toEqual({ state: "download-unavailable" });
  });
  for (const operation of ["context", "page"] as const)
    it(`withholds ${operation} metadata when the lease expires during projection`, async () => {
      const held = await ready(),
        signature =
          operation === "context" ? "uuid" : "uuid,uuid,jsonb,integer";
      const args =
        operation === "context"
          ? "generation uuid"
          : "generation uuid,budget uuid,cursor_value jsonb,row_limit integer";
      const invoke =
        operation === "context"
          ? "generation"
          : "generation,budget,cursor_value,row_limit";
      expect(
        await value(`BEGIN;UPDATE eb_private.backup_downloads SET created_at=clock_timestamp()-interval '1 second',expires_at=clock_timestamp()+interval '0.2 seconds';UPDATE public.object_pins p SET created_at=d.created_at,expires_at=d.expires_at FROM eb_private.backup_downloads d WHERE p.download_id=d.id;
      ALTER FUNCTION eb_private.fn_backup_export_${operation}(${signature}) RENAME TO synthetic_export_original;
      CREATE FUNCTION eb_private.fn_backup_export_${operation}(${args}) RETURNS jsonb LANGUAGE plpgsql AS $body$ DECLARE result jsonb;BEGIN result:=eb_private.synthetic_export_original(${invoke});PERFORM pg_sleep(0.3);PERFORM set_config('synthetic.export.projection','called',true);RETURN result;END $body$;
      ${claims()}SELECT set_config('synthetic.export.result',${command(operation === "context" ? context(held) : page(held))}::text,true);SELECT jsonb_build_object('result',current_setting('synthetic.export.result')::jsonb,'projection',current_setting('synthetic.export.projection'));ROLLBACK;`),
      ).toEqual({
        result: {
          state: "download-ended",
          downloadId: held.downloadId,
          requestId: held.requestId,
        },
        projection: "called",
      });
    });
  it("keeps helpers private and rejects anonymous or service-role metadata execution", async () => {
    const result = await value(
      `SELECT jsonb_build_array(has_function_privilege('anon','public.fn_backup_download_metadata(jsonb)','EXECUTE'),has_function_privilege('service_role','public.fn_backup_download_metadata(jsonb)','EXECUTE'),has_function_privilege('authenticated','public.fn_backup_download_metadata(jsonb)','EXECUTE'),has_function_privilege('authenticated','eb_private.fn_backup_export_context(uuid)','EXECUTE'),has_function_privilege('service_role','eb_private.fn_backup_export_page(uuid,uuid,jsonb,integer)','EXECUTE'));`,
    );
    expect(result).toEqual([false, false, true, false, false]);
  });
  const imageReference = (held: BackupDownloadReady) => ({
    operation: "image",
    generationId: held.generationId,
    objectId: id(82),
    metadata: {
      mimeType: "image/png",
      byteSize: 100,
      sha256: "a".repeat(64),
      width: 5,
      height: 5,
    },
  });
  const imageAllowed = (request: unknown, actor = 1, before = "") =>
    value(
      `BEGIN;${before}${claims(actor)}SELECT to_jsonb(public.fn_backup_image_read_allowed(${json(request)}));ROLLBACK;`,
    );
  it("authorizes only the current actor's held published captured image with exact metadata", async () => {
    await sql(imageSeed);
    const held = await ready(),
      reference = imageReference(held);
    expect(await imageAllowed(reference)).toBe(true);
    for (const actor of [2, 3, 4, 5, 6])
      expect(await imageAllowed(reference, actor)).toBe(false);
    await sql(imageSeed.replaceAll(id(82), id(85)));
    expect(await imageAllowed({ ...reference, objectId: id(85) })).toBe(false);
    expect(await imageAllowed({ ...reference, generationId: id(99) })).toBe(
      false,
    );
    expect(await imageAllowed({ ...reference, objectId: held.root.id })).toBe(
      false,
    );
  });
  it("binds the image predicate to current holds, membership, sessions and publication verification", async () => {
    await sql(imageSeed);
    const held = await ready(),
      reference = imageReference(held);
    for (const change of [
      "DELETE FROM public.object_pins WHERE kind='download';",
      "DELETE FROM public.object_pins WHERE kind='backup';",
      "UPDATE eb_private.backup_downloads SET held_generation_id=NULL;",
      "UPDATE eb_private.backup_downloads SET created_at=clock_timestamp()-interval '2 minutes',expires_at=clock_timestamp()-interval '1 second';",
      "DELETE FROM eb_private.backup_publications;",
      "UPDATE eb_private.backup_image_progress SET verified_count=0;",
      `UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}' AND budget_id='${budget}';`,
      `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
      `DELETE FROM auth.sessions WHERE id='${id(101)}';`,
      `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id='${id(1)}';`,
    ])
      expect(await imageAllowed(reference, 1, change)).toBe(false);
  });
  it("refuses forged dimensions, MIME, size, digest and malformed image requests", async () => {
    await sql(imageSeed);
    const held = await ready(),
      reference = imageReference(held);
    for (const change of [
      { mimeType: "image/jpeg" },
      { byteSize: 101 },
      { sha256: "b".repeat(64) },
      { width: 4 },
      { height: 4 },
      { width: 16384, height: 16384 },
      { byteSize: 2097153 },
      { width: 0 },
      { extra: true },
    ])
      expect(
        await imageAllowed({
          ...reference,
          metadata: { ...reference.metadata, ...change },
        }),
      ).toBe(false);
    for (const request of [
      null,
      {},
      { ...reference, operation: "read" },
      { ...reference, generationId: "bad" },
      { ...reference, objectId: null },
      { ...reference, metadata: null },
      { ...reference, actorId: id(1) },
    ])
      expect(await imageAllowed(request)).toBe(false);
  });
  it("requires an independent co-owner hold and revokes its image reads after release", async () => {
    await sql(imageSeed);
    const held = await ready(),
      reference = imageReference(held);
    const request = {
      operation: "begin",
      requestId: id(91),
      budgetId: budget,
      generationId: held.generationId,
    };
    const other = requireBackupDownloadLease(
      request,
      await value(
        `BEGIN;${claims(4)}SELECT public.fn_backup_download(${json(request)});COMMIT;`,
      ),
    );
    if (other.state !== "download-ready")
      throw new Error("Expected independent hold");
    expect(await imageAllowed(reference, 4)).toBe(true);
    await sql(
      `BEGIN;${claims(4)}SELECT public.fn_backup_download(${json({ operation: "release", downloadId: other.downloadId })});COMMIT;`,
    );
    expect(await imageAllowed(reference, 4)).toBe(false);
    expect(await imageAllowed(reference, 1)).toBe(true);
  });
  it("keeps anonymous and service image authorization execution closed", async () => {
    expect(
      await value(
        "SELECT jsonb_build_array(has_function_privilege('anon','public.fn_backup_image_read_allowed(jsonb)','EXECUTE'),has_function_privilege('service_role','public.fn_backup_image_read_allowed(jsonb)','EXECUTE'),has_function_privilege('authenticated','public.fn_backup_image_read_allowed(jsonb)','EXECUTE'));",
      ),
    ).toEqual([false, false, true]);
  });
});
