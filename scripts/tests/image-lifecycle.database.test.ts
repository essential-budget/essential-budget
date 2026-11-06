import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  imageDownloadPinSchema,
  imageCleanupClaimsSchema,
} from "../../packages/core/src/files.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";

const objectId = id(70);
const request = { objectId };
const call = (name: string, input: unknown = request) =>
  `public.fn_image_${name}(${json(input)})`;
const seed = (
  personal = true,
  state = "confirmed",
  actor = 1,
  kind = "image",
) => `
INSERT INTO public.file_objects(id,owner_user_id,budget_id,kind,mime_type,sha256,byte_size,width,height,state,confirmed_at)
VALUES ('${objectId}',${personal ? `'${id(actor)}'` : "NULL"},${personal ? "NULL" : `'${budget}'`},'${kind}','${kind === "image" ? "image/png" : kind === "document" ? "application/pdf" : "application/octet-stream"}',repeat('a',64),77,${kind === "image" ? "3,2" : "NULL,NULL"},'${state}',${state === "pending" ? "NULL" : "CURRENT_TIMESTAMP"});
INSERT INTO public.upload_staging(object_id,actor_id,expires_at) VALUES ('${objectId}','${id(actor)}',CURRENT_TIMESTAMP+interval '15 minutes');`;
const refuse = (
  statement: string,
  message: string,
  condition = "raise_exception",
) =>
  `DO $assert$ BEGIN BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact file lifecycle refusal'; END $assert$;`;
const record = (expression: string) =>
  `SELECT set_config('synthetic.result',(${expression})::text,true);`;
const parse = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");
const icon = `INSERT INTO public.icon_sets(id,owner_user_id,name) VALUES ('${id(80)}','${id(1)}','Synthetic icons');`;
const attach = `INSERT INTO public.icon_set_items(owner_user_id,icon_set_id,key,name,object_id) VALUES ('${id(1)}','${id(80)}','synthetic','Synthetic image','${objectId}')`;
const pin = `INSERT INTO public.object_pins(object_id,kind,download_id,expires_at) VALUES ('${objectId}','download','${id(81)}',CURRENT_TIMESTAMP+interval '1 minute')`;

