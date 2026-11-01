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
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json, budget, claims } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  completeSnapshotData,
  refuse,
  imageSeed,
} from "./backup-snapshot-fixture.js";
import { backupImageResultSchema } from "../../packages/core/src/backup-image-work.js";
import { catalogResultSchema } from "../../packages/core/src/backup-catalog-work.js";
import {
  requireBackupDownloadLease,
  requireBackupDownloadExpiry,
  backupDownloadLeaseResultSchema,
} from "../../packages/core/src/backup-download-lease.js";
import { synchronizedSql } from "./database-race.js";
const claim = { jobId: job, claimToken: token, claimFence: 1 };
const begin = (generationId: string, requestId = id(90)) => ({
  operation: "begin",
  requestId,
  budgetId: budget,
  generationId,
});
const command = (input: unknown) => `public.fn_backup_download(${json(input)})`;
const denied = (statement: string) =>
  `DO $assert$ BEGIN BEGIN EXECUTE '${statement.replaceAll("'", "''")}';EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Expected privilege refusal';END $assert$;`;
const expiry = (limitRows = 256) =>
  `public.fn_backup_download_expire(${json({ limitRows })})`;
const protectedState = `jsonb_build_object('headers',(SELECT jsonb_agg(to_jsonb(s) ORDER BY generation_id) FROM eb_private.backup_snapshots s),'generations',(SELECT jsonb_agg(to_jsonb(g) ORDER BY id) FROM public.backup_generations g),'files',(SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM public.file_objects f),'pins',(SELECT jsonb_agg(to_jsonb(p) ORDER BY object_id) FROM public.object_pins p WHERE kind='backup'),'current',(SELECT jsonb_agg(to_jsonb(c) ORDER BY scope,scope_id) FROM public.backup_current c),'publication',(SELECT jsonb_agg(to_jsonb(p) ORDER BY generation_id) FROM eb_private.backup_publications p))`;
describe("current-owner download leases and bounded abandoned hold expiry", () => {
  let database: DisposableDatabase;
  const sql = (query: string) => database.sql("\\set QUIET on\n" + query);
  const value = async (query: string): Promise<unknown> =>
    JSON.parse((await sql(query)).split("\n").at(-1) ?? "");
  const worker = (
    operation: string,
    input: Record<string, unknown> = {},
    lease = claim,
  ) =>
    value(
      `BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_backup_worker(${json({ ...lease, operation, ...input })});COMMIT;`,
    );
  const download = async (input: unknown, actor = 1) =>
    requireBackupDownloadLease(
      input,
      await value(`BEGIN;${claims(actor)}SELECT ${command(input)};COMMIT;`),
    );
  const open = async (generationId: string, requestId = id(90), actor = 1) => {
    const result = await download(begin(generationId, requestId), actor);
    if (result.state !== "download-ready")
      throw new Error("Expected available recovery generation");
    return result;
  };
  const ready = async (lease = claim) => {
    await worker("capture", {}, lease);
    await sql(
      completeSnapshotData
        .replaceAll(job, lease.jobId)
        .replaceAll(token, lease.claimToken),
    );
    for (let n = 0; n < 5; n++) {
      const work = catalogResultSchema.parse(
        await worker("catalog-prepare", {}, lease),
      );
      if (work.state === "catalog-complete") {
        for (let image = 0; image < 3; image++) {
          const prepared = backupImageResultSchema.parse(
            await worker("image-prepare", {}, lease),
          );
          if (prepared.state === "images-complete") break;
          if (prepared.state !== "image-ready")
            throw new Error("Expected synthetic image work");
          await worker(
            "image-verify",
            {
              objectId: prepared.objectId,
              position: prepared.position,
              metadata: prepared.metadata,
            },
            lease,
          );
        }
        expect(await worker("publish", {}, lease)).toMatchObject({
          state: "generation-published",
        });
        return work.generationId;
      }
      if (work.state !== "catalog-prepared")
        throw new Error("Expected synthetic catalog work");
      const fields = {
        objectId: work.id,
        ciphertextBytes:
          184 +
          work.plaintextBytes +
          16 * Math.ceil(work.plaintextBytes / 65536),
        ciphertextSha256: "b".repeat(64),
      };
      await worker("catalog-reserve", fields, lease);
      await worker("catalog-verify", fields, lease);
    }
    throw new Error("Synthetic publication bound exceeded");
  };
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
    await sql(fixture);
  });
  beforeEach(async () => {
    await sql(
      `${seed}UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '3 minutes';`,
    );
  });
  afterEach(async () => {
    await sql(
      `DELETE FROM storage.objects WHERE bucket_id='eb-backups';DELETE FROM public.object_pins WHERE kind='download';DELETE FROM eb_private.backup_downloads;DELETE FROM public.backup_current;DELETE FROM public.backup_generations;DELETE FROM public.job_attempts;DELETE FROM public.jobs;DELETE FROM eb_private.budget_recovery_keys;DELETE FROM public.file_objects;DELETE FROM public.accounts;UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
    );
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const store = async () => {
    await sql(
      `INSERT INTO storage.objects(bucket_id,name) SELECT 'eb-backups',generation_id::text||'/'||id::text||'.age' FROM eb_private.backup_upload_parts WHERE state='verified' UNION ALL SELECT 'eb-backups',generation_id::text||'/'||id::text||'.age' FROM eb_private.backup_catalog_objects WHERE state='verified';INSERT INTO storage.objects(bucket_id,name) VALUES('eb-backups','${id(99)}/${id(98)}.age');`,
    );
    return (
      Number(
        await sql(
          "SELECT count(*) FROM storage.objects WHERE bucket_id='eb-backups';",
        ),
      ) - 1
    );
  };
  const visible = (
    actor = 1,
    operation = "object.get_authenticated",
    before = "",
  ) =>
    value(
      `BEGIN;${before}${claims(actor)}SELECT set_config('synthetic.storage_operation','${operation}',true);SELECT count(*)::integer FROM storage.objects WHERE bucket_id='eb-backups';ROLLBACK;`,
    );
  const allowed = async (actor = 1, before = "") => {
    const keys = await value(
      "SELECT jsonb_agg(name) FROM storage.objects WHERE bucket_id='eb-backups';",
    );
    return value(
      `BEGIN;${before}${claims(actor)}SELECT count(*)::integer FROM jsonb_array_elements_text(${json(keys)}) object_name WHERE public.fn_backup_object_read_allowed(object_name);ROLLBACK;`,
    );
  };
  it("authorizes only held verified objects for the Edge boundary while keeping direct Storage closed", async () => {
    const generationId = await ready(),
      count = await store();
    expect(await allowed()).toBe(0);
    await open(generationId);
    expect(await allowed()).toBe(count);
    expect(await visible()).toBe(0);
    for (const actor of [2, 3, 4, 5, 6]) expect(await allowed(actor)).toBe(0);
    await open(generationId, id(91), 4);
    expect(await allowed(4)).toBe(count);
    await sql(
      "CREATE POLICY synthetic_download_broad ON storage.objects TO authenticated USING(true) WITH CHECK(true);",
    );
    try {
      expect(await allowed()).toBe(count);
      expect(await visible()).toBe(0);
      expect(await visible(2)).toBe(0);
    } finally {
      await sql("DROP POLICY synthetic_download_broad ON storage.objects;");
    }
  });
  it("does not grant direct object reads, listing, signing, metadata routes or writes to an active downloader", async () => {
    const generationId = await ready(),
      count = await store();
    await open(generationId);
    for (const operation of [
      "",
      "object.get_authenticated",
      "object.get_authenticated_info",
      "storage.object.get_authenticated",
      "object.list",
      "object.list_v2",
      "object.sign",
      "object.head_authenticated_info",
      "object.info_authenticated",
      "object.get_public",
      "object.get_signed",
      "storage.object.sign",
      "object",
      "object.upload",
      "object.delete",
      "object.copy",
    ])
      expect(await visible(1, operation)).toBe(0);
    await sql(
      `BEGIN;${claims()}SELECT set_config('synthetic.storage_operation','object.get_authenticated',true);${denied("INSERT INTO storage.objects(bucket_id,name) VALUES('eb-backups','forbidden')")}UPDATE storage.objects SET name='changed' WHERE bucket_id='eb-backups';DELETE FROM storage.objects WHERE bucket_id='eb-backups';RESET ROLE;DO $a$ BEGIN IF (SELECT count(*) FROM storage.objects WHERE bucket_id='eb-backups')<>${count + 1} THEN RAISE EXCEPTION 'Ciphertext modified';END IF;END $a$;ROLLBACK;`,
    );
  });
  it("revokes ciphertext reads after ownership, membership, session or hold expiry changes", async () => {
    const generationId = await ready();
    await store();
    const hold = await open(generationId);
    for (const change of [
      `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
      `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
      `DELETE FROM auth.sessions WHERE id='${id(101)}';`,
      `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id='${id(1)}';`,
      `UPDATE eb_private.backup_downloads SET created_at=clock_timestamp()-interval '10 minutes',expires_at=clock_timestamp()-interval '1 minute';UPDATE public.object_pins SET created_at=clock_timestamp()-interval '10 minutes',expires_at=(SELECT expires_at FROM eb_private.backup_downloads WHERE id=download_id) WHERE kind='download';`,
      "DELETE FROM public.object_pins WHERE kind='download';",
    ])
      expect(await allowed(1, change)).toBe(0);
    await download({ operation: "release", downloadId: hold.downloadId });
    expect(await allowed()).toBe(0);
    expect(await visible()).toBe(0);
  });
  it("rejects malformed object identities and direct anonymous or service helper execution", async () => {
    const generationId = await ready();
    await store();
    const hold = await open(generationId);
    for (const name of [
      null,
      "",
      `${generationId}/${hold.root.id}.age/extra`,
      `../${hold.root.id}.age`,
      "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.age",
      `${generationId}/${id(99)}.age`,
      `${id(99)}/${hold.root.id}.age`,
    ]) {
      expect(
        await value(
          `BEGIN;${claims()}SELECT to_jsonb(public.fn_backup_object_read_allowed(${name === null ? "NULL" : "'" + name + "'"}));ROLLBACK;`,
        ),
      ).toBe(false);
    }
    for (const role of ["anon", "service_role"])
      await sql(
        `SET ROLE ${role};${denied("SELECT public.fn_backup_object_read_allowed('invalid')")}`,
      );
  });
  it("returns captured recovery material and an immutable root, replays without extending, and blocks generation deletion", async () => {
    const generationId = await ready();
    const before = await value(`SELECT ${protectedState};`);
    const first = await open(generationId);
    expect(first).toMatchObject({
      budgetId: budget,
      generationId,
      requestId: id(90),
      rowCount: 2,
      imageCount: 0,
    });
    expect(first.material).toEqual(
      await value(
        `SELECT recovery_material-'budgetId'-'version'-'createdAt' FROM eb_private.backup_snapshots;`,
      ),
    );
    expect(first.root).toEqual(
      await value(
        `SELECT jsonb_build_object('id',manifest_object_id,'ciphertextBytes',(SELECT byte_size FROM public.file_objects WHERE id=g.manifest_object_id),'ciphertextSha256',manifest_sha256) FROM public.backup_generations g;`,
      ),
    );
    expect(await download(begin(generationId))).toEqual(first);
    expect(
      await download({ operation: "inspect", downloadId: first.downloadId }),
    ).toEqual(first);
    expect(
      await value(
        "SELECT jsonb_build_array((SELECT count(*) FROM eb_private.backup_downloads),(SELECT count(*) FROM public.object_pins WHERE kind='download')); ",
      ),
    ).toEqual([1, 1]);
    await sql(`BEGIN;DELETE FROM public.backup_current;
    DO $assert$ DECLARE violated text;BEGIN BEGIN DELETE FROM public.backup_generations WHERE id='${generationId}';
    EXCEPTION WHEN foreign_key_violation THEN GET STACKED DIAGNOSTICS violated=CONSTRAINT_NAME;
    IF violated='backup_downloads_held_generation_id_fkey' THEN RETURN;END IF;RAISE;END;
    RAISE EXCEPTION 'Expected exact active-download generation hold';END $assert$;ROLLBACK;`);
    expect(await value(`SELECT ${protectedState};`)).toEqual(before);
  });
  it("requires current budget ownership, active identity and instance membership without administrator bypass", async () => {
    const generationId = await ready();
    for (const actor of [2, 3, 5, 6])
      await sql(
        `BEGIN;${claims(actor)}${refuse(`PERFORM ${command(begin(generationId))}`, "42501", actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED")}ROLLBACK;`,
      );
    await sql(
      `BEGIN;SET LOCAL ROLE authenticated;${refuse(`PERFORM ${command(begin(generationId))}`, "42501", "EB_UNAUTHENTICATED")}ROLLBACK;`,
    );
    for (const [change, message] of [
      [
        `DELETE FROM auth.sessions WHERE id='${id(101)}';`,
        "EB_UNAUTHENTICATED",
      ],
      [
        `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id='${id(1)}';`,
        "EB_UNAUTHENTICATED",
      ],
      [
        `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
        "EB_MEMBERSHIP_REQUIRED",
      ],
    ] as const)
      await sql(
        `BEGIN;${change}${claims()}${refuse(`PERFORM ${command(begin(generationId))}`, "42501", message)}ROLLBACK;`,
      );
    expect((await open(generationId, id(90), 4)).state).toBe("download-ready");
    expect(
      await value("SELECT count(*)::integer FROM eb_private.backup_downloads;"),
    ).toBe(1);
  });
  it("keeps request identities personal and refuses cross-actor inspection, renewal and release", async () => {
    const generationId = await ready();
    const first = await open(generationId);
    for (const operation of ["inspect", "renew", "release"])
      expect(
        await download({ operation, downloadId: first.downloadId }, 4),
      ).toEqual({ state: "download-unavailable" });
    const second = await open(generationId, id(90), 4);
    expect(second.downloadId).not.toBe(first.downloadId);
    expect(
      await download({ operation: "inspect", downloadId: first.downloadId }),
    ).toEqual(first);
  });
  it("rejects request reuse with different targets and unavailable, pending or unreceipted generations", async () => {
    expect(await download(begin(id(99)))).toEqual({
      state: "download-unavailable",
    });
    const captured = z
      .object({ generationId: z.uuid() })
      .parse(await worker("capture"));
    expect(await download(begin(captured.generationId))).toEqual({
      state: "download-unavailable",
    });
    const generationId = await ready();
    await open(generationId);
    await sql(
      `BEGIN;${claims()}${refuse(`PERFORM ${command(begin(id(99)))}`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}ROLLBACK;`,
    );
    for (const change of [
      "DELETE FROM eb_private.backup_publications;",
      "ALTER TABLE public.backup_generations DROP CONSTRAINT ck_backup_generations_verification;UPDATE public.backup_generations SET verified_at=NULL;",
      "ALTER TABLE public.backup_generations DROP CONSTRAINT ck_backup_generations_publication;UPDATE public.backup_generations SET published_at=NULL;",
    ])
      expect(
        await value(
          `BEGIN;${change}${claims()}SELECT ${command(begin(generationId, id(91)))};ROLLBACK;`,
        ),
      ).toEqual({ state: "download-unavailable" });
    expect(
      await value("SELECT count(*)::integer FROM eb_private.backup_downloads;"),
    ).toBe(1);
  });
  it("renews the hold and root pin together, releases after budget revocation, and never revives a released request", async () => {
    const generationId = await ready();
    const first = await open(generationId);
    const before = await value(`SELECT ${protectedState};`);
    const renewed = await download({
      operation: "renew",
      downloadId: first.downloadId,
    });
    if (renewed.state !== "download-ready") throw new Error("Expected renewal");
    expect(Date.parse(renewed.expiresAt)).toBeGreaterThan(
      Date.parse(first.expiresAt),
    );
    expect(
      await value(
        `SELECT to_jsonb(d.expires_at=p.expires_at) FROM eb_private.backup_downloads d JOIN public.object_pins p ON p.download_id=d.id WHERE d.id='${first.downloadId}';`,
      ),
    ).toBe(true);
    await sql(
      `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
    );
    for (const input of [
      begin(generationId),
      { operation: "inspect", downloadId: first.downloadId },
      { operation: "renew", downloadId: first.downloadId },
    ])
      await sql(
        `BEGIN;${claims()}${refuse(`PERFORM ${command(input)}`, "42501", "EB_DENIED")}ROLLBACK;`,
      );
    const ended = {
      state: "download-ended",
      downloadId: first.downloadId,
      requestId: id(90),
    };
    expect(
      await download({ operation: "release", downloadId: first.downloadId }),
    ).toEqual(ended);
    await sql(
      `UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
    );
    for (const input of [
      begin(generationId),
      ...["inspect", "renew", "release"].map((operation) => ({
        operation,
        downloadId: first.downloadId,
      })),
    ])
      expect(await download(input)).toEqual(ended);
    expect(
      await value(
        "SELECT jsonb_build_array((SELECT count(*) FROM public.object_pins WHERE kind='download'),(SELECT count(*) FROM eb_private.backup_downloads WHERE held_generation_id IS NOT NULL));",
      ),
    ).toEqual([0, 0]);
    expect(await value(`SELECT ${protectedState};`)).toEqual(before);
    expect((await open(generationId, id(91))).downloadId).not.toBe(
      first.downloadId,
    );
  });
  it("refuses expired requests before cleanup and retains their identity after bounded expiry", async () => {
    const generationId = await ready();
    const first = await open(generationId);
    await sql(
      `UPDATE eb_private.backup_downloads SET created_at=clock_timestamp()-interval '3 minutes',expires_at=clock_timestamp()-interval '1 minute';UPDATE public.object_pins p SET created_at=d.created_at,expires_at=d.expires_at FROM eb_private.backup_downloads d WHERE p.download_id=d.id;`,
    );
    const ended = {
      state: "download-ended",
      downloadId: first.downloadId,
      requestId: id(90),
    };
    for (const input of [
      begin(generationId),
      { operation: "inspect", downloadId: first.downloadId },
      { operation: "renew", downloadId: first.downloadId },
    ])
      expect(await download(input)).toEqual(ended);
    expect(
      requireBackupDownloadExpiry(
        { limitRows: 1 },
        await value(
          `BEGIN;SET LOCAL ROLE service_role;SELECT ${expiry(1)};COMMIT;`,
        ),
      ),
    ).toEqual({ state: "downloads-expired", releasedCount: 1 });
    expect(await download(begin(generationId))).toEqual(ended);
    expect(
      await value(
        `BEGIN;SET LOCAL ROLE service_role;SELECT ${expiry(1)};COMMIT;`,
      ),
    ).toEqual({ state: "downloads-expired", releasedCount: 0 });
    expect((await open(generationId, id(91))).downloadId).not.toBe(
      first.downloadId,
    );
  });
  it("bounds expired cleanup at 256 while preserving active holds, image pins and recovery metadata", async () => {
    await sql(imageSeed);
    const generationId = await ready();
    const first = await open(generationId);
    const before = await value(`SELECT ${protectedState};`);
    await sql(
      `INSERT INTO eb_private.backup_downloads(actor_id,request_id,budget_id,generation_id,held_generation_id,created_at,expires_at) SELECT '${id(1)}',gen_random_uuid(),'${budget}','${generationId}','${generationId}',clock_timestamp()-interval '3 minutes',clock_timestamp()-interval '1 minute' FROM generate_series(1,257);INSERT INTO public.object_pins(object_id,kind,download_id,created_at,expires_at) SELECT '${first.root.id}','download',id,created_at,expires_at FROM eb_private.backup_downloads WHERE id<>'${first.downloadId}';`,
    );
    expect(
      await value(
        `BEGIN;SET LOCAL ROLE service_role;SELECT ${expiry()};COMMIT;`,
      ),
    ).toEqual({ state: "downloads-expired", releasedCount: 256 });
    expect(
      await value(
        "SELECT jsonb_build_array((SELECT count(*) FROM eb_private.backup_downloads),(SELECT count(*) FROM eb_private.backup_downloads WHERE held_generation_id IS NOT NULL),(SELECT count(*) FROM public.object_pins WHERE kind='download'));",
      ),
    ).toEqual([258, 2, 2]);
    expect(
      await value(
        `BEGIN;SET LOCAL ROLE service_role;SELECT ${expiry()};COMMIT;`,
      ),
    ).toEqual({ state: "downloads-expired", releasedCount: 1 });
    expect(
      await download({ operation: "inspect", downloadId: first.downloadId }),
    ).toEqual(first);
    expect(await value(`SELECT ${protectedState};`)).toEqual(before);
  });
  it("refuses damaged root receipts and pins without writing a lease or extending its deadline", async () => {
    const generationId = await ready();
    const first = await open(generationId);
    for (const change of [
      "DELETE FROM public.object_pins WHERE kind='download';",
      "UPDATE public.object_pins SET expires_at=expires_at+interval '1 second' WHERE kind='download';",
      `ALTER TABLE public.file_objects DISABLE TRIGGER tr_file_objects_immutable;UPDATE public.file_objects SET sha256=repeat('c',64) WHERE id='${first.root.id}';`,
      "DELETE FROM eb_private.backup_publications;",
    ])
      expect(
        await value(
          `BEGIN;${change}${claims()}SELECT set_config('synthetic.download.result',${command({ operation: "renew", downloadId: first.downloadId })}::text,true);RESET ROLE;SELECT jsonb_build_object('result',current_setting('synthetic.download.result')::jsonb,'unchanged',(SELECT expires_at='${first.expiresAt}'::timestamptz FROM eb_private.backup_downloads));ROLLBACK;`,
        ),
      ).toEqual({ result: { state: "download-unavailable" }, unchanged: true });
    expect(
      await value(
        `BEGIN;ALTER TABLE public.file_objects DISABLE TRIGGER tr_file_objects_immutable;UPDATE public.file_objects SET sha256=repeat('c',64) WHERE id='${first.root.id}';${claims()}SELECT set_config('synthetic.download.result',${command(begin(generationId, id(91)))}::text,true);RESET ROLE;SELECT jsonb_build_object('result',current_setting('synthetic.download.result')::jsonb,'leases',(SELECT count(*) FROM eb_private.backup_downloads),'pins',(SELECT count(*) FROM public.object_pins WHERE kind='download'));ROLLBACK;`,
      ),
    ).toEqual({
      result: { state: "download-unavailable" },
      leases: 1,
      pins: 1,
    });
  });
  it("rolls back renewal and release if pin persistence fails", async () => {
    const generationId = await ready();
    const first = await open(generationId);
    for (const operation of ["renew", "release"])
      await sql(
        `BEGIN;CREATE FUNCTION eb_private.synthetic_download_pin_failure() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN RAISE EXCEPTION 'SYNTHETIC_PIN_FAILURE' USING ERRCODE='P0001';END $trigger$;CREATE TRIGGER synthetic_download_pin_failure BEFORE UPDATE OR DELETE ON public.object_pins FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_download_pin_failure();${claims()}${refuse(`PERFORM ${command({ operation, downloadId: first.downloadId })}`, "P0001", "SYNTHETIC_PIN_FAILURE")}ROLLBACK;`,
      );
    expect(
      await download({ operation: "inspect", downloadId: first.downloadId }),
    ).toEqual(first);
  });
  it("rolls back a begin that finishes after its inserted deadline", async () => {
    const generationId = await ready();
    const result = z
      .object({
        result: backupDownloadLeaseResultSchema,
        leases: z.number(),
        pins: z.number(),
      })
      .parse(
        await value(`BEGIN;
  CREATE FUNCTION eb_private.synthetic_short_download() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN NEW.created_at:=clock_timestamp()-interval '1 second';NEW.expires_at:=clock_timestamp()+interval '0.2 seconds';RETURN NEW;END $trigger$;
  CREATE TRIGGER synthetic_short_download BEFORE INSERT ON eb_private.backup_downloads FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_short_download();
  CREATE FUNCTION eb_private.synthetic_slow_download_pin() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN PERFORM pg_sleep(0.3);RETURN NEW;END $trigger$;
  CREATE TRIGGER synthetic_slow_download_pin AFTER INSERT ON public.object_pins FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_slow_download_pin();
  ${claims()}SELECT set_config('synthetic.download.result',${command(begin(generationId))}::text,true);RESET ROLE;SELECT jsonb_build_object('result',current_setting('synthetic.download.result')::jsonb,'leases',(SELECT count(*) FROM eb_private.backup_downloads),'pins',(SELECT count(*) FROM public.object_pins WHERE kind='download'));ROLLBACK;`),
      );
    expect(result.result.state).toBe("download-ended");
    expect(result.leases).toBe(0);
    expect(result.pins).toBe(0);
    expect((await open(generationId)).state).toBe("download-ready");
  });
  it("cannot extend an old lease after expiry during the renewal write", async () => {
    const generationId = await ready();
    const first = await open(generationId);
    expect(
      await value(`BEGIN;UPDATE eb_private.backup_downloads SET created_at=clock_timestamp()-interval '1 second',expires_at=clock_timestamp()+interval '0.2 seconds';UPDATE public.object_pins p SET created_at=d.created_at,expires_at=d.expires_at FROM eb_private.backup_downloads d WHERE p.download_id=d.id;
  SELECT set_config('synthetic.download.old',(SELECT expires_at::text FROM eb_private.backup_downloads),true);
  CREATE FUNCTION eb_private.synthetic_slow_download_pin() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN PERFORM pg_sleep(0.3);RETURN NEW;END $trigger$;
  CREATE TRIGGER synthetic_slow_download_pin AFTER UPDATE ON public.object_pins FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_slow_download_pin();
  ${claims()}SELECT set_config('synthetic.download.result',${command({ operation: "renew", downloadId: first.downloadId })}::text,true);RESET ROLE;
  SELECT jsonb_build_object('result',current_setting('synthetic.download.result')::jsonb,'unchanged',(SELECT d.expires_at=current_setting('synthetic.download.old')::timestamptz AND p.expires_at=d.expires_at FROM eb_private.backup_downloads d JOIN public.object_pins p ON p.download_id=d.id));ROLLBACK;`),
    ).toEqual({
      result: {
        state: "download-ended",
        downloadId: first.downloadId,
        requestId: id(90),
      },
      unchanged: true,
    });
  });
  it("exposes only strict authenticated operations and service expiry, never private tables or projection", async () => {
    const generationId = await ready();
    for (const role of ["anon", "service_role"])
      await sql(
        `SET ROLE ${role};${denied(`SELECT ${command(begin(generationId))}`)}`,
      );
    for (const role of ["anon", "authenticated"])
      await sql(`SET ROLE ${role};${denied(`SELECT ${expiry()}`)}`);
    for (const role of ["anon", "authenticated", "service_role"])
      for (const statement of [
        "SELECT * FROM eb_private.backup_downloads",
        `SELECT eb_private.fn_backup_download_payload('${id(99)}')`,
        `INSERT INTO eb_private.backup_downloads(actor_id,request_id,budget_id,generation_id,expires_at) VALUES('${id(1)}','${id(90)}','${budget}','${generationId}',clock_timestamp()+interval '1 minute')`,
      ])
        await sql(`SET ROLE ${role};${denied(statement)}`);
    for (const input of [
      null,
      {},
      { ...begin(generationId), actorId: id(1) },
      { ...begin(generationId), generationId: "bad" },
      { ...begin(generationId), requestId: null },
      { operation: "inspect", downloadId: id(90), budgetId: budget },
      { operation: "release", downloadId: "bad" },
      { operation: "delete", downloadId: id(90) },
    ])
      await sql(
        `BEGIN;${claims()}${refuse(`PERFORM ${command(input)}`, "22023", "EB_INVALID_INPUT")}ROLLBACK;`,
      );
    for (const input of [
      null,
      {},
      { limitRows: 0 },
      { limitRows: 257 },
      { limitRows: 1.5 },
      { limitRows: "1" },
      { limitRows: 1, actorId: id(1) },
    ])
      await sql(
        `BEGIN;SET LOCAL ROLE service_role;${refuse(`PERFORM public.fn_backup_download_expire(${json(input)})`, "22023", "EB_INVALID_INPUT")}ROLLBACK;`,
      );
    expect(
      await value("SELECT count(*)::integer FROM eb_private.backup_downloads;"),
    ).toBe(0);
  });
  it("retains both prior and current recovery generations through independent download holds", async () => {
    const previous = await ready();
    const old = await open(previous);
    const nextClaim = { jobId: id(85), claimToken: id(86), claimFence: 1 };
    await sql(
      `INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,attempts,fence,lease_token,heartbeat_at,lease_expires_at) SELECT '${nextClaim.jobId}',actor_id,scope_kind,scope_id,kind,'synthetic-next-download',input_revision,'running',1,1,'${nextClaim.claimToken}',clock_timestamp(),clock_timestamp()+interval '3 minutes' FROM public.jobs WHERE id='${job}';INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${nextClaim.jobId}',1,1);`,
    );
    const current = await ready(nextClaim);
    const newer = await open(current, id(91));
    const before = await value(`SELECT ${protectedState};`);
    expect(
      await download({ operation: "inspect", downloadId: old.downloadId }),
    ).toEqual(old);
    expect(
      await download({ operation: "inspect", downloadId: newer.downloadId }),
    ).toEqual(newer);
    await download({ operation: "release", downloadId: old.downloadId });
    expect(await value(`SELECT ${protectedState};`)).toEqual(before);
    expect(
      await download({ operation: "inspect", downloadId: newer.downloadId }),
    ).toEqual(newer);
    expect(
      await value("SELECT to_jsonb(generation_id) FROM public.backup_current;"),
    ).toBe(current);
  });
  it("rechecks the deadline after result projection and returns no expired recovery material", async () => {
    const generationId = await ready();
    const first = await open(generationId);
    expect(
      await value(`BEGIN;
    UPDATE eb_private.backup_downloads SET created_at=clock_timestamp()-interval '1 second',expires_at=clock_timestamp()+interval '0.2 seconds';UPDATE public.object_pins p SET created_at=d.created_at,expires_at=d.expires_at FROM eb_private.backup_downloads d WHERE p.download_id=d.id;
    ALTER FUNCTION eb_private.fn_backup_download_payload(uuid) RENAME TO synthetic_original_download_payload;
    CREATE FUNCTION eb_private.fn_backup_download_payload(target_download uuid) RETURNS jsonb LANGUAGE plpgsql AS $function$ DECLARE result jsonb;BEGIN result:=eb_private.synthetic_original_download_payload(target_download);PERFORM pg_sleep(0.3);RETURN result;END $function$;
    ${claims()}SELECT ${command({ operation: "inspect", downloadId: first.downloadId })};ROLLBACK;`),
    ).toEqual({
      state: "download-ended",
      downloadId: first.downloadId,
      requestId: id(90),
    });
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`serializes download begin against ownership revocation at ${isolation}`, async () => {
      const generationId = await ready();
      const outputs = await synchronizedSql(database, isolation, [
        {
          prepare: "",
          run: `${claims()}DO $race$ BEGIN PERFORM ${command(begin(generationId))};PERFORM set_config('synthetic.download.race','opened',true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.download.race','retry',true);WHEN insufficient_privilege THEN IF SQLERRM<>'EB_DENIED' THEN RAISE;END IF;PERFORM set_config('synthetic.download.race','denied',true);END $race$;SELECT current_setting('synthetic.download.race')`,
        },
        {
          prepare: "",
          run: `DO $race$ BEGIN UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';PERFORM set_config('synthetic.download.race','revoked',true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.download.race','retry',true);END $race$;SELECT current_setting('synthetic.download.race')`,
        },
      ]);
      expect(["opened", "retry", "denied"]).toContain(outputs[0]);
      expect(["revoked", "retry"]).toContain(outputs[1]);
      expect(
        await value(
          "SELECT count(*)::integer FROM eb_private.backup_downloads;",
        ),
      ).toBe(outputs[0] === "opened" ? 1 : 0);
      if (outputs[1] === "revoked")
        await sql(
          `BEGIN;${claims()}${refuse(`PERFORM ${command(begin(generationId))}`, "42501", "EB_DENIED")}ROLLBACK;`,
        );
    });

    it(`serializes duplicate begin at ${isolation} with one committed identity`, async () => {
      const generationId = await ready();
      const outputs = await synchronizedSql(
        database,
        isolation,
        [0, 1].map(() => ({
          prepare: "",
          run: `${claims()}DO $race$ BEGIN PERFORM set_config('synthetic.download.race',${command(begin(generationId))}::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.download.race','{"state":"retry"}',true);END $race$;SELECT current_setting('synthetic.download.race')`,
        })),
      );
      const results = outputs.map((output) =>
        z
          .union([
            backupDownloadLeaseResultSchema,
            z.strictObject({ state: z.literal("retry") }),
          ])
          .parse(JSON.parse(output)),
      );
      const final = await open(generationId);
      expect(results.some((result) => result.state === "download-ready")).toBe(
        true,
      );
      for (const result of results)
        if (result.state !== "retry") expect(result).toEqual(final);
      expect(
        await value(
          "SELECT jsonb_build_array((SELECT count(*) FROM eb_private.backup_downloads),(SELECT count(*) FROM public.object_pins WHERE kind='download'));",
        ),
      ).toEqual([1, 1]);
    });
    it(`serializes renew and release at ${isolation} without resurrecting a released hold`, async () => {
      const generationId = await ready();
      const first = await open(generationId);
      const outputs = await synchronizedSql(
        database,
        isolation,
        ["renew", "release"].map((operation) => ({
          prepare: "",
          run: `${claims()}DO $race$ BEGIN PERFORM set_config('synthetic.download.race',${command({ operation, downloadId: first.downloadId })}::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.download.race','{"state":"retry"}',true);END $race$;SELECT current_setting('synthetic.download.race')`,
        })),
      );
      for (const output of outputs)
        z.union([
          backupDownloadLeaseResultSchema,
          z.strictObject({ state: z.literal("retry") }),
        ]).parse(JSON.parse(output));
      const ended = {
        state: "download-ended",
        downloadId: first.downloadId,
        requestId: id(90),
      };
      expect(
        await download({ operation: "release", downloadId: first.downloadId }),
      ).toEqual(ended);
      expect(
        await download({ operation: "renew", downloadId: first.downloadId }),
      ).toEqual(ended);
      expect(
        await value(
          "SELECT count(*)::integer FROM public.object_pins WHERE kind='download';",
        ),
      ).toBe(0);
    });
  }
});
