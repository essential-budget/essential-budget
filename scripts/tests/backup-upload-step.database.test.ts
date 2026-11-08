import { backupCapacityMetrics } from "./backup-capacity-fixture.js";
import {
  backupJobRequestSchema,
  backupJobResultSchema,
} from "../../packages/core/src/backup-job.js";
import { createHostedBackupJob } from "../../packages/platform/src/server/hosted-backup-job.js";
import { runBackupJobStep } from "../../packages/platform/src/server/backup-job-step.js";
import { dispatchJob } from "../../packages/platform/src/server/job-dispatch.js";
import { backupDiscardRequestSchema } from "../../packages/core/src/backup-discard.js";
import { createHostedBackupRetention } from "../../packages/platform/src/server/hosted-backup-retention.js";
import { backupRetirementRequestSchema } from "../../packages/core/src/backup-retirement.js";
import { createHostedBackupObjectCleanup } from "../../packages/platform/src/server/hosted-backup-object-cleanup.js";
import { runBackupObjectCleanup } from "../../packages/platform/src/server/backup-object-cleanup-step.js";
import { backupCleanupRequestSchema } from "../../packages/core/src/backup-object-cleanup.js";
import { createHostedBackupMaintenance } from "../../packages/platform/src/server/hosted-backup-maintenance.js";
import { backupMaintenanceRequestSchema } from "../../packages/core/src/backup-maintenance.js";
import { createRequire } from "node:module";
import {
  initializeImageValidator,
  validateImageBytes,
} from "../../packages/platform/src/server/image-validation.js";
import { runBackupImageStep } from "../../packages/platform/src/server/backup-image-step.js";
import {
  catalogResultSchema,
  decodePreparedCatalog,
} from "../../packages/core/src/backup-catalog-work.js";
import { runCatalogUploadStep } from "../../packages/platform/src/server/backup-catalog-step.js";
import { z } from "zod";
import { snapshotUploadDescriptorSchema } from "../../packages/core/src/backup-upload.js";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { requireBackupDownloadLease } from "../../packages/core/src/backup-download-lease.js";
import { budget, fixture, id, json, claims } from "./mutation-fixture.js";
import { seed, job, token } from "./backup-snapshot-fixture.js";
import { createPortableCryptoFixture } from "../../packages/platform/tests/portable-crypto-fixture.js";
import { createHostedBackupWorker } from "../../packages/platform/src/server/hosted-backup-worker.js";
import { backupWorkerRequestSchema } from "../../packages/core/src/backup-worker.js";
import { runSnapshotUploadStep } from "../../packages/platform/src/server/backup-upload-step.js";
import { decodeSnapshotUploadContext } from "../../packages/core/src/backup-upload-context.js";
import { platformError } from "../../packages/core/src/errors.js";
const claim = { jobId: job, claimToken: token, claimFence: 1 };
const args = `'${job}','${token}',1`;
const parse = (value: string): unknown =>
  JSON.parse(value.split("\n").at(-1) ?? "");