const references = [
  {
    name: "receipt image",
    personal: false,
    kind: "image",
    setup:
      "INSERT INTO public.receipts(id,budget_id,currency) VALUES ('RID','BID','JPY');",
    write:
      "INSERT INTO public.receipt_images(receipt_id,budget_id,object_id,position) VALUES ('RID','BID','OID',1)",
  },
  {
    name: "receipt thumbnail",
    personal: false,
    kind: "image",
    setup:
      "INSERT INTO public.receipts(id,budget_id,currency) VALUES ('RID','BID','JPY');",
    write: "UPDATE public.receipts SET thumbnail_id='OID' WHERE id='RID'",
  },
  {
    name: "receipt source document",
    personal: false,
    kind: "document",
    setup:
      "INSERT INTO public.receipts(id,budget_id,currency) VALUES ('RID','BID','JPY');",
    write: "UPDATE public.receipts SET source_document_id='OID' WHERE id='RID'",
  },
  {
    name: "recipe image",
    personal: false,
    kind: "image",
    setup:
      "INSERT INTO public.recipes(id,budget_id,title) VALUES ('RID','BID','Synthetic recipe');",
    write:
      "INSERT INTO public.recipe_images(recipe_id,budget_id,object_id) VALUES ('RID','BID','OID')",
  },
  {
    name: "product photo",
    personal: true,
    kind: "image",
    setup:
      "INSERT INTO public.product_records(id,owner_user_id,gtin,gtin_provenance) VALUES ('RID','UID','00000000000017','typed');",
    write:
      "UPDATE public.product_records SET photo_id='OID',photo_provenance='camera_read' WHERE id='RID'",
  },
  {
    name: "icon image",
    personal: true,
    kind: "image",
    setup:
      "INSERT INTO public.icon_sets(id,owner_user_id,name) VALUES ('RID','UID','Synthetic icons');",
    write:
      "INSERT INTO public.icon_set_items(owner_user_id,icon_set_id,key,name,object_id) VALUES ('UID','RID','synthetic','Synthetic image','OID')",
  },
  {
    name: "icon override",
    personal: true,
    kind: "image",
    setup:
      "INSERT INTO public.icon_sets(id,owner_user_id,name) VALUES ('RID','UID','Synthetic icons');",
    write:
      "INSERT INTO public.user_icon_overrides(owner_user_id,icon_set_id,key,object_id) VALUES ('UID','RID','synthetic','OID')",
  },
  {
    name: "backup manifest",
    personal: true,
    kind: "archive-part",
    setup:
      "INSERT INTO public.backup_generations(id,owner_user_id,scope,kind,format_version,schema_checksum,key_fingerprint) VALUES ('RID','UID','local-instance','full',1,repeat('a',64),repeat('b',64));",
    write:
      "UPDATE public.backup_generations SET manifest_object_id='OID' WHERE id='RID'",
  },
  {
    name: "backup pin",
    personal: true,
    kind: "image",
    setup:
      "INSERT INTO public.backup_generations(id,owner_user_id,scope,kind,format_version,schema_checksum,key_fingerprint) VALUES ('RID','UID','local-instance','full',1,repeat('a',64),repeat('b',64));",
    write:
      "INSERT INTO public.object_pins(object_id,kind,generation_id) VALUES ('OID','backup','RID')",
  },
  {
    name: "job pin",
    personal: true,
    kind: "image",
    setup:
      "INSERT INTO public.scope_revisions(kind,id) VALUES ('personal','UID') ON CONFLICT DO NOTHING; INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision) VALUES ('RID','UID','personal','UID','synthetic-image-read','synthetic-pin',0);",
    write:
      "INSERT INTO public.object_pins(object_id,kind,job_id,expires_at) VALUES ('OID','job','RID',CURRENT_TIMESTAMP+interval '1 minute')",
  },
];
const referenceSql = (sql: string) =>
  sql
    .replaceAll("OID", objectId)
    .replaceAll("RID", id(90))
    .replaceAll("BID", budget)
    .replaceAll("UID", id(1));

