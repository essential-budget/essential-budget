import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  remember,
  refuse,
  counts,
  completeSnapshotData,
} from "./backup-snapshot-fixture.js";
const claim = { jobId: job, claimToken: token, claimFence: 1 };
const args = `'${job}','${token}',1`,
  partId = id(91);
const descriptor = "current_setting('synthetic.rpc.part')::jsonb";
const rememberPart = `SELECT set_config('synthetic.rpc.part',(SELECT jsonb_build_object('id','${partId}','generationId',p->'generationId',
  'entity',p->'entity','offset',p->'offset','rows',p->'rows','start',jsonb_build_object('row',1,'byte',0),'next',p->'next',
  'plaintextBytes',p->'byteCount','plaintextSha256',p->'sha256','ciphertextBytes',184+(p->>'byteCount')::bigint+16*(((p->>'byteCount')::bigint+65535)/65536),
  'ciphertextSha256',repeat('a',64)) FROM (SELECT eb_private.fn_backup_snapshot_read(${args},1,0,4194304) AS p) q)::text,true);`;
const catalog = `COALESCE(NULLIF(current_setting('synthetic.rpc.catalog',true),'')::jsonb,${json({ id: id(92), ciphertextBytes: 201, ciphertextSha256: "b".repeat(64) })})`;
const request = (operation: string) => {
  const base = `${json({ ...claim, operation })}`;
  if (operation === "read")
    return `${base}||'{"cursor":{"row":1,"byte":0},"limitBytes":100}'::jsonb`;
  if (operation === "reserve")
    return `${base}||jsonb_build_object('descriptor',${descriptor})`;
  if (operation === "verify")
    return `${base}||jsonb_build_object('partId','${partId}','ciphertextBytes',${descriptor}->'ciphertextBytes','ciphertextSha256',${descriptor}->'ciphertextSha256')`;
  if (operation === "abandon")
    return `${base}||jsonb_build_object('partId','${partId}')`;
  if (operation === "catalog-abandon")
    return `${base}||jsonb_build_object('objectId',${catalog}->'id')`;
  if (operation === "catalog-reserve" || operation === "catalog-verify")
    return `${base}||jsonb_build_object('objectId',${catalog}->'id','ciphertextBytes',COALESCE(NULLIF(${catalog}->'ciphertextBytes','null'::jsonb),to_jsonb(184+(${catalog}->>'plaintextBytes')::bigint+16*(((${catalog}->>'plaintextBytes')::bigint+65535)/65536))),'ciphertextSha256',COALESCE(NULLIF(${catalog}->'ciphertextSha256','null'::jsonb),to_jsonb(repeat('b',64))))`;
  if (operation === "image-verify")
    return `${base}||${json({ position: 1, objectId: id(92), metadata: { mimeType: "image/png", byteSize: 100, sha256: "a".repeat(64), width: 5, height: 5 } })}`;
  return base;
};
const rpc = (operation: string) =>
  `public.fn_backup_worker(${request(operation)})`;
const operations = [
  "capture",
  "context",
  "read",
  "reserve",
  "verify",
  "abandon",
];
const catalogOperations = [
  "catalog-prepare",
  "catalog-reserve",
  "catalog-verify",
  "catalog-abandon",
];
const allOperations = [
  ...operations,
  ...catalogOperations,
  "image-prepare",
  "image-verify",
  "publish",
];
const partCounts = `SELECT jsonb_build_object('progress',(SELECT count(*) FROM eb_private.backup_upload_progress),
 'parts',(SELECT count(*) FROM eb_private.backup_upload_parts),'verified',(SELECT count(*) FROM eb_private.backup_upload_parts WHERE state='verified'),
 'abandoned',(SELECT count(*) FROM eb_private.backup_upload_parts WHERE state='abandoned'));`;

