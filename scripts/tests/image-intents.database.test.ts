import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  confirmedImageSchema,
  imageUploadTicketSchema,
} from "../../packages/core/src/files.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";

const objectId = id(70);
const metadata = {
  mimeType: "image/png",
  byteSize: 77,
  sha256: "a".repeat(64),
  width: 3,
  height: 2,
};
const request = { requestId: id(700), scope: { kind: "personal" }, metadata };
const budgetRequest = {
  ...request,
  scope: { kind: "budget", budgetId: budget },
};
const objectRequest = { objectId };
const staged = (personal = true, verified = false, actor = 1) => `
  INSERT INTO public.file_objects(id,owner_user_id,budget_id,kind,mime_type,sha256,byte_size,width,height)
    VALUES ('${objectId}',${personal ? `'${id(actor)}'` : "NULL"},${personal ? "NULL" : `'${budget}'`},'image','image/png',repeat('a',64),77,3,2);
  INSERT INTO public.upload_staging(object_id,actor_id,request_id,expires_at,verified_at)
    VALUES ('${objectId}','${id(actor)}','${id(700)}',CURRENT_TIMESTAMP+interval '15 minutes',${verified ? "CURRENT_TIMESTAMP" : "NULL"});`;
const call = (name: string, input: unknown) =>
  `public.fn_image_${name}(${json(input)})`;
const save = (name: string, input: unknown) =>
  `SELECT set_config('synthetic.result',${call(name, input)}::text,true);`;
const refuse = (
  statement: string,
  condition: string,
  message: string,
) => `DO $assert$ BEGIN
  BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END;
  RAISE EXCEPTION 'Expected exact image refusal'; END $assert$;`;
const deny = (
  name: string,
  input: unknown,
  message = "EB_DENIED",
  condition = "insufficient_privilege",
) => refuse(`PERFORM ${call(name, input)}`, condition, message);
const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");