describe("file references, bounded download pins and durable cleanup", () => {
  let database: DisposableDatabase;
  const initialize = async (db: DisposableDatabase) => {
    await db.sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await db.sql(migrationTransaction(manifest, "hosted", sources));
  };
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await initialize(database);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const run = async (
    body: string,
    query = "current_setting('synthetic.result')::jsonb",
    setup = seed(),
    actor = 1,
  ) =>
    parse(
      await database.sql(
        `BEGIN; ${fixture} ${setup} ${claims(actor)} ${body} RESET ROLE; SELECT to_jsonb(${query}); ROLLBACK;`,
      ),
    );
  it.each([1, 2, 4, 6])(
    "pins confirmed budget reads for current reader %s",
    async (actor) => {
      const {
        pin: result,
        observedAt,
        lifetimeMilliseconds,
      } = z
        .strictObject({
          pin: imageDownloadPinSchema,
          observedAt: z.iso.datetime({ offset: true }),
          lifetimeMilliseconds: z.number(),
        })
        .parse(
          await run(
            record(call("pin")),
            `jsonb_build_object(
              'pin',current_setting('synthetic.result')::jsonb,
              'observedAt',clock_timestamp(),
              'lifetimeMilliseconds',(SELECT EXTRACT(epoch FROM expires_at-created_at)*1000
                FROM public.object_pins WHERE id=(current_setting('synthetic.result')::jsonb->>'pinId')::uuid))`,
            seed(false),
            actor,
          ),
        );
      expect(result.image.objectId).toBe(objectId);
      expect(result.image.scope).toEqual({ kind: "budget", budgetId: budget });
      expect(lifetimeMilliseconds).toBe(120000);
      const remaining =
        Date.parse(result.pinExpiresAt) - Date.parse(observedAt);
      expect(remaining).toBeGreaterThan(110000);
      expect(remaining).toBeLessThanOrEqual(120000);
    },
  );
  it("pins a personal image without granting another approved user access", async () => {
    imageDownloadPinSchema.parse(await run(record(call("pin"))));
    expect(
      await run(
        refuse(`PERFORM ${call("pin")}`, "EB_DENIED", "insufficient_privilege"),
        "(SELECT count(*) FROM public.object_pins)",
        seed(),
        5,
      ),
    ).toBe(0);
  });
  it.each(["pending", "deleting"])("never pins a %s image", async (state) => {
    expect(
      await run(
        refuse(`PERFORM ${call("pin")}`, "EB_DENIED", "insufficient_privilege"),
        "(SELECT count(*) FROM public.object_pins)",
        seed(true, state),
      ),
    ).toBe(0);
  });
  it("refuses a new pin after session or budget authority disappears", async () => {
    for (const change of [
      `DELETE FROM auth.sessions WHERE user_id='${id(1)}'`,
      `DELETE FROM public.budget_access WHERE user_id='${id(1)}'`,
    ]) {
      await database.sql(
        `BEGIN; ${fixture} ${seed(false)} ${change}; ${claims(1)} ${refuse(`PERFORM ${call("pin")}`, change.includes("auth.sessions") ? "EB_UNAUTHENTICATED" : "EB_DENIED", "insufficient_privilege")} ROLLBACK;`,
      );
    }
  });
  it("keeps download bytes protected until the pin expires", async () => {
    expect(
      await run(
        `${record(call("pin"))} ${refuse(`PERFORM ${call("retire")}`, "EB_FILE_IN_USE")}`,
        "(SELECT state FROM public.file_objects)",
      ),
    ).toBe("confirmed");
    expect(
      await run(
        `RESET ROLE; UPDATE public.object_pins SET created_at=CURRENT_TIMESTAMP-interval '3 minutes',expires_at=CURRENT_TIMESTAMP-interval '1 minute'; ${claims(1)} ${record(call("retire"))}`,
        "(SELECT state FROM public.file_objects)",
        seed() + pin + ";",
      ),
    ).toBe("deleting");
  });
  it.each([1, 2, 4])(
    "allows current budget writer %s to retire an unreferenced image",
    async (actor) => {
      expect(
        await run(record(call("retire")), undefined, seed(false), actor),
      ).toBe(true);
    },
  );
  it.each([5, 6])(
    "refuses retirement by unrelated administrator or budget viewer %s",
    async (actor) => {
      expect(
        await run(
          refuse(
            `PERFORM ${call("retire")}`,
            "EB_DENIED",
            "insufficient_privilege",
          ),
          "(SELECT count(*) FROM public.pending_object_deletions)",
          seed(false),
          actor,
        ),
      ).toBe(0);
    },
  );
  it("restricts pending abandonment to its original actor and makes replay stable", async () => {
    expect(
      await run(
        refuse(
          `PERFORM ${call("retire")}`,
          "EB_DENIED",
          "insufficient_privilege",
        ),
        "(SELECT state FROM public.file_objects)",
        seed(false, "pending", 2),
      ),
    ).toBe("pending");
    expect(
      await run(
        `${record(call("retire"))} ${record(call("retire"))}`,
        "(SELECT count(*) FROM public.pending_object_deletions)",
        seed(false, "pending", 2),
        2,
      ),
    ).toBe(1);
  });
  it.each(["pending", "deleting"])(
    "refuses new references and pins to %s objects",
    async (state) => {
      await database.sql(
        `BEGIN; ${fixture} ${seed(true, state)} ${icon} ${refuse(attach, "EB_FILE_UNAVAILABLE")} ${refuse(pin, "EB_FILE_UNAVAILABLE")} ROLLBACK;`,
      );
    },
  );
  it("blocks direct retirement and its RPC while an icon references the object", async () => {
    expect(
      await run(
        `${refuse(`PERFORM ${call("retire")}`, "EB_FILE_IN_USE")} RESET ROLE; ${refuse("UPDATE public.file_objects SET state='deleting'", "EB_FILE_IN_USE")}`,
        "(SELECT state FROM public.file_objects)",
        seed() + icon + attach + ";",
      ),
    ).toBe("confirmed");
  });
  it.each(references)(
    "protects the $name reference on insert/update and retirement",
    async (reference) => {
      const setup = referenceSql(reference.setup);
      const write = referenceSql(reference.write);
      await database.sql(
        `BEGIN; ${fixture} ${seed(reference.personal, "confirmed", 1, reference.kind)} ${setup} ${write}; ${refuse("UPDATE public.file_objects SET state='deleting'", "EB_FILE_IN_USE")} ROLLBACK;`,
      );
      for (const state of ["pending", "deleting"])
        await database.sql(
          `BEGIN; ${fixture} ${seed(reference.personal, state, 1, reference.kind)} ${setup} ${refuse(write, "EB_FILE_UNAVAILABLE")} ROLLBACK;`,
        );
    },
  );
  it("bounds each cleanup claim to twenty objects", async () => {
    const objects = `INSERT INTO public.file_objects(owner_user_id,kind,mime_type,sha256,byte_size,width,height) SELECT '${id(1)}','image','image/png',repeat('a',64),77,3,2 FROM generate_series(1,25);
  INSERT INTO public.upload_staging(object_id,actor_id,created_at,expires_at) SELECT id,'${id(1)}',CURRENT_TIMESTAMP-interval '1 hour',CURRENT_TIMESTAMP-interval '1 minute' FROM public.file_objects;`;
    expect(
      imageCleanupClaimsSchema.parse(
        await run(
          `SET LOCAL ROLE service_role; ${record("public.fn_image_cleanup_claim()")}`,
          undefined,
          objects,
        ),
      ),
    ).toHaveLength(20);
  });
  it("retains the named durable-job foreign key for job pins", async () => {
    await database.sql(`BEGIN; ${fixture} ${seed()}
      DO $assert$ DECLARE actual text; BEGIN
        BEGIN INSERT INTO public.object_pins(object_id,kind,job_id,expires_at)
          VALUES ('${objectId}','job','${id(90)}',CURRENT_TIMESTAMP+interval '1 minute');
        EXCEPTION WHEN foreign_key_violation THEN
          GET STACKED DIAGNOSTICS actual=CONSTRAINT_NAME;
          IF actual='fk_object_pins_job' THEN RETURN; END IF; RAISE;
        END; RAISE EXCEPTION 'Missing job was accepted';
      END $assert$; ROLLBACK;`);
  });
  it("refuses personal retirement by another approved actor and forged pin/retirement fields", async () => {
    expect(
      await run(
        refuse(
          `PERFORM ${call("retire")}`,
          "EB_DENIED",
          "insufficient_privilege",
        ),
        "(SELECT state FROM public.file_objects)",
        seed(),
        5,
      ),
    ).toBe("confirmed");
    for (const name of ["pin", "retire"])
      for (const patch of [
        { actorId: id(1) },
        { expiresAt: "2026-10-18T00:00:00.000Z" },
        { objectId: "../image" },
      ])
        await run(
          refuse(
            `PERFORM ${call(name, { ...request, ...patch })}`,
            "EB_INVALID_INPUT",
            "invalid_parameter_value",
          ),
          "(SELECT count(*) FROM public.object_pins)",
        );
  });
  it("keeps local pin and retirement mutations recovery-gated", async () => {
    const db = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await db.sql(migrationTransaction(manifest, "local", sources));
      await db.sql(`SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity();
        ${refuse(`PERFORM ${call("pin")}`, "EB_RECOVERY_REQUIRED", "object_not_in_prerequisite_state")}
        ${refuse(`PERFORM ${call("retire")}`, "EB_RECOVERY_REQUIRED", "object_not_in_prerequisite_state")}`);
    } finally {
      await db.dispose();
    }
  });
  it("claims expired pending objects and retains unreadable tombstones after acknowledgement", async () => {
    const result = imageCleanupClaimsSchema.parse(
      await run(
        `RESET ROLE; UPDATE public.upload_staging SET created_at=CURRENT_TIMESTAMP-interval '1 hour',expires_at=CURRENT_TIMESTAMP-interval '1 minute'; SET LOCAL ROLE service_role; ${record("public.fn_image_cleanup_claim()")} `,
        undefined,
        seed(true, "pending"),
      ),
    );
    expect(result).toHaveLength(1);
    expect(result[0]?.objectId).toBe(objectId);
    expect(
      await run(
        `${record(call("retire"))} SET LOCAL ROLE service_role; ${record("public.fn_image_cleanup_claim()")} ${record(`public.fn_image_cleanup_finish((current_setting('synthetic.result')::jsonb->0)||'{"result":"deleted"}'::jsonb)`)} RESET ROLE; ${claims(1)} ${record(call("retire"))}`,
        "jsonb_build_object('state',(SELECT state FROM public.file_objects),'queued',(SELECT count(*) FROM public.pending_object_deletions))",
      ),
    ).toEqual({ state: "deleting", queued: 0 });
  });
  it("leases each deletion once and refuses unknown or superseded acknowledgements", async () => {
    expect(
      await run(
        `${record(call("retire"))} SET LOCAL ROLE service_role; SELECT set_config('synthetic.claim',public.fn_image_cleanup_claim()::text,true); ${record("public.fn_image_cleanup_claim()")}`,
        undefined,
      ),
    ).toEqual([]);
    expect(
      await run(
        `${record(call("retire"))} SET LOCAL ROLE service_role; SELECT public.fn_image_cleanup_claim(); ${record(call("cleanup_finish", { objectId, claimId: id(99), result: "deleted" }))}`,
      ),
    ).toBe(false);
    expect(
      await run(
        `${record(call("retire"))} SET LOCAL ROLE service_role; SELECT set_config('synthetic.claim',public.fn_image_cleanup_claim()::text,true); RESET ROLE; UPDATE public.pending_object_deletions SET lease_expires_at=CURRENT_TIMESTAMP-interval '1 second'; SET LOCAL ROLE service_role; SELECT public.fn_image_cleanup_claim(); ${record("public.fn_image_cleanup_finish((current_setting('synthetic.claim')::jsonb->0)||'{\"result\":\"deleted\"}'::jsonb)")}`,
      ),
    ).toBe(false);
  });
  it("backs off failed work and requires an explicit reset after eight attempts", async () => {
    expect(
      await run(
        `${record(call("retire"))} SET LOCAL ROLE service_role; SELECT set_config('synthetic.claim',public.fn_image_cleanup_claim()::text,true); ${record("public.fn_image_cleanup_finish((current_setting('synthetic.claim')::jsonb->0)||'{\"result\":\"retry\"}'::jsonb)")} RESET ROLE;`,
        "(SELECT attempts=1 AND claim_id IS NULL AND next_attempt_at>clock_timestamp() AND last_error_code='storage_unavailable' FROM public.pending_object_deletions)",
      ),
    ).toBe(true);
    expect(
      await run(
        `${record(call("retire"))} RESET ROLE; UPDATE public.pending_object_deletions SET attempts=8; SET LOCAL ROLE service_role; ${record("public.fn_image_cleanup_claim()")}`,
      ),
    ).toEqual([]);
    expect(
      await run(
        `${record(call("retire"))} RESET ROLE; UPDATE public.pending_object_deletions SET attempts=8; SET LOCAL ROLE service_role; ${record(call("cleanup_retry"))} ${record("public.fn_image_cleanup_claim()")}`,
        "(SELECT attempts FROM public.pending_object_deletions)",
      ),
    ).toBe(1);
  });
  it("requeues a late managed-object completion after the previous deletion was acknowledged", async () => {
    expect(
      await run(
        `${record(call("retire"))} SET LOCAL ROLE service_role; SELECT set_config('synthetic.claim',public.fn_image_cleanup_claim()::text,true); SELECT public.fn_image_cleanup_finish((current_setting('synthetic.claim')::jsonb->0)||'{"result":"deleted"}'::jsonb); RESET ROLE; INSERT INTO storage.objects(bucket_id,name) VALUES ('eb-images','${objectId}'); SET LOCAL ROLE service_role; ${record("public.fn_image_cleanup_reconcile()")} `,
      ),
    ).toBe(1);
  });
  it.each([null, {}, "unknown"])(
    "rejects malformed cleanup result %j",
    async (result) => {
      await database.sql(
        `BEGIN; ${fixture} SET LOCAL ROLE service_role; ${refuse(`PERFORM ${call("cleanup_finish", { objectId, claimId: id(99), result })}`, "EB_INVALID_INPUT", "invalid_parameter_value")} ROLLBACK;`,
      );
    },
  );
  it("does not expose service cleanup or raw queue mutation to authenticated clients", async () => {
    for (const statement of [
      "PERFORM public.fn_image_cleanup_claim()",
      "PERFORM public.fn_image_cleanup_reconcile()",
      `PERFORM ${call("cleanup_retry")}`,
      "DELETE FROM public.pending_object_deletions",
      "DELETE FROM public.object_pins",
    ]) {
      await database.sql(
        `BEGIN; ${fixture} ${claims(1)} DO $assert$ BEGIN BEGIN ${statement}; EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Cleanup privilege exposed'; END $assert$; ROLLBACK;`,
      );
    }
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    for (const operation of ["pin", "reference"] as const) {
      it(`orders ${isolation} ${operation} against retirement`, async () => {
        const db = await DisposableDatabase.create();
        try {
          await initialize(db);
          await db.sql(fixture + seed() + icon);
          const expression =
            operation === "pin" ? `PERFORM ${call("pin")}` : attach;
          const outcomes = await synchronizedSql(db, isolation, [
            {
              prepare: `CREATE FUNCTION pg_temp.protect() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${expression}; RETURN 'protected'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale'; WHEN insufficient_privilege OR raise_exception THEN IF SQLERRM IN ('EB_DENIED','EB_FILE_UNAVAILABLE') THEN RETURN 'unavailable'; END IF; RAISE; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.protect() TO authenticated;`,
              run:
                (operation === "pin" ? claims(1) : "") +
                "SELECT pg_temp.protect()",
            },
            {
              prepare: `CREATE FUNCTION pg_temp.retire() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM ${call("retire")}; RETURN 'retired'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale'; WHEN raise_exception THEN IF SQLERRM='EB_FILE_IN_USE' THEN RETURN 'in-use'; END IF; RAISE; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.retire() TO authenticated;`,
              run: claims(1) + "SELECT pg_temp.retire()",
            },
          ]);
          expect(
            isolation === "READ COMMITTED"
              ? [
                  ["protected", "in-use"],
                  ["unavailable", "retired"],
                ]
              : [
                  ["protected", "stale"],
                  ["stale", "retired"],
                ],
          ).toContainEqual(outcomes);
          expect(await db.sql("SELECT state FROM public.file_objects")).toBe(
            outcomes[1] === "retired" ? "deleting" : "confirmed",
          );
          expect(
            await db.sql(
              `SELECT count(*) FROM public.${operation === "pin" ? "object_pins" : "icon_set_items"}`,
            ),
          ).toBe(outcomes[0] === "protected" ? "1" : "0");
        } finally {
          await db.dispose();
        }
      });
    }
  }
});