describe("service-only fenced backup worker RPC", () => {
  let database: DisposableDatabase;
  const sql = (statement: string) =>
    database.sql("\\set QUIET on\n" + statement);
  const parse = (output: string): unknown =>
    JSON.parse(output.split("\n").at(-1) ?? "");
  const run = async (statement: string, captured = true) =>
    parse(
      await sql(
        `BEGIN; ${seed} ${captured ? remember + rememberPart : ""} ${statement} ROLLBACK;`,
      ),
    );
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
    await sql(fixture);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("permits service capture/context/read and exact durable reservation transitions", async () => {
    expect(
      await run(
        `SET LOCAL ROLE service_role; SELECT ${rpc("capture")};`,
        false,
      ),
    ).toMatchObject({ state: "snapshot-ready", rowCount: 2 });
    expect(
      await run(`SET LOCAL ROLE service_role; SELECT ${rpc("context")};`),
    ).toMatchObject({ state: "upload-context", rowCount: 2, pending: null });
    expect(
      await run(`SET LOCAL ROLE service_role; SELECT ${rpc("read")};`),
    ).toMatchObject({ state: "snapshot-part", byteCount: 100 });
    expect(
      await run(
        `SET LOCAL ROLE service_role; SELECT ${rpc("reserve")}; SELECT ${rpc("verify")}; SELECT ${rpc("context")};`,
      ),
    ).toMatchObject({
      state: "upload-context",
      partCount: 1,
      completedRows: 1,
      pending: null,
    });
    expect(
      await run(
        `SET LOCAL ROLE service_role; SELECT ${rpc("reserve")}; SELECT ${rpc("abandon")};`,
      ),
    ).toMatchObject({ state: "upload-abandoned", position: 1 });
  });
  it("denies every browser role before dispatch and retains private primitive denial", async () => {
    for (const role of ["anon", "authenticated"])
      for (const operation of allOperations)
        expect(
          await run(`SET LOCAL ROLE ${role}; DO $test$ BEGIN BEGIN PERFORM ${rpc(operation)};
          EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Expected worker denial'; END $test$; SELECT to_jsonb(true);`),
        ).toBe(true);
    expect(
      await run(`SET LOCAL ROLE service_role; DO $test$ BEGIN BEGIN PERFORM eb_private.fn_backup_upload_context(${args});
      EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Expected private denial'; END $test$; SELECT to_jsonb(true);`),
    ).toBe(true);
  });
  it("rejects malformed operation, claim, cursor, descriptor and verification inputs before dispatch", async () => {
    for (const value of [
      null,
      [],
      ...catalogOperations.flatMap((operation) => [
        { ...claim, operation, objectId: "bad" },
        { ...claim, operation, actorId: id(1) },
      ]),
      ...["catalog-reserve", "catalog-verify"].flatMap((operation) => [
        {
          ...claim,
          operation,
          objectId: id(92),
          ciphertextBytes: 200,
          ciphertextSha256: "b".repeat(64),
        },
        {
          ...claim,
          operation,
          objectId: id(92),
          ciphertextBytes: 262393,
          ciphertextSha256: "b".repeat(64),
        },
        {
          ...claim,
          operation,
          objectId: id(92),
          ciphertextBytes: 201,
          ciphertextSha256: null,
        },
        {
          ...claim,
          operation,
          objectId: id(92),
          ciphertextBytes: 201,
          ciphertextSha256: "bad",
        },
        {
          ...claim,
          operation,
          objectId: id(92),
          ciphertextBytes: 201.5,
          ciphertextSha256: "b".repeat(64),
        },
      ]),
      { ...claim, operation: "restore" },
      { ...claim, operation: "context", actorId: id(1) },
      { ...claim, operation: "capture", claimFence: 0 },
      { ...claim, operation: "context", claimFence: 1.5 },
      {
        ...claim,
        operation: "context",
        claimFence: Number.MAX_SAFE_INTEGER + 1,
      },
      { ...claim, operation: "context", claimToken: "bad" },
      {
        ...claim,
        operation: "read",
        cursor: { row: 0, byte: 0 },
        limitBytes: 100,
      },
      {
        ...claim,
        operation: "read",
        cursor: { row: 1, byte: -1 },
        limitBytes: 100,
      },
      {
        ...claim,
        operation: "read",
        cursor: { row: 1, byte: 0, extra: 1 },
        limitBytes: 100,
      },
      {
        ...claim,
        operation: "read",
        cursor: { row: 1, byte: 0 },
        limitBytes: 4194305,
      },
      { ...claim, operation: "reserve", descriptor: {} },
      { ...claim, operation: "abandon", partId: "bad" },
      {
        ...claim,
        operation: "verify",
        partId,
        ciphertextBytes: 200,
        ciphertextSha256: "a".repeat(64),
      },
      {
        ...claim,
        operation: "verify",
        partId,
        ciphertextBytes: 201,
        ciphertextSha256: "bad",
      },
      {
        ...claim,
        operation: "verify",
        partId,
        ciphertextBytes: 201,
        ciphertextSha256: null,
      },
    ])
      expect(
        await run(
          `SET LOCAL ROLE service_role; ${refuse(`PERFORM public.fn_backup_worker(${json(value)})`, "22023", "EB_INVALID_INPUT")} SELECT to_jsonb(true);`,
        ),
      ).toBe(true);
  });
  it("preserves current owner refusal, cancellation and exact lease fencing on every operation", async () => {
    for (const operation of allOperations) {
      for (const [change, state] of [
        [
          `UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}'`,
          "denied",
        ],
        [
          "UPDATE public.jobs SET cancel_requested_at=clock_timestamp()",
          "cancelled",
        ],
        ["UPDATE public.jobs SET lease_token=gen_random_uuid()", "lease-lost"],
      ])
        expect(
          await run(
            `${change}; SET LOCAL ROLE service_role; SELECT ${rpc(operation)};`,
          ),
        ).toEqual({ state });
    }
  });
  it("keeps missing capture and recovery prerequisites distinct and hides closed capture replay", async () => {
    expect(
      await run(
        `SET LOCAL ROLE service_role; SELECT ${rpc("context")};`,
        false,
      ),
    ).toEqual({ state: "capture-required" });
    expect(
      await run(
        `DELETE FROM eb_private.budget_recovery_keys; SET LOCAL ROLE service_role; SELECT ${rpc("capture")};`,
        false,
      ),
    ).toEqual({ state: "recovery-required" });
    expect(
      await run(`INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,confirmed_at)
      VALUES('${id(95)}','${budget}','archive-part','confirmed','application/octet-stream',repeat('a',64),300,clock_timestamp());
      UPDATE public.backup_generations SET state='verified',verified_at=clock_timestamp(),manifest_object_id='${id(95)}',manifest_sha256=repeat('a',64);
      SET LOCAL ROLE service_role; SELECT ${rpc("capture")};`),
    ).toEqual({ state: "generation-closed" });
  });
  for (const operation of operations)
    it(`rolls back or withholds ${operation} when the outer response handoff loses its lease`, async () => {
      const captured = operation !== "capture";
      const prepared = operation === "verify" || operation === "abandon";
      const result = await run(
        `${prepared ? `SELECT ${rpc("reserve")};` : ""}
        ALTER FUNCTION eb_private.fn_backup_upload_authorize(uuid,uuid,bigint) RENAME TO synthetic_worker_authorize;
        CREATE FUNCTION eb_private.fn_backup_upload_authorize(target_job uuid,token uuid,fence_value bigint) RETURNS jsonb
        LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $delay$
        DECLARE result jsonb; n integer;
        BEGIN result:=eb_private.synthetic_worker_authorize(target_job,token,fence_value);
          n:=COALESCE(NULLIF(current_setting('synthetic.worker.calls',true),''),'0')::integer+1;
          PERFORM set_config('synthetic.worker.calls',n::text,true);
          IF n=${operation === "capture" || operation === "read" ? 1 : 2} THEN PERFORM pg_sleep(0.4); END IF;
          RETURN result; END $delay$;
        UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '200 milliseconds';
        SET LOCAL ROLE service_role; SELECT set_config('synthetic.worker.result',${rpc(operation)}::text,true); RESET ROLE;
        SELECT jsonb_build_object('reply',current_setting('synthetic.worker.result')::jsonb,
          'snapshots',(SELECT count(*) FROM eb_private.backup_snapshots),
          'parts',(SELECT count(*) FROM eb_private.backup_upload_parts),
          'verified',(SELECT count(*) FROM eb_private.backup_upload_parts WHERE state='verified'),
          'abandoned',(SELECT count(*) FROM eb_private.backup_upload_parts WHERE state='abandoned'));`,
        captured,
      );
      expect(result).toEqual({
        reply: { state: "lease-lost" },
        snapshots: captured ? 1 : 0,
        parts: prepared ? 1 : 0,
        verified: 0,
        abandoned: 0,
      });
    });
  for (const operation of catalogOperations)
    it(`rolls back all durable catalog state when ${operation} loses authority at the outer handoff`, async () => {
      const remembered = `SELECT set_config('synthetic.rpc.catalog',${rpc("catalog-prepare")}::text,true);`;
      const beforeState = `jsonb_build_object('objects',COALESCE((SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM eb_private.backup_catalog_objects o),'[]'::jsonb),'progress',COALESCE((SELECT jsonb_agg(to_jsonb(p)) FROM eb_private.backup_catalog_progress p),'[]'::jsonb))`;
      expect(
        await run(`${completeSnapshotData}
        ${operation === "catalog-prepare" ? "" : remembered}
        ${["catalog-verify", "catalog-abandon"].includes(operation) ? `SELECT set_config('synthetic.rpc.catalog',${rpc("catalog-reserve")}::text,true);` : ""}
        SELECT set_config('synthetic.catalog.before',${beforeState}::text,true);
        ALTER FUNCTION eb_private.fn_backup_upload_authorize(uuid,uuid,bigint) RENAME TO synthetic_catalog_worker_authorize;
        CREATE FUNCTION eb_private.fn_backup_upload_authorize(target_job uuid,token uuid,fence_value bigint) RETURNS jsonb
        LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $delay$
        DECLARE result jsonb; n integer;
        BEGIN result:=eb_private.synthetic_catalog_worker_authorize(target_job,token,fence_value);
          n:=COALESCE(NULLIF(current_setting('synthetic.catalog.worker.calls',true),''),'0')::integer+1;
          PERFORM set_config('synthetic.catalog.worker.calls',n::text,true);
          IF n=2 THEN PERFORM pg_sleep(0.4); END IF;
          RETURN result; END $delay$;
        UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '200 milliseconds';
        SET LOCAL ROLE service_role; SELECT set_config('synthetic.catalog.reply',${rpc(operation)}::text,true); RESET ROLE;
        SELECT jsonb_build_object('reply',current_setting('synthetic.catalog.reply')::jsonb,'unchanged',current_setting('synthetic.catalog.before')::jsonb=${beforeState});`),
      ).toEqual({ reply: { state: "lease-lost" }, unchanged: true });
    });
  it("leaves current pointers unchanged and never reclaims an active producer", async () => {
    expect(
      await run(
        `SET LOCAL ROLE service_role; SELECT ${rpc("reserve")}; SELECT ${rpc("verify")}; RESET ROLE; ${partCounts}`,
      ),
    ).toEqual({ progress: 1, parts: 1, verified: 1, abandoned: 0 });
    expect(
      await run(`SELECT to_jsonb(count(*)) FROM public.backup_current;`),
    ).toBe(0);
    expect(await run(`SELECT public.fn_job_claim('{}');`)).toEqual({
      state: "idle",
    });
    expect(await run(counts, false)).toEqual([0, 0, 0, 0]);
  });
});