describe("owned image intents, trusted attestation and immutable confirmation", () => {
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
    actor = 1,
    setup = "",
  ) =>
    lastJson(
      await database.sql(
        `BEGIN; ${fixture} ${setup} ${claims(actor)} ${body} RESET ROLE; SELECT to_jsonb(${query}); ROLLBACK;`,
      ),
    );

  it.each([1, 2, 4, 5, 6])(
    "binds personal uploads to approved current user %s without requiring budget authority",
    async (actor) => {
      const ticket = imageUploadTicketSchema.parse(
        await run(save("prepare", request), undefined, actor),
      );
      expect(ticket.scope).toEqual({ kind: "personal" });
      expect(ticket.metadata).toEqual(metadata);
      expect(ticket.objectId).not.toBe(request.requestId);
      expect(
        await run(
          save("prepare", request),
          "(SELECT owner_user_id FROM public.file_objects)",
          actor,
        ),
      ).toBe(id(actor));
    },
  );
  it.each([1, 2, 4])(
    "permits current budget writer %s to prepare an immutable intent",
    async (actor) => {
      const ticket = imageUploadTicketSchema.parse(
        await run(save("prepare", budgetRequest), undefined, actor),
      );
      expect(ticket.scope).toEqual(budgetRequest.scope);
      expect(
        await run(
          save("prepare", budgetRequest),
          "(SELECT owner_user_id IS NULL AND budget_id='" +
            budget +
            "' FROM public.file_objects)",
          actor,
        ),
      ).toBe(true);
    },
  );
  it.each([5, 6])(
    "refuses budget upload by unrelated administrator or viewer %s",
    async (actor) => {
      expect(
        await run(
          deny("prepare", budgetRequest),
          "(SELECT count(*) FROM public.file_objects)",
          actor,
        ),
      ).toBe(0);
    },
  );
  it("refuses unauthenticated, unapproved and recovery-unready local preparation", async () => {
    expect(
      await run(
        deny("prepare", request, "EB_MEMBERSHIP_REQUIRED"),
        "(SELECT count(*) FROM public.file_objects)",
        3,
      ),
    ).toBe(0);
    expect(
      await run(
        `SELECT set_config('request.jwt.claims','{}',true); ${deny("prepare", request, "EB_UNAUTHENTICATED")}`,
        "(SELECT count(*) FROM public.file_objects)",
      ),
    ).toBe(0);
    const local = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await local.sql(migrationTransaction(manifest, "local", sources));
      await local.sql(
        `SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity(); ${deny("prepare", request, "EB_RECOVERY_REQUIRED", "object_not_in_prerequisite_state")}`,
      );
    } finally {
      await local.dispose();
    }
  });
  it("rejects forged authority, paths, missing data and malformed scopes without persistence", async () => {
    const invalid = [
      null,
      {},
      { ...request, actorId: id(2) },
      { ...request, objectId },
      { ...request, path: "other/image.png" },
      { ...request, verified: true },
      { ...request, scope: { kind: "personal", ownerId: id(2) } },
      { ...request, scope: { kind: "budget" } },
      { ...request, scope: { kind: "budget", budgetId: null } },
      { ...request, scope: { kind: "instance" } },
      { ...request, requestId: "malformed" },
    ];
    expect(
      await run(
        invalid
          .map((value) =>
            deny(
              "prepare",
              value,
              "EB_INVALID_INPUT",
              "invalid_parameter_value",
            ),
          )
          .join("\n"),
        "(SELECT count(*) FROM public.file_objects)",
      ),
    ).toBe(0);
  });
  it("enforces the complete image metadata contract before SQL coercion", async () => {
    const invalid = [
      null,
      {},
      { ...metadata, byteSize: 0 },
      { ...metadata, byteSize: 0.5 },
      { ...metadata, byteSize: 2097153 },
      { ...metadata, byteSize: "77" },
      { ...metadata, width: 0 },
      { ...metadata, height: 1.5 },
      { ...metadata, width: 16385 },
      { ...metadata, width: 16384, height: 16384 },
      { ...metadata, mimeType: "image/svg+xml" },
      { ...metadata, sha256: "A".repeat(64) },
      { ...metadata, sha256: null },
      { ...metadata, kind: "document" },
    ];
    expect(
      await run(
        invalid
          .map((value) =>
            deny(
              "prepare",
              { ...request, metadata: value },
              "EB_INVALID_IMAGE",
              "invalid_parameter_value",
            ),
          )
          .join("\n"),
        "(SELECT count(*) FROM public.file_objects)",
      ),
    ).toBe(0);
    const maximum = imageUploadTicketSchema.parse(
      await run(
        save("prepare", {
          ...request,
          metadata: {
            ...metadata,
            width: 16384,
            height: 1024,
            byteSize: 2097152,
          },
        }),
      ),
    );
    expect(maximum.metadata).toMatchObject({
      width: 16384,
      height: 1024,
      byteSize: 2097152,
    });
  });
  it("replays the same intent without extending expiry and rejects request reuse", async () => {
    const result = await run(
      `${save("prepare", request)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true); ${save("prepare", request)}
      ${deny("prepare", { ...request, metadata: { ...metadata, sha256: "b".repeat(64) } }, "EB_DUPLICATE_REQUEST_MISMATCH", "invalid_parameter_value")}
      ${deny("prepare", budgetRequest, "EB_DUPLICATE_REQUEST_MISMATCH", "invalid_parameter_value")}`,
      `jsonb_build_object('same',current_setting('synthetic.first')=current_setting('synthetic.result'),'objects',(SELECT count(*) FROM public.file_objects),'staging',(SELECT count(*) FROM public.upload_staging))`,
    );
    expect(result).toEqual({ same: true, objects: 1, staging: 1 });
  });
  it("requires current permission even when replaying a previously authorized intent", async () => {
    expect(
      await run(
        `${save("prepare", budgetRequest)} RESET ROLE; DELETE FROM public.budget_access WHERE user_id='${id(2)}'; ${claims(2)} ${deny("prepare", budgetRequest)}`,
        "(SELECT count(*) FROM public.file_objects)",
        2,
      ),
    ).toBe(1);
  });
  it("restricts upload eligibility to the original pending actor, opaque name and unexpired scope", async () => {
    for (const [actor, personal, expected] of [
      [1, true, true],
      [2, true, false],
      [5, true, false],
      [1, false, true],
      [2, false, false],
      [6, false, false],
    ] as const) {
      expect(
        await run(
          `SELECT set_config('synthetic.result',public.fn_image_upload_allowed('${objectId}')::text,true);`,
          undefined,
          actor,
          staged(personal),
        ),
      ).toBe(expected);
    }
    expect(
      await run(
        `SELECT set_config('synthetic.result',jsonb_build_array(public.fn_image_upload_allowed(NULL),public.fn_image_upload_allowed('../${objectId}'),public.fn_image_upload_allowed('${objectId}.png'),public.fn_image_upload_allowed('${id(999)}'))::text,true);`,
        undefined,
        1,
        staged(),
      ),
    ).toEqual([false, false, false, false]);
  });
  it("does not publish declared metadata without trusted verification", async () => {
    expect(
      await run(
        `${deny("confirm", objectRequest, "EB_IMAGE_UNVERIFIED", "raise_exception")} ${deny("read", objectRequest)}`,
        "(SELECT state FROM public.file_objects)",
        1,
        staged(),
      ),
    ).toBe("pending");
  });
  it("attests only matching stored-byte metadata and returns an idempotent committed confirmation", async () => {
    const result = confirmedImageSchema.parse(
      await run(
        `SET LOCAL ROLE service_role; SELECT ${call("verify", { objectId, metadata })};
      ${claims(1)} ${save("confirm", objectRequest)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);
      ${save("confirm", objectRequest)}
      DO $assert$ BEGIN IF current_setting('synthetic.first')<>current_setting('synthetic.result') THEN RAISE EXCEPTION 'Confirmation changed on replay'; END IF; END $assert$;`,
        undefined,
        1,
        staged(),
      ),
    );
    expect(result).toMatchObject({
      objectId,
      scope: { kind: "personal" },
      metadata,
    });
    expect(
      await run(
        `SET LOCAL ROLE service_role; ${deny("verify", { objectId, metadata: { ...metadata, sha256: "b".repeat(64) } }, "EB_IMAGE_MISMATCH", "invalid_parameter_value")}`,
        "(SELECT verified_at IS NULL FROM public.upload_staging)",
        1,
        staged(),
      ),
    ).toBe(true);
  });
  it.each([2, 4, 5, 6])(
    "refuses confirmation adoption by another budget participant %s",
    async (actor) => {
      expect(
        await run(
          deny("confirm", objectRequest),
          "(SELECT state FROM public.file_objects)",
          actor,
          staged(false, true),
        ),
      ).toBe("pending");
    },
  );
  it("refuses late verification, confirmation and upload while preserving confirmed replay", async () => {
    const expire = `RESET ROLE; UPDATE public.upload_staging SET created_at=CURRENT_TIMESTAMP-interval '1 hour',expires_at=CURRENT_TIMESTAMP-interval '1 minute'; ${claims(1)}`;
    expect(
      await run(
        `${expire} ${deny("prepare", request, "EB_UPLOAD_EXPIRED", "raise_exception")}
      ${deny("confirm", objectRequest, "EB_UPLOAD_EXPIRED", "raise_exception")}
      SET LOCAL ROLE service_role; ${deny("verify", { objectId, metadata }, "EB_UPLOAD_EXPIRED", "raise_exception")}
      ${claims(1)} SELECT set_config('synthetic.result',public.fn_image_upload_allowed('${objectId}')::text,true);`,
        undefined,
        1,
        staged(true, true),
      ),
    ).toBe(false);
    const result = confirmedImageSchema.parse(
      await run(
        `${save("confirm", objectRequest)} ${expire} ${save("confirm", objectRequest)}`,
        undefined,
        1,
        staged(true, true),
      ),
    );
    expect(result.objectId).toBe(objectId);
  });
  it("checks live identity and budget authority during verification and every confirmation replay", async () => {
    for (const change of [
      `DELETE FROM public.budget_access WHERE user_id='${id(2)}'`,
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}'`,
      `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(2)}'`,
    ]) {
      expect(
        await run(
          `RESET ROLE; ${change}; SET LOCAL ROLE service_role; ${deny("verify", { objectId, metadata })}`,
          "(SELECT verified_at IS NULL FROM public.upload_staging)",
          2,
          staged(false, false, 2),
        ),
      ).toBe(true);
    }
    expect(
      await run(
        `${save("confirm", objectRequest)} RESET ROLE; DELETE FROM public.budget_access WHERE user_id='${id(2)}'; ${claims(2)} ${deny("confirm", objectRequest)}`,
        "(SELECT state FROM public.file_objects)",
        2,
        staged(false, true, 2),
      ),
    ).toBe("confirmed");
    expect(
      await run(
        `RESET ROLE; DELETE FROM auth.sessions WHERE user_id='${id(1)}'; ${claims(1)} ${deny("confirm", objectRequest, "EB_UNAUTHENTICATED")}`,
        "(SELECT state FROM public.file_objects)",
        1,
        staged(true, true),
      ),
    ).toBe("pending");
  });
  it("serves confirmed metadata only to the current personal owner or budget reader", async () => {
    for (const actor of [1, 2, 4, 6]) {
      const result = confirmedImageSchema.parse(
        await run(
          `${claims(1)} ${save("confirm", objectRequest)} ${claims(actor)} ${save("read", objectRequest)}`,
          undefined,
          actor,
          staged(false, true),
        ),
      );
      expect(result.objectId).toBe(objectId);
    }
    for (const personal of [true, false]) {
      expect(
        await run(
          `${claims(1)} ${save("confirm", objectRequest)} ${claims(5)} ${deny("read", objectRequest)}`,
          "(SELECT state FROM public.file_objects)",
          5,
          staged(personal, true),
        ),
      ).toBe("confirmed");
    }
    expect(
      await run(
        `${save("confirm", objectRequest)} RESET ROLE; UPDATE public.file_objects SET state='deleting'; ${claims(1)} ${deny("read", objectRequest)} ${deny("confirm", objectRequest, "EB_FILE_UNAVAILABLE", "raise_exception")}`,
        "(SELECT state FROM public.file_objects)",
        1,
        staged(true, true),
      ),
    ).toBe("deleting");
  });
  it("rejects caller-supplied verification and direct writes even with a valid image intent", async () => {
    expect(
      await run(
        `${deny("confirm", { objectId, verified: true }, "EB_INVALID_INPUT", "invalid_parameter_value")}
      DO $assert$ BEGIN BEGIN PERFORM ${call("verify", { objectId, metadata })}; EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Verification grant exposed'; END $assert$;
      DO $assert$ BEGIN BEGIN UPDATE public.upload_staging SET verified_at=CURRENT_TIMESTAMP; EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Direct attestation exposed'; END $assert$;`,
        "(SELECT verified_at IS NULL FROM public.upload_staging)",
        1,
        staged(),
      ),
    ).toBe(true);
  });
  it("enforces immutable metadata and validates new image extents independently of update guards", async () => {
    const changes = [
      "id='" + id(71) + "'",
      "owner_user_id='" + id(2) + "'",
      "mime_type='image/jpeg'",
      "sha256=repeat('b',64)",
      "byte_size=78",
      "width=4",
      "height=3",
      "created_at=created_at+interval '1 second'",
    ];
    expect(
      await run(
        `RESET ROLE; ${changes.map((change) => refuse(`UPDATE public.file_objects SET ${change}`, "check_violation", "EB_IMMUTABLE_FILE")).join("\n")}
      DO $assert$ BEGIN BEGIN INSERT INTO public.file_objects(owner_user_id,kind,mime_type,sha256,byte_size,width,height)
        VALUES ('${id(1)}','image','image/png',repeat('b',64),77,2147483647,2147483647);
        EXCEPTION WHEN check_violation THEN RETURN; END; RAISE EXCEPTION 'Image extent constraint absent'; END $assert$;`,
        "(SELECT count(*) FROM public.file_objects)",
        1,
        staged(),
      ),
    ).toBe(1);
    expect(
      await run(
        `${save("confirm", objectRequest)} RESET ROLE;
      ${refuse("UPDATE public.file_objects SET state='pending'", "check_violation", "EB_IMMUTABLE_FILE")}
      ${refuse("UPDATE public.file_objects SET confirmed_at=NULL", "check_violation", "EB_IMMUTABLE_FILE")}`,
        "(SELECT state FROM public.file_objects)",
        1,
        staged(true, true),
      ),
    ).toBe("confirmed");
  });

  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`serializes ${isolation} duplicate preparation without creating duplicate objects`, async () => {
      const db = await DisposableDatabase.create();
      try {
        await initialize(db);
        await db.sql(fixture);
        const operation = `DO $worker$ BEGIN BEGIN PERFORM ${call("prepare", request)}; EXCEPTION WHEN serialization_failure THEN NULL; END; END $worker$; SELECT 'done'`;
        expect(
          await synchronizedSql(db, isolation, [
            { prepare: "", run: claims(1) + operation },
            { prepare: "", run: claims(1) + operation },
          ]),
        ).toEqual(["done", "done"]);
        expect(await db.sql("SELECT count(*) FROM public.file_objects")).toBe(
          "1",
        );
        expect(await db.sql("SELECT count(*) FROM public.upload_staging")).toBe(
          "1",
        );
      } finally {
        await db.dispose();
      }
    });
    it(`orders ${isolation} confirmation against writer revocation`, async () => {
      const db = await DisposableDatabase.create();
      try {
        await initialize(db);
        await db.sql(fixture + staged(false, true, 2));
        const outcomes = await synchronizedSql(db, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.confirm_image() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM ${call("confirm", objectRequest)}; RETURN 'confirmed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied'; END IF; RAISE; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.confirm_image() TO authenticated;`,
            run: claims(2) + "SELECT pg_temp.confirm_image()",
          },
          {
            prepare: `CREATE FUNCTION pg_temp.revoke_writer() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'; RETURN 'revoked'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $test$;`,
            run: "SELECT pg_temp.revoke_writer()",
          },
        ]);
        if (isolation === "READ COMMITTED") {
          expect(outcomes[1]).toBe("revoked");
          expect(["confirmed", "denied"]).toContain(outcomes[0]);
        } else
          expect([
            ["confirmed", "stale-snapshot"],
            ["stale-snapshot", "revoked"],
          ]).toContainEqual(outcomes);
        expect(await db.sql("SELECT state FROM public.file_objects")).toBe(
          outcomes[0] === "confirmed" ? "confirmed" : "pending",
        );
        await db.sql(
          `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'; BEGIN; ${claims(2)} ${deny("confirm", objectRequest)} ${deny("read", objectRequest)} ROLLBACK;`,
        );
      } finally {
        await db.dispose();
      }
    });
  }
});