describe("production upload step with durable PostgreSQL receipts and bounded Storage", () => {
  let database: DisposableDatabase;
  let crypto: Awaited<ReturnType<typeof createPortableCryptoFixture>>;
  const sql = (statement: string) =>
    database.sql("\\set QUIET on\n" + statement);
  const value = async (statement: string) => parse(await sql(statement));
  const source = async () =>
    decodeSnapshotUploadContext(
      await value(`SELECT eb_private.fn_backup_upload_context(${args});`),
    );
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
    await sql(fixture);
    crypto = await createPortableCryptoFixture();
    const requirePlatform = createRequire(
      new URL("../../packages/platform/package.json", import.meta.url),
    );
    await initializeImageValidator(
      readFileSync(
        requirePlatform.resolve("@imagemagick/magick-wasm/magick.wasm"),
      ),
    );
  });
  beforeEach(async () => {
    await sql(`BEGIN; ${seed} UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '3 minutes';
      UPDATE eb_private.budget_recovery_keys SET key_id=(${json(crypto.material)}->>'keyId')::uuid,
        recipient=${json(crypto.material)}->>'recipient',encrypted_identity=${json(crypto.material)}->>'encryptedIdentity'; COMMIT;`);
  });
  afterEach(async () => {
    await sql(`DELETE FROM public.object_pins WHERE kind='download'; DELETE FROM eb_private.backup_downloads; DELETE FROM eb_private.backup_retirements; DELETE FROM public.backup_current; DELETE FROM public.backup_generations; DELETE FROM eb_private.backup_object_cleanup; DELETE FROM public.job_attempts; DELETE FROM public.jobs;
      DELETE FROM eb_private.budget_recovery_keys; DELETE FROM public.file_objects; DELETE FROM public.import_batches; DELETE FROM public.accounts;
      UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id='${id(1)}';`);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  function harness(lease = claim, saved = new Map<string, Uint8Array>()) {
    const images = new Map<
      string,
      { bytes: Uint8Array<ArrayBuffer>; mimeType: string }
    >();
    const lostReplies = new Set<string>();
    const imageReads: string[] = [];
    const methods: string[] = [];
    const controller = new AbortController();
    const ports = createHostedBackupWorker(
      {
        projectReference: "a".repeat(20),
        publishableKey: "sb_publishable_" + "p".repeat(32),
        secretKey: "sb_secret_" + "s".repeat(32),
        timeoutMs: 5000,
      },
      {
        now: () => 0,
        newId: randomUUID,
        async fetch(url, request) {
          if (url.endsWith("/rest/v1/rpc/fn_backup_worker")) {
            expect(request.method).toBe("POST");
            if (typeof request.body !== "string")
              throw new Error("Expected JSON worker request");
            const body = z
              .strictObject({ request: backupWorkerRequestSchema })
              .parse(JSON.parse(request.body));
            const result = await value(
              `BEGIN; SET LOCAL ROLE service_role; SELECT public.fn_backup_worker(${json(body.request)}); COMMIT;`,
            );
            if (lostReplies.delete(body.request.operation))
              throw new Error("Synthetic lost committed worker reply");
            const response = new Response(JSON.stringify(result), {
              headers: { "content-type": "application/json" },
            });
            Object.defineProperty(response, "url", { value: url });
            return response;
          }
          if (url.includes("/eb-images/")) {
            const objectId = url.slice(url.lastIndexOf("/") + 1);
            imageReads.push(objectId);
            const image = images.get(objectId);
            const response = image
              ? new Response(image.bytes.slice().buffer, {
                  headers: { "content-type": image.mimeType },
                })
              : new Response(JSON.stringify({ code: "NoSuchKey" }), {
                  status: 404,
                  headers: { "content-type": "application/json" },
                });
            Object.defineProperty(response, "url", { value: url });
            return response;
          }
          methods.push(request.method!);
          const key = url.slice(url.indexOf("eb-backups/") + 11);
          let body: ConstructorParameters<typeof Response>[0];
          let status = 200;
          let contentType = "application/json";
          if (request.method === "POST") {
            if (!(request.body instanceof ArrayBuffer))
              throw new Error("Expected binary upload");
            expect(saved.has(key)).toBe(false);
            saved.set(key, new Uint8Array(request.body));
            body = JSON.stringify({ Key: "eb-backups/" + key });
          } else {
            const bytes = saved.get(key);
            if (bytes) {
              body = new Uint8Array(bytes).buffer;
              contentType = "application/octet-stream";
            } else {
              body = JSON.stringify({ code: "NoSuchKey" });
              status = 404;
            }
          }
          const response = new Response(body, {
            status,
            headers: { "content-type": contentType },
          });
          Object.defineProperty(response, "url", { value: url });
          return response;
        },
      },
      controller.signal,
    );
    const cleanupMethods: string[] = [];
    const cleanupPorts = createHostedBackupObjectCleanup(
      {
        projectReference: "a".repeat(20),
        publishableKey: "sb_publishable_" + "p".repeat(32),
        secretKey: "sb_secret_" + "s".repeat(32),
        timeoutMs: 5000,
      },
      {
        now: () => 0,
        async fetch(url, input) {
          cleanupMethods.push(input.method!);
          let body: ConstructorParameters<typeof Response>[0];
          let status = 200;
          let mime = "application/json";
          if (url.endsWith("/rest/v1/rpc/fn_backup_object_cleanup")) {
            if (typeof input.body !== "string")
              throw new Error("Expected JSON cleanup request");
            const request = z
              .strictObject({ request: backupCleanupRequestSchema })
              .parse(JSON.parse(input.body)).request;
            const result = await value(
              `BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_backup_object_cleanup(${json(request)});COMMIT;`,
            );
            if (lostReplies.delete("cleanup-" + request.operation))
              throw new Error("Synthetic lost committed cleanup reply");
            body = JSON.stringify(result);
          } else if (input.method === "DELETE") {
            expect(url).toBe(
              `https://${"a".repeat(20)}.supabase.co/storage/v1/object/eb-backups`,
            );
            const request = z
              .strictObject({ prefixes: z.array(z.string()).length(1) })
              .parse(JSON.parse(String(input.body)));
            const key = request.prefixes[0]!;
            saved.delete(key);
            if (lostReplies.delete("cleanup-delete"))
              throw new Error("Synthetic lost committed backup deletion");
            body = JSON.stringify([{ name: key, bucket_id: "eb-backups" }]);
          } else {
            expect(input.method).toBe("GET");
            const prefix = `https://${"a".repeat(20)}.supabase.co/storage/v1/object/authenticated/eb-backups/`;
            expect(url.startsWith(prefix)).toBe(true);
            const bytes = saved.get(url.slice(prefix.length));
            if (bytes) {
              body = bytes.slice().buffer;
              mime = "application/octet-stream";
            } else {
              body = JSON.stringify({ code: "NoSuchKey" });
              status = 404;
            }
          }
          const response = new Response(body, {
            status,
            headers: { "content-type": mime },
          });
          Object.defineProperty(response, "url", { value: url });
          return response;
        },
      },
      controller.signal,
    );
    // Bound each fixture SQL reply below its 1 MiB pipe ceiling while the
    // production coordinator still assembles and encrypts full 4 MiB parts.
    const read = ports.read;
    ports.read = (request) =>
      read({
        ...request,
        limitBytes: Math.min(request.limitBytes, 512 * 1024),
      });
    const jobStep = createHostedBackupJob(
      {
        projectReference: "a".repeat(20),
        publishableKey: "sb_publishable_" + "p".repeat(32),
        secretKey: "sb_secret_" + "s".repeat(32),
        timeoutMs: 5000,
      },
      {
        now: () => 0,
        wallNow: Date.now,
        async fetch(url, input) {
          if (
            url ===
            `https://${"a".repeat(20)}.supabase.co/customer/v1/privileged/metrics`
          ) {
            expect(input.method).toBe("GET");
            expect(new Headers(input.headers).get("authorization")).toBe(
              "Basic " + btoa("username:sb_secret_" + "s".repeat(32)),
            );
            const response = new Response(
              backupCapacityMetrics("a".repeat(20), Date.now()),
              { headers: { "content-type": "text/plain" } },
            );
            Object.defineProperty(response, "url", { value: url });
            return response;
          }
          expect(url).toBe(
            `https://${"a".repeat(20)}.supabase.co/rest/v1/rpc/fn_backup_job`,
          );
          if (typeof input.body !== "string")
            throw new Error("Expected fenced job request");
          const request = z
            .strictObject({ request: backupJobRequestSchema })
            .parse(JSON.parse(input.body)).request;
          const result = backupJobResultSchema.parse(
            await value(
              `BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_backup_job(${json(request)});COMMIT;`,
            ),
          );
          if (
            lostReplies.delete("job-" + result.state) ||
            lostReplies.delete("job-" + request.operation)
          )
            throw new Error("Synthetic lost committed job reply");
          const response = Response.json(result);
          Object.defineProperty(response, "url", { value: url });
          return response;
        },
      },
      controller.signal,
    );
    return {
      ports,
      jobStep,
      controller,
      saved,
      methods,
      images,
      imageReads,
      lostReplies,
      cleanupMethods,
      cleanup: () => runBackupObjectCleanup(cleanupPorts, controller.signal),
      image: () => runBackupImageStep(lease, ports.images, controller.signal),
      run: () => runSnapshotUploadStep(lease, ports, controller.signal),
      catalog: () =>
        runCatalogUploadStep(lease, ports.catalog, controller.signal),
    };
  }
  const completeData = async (h: ReturnType<typeof harness>, lease = claim) => {
    expect(await h.ports.capture(lease)).toMatchObject({
      state: "snapshot-ready",
    });
    for (let n = 0; n < 10; n++) {
      const reply = await h.run();
      if (reply.state === "data-complete") return;
      expect(reply.state).toBe("upload-verified");
    }
    throw new Error("Synthetic data bound exceeded");
  };
  it("recovers 502 immutable records with lost upload and committed verification replies", async () => {
    await sql(`INSERT INTO public.accounts(budget_id,name,balance,type) SELECT '${budget}','Synthetic coordinated '||n,n,'checking' FROM generate_series(1,500) n;
      `);
    const h = harness();
    expect(await h.ports.capture(claim)).toMatchObject({
      state: "snapshot-ready",
      rowCount: 502,
    });
    await sql("UPDATE public.accounts SET name='Changed after capture '||id;");
    const upload = h.ports.storage.upload;
    h.ports.storage.upload = async (...args) => {
      await upload(...args);
      throw new Error("Synthetic lost upload reply");
    };
    let position = 0;
    for (;;) {
      const result = await h.run();
      if (result.state === "data-complete") break;
      expect(result.state).toBe("upload-verified");
      if (!("descriptor" in result)) throw new Error("Expected actual receipt");
      expect(
        await crypto.recoverSummary(
          h.saved.get(
            `${result.descriptor.generationId}/${result.descriptor.id}.age`,
          )!,
        ),
      ).toEqual({
        bytes: result.descriptor.plaintextBytes,
        sha256: result.descriptor.plaintextSha256,
      });
      position++;
      expect(position).toBeLessThanOrEqual(3);
      if (position === 2) {
        const verify = h.ports.verify;
        h.ports.verify = async (...args) => {
          await verify(...args);
          throw new Error("Synthetic lost verification reply");
        };
        await expect(h.run()).rejects.toEqual(
          platformError("transport_outcome_unknown"),
        );
        position++;
      }
    }
    expect(position).toBe(3);
    const receipts = z
      .array(snapshotUploadDescriptorSchema)
      .parse(
        await value(
          "SELECT jsonb_agg(descriptor ORDER BY position) FROM eb_private.backup_upload_parts WHERE state='verified';",
        ),
      );
    expect(receipts.reduce((sum, part) => sum + part.rows, 0)).toBe(502);
    for (const part of receipts)
      expect(
        await crypto.recoverSummary(
          h.saved.get(`${part.generationId}/${part.id}.age`)!,
        ),
      ).toEqual({ bytes: part.plaintextBytes, sha256: part.plaintextSha256 });
    expect(h.methods).toEqual(["POST", "GET", "POST", "GET", "POST", "GET"]);
    expect(await source()).toMatchObject({
      state: "upload-context",
      partCount: 3,
      completedRows: 502,
      rowCount: 502,
      cursor: null,
      pending: null,
    });
    expect(
      await value("SELECT to_jsonb(count(*)) FROM public.backup_current;"),
    ).toBe(0);
    expect(
      await value(
        "SELECT to_jsonb(count(*)) FROM public.backup_generations WHERE state='pending';",
      ),
    ).toBe(1);
  });
  it("uploads and independently decrypts a full 4 MiB zero-completion fragment before continuation", async () => {
    await sql(`INSERT INTO public.import_batches(budget_id,source_account_key,source_kind,currency,options)
      VALUES('${budget}','synthetic-coordinator-large','manual','JPY',jsonb_build_object('value',repeat('x',5*1024*1024)));`);
    const h = harness();
    expect(await h.ports.capture(claim)).toMatchObject({
      state: "snapshot-ready",
      rowCount: 3,
    });
    let parts = 0,
      fragment = false;
    for (;;) {
      const result = await h.run();
      if (result.state === "data-complete") break;
      if (result.state !== "upload-verified")
        throw new Error("Expected verified bounded part");
      const descriptor = result.descriptor;
      expect(
        await crypto.recoverSummary(
          h.saved.get(`${descriptor.generationId}/${descriptor.id}.age`)!,
        ),
      ).toEqual({
        bytes: descriptor.plaintextBytes,
        sha256: descriptor.plaintextSha256,
      });
      if (descriptor.plaintextBytes === 4194304) {
        expect(descriptor.rows).toBe(0);
        fragment = true;
      }
      parts++;
      expect(parts).toBeLessThanOrEqual(4);
    }
    expect(fragment).toBe(true);
    expect(parts).toBe(4);
    expect(await source()).toMatchObject({
      completedRows: 3,
      rowCount: 3,
      partCount: 4,
      cursor: null,
    });
  });
  it("retains an uncertain reservation, abandons absent bytes and preserves the old opaque identity", async () => {
    const h = harness();
    expect(await h.ports.capture(claim)).toMatchObject({
      state: "snapshot-ready",
      rowCount: 2,
    });
    const reserve = h.ports.reserve;
    let first = true;
    h.ports.reserve = async (...args) => {
      const result = await reserve(...args);
      if (first) {
        first = false;
        throw new Error("Synthetic lost reservation reply");
      }
      return result;
    };
    await expect(h.run()).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    expect(h.methods).toEqual([]);
    expect((await h.run()).state).toBe("upload-abandoned");
    expect((await h.run()).state).toBe("upload-verified");
    expect(
      await value(
        "SELECT jsonb_object_agg(state,n) FROM (SELECT state,count(*) AS n FROM eb_private.backup_upload_parts GROUP BY state) q;",
      ),
    ).toEqual({ abandoned: 1, verified: 1 });
    expect(h.methods).toEqual(["GET", "POST", "GET"]);
  });
  it("refuses verification after current ownership is revoked during upload", async () => {
    const h = harness();
    expect(await h.ports.capture(claim)).toMatchObject({
      state: "snapshot-ready",
      rowCount: 2,
    });
    const upload = h.ports.storage.upload;
    h.ports.storage.upload = async (...args) => {
      await upload(...args);
      await sql(
        `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
      );
    };
    expect(await h.run()).toEqual({ state: "denied" });
    expect(
      await value(
        "SELECT jsonb_build_object('parts',part_count,'rows',completed_rows,'bytes',completed_bytes) FROM eb_private.backup_upload_progress;",
      ),
    ).toEqual({ parts: 0, rows: 0, bytes: 0 });
    expect(
      await value(
        "SELECT to_jsonb(state) FROM eb_private.backup_upload_parts;",
      ),
    ).toBe("reserved");
    expect(h.saved.size).toBe(1);
  });
  it("completes real SQL data, page and root encryption despite lost upload and committed catalog replies", async () => {
    await sql(
      `INSERT INTO public.accounts(budget_id,name,balance,type) SELECT '${budget}','Synthetic catalog '||n,n,'checking' FROM generate_series(1,10) n;`,
    );
    const h = harness();
    expect(await h.catalog()).toEqual({ state: "capture-required" });
    await h.ports.capture(claim);
    expect(await h.catalog()).toEqual({ state: "data-required" });
    await completeData(h);
    const page = await decodePreparedCatalog(
      await h.ports.catalog.prepare(claim),
    );
    expect(page.body).toMatchObject({
      position: 1,
      entries: [
        { kind: "data", entity: "account" },
        { kind: "data", entity: "budget" },
        { kind: "data", entity: "budget-guard" },
      ],
    });
    const upload = h.ports.catalog.storage.upload;
    h.ports.catalog.storage.upload = async (...args) => {
      await upload(...args);
      throw new Error("Synthetic lost catalog upload reply");
    };
    const verified = await h.catalog();
    expect(verified).toMatchObject({
      state: "catalog-verified",
      id: page.work.id,
      position: 1,
    });
    expect(
      await crypto.recoverSummary(
        h.saved.get(`${page.work.generationId}/${page.work.id}.age`)!,
      ),
    ).toEqual({
      bytes: page.work.plaintextBytes,
      sha256: page.work.plaintextSha256,
    });
    const root = await decodePreparedCatalog(
      await h.ports.catalog.prepare(claim),
    );
    expect(root.body).toMatchObject({
      rowCount: 12,
      dataPartCount: 3,
      imageCount: 0,
      firstPage: { id: page.work.id },
    });
    const verify = h.ports.catalog.verify;
    h.ports.catalog.verify = async (...args) => {
      await verify(...args);
      throw new Error("Synthetic lost committed catalog verification");
    };
    await expect(h.catalog()).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    const done = catalogResultSchema.parse(await h.catalog());
    expect(done).toMatchObject({
      state: "catalog-complete",
      generationId: root.work.generationId,
      root: { id: root.work.id },
    });
    expect(
      await crypto.recoverSummary(
        h.saved.get(`${root.work.generationId}/${root.work.id}.age`)!,
      ),
    ).toEqual({
      bytes: root.work.plaintextBytes,
      sha256: root.work.plaintextSha256,
    });
    expect(h.methods).toEqual(
      Array.from({ length: 5 }, () => ["POST", "GET"]).flat(),
    );
    expect(
      await value(
        `SELECT jsonb_build_object('catalogs',(SELECT count(*) FROM eb_private.backup_catalog_objects WHERE state='verified'),'plaintext',(SELECT count(*) FROM eb_private.backup_catalog_objects WHERE plaintext IS NOT NULL),'current',(SELECT count(*) FROM public.backup_current),'pending',(SELECT count(*) FROM public.backup_generations WHERE state='pending'));`,
      ),
    ).toEqual({ catalogs: 2, plaintext: 0, current: 0, pending: 1 });
  });
  it("reconciles an uncertain SQL catalog reservation with a fresh identity after proven absence", async () => {
    const h = harness();
    await completeData(h);
    h.methods.length = 0;
    const reserve = h.ports.catalog.reserve;
    let lost = true;
    h.ports.catalog.reserve = async (...args) => {
      const reply = await reserve(...args);
      if (lost) {
        lost = false;
        throw new Error("Synthetic lost catalog reservation");
      }
      return reply;
    };
    await expect(h.catalog()).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    expect(h.methods).toEqual([]);
    const abandoned = await h.catalog();
    expect(abandoned.state).toBe("catalog-abandoned");
    const verified = await h.catalog();
    expect(verified.state).toBe("catalog-verified");
    if (!("id" in abandoned) || !("id" in verified))
      throw new Error("Expected durable catalog identities");
    expect(verified.id).not.toBe(abandoned.id);
    expect(h.methods).toEqual(["GET", "POST", "GET"]);
    expect(
      await value(
        `SELECT jsonb_object_agg(state,n) FROM (SELECT state,count(*) AS n FROM eb_private.backup_catalog_objects GROUP BY state) q;`,
      ),
    ).toEqual({ abandoned: 1, verified: 1 });
  });
  for (const [change, state] of [
    [
      `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
      "denied",
    ],
    [
      "UPDATE public.jobs SET cancel_requested_at=clock_timestamp();",
      "cancelled",
    ],
    ["UPDATE public.jobs SET lease_token=gen_random_uuid();", "lease-lost"],
  ])
    it(`leaves catalog bytes reserved when upload is followed by ${state}`, async () => {
      const h = harness();
      await completeData(h);
      h.methods.length = 0;
      const upload = h.ports.catalog.storage.upload;
      h.ports.catalog.storage.upload = async (...args) => {
        await upload(...args);
        await sql(change!);
      };
      expect(await h.catalog()).toEqual({ state });
      expect(
        await value(
          `SELECT jsonb_build_object('state',(SELECT state FROM eb_private.backup_catalog_objects),'position',(SELECT next_position FROM eb_private.backup_catalog_progress),'current',(SELECT count(*) FROM public.backup_current));`,
        ),
      ).toEqual({ state: "reserved", position: 1, current: 0 });
      expect(h.methods).toEqual(["POST", "GET"]);
    });
  it("publishes actual encrypted data/catalogs and a decoded pinned image despite lost committed replies", async () => {
    const picture = await validateImageBytes(
      new Uint8Array(
        readFileSync(
          new URL(
            "../../packages/platform/tests/fixtures/images/rgb.png",
            import.meta.url,
          ),
        ),
      ),
      "image/png",
    );
    const imageId = id(93),
      meta = picture.metadata;
    await sql(
      `INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at) VALUES('${imageId}','${budget}','image','confirmed',${json(meta)}->>'mimeType',${json(meta)}->>'sha256',(${json(meta)}->>'byteSize')::bigint,(${json(meta)}->>'width')::integer,(${json(meta)}->>'height')::integer,clock_timestamp());`,
    );
    const h = harness();
    h.images.set(imageId, { bytes: picture.bytes, mimeType: meta.mimeType });
    await completeData(h);
    let complete: ReturnType<typeof catalogResultSchema.parse> | undefined;
    for (let step = 0; step < 3; step++) {
      const result = catalogResultSchema.parse(await h.catalog());
      if (result.state === "catalog-complete") {
        complete = result;
        break;
      }
      expect(result.state).toBe("catalog-verified");
    }
    if (complete?.state !== "catalog-complete")
      throw new Error("Expected complete production catalog");
    expect(await h.ports.publish(claim)).toEqual({ state: "image-required" });
    h.lostReplies.add("image-verify");
    await expect(h.image()).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    expect(await h.image()).toEqual({
      state: "images-complete",
      generationId: complete.generationId,
      imageCount: 1,
    });
    h.lostReplies.add("publish");
    await expect(h.ports.publish(claim)).rejects.toThrow(
      "transport_outcome_unknown",
    );
    expect(await h.ports.publish(claim)).toEqual({
      state: "generation-published",
      generationId: complete.generationId,
      previousGenerationId: null,
      root: complete.root,
    });
    const receipts = z
      .array(
        z.strictObject({
          id: z.uuid(),
          generationId: z.uuid(),
          plaintextBytes: z.number(),
          plaintextSha256: z.string(),
        }),
      )
      .parse(
        await value(`SELECT jsonb_agg(value) FROM (
      SELECT jsonb_build_object('id',id,'generationId',generation_id,'plaintextBytes',descriptor->'plaintextBytes','plaintextSha256',descriptor->'plaintextSha256') AS value FROM eb_private.backup_upload_parts WHERE state='verified'
      UNION ALL SELECT jsonb_build_object('id',id,'generationId',generation_id,'plaintextBytes',plaintext_bytes,'plaintextSha256',plaintext_sha256) FROM eb_private.backup_catalog_objects WHERE state='verified') q;`),
      );
    expect(receipts).toHaveLength(5);
    for (const receipt of receipts)
      expect(
        await crypto.recoverSummary(
          h.saved.get(`${receipt.generationId}/${receipt.id}.age`)!,
        ),
      ).toEqual({
        bytes: receipt.plaintextBytes,
        sha256: receipt.plaintextSha256,
      });
    expect(h.methods).toEqual(
      Array.from({ length: 5 }, () => ["POST", "GET"]).flat(),
    );
    expect(h.imageReads).toEqual([imageId]);
    expect(
      await value(
        `SELECT jsonb_build_object('state',g.state,'version',g.version,'current',c.generation_id,'images',(SELECT verified_count FROM eb_private.backup_image_progress),'pins',(SELECT count(*) FROM public.object_pins),'receipts',(SELECT count(*) FROM eb_private.backup_publications),'rows',(SELECT count(*) FROM eb_private.backup_snapshot_rows)) FROM public.backup_generations g JOIN public.backup_current c ON c.generation_id=g.id;`,
      ),
    ).toEqual({
      state: "published",
      version: 2,
      current: complete.generationId,
      images: 1,
      pins: 1,
      receipts: 1,
      rows: 3,
    });
    const recoveryState = `jsonb_build_object('header',(SELECT to_jsonb(s) FROM eb_private.backup_snapshots s),'generation',(SELECT to_jsonb(g) FROM public.backup_generations g),'current',(SELECT to_jsonb(c) FROM public.backup_current c),'files',(SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM public.file_objects f),'pins',(SELECT jsonb_agg(to_jsonb(p) ORDER BY object_id) FROM public.object_pins p),'parts',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM eb_private.backup_upload_parts p),'catalogs',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM eb_private.backup_catalog_objects c),'publication',(SELECT to_jsonb(p) FROM eb_private.backup_publications p))`;
    const beforePurge = await value(`SELECT ${recoveryState};`);
    let losePurgeReply = true;
    const maintenance = createHostedBackupMaintenance(
      {
        projectReference: "a".repeat(20),
        publishableKey: "sb_publishable_" + "p".repeat(32),
        secretKey: "sb_secret_" + "s".repeat(32),
        timeoutMs: 5000,
      },
      {
        now: () => 0,
        async fetch(url, input) {
          expect(url).toBe(
            `https://${"a".repeat(20)}.supabase.co/rest/v1/rpc/fn_backup_maintenance`,
          );
          if (typeof input.body !== "string")
            throw new Error("Expected JSON housekeeping request");
          const body = z
            .strictObject({ request: backupMaintenanceRequestSchema })
            .parse(JSON.parse(input.body));
          const result = await value(
            `BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_backup_maintenance(${json(body.request)});COMMIT;`,
          );
          if (losePurgeReply) {
            losePurgeReply = false;
            throw new Error("Synthetic lost committed cleanup reply");
          }
          const response = new Response(JSON.stringify(result), {
            headers: { "content-type": "application/json" },
          });
          Object.defineProperty(response, "url", { value: url });
          return response;
        },
      },
      new AbortController().signal,
    );
    const purge = {
      operation: "purge-snapshot",
      generationId: complete.generationId,
      limitRows: 1,
    };
    await expect(maintenance.purge(purge)).rejects.toThrow(
      "transport_outcome_unknown",
    );
    expect(
      await value(
        "SELECT count(*)::integer FROM eb_private.backup_snapshot_rows;",
      ),
    ).toBe(2);
    expect(await maintenance.purge(purge)).toEqual({
      state: "snapshot-purged",
      generationId: complete.generationId,
      deletedRows: 1,
      purgedRows: 2,
      rowCount: 3,
      complete: false,
    });
    expect(await maintenance.purge(purge)).toEqual({
      state: "snapshot-purged",
      generationId: complete.generationId,
      deletedRows: 1,
      purgedRows: 3,
      rowCount: 3,
      complete: true,
    });
    expect(await maintenance.purge(purge)).toEqual({
      state: "snapshot-purged",
      generationId: complete.generationId,
      deletedRows: 0,
      purgedRows: 3,
      rowCount: 3,
      complete: true,
    });
    expect(
      await value(
        "SELECT count(*)::integer FROM eb_private.backup_snapshot_rows;",
      ),
    ).toBe(0);
    expect(await value(`SELECT ${recoveryState};`)).toEqual(beforePurge);
    for (const receipt of receipts)
      expect(
        await crypto.recoverSummary(
          h.saved.get(`${receipt.generationId}/${receipt.id}.age`)!,
        ),
      ).toEqual({
        bytes: receipt.plaintextBytes,
        sha256: receipt.plaintextSha256,
      });
    expect(await h.ports.publish(claim)).toMatchObject({
      state: "generation-published",
      generationId: complete.generationId,
      root: complete.root,
    });
    const beginDownload = {
      operation: "begin",
      requestId: id(95),
      budgetId: budget,
      generationId: complete.generationId,
    };
    const download = requireBackupDownloadLease(
      beginDownload,
      await value(
        `BEGIN;${claims()}SELECT public.fn_backup_download(${json(beginDownload)});COMMIT;`,
      ),
    );
    if (download.state !== "download-ready")
      throw new Error("Expected published recovery download");
    expect(download.material).toEqual(crypto.material);
    expect(download.root).toEqual(complete.root);
    const rootReceipt = receipts.find(
      (receipt) => receipt.id === download.root.id,
    );
    if (!rootReceipt) throw new Error("Missing root recovery receipt");
    expect(
      await crypto.recoverSummary(
        h.saved.get(`${download.generationId}/${download.root.id}.age`)!,
      ),
    ).toEqual({
      bytes: rootReceipt.plaintextBytes,
      sha256: rootReceipt.plaintextSha256,
    });
    const release = { operation: "release", downloadId: download.downloadId };
    const ended = {
      state: "download-ended",
      downloadId: download.downloadId,
      requestId: beginDownload.requestId,
    };
    expect(
      requireBackupDownloadLease(
        release,
        await value(
          `BEGIN;${claims()}SELECT public.fn_backup_download(${json(release)});COMMIT;`,
        ),
      ),
    ).toEqual(ended);
    expect(
      requireBackupDownloadLease(
        beginDownload,
        await value(
          `BEGIN;${claims()}SELECT public.fn_backup_download(${json(beginDownload)});COMMIT;`,
        ),
      ),
    ).toEqual(ended);
    expect(await value(`SELECT ${recoveryState};`)).toEqual(beforePurge);
  });
  it("removes abandoned ciphertext and later arrivals without changing a published recovery set", async () => {
    const h = harness();
    await h.ports.capture(claim);
    const upload = h.ports.storage.upload;
    h.ports.storage.upload = async (...args) => {
      await upload(...args);
      const descriptor = args[0];
      const bytes = h.saved.get(
        `${descriptor.generationId}/${descriptor.id}.age`,
      )!;
      bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
    };
    const abandoned = await h.run();
    if (abandoned.state !== "upload-abandoned")
      throw new Error("Expected corrupt uploaded object to be abandoned");
    h.ports.storage.upload = upload;
    const key = `${abandoned.descriptor.generationId}/${abandoned.descriptor.id}.age`,
      late = h.saved.get(key)!.slice();
    await completeData(h);
    for (let n = 0; n < 3; n++) {
      const result = await h.catalog();
      if (result.state === "catalog-complete") break;
      expect(result.state).toBe("catalog-verified");
    }
    expect(await h.image()).toMatchObject({
      state: "images-complete",
      imageCount: 0,
    });
    expect(await h.ports.publish(claim)).toMatchObject({
      state: "generation-published",
    });
    expect(h.saved.size).toBe(5);
    const protectedState = `jsonb_build_object('header',(SELECT to_jsonb(s) FROM eb_private.backup_snapshots s),'generation',(SELECT to_jsonb(g) FROM public.backup_generations g),'current',(SELECT to_jsonb(c) FROM public.backup_current c),'files',(SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM public.file_objects f),'pins',(SELECT jsonb_agg(to_jsonb(p) ORDER BY object_id) FROM public.object_pins p),'parts',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM eb_private.backup_upload_parts p),'catalogs',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM eb_private.backup_catalog_objects c),'publication',(SELECT to_jsonb(p) FROM eb_private.backup_publications p))`;
    const before = await value(`SELECT ${protectedState};`);
    h.lostReplies.add("cleanup-delete");
    expect(await h.cleanup()).toMatchObject({ state: "cleanup-retry" });
    expect(h.saved.has(key)).toBe(false);
    h.saved.set(key, late.slice());
    await sql(
      "UPDATE eb_private.backup_object_cleanup SET next_run_at=clock_timestamp()-interval '1 second';",
    );
    h.lostReplies.add("cleanup-finish");
    expect(await h.cleanup()).toEqual({ state: "interrupted" });
    expect(h.saved.has(key)).toBe(false);
    expect(await h.cleanup()).toEqual({ state: "cleanup-idle" });
    h.saved.set(key, late.slice());
    await sql(
      "UPDATE eb_private.backup_object_cleanup SET next_run_at=clock_timestamp()-interval '1 second';",
    );
    expect(await h.cleanup()).toMatchObject({
      state: "cleanup-recorded",
      generationId: abandoned.descriptor.generationId,
      objectId: abandoned.descriptor.id,
    });
    expect(h.saved.has(key)).toBe(false);
    expect(h.saved.size).toBe(4);
    expect(await value(`SELECT ${protectedState};`)).toEqual(before);
    expect(
      await value(
        "SELECT jsonb_build_object('retained',count(*) OVER(),'fence',claim_fence,'observed',absence_observed_at IS NOT NULL,'released',claim_token IS NULL) FROM eb_private.backup_object_cleanup;",
      ),
    ).toEqual({ retained: 1, fence: 3, observed: true, released: true });
    const receipts = z
      .array(
        z.strictObject({
          id: z.uuid(),
          generationId: z.uuid(),
          plaintextBytes: z.number(),
          plaintextSha256: z.string(),
        }),
      )
      .parse(
        await value(
          `SELECT jsonb_agg(value) FROM (SELECT jsonb_build_object('id',id,'generationId',generation_id,'plaintextBytes',descriptor->'plaintextBytes','plaintextSha256',descriptor->'plaintextSha256') AS value FROM eb_private.backup_upload_parts WHERE state='verified' UNION ALL SELECT jsonb_build_object('id',id,'generationId',generation_id,'plaintextBytes',plaintext_bytes,'plaintextSha256',plaintext_sha256) FROM eb_private.backup_catalog_objects WHERE state='verified') q;`,
        ),
      );
    expect(receipts).toHaveLength(4);
    for (const receipt of receipts)
      expect(
        await crypto.recoverSummary(
          h.saved.get(`${receipt.generationId}/${receipt.id}.age`)!,
        ),
      ).toEqual({
        bytes: receipt.plaintextBytes,
        sha256: receipt.plaintextSha256,
      });
    expect(h.cleanupMethods).toEqual([
      "POST",
      "DELETE",
      "POST",
      "POST",
      "DELETE",
      "GET",
      "POST",
      "POST",
      "POST",
      "DELETE",
      "GET",
      "POST",
    ]);
  });
  it("retires only the oldest encrypted generation and cleans later arrivals while two recovery sets still decrypt", async () => {
    const picture = await validateImageBytes(
      new Uint8Array(
        readFileSync(
          new URL(
            "../../packages/platform/tests/fixtures/images/rgb.png",
            import.meta.url,
          ),
        ),
      ),
      "image/png",
    );
    const imageId = id(94),
      meta = picture.metadata;
    await sql(
      `INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at) VALUES('${imageId}','${budget}','image','confirmed',${json(meta)}->>'mimeType',${json(meta)}->>'sha256',(${json(meta)}->>'byteSize')::bigint,(${json(meta)}->>'width')::integer,(${json(meta)}->>'height')::integer,clock_timestamp());`,
    );
    const saved = new Map<string, Uint8Array>();
    const generations: {
      generationId: string;
      worker: ReturnType<typeof harness>;
    }[] = [];
    for (let n = 0; n < 3; n++) {
      const lease =
        n === 0
          ? claim
          : {
              jobId: id(160 + n * 2),
              claimToken: id(161 + n * 2),
              claimFence: 1,
            };
      if (n > 0)
        await sql(
          `INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,attempts,fence,lease_token,heartbeat_at,lease_expires_at) SELECT '${lease.jobId}',actor_id,scope_kind,scope_id,kind,'synthetic-encrypted-retirement-${n}',input_revision,'running',1,1,'${lease.claimToken}',clock_timestamp(),clock_timestamp()+interval '3 minutes' FROM public.jobs WHERE id='${job}';INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${lease.jobId}',1,1);`,
        );
      const h = harness(lease, saved);
      h.images.set(imageId, { bytes: picture.bytes, mimeType: meta.mimeType });
      await completeData(h, lease);
      let generationId: string | undefined;
      for (let step = 0; step < 3; step++) {
        const result = catalogResultSchema.parse(await h.catalog());
        if (result.state === "catalog-complete") {
          generationId = result.generationId;
          break;
        }
        expect(result.state).toBe("catalog-verified");
      }
      if (!generationId)
        throw new Error("Expected complete encrypted generation");
      expect((await h.image()).state).toBe("image-verified");
      expect((await h.image()).state).toBe("images-complete");
      expect(await h.ports.publish(lease)).toMatchObject({
        state: "generation-published",
        generationId,
      });
      expect(
        await value(
          `SELECT to_jsonb(eb_private.fn_job_settle('${lease.jobId}','${lease.claimToken}',1,'succeeded',NULL,false));`,
        ),
      ).toBe(true);
      generations.push({ generationId, worker: h });
    }
    const oldest = generations[0];
    if (!oldest) throw new Error("Expected oldest encrypted generation");
    const receipts = z
      .array(
        z.strictObject({
          id: z.uuid(),
          generationId: z.uuid(),
          plaintextBytes: z.number(),
          plaintextSha256: z.string(),
        }),
      )
      .parse(
        await value(`SELECT jsonb_agg(value) FROM (
   SELECT jsonb_build_object('id',id,'generationId',generation_id,'plaintextBytes',descriptor->'plaintextBytes','plaintextSha256',descriptor->'plaintextSha256') AS value FROM eb_private.backup_upload_parts WHERE state='verified'
   UNION ALL SELECT jsonb_build_object('id',id,'generationId',generation_id,'plaintextBytes',plaintext_bytes,'plaintextSha256',plaintext_sha256) FROM eb_private.backup_catalog_objects WHERE state='verified') q;`),
      );
    expect(receipts).toHaveLength(15);
    expect(saved.size).toBe(15);
    const lateEntry = [...saved.entries()].find(([key]) =>
      key.startsWith(oldest.generationId + "/"),
    );
    if (!lateEntry) throw new Error("Expected retained late-upload fixture");
    const [lateKey, lateBytes] = lateEntry;
    expect(
      await value(
        `BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_backup_maintenance(${json({ operation: "purge-snapshot", generationId: oldest.generationId, limitRows: 256 })});COMMIT;`,
      ),
    ).toMatchObject({ state: "snapshot-purged", complete: true });
    const begin = {
      operation: "begin",
      requestId: id(170),
      budgetId: budget,
      generationId: oldest.generationId,
    };
    const lease = requireBackupDownloadLease(
      begin,
      await value(
        `BEGIN;${claims()}SELECT public.fn_backup_download(${json(begin)});COMMIT;`,
      ),
    );
    if (lease.state !== "download-ready")
      throw new Error("Expected protected generation");
    let loseRetirementReply = false;
    const retention = createHostedBackupRetention(
      {
        projectReference: "a".repeat(20),
        publishableKey: "sb_publishable_" + "p".repeat(32),
        secretKey: "sb_secret_" + "s".repeat(32),
        timeoutMs: 5000,
      },
      {
        now: () => 0,
        async fetch(url, input) {
          expect(url).toBe(
            `https://${"a".repeat(20)}.supabase.co/rest/v1/rpc/fn_backup_retire`,
          );
          expect(input.method).toBe("POST");
          if (typeof input.body !== "string")
            throw new Error("Expected JSON retirement request");
          const request = z
            .strictObject({ request: backupRetirementRequestSchema })
            .parse(JSON.parse(input.body)).request;
          const result = await value(
            `BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_backup_retire(${json(request)});COMMIT;`,
          );
          if (loseRetirementReply) {
            loseRetirementReply = false;
            throw new Error("Synthetic lost committed retirement reply");
          }
          const response = new Response(JSON.stringify(result), {
            headers: { "content-type": "application/json" },
          });
          Object.defineProperty(response, "url", { value: url });
          return response;
        },
      },
      new AbortController().signal,
    );
    const retirement = { generationId: oldest.generationId, limitRows: 256 };
    expect(await retention.retire(retirement)).toEqual({
      state: "retirement-blocked",
    });
    await value(
      `BEGIN;${claims()}SELECT public.fn_backup_download(${json({ operation: "release", downloadId: lease.downloadId })});COMMIT;`,
    );
    loseRetirementReply = true;
    await expect(retention.retire(retirement)).rejects.toThrow(
      "transport_outcome_unknown",
    );
    let complete = false;
    for (let step = 0; step < 5; step++) {
      const result = await retention.retire(retirement);
      if (result.state === "generation-unlinked") {
        complete = true;
        break;
      }
      expect(result.state).toBe("retirement-progress");
    }
    expect(complete).toBe(true);
    expect(await retention.retire(retirement)).toEqual({
      state: "generation-unlinked",
      generationId: oldest.generationId,
    });
    for (let n = 0; n < 5; n++)
      expect((await oldest.worker.cleanup()).state).toBe("cleanup-recorded");
    expect(await oldest.worker.cleanup()).toEqual({ state: "cleanup-idle" });
    expect(saved.size).toBe(10);
    expect(
      [...saved.keys()].some((key) =>
        key.startsWith(oldest.generationId + "/"),
      ),
    ).toBe(false);
    const surviving = receipts.filter(
      (receipt) => receipt.generationId !== oldest.generationId,
    );
    expect(surviving).toHaveLength(10);
    for (const receipt of surviving) {
      const bytes = saved.get(`${receipt.generationId}/${receipt.id}.age`);
      if (!bytes) throw new Error("Missing retained ciphertext");
      expect(await crypto.recoverSummary(bytes)).toEqual({
        bytes: receipt.plaintextBytes,
        sha256: receipt.plaintextSha256,
      });
    }
    saved.set(lateKey, lateBytes);
    await sql(
      `UPDATE eb_private.backup_object_cleanup SET next_run_at=clock_timestamp()-interval '1 second' WHERE generation_id='${oldest.generationId}' AND object_id='${lateKey.split("/")[1]!.slice(0, -4)}';`,
    );
    expect((await oldest.worker.cleanup()).state).toBe("cleanup-recorded");
    expect(saved.size).toBe(10);
    for (const receipt of surviving) {
      const bytes = saved.get(`${receipt.generationId}/${receipt.id}.age`);
      if (!bytes)
        throw new Error("Missing retained ciphertext after late arrival");
      expect(await crypto.recoverSummary(bytes)).toEqual({
        bytes: receipt.plaintextBytes,
        sha256: receipt.plaintextSha256,
      });
    }
    expect(
      await value(
        `SELECT jsonb_build_object('generations',(SELECT count(*) FROM public.backup_generations),'pins',(SELECT count(*) FROM public.object_pins),'images',(SELECT count(*) FROM public.file_objects WHERE kind='image'),'cleanup',(SELECT count(*) FROM eb_private.backup_object_cleanup),'completed',(SELECT count(*) FROM eb_private.backup_retirements WHERE completed_at IS NOT NULL));`,
      ),
    ).toEqual({ generations: 2, pins: 2, images: 1, cleanup: 5, completed: 1 });
  });
  it("discards a failed actual encrypted reservation and late arrival while both published recovery sets still decrypt", async () => {
    const picture = await validateImageBytes(
      new Uint8Array(
        readFileSync(
          new URL(
            "../../packages/platform/tests/fixtures/images/rgb.png",
            import.meta.url,
          ),
        ),
      ),
      "image/png",
    );
    const imageId = id(94),
      meta = picture.metadata;
    await sql(
      `INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at) VALUES('${imageId}','${budget}','image','confirmed',${json(meta)}->>'mimeType',${json(meta)}->>'sha256',(${json(meta)}->>'byteSize')::bigint,(${json(meta)}->>'width')::integer,(${json(meta)}->>'height')::integer,clock_timestamp());`,
    );
    const saved = new Map<string, Uint8Array>();
    const generations: {
      generationId: string;
      worker: ReturnType<typeof harness>;
    }[] = [];
    for (let n = 0; n < 2; n++) {
      const lease =
        n === 0
          ? claim
          : {
              jobId: id(160 + n * 2),
              claimToken: id(161 + n * 2),
              claimFence: 1,
            };
      if (n > 0)
        await sql(
          `INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,attempts,fence,lease_token,heartbeat_at,lease_expires_at) SELECT '${lease.jobId}',actor_id,scope_kind,scope_id,kind,'synthetic-retained-before-discard-${n}',input_revision,'running',1,1,'${lease.claimToken}',clock_timestamp(),clock_timestamp()+interval '3 minutes' FROM public.jobs WHERE id='${job}';INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${lease.jobId}',1,1);`,
        );
      const h = harness(lease, saved);
      h.images.set(imageId, { bytes: picture.bytes, mimeType: meta.mimeType });
      await completeData(h, lease);
      let generationId: string | undefined;
      for (let step = 0; step < 3; step++) {
        const result = catalogResultSchema.parse(await h.catalog());
        if (result.state === "catalog-complete") {
          generationId = result.generationId;
          break;
        }
        expect(result.state).toBe("catalog-verified");
      }
      if (!generationId)
        throw new Error("Expected complete encrypted generation");
      expect((await h.image()).state).toBe("image-verified");
      expect((await h.image()).state).toBe("images-complete");
      expect(await h.ports.publish(lease)).toMatchObject({
        state: "generation-published",
        generationId,
      });
      expect(
        await value(
          `SELECT to_jsonb(eb_private.fn_job_settle('${lease.jobId}','${lease.claimToken}',1,'succeeded',NULL,false));`,
        ),
      ).toBe(true);
      generations.push({ generationId, worker: h });
    }

    const failedClaim = { jobId: id(180), claimToken: id(181), claimFence: 1 };
    await sql(
      `INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,attempts,fence,lease_token,heartbeat_at,lease_expires_at) SELECT '${failedClaim.jobId}',actor_id,scope_kind,scope_id,kind,'synthetic-failed-encryption',input_revision,'running',1,1,'${failedClaim.claimToken}',clock_timestamp(),clock_timestamp()+interval '3 minutes' FROM public.jobs WHERE id='${job}';INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${failedClaim.jobId}',1,1);`,
    );
    const failed = harness(failedClaim, saved);
    await failed.ports.capture(failedClaim);
    failed.ports.verify = async () => {
      throw platformError("transport_outcome_unknown");
    };
    await expect(failed.run()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const context = await decodeSnapshotUploadContext(
      await failed.ports.context(failedClaim),
    );
    if (context.state !== "upload-context" || context.pending === null)
      throw new Error("Expected unresolved actual encrypted reservation");
    const pending = context.pending.descriptor;
    const lateKey = `${pending.generationId}/${pending.id}.age`,
      lateBytes = saved.get(lateKey);
    if (!lateBytes) throw new Error("Expected actual pending ciphertext");
    expect(await crypto.recoverSummary(lateBytes)).toEqual({
      bytes: pending.plaintextBytes,
      sha256: pending.plaintextSha256,
    });
    expect(
      await value(
        `SELECT to_jsonb(eb_private.fn_job_settle('${failedClaim.jobId}','${failedClaim.claimToken}',1,'failed','unexpected',false));`,
      ),
    ).toBe(true);
    const survivors = z
      .array(
        z.strictObject({
          id: z.uuid(),
          generationId: z.uuid(),
          plaintextBytes: z.number(),
          plaintextSha256: z.string(),
        }),
      )
      .parse(
        await value(`SELECT jsonb_agg(value) FROM (
      SELECT jsonb_build_object('id',id,'generationId',generation_id,'plaintextBytes',descriptor->'plaintextBytes','plaintextSha256',descriptor->'plaintextSha256') AS value FROM eb_private.backup_upload_parts WHERE state='verified'
      UNION ALL SELECT jsonb_build_object('id',id,'generationId',generation_id,'plaintextBytes',plaintext_bytes,'plaintextSha256',plaintext_sha256) FROM eb_private.backup_catalog_objects WHERE state='verified') q;`),
      );
    expect(survivors).toHaveLength(10);
    expect(saved.size).toBe(11);
    let lost = false;
    const retention = createHostedBackupRetention(
      {
        projectReference: "a".repeat(20),
        publishableKey: "sb_publishable_" + "p".repeat(32),
        secretKey: "sb_secret_" + "s".repeat(32),
        timeoutMs: 5000,
      },
      {
        now: () => 0,
        async fetch(url, input) {
          expect(url).toBe(
            `https://${"a".repeat(20)}.supabase.co/rest/v1/rpc/fn_backup_discard`,
          );
          expect(input.method).toBe("POST");
          const request = z
            .strictObject({ request: backupDiscardRequestSchema })
            .parse(JSON.parse(String(input.body))).request;
          const result = await value(
            `BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_backup_discard(${json(request)});COMMIT;`,
          );
          if (!lost) {
            lost = true;
            throw new Error("Synthetic lost committed discard reply");
          }
          const response = new Response(JSON.stringify(result), {
            headers: { "content-type": "application/json" },
          });
          Object.defineProperty(response, "url", { value: url });
          return response;
        },
      },
      new AbortController().signal,
    );
    const request = { generationId: context.generationId, limitRows: 256 };
    await expect(retention.discard(request)).rejects.toThrow(
      "transport_outcome_unknown",
    );
    let complete = false;
    for (let n = 0; n < 4; n++) {
      const result = await retention.discard(request);
      if (result.state === "generation-unlinked") {
        complete = true;
        break;
      }
      expect(result.state).toBe("discard-progress");
    }
    expect(complete).toBe(true);
    expect(await retention.discard(request)).toEqual({
      state: "generation-unlinked",
      generationId: context.generationId,
    });
    expect((await failed.cleanup()).state).toBe("cleanup-recorded");
    expect(saved.size).toBe(10);
    expect(saved.has(lateKey)).toBe(false);
    for (const receipt of survivors) {
      const bytes = saved.get(`${receipt.generationId}/${receipt.id}.age`);
      if (!bytes) throw new Error("Missing protected ciphertext");
      expect(await crypto.recoverSummary(bytes)).toEqual({
        bytes: receipt.plaintextBytes,
        sha256: receipt.plaintextSha256,
      });
    }
    saved.set(lateKey, lateBytes);
    await sql(
      `UPDATE eb_private.backup_object_cleanup SET next_run_at=clock_timestamp()-interval '1 second' WHERE generation_id='${context.generationId}' AND object_id='${pending.id}';`,
    );
    expect((await failed.cleanup()).state).toBe("cleanup-recorded");
    expect(saved.size).toBe(10);
    expect(saved.has(lateKey)).toBe(false);
    for (const receipt of survivors) {
      const bytes = saved.get(`${receipt.generationId}/${receipt.id}.age`);
      if (!bytes)
        throw new Error("Missing protected ciphertext after late arrival");
      expect(await crypto.recoverSummary(bytes)).toEqual({
        bytes: receipt.plaintextBytes,
        sha256: receipt.plaintextSha256,
      });
    }
    expect(
      await value(
        `SELECT jsonb_build_object('current',(SELECT generation_id FROM public.backup_current),'generations',(SELECT count(*) FROM public.backup_generations),'pins',(SELECT count(*) FROM public.object_pins),'images',(SELECT count(*) FROM public.file_objects WHERE kind='image'),'cleanup',(SELECT count(*) FROM eb_private.backup_object_cleanup),'completed',(SELECT count(*) FROM eb_private.backup_retirements WHERE completed_at IS NOT NULL));`,
      ),
    ).toEqual({
      current: generations[1]!.generationId,
      generations: 2,
      pins: 2,
      images: 1,
      cleanup: 1,
      completed: 1,
    });
  });
  it("dispatches a complete encrypted image backup across claims and reconciles lost capture and settlement replies", async () => {
    const picture = await validateImageBytes(
      new Uint8Array(
        readFileSync(
          new URL(
            "../../packages/platform/tests/fixtures/images/rgb.png",
            import.meta.url,
          ),
        ),
      ),
      "image/png",
    );
    const imageId = id(94),
      meta = picture.metadata;
    await sql(`INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at)
      VALUES('${imageId}','${budget}','image','confirmed',${json(meta)}->>'mimeType',${json(meta)}->>'sha256',(${json(meta)}->>'byteSize')::bigint,(${json(meta)}->>'width')::integer,(${json(meta)}->>'height')::integer,clock_timestamp());
      DELETE FROM public.job_attempts;UPDATE public.jobs SET state='queued',attempts=0,fence=0,lease_token=NULL,heartbeat_at=NULL,lease_expires_at=NULL;`);
    const h = harness();
    h.images.set(imageId, { bytes: picture.bytes, mimeType: meta.mimeType });
    const dispatch = () =>
      dispatchJob(
        {
          claim: () =>
            value(
              "BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_job_claim('{}');COMMIT;",
            ),
          run: async () => {
            throw new Error("Backup dispatched as search");
          },
          yield: (request) =>
            value(
              `BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_job_yield(${json(request)});COMMIT;`,
            ),
          backup: (request) =>
            runBackupJobStep(
              request,
              { ...h.ports, job: h.jobStep },
              h.controller.signal,
            ),
        },
        { now: () => 0, startedAt: 0, signal: h.controller.signal },
      );
    h.lostReplies.add("job-start");
    expect(await dispatch()).toEqual({
      state: "interrupted",
      batches: 0,
      processed: 0,
    });
    expect(h.saved.size).toBe(0);
    expect(
      await value("SELECT count(*) FROM eb_private.backup_snapshots;"),
    ).toBe(1);
    await sql(
      `UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute';`,
    );
    expect(await dispatch()).toEqual({
      state: "settled",
      batches: 0,
      processed: 0,
    });
    h.lostReplies.add("job-complete");
    let settled = false;
    for (let n = 0; n < 10; n++) {
      const result = await dispatch();
      expect(result.processed).toBe(0);
      if (result.state === "interrupted") {
        expect(await value("SELECT to_jsonb(state) FROM public.jobs;")).toBe(
          "succeeded",
        );
        settled = true;
        break;
      }
      expect(result).toEqual({ state: "yielded", batches: 1, processed: 0 });
    }
    expect(settled).toBe(true);
    expect(await dispatch()).toEqual({
      state: "idle",
      batches: 0,
      processed: 0,
    });
    expect(
      await value(`SELECT jsonb_build_array((SELECT jsonb_build_array(state,attempts,max_attempts,progress_done=progress_total) FROM public.jobs),
      (SELECT count(*) FROM public.job_attempts WHERE outcome='succeeded'),(SELECT count(*) FROM eb_private.backup_publications),(SELECT count(*) FROM public.object_pins));`),
    ).toEqual([["succeeded", 7, 11, true], 7, 1, 1]);
    const receipts = z
      .array(
        z.strictObject({
          generationId: z.string(),
          id: z.string(),
          plaintextBytes: z.number(),
          plaintextSha256: z.string(),
        }),
      )
      .parse(
        await value(`
      SELECT jsonb_agg(r) FROM (
        SELECT generation_id::text AS "generationId",id::text,(descriptor->>'plaintextBytes')::bigint AS "plaintextBytes",descriptor->>'plaintextSha256' AS "plaintextSha256" FROM eb_private.backup_upload_parts WHERE state='verified'
        UNION ALL SELECT generation_id::text,id::text,plaintext_bytes,plaintext_sha256 FROM eb_private.backup_catalog_objects WHERE state='verified') r;`),
      );
    expect(receipts).toHaveLength(5);
    expect(h.saved.size).toBe(5);
    expect(h.imageReads).toEqual([imageId]);
    for (const receipt of receipts) {
      const bytes = h.saved.get(`${receipt.generationId}/${receipt.id}.age`);
      if (!bytes) throw new Error("Missing scheduled ciphertext");
      expect(await crypto.recoverSummary(bytes)).toEqual({
        bytes: receipt.plaintextBytes,
        sha256: receipt.plaintextSha256,
      });
    }
  });
});
