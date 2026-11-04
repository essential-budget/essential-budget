import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  budgetPortableKinds,
  personalPortableKinds,
  portableManifestSchema,
} from "../../packages/core/src/portable-manifest.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import {
  accountSeed,
  remember,
  seed,
  refuse,
} from "./backup-snapshot-fixture.js";

const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const auth = (actor = 1) =>
  claims(actor).replace("SET LOCAL ROLE authenticated; ", "");
const target = "current_setting('synthetic.restore')::uuid";
const manifest = (counts: Record<string, number> = {}, personal = false) => {
  const contents: Record<string, number> = Object.fromEntries(
    (personal ? personalPortableKinds : budgetPortableKinds).map((kind) => [
      kind,
      0,
    ]),
  );
  if (personal) contents["user-settings"] = 1;
  else {
    contents.budget = 1;
    contents["budget-guard"] = 1;
  }
  Object.assign(contents, counts);
  const partCount =
    Object.values(contents).filter((count) => count > 0).length +
    contents["file-object"]!;
  return {
    format: "essential-budget-portable-v1",
    contentVersion: 1,
    generationId: id(2000),
    createdAt: "2026-01-02T03:04:05.000Z",
    sourceId: personal ? id(1) : budget,
    key: {
      keyId: id(2001),
      recipient: "age1" + "q".repeat(58),
      identitySha256: "a".repeat(64),
    },
    firstPage: {
      id: id(2002),
      ciphertextBytes: 200,
      ciphertextSha256: "b".repeat(64),
    },
    pageCount: Math.ceil(partCount / 256),
    partCount,
    imageCount: contents["file-object"],
    scope: personal ? "personal-assets" : "budget",
    ...(personal ? {} : { currencyLocked: false }),
    contents,
  };
};
const begin = (value = manifest(), requestId = id(2100)) =>
  `eb_private.fn_portable_restore_begin(${json({ requestId, manifest: value })})`;
const open = (value = manifest()) =>
  `SELECT set_config('synthetic.restore',(${begin(value)}->>'stageId'),true);`;
const append = (
  kind: string,
  offset: number,
  bytes: Uint8Array,
  stage = target,
) =>
  `eb_private.fn_portable_restore_append(${stage},${quote(kind)},${offset},${quote(Buffer.from(bytes).toString("base64"))})`;
const encodedRow = (value: unknown) =>
  Buffer.from(JSON.stringify(value) + "\n");
const invalid = (expression: string) =>
  refuse(`PERFORM ${expression}`, "22023", "EB_RECOVERY_INVALID");
const account = {
  id: id(2200),
  budget_id: budget,
  bank_account_id: null,
  name: "Synthetic á🌲",
  description: null,
  icon_name: null,
  type: "checking",
  balance: "9007199254740991",
  sort_order: "1.00000000",
  version: "1",
  last_modified_by: id(4),
  created_at: "2026-01-02T03:04:05.123456Z",
  updated_at: "2026-01-02T03:04:05.654321Z",
};
const tally = `SELECT jsonb_build_array(
  (SELECT count(*) FROM eb_private.portable_restore_rows WHERE stage_id=${target}),
  (SELECT count(*) FROM eb_private.portable_restore_receipts WHERE stage_id=${target}),
  (SELECT count(*) FROM eb_private.portable_restore_fragments WHERE stage_id=${target}),
  (SELECT byte_count FROM eb_private.portable_restore_streams WHERE stage_id=${target} AND entity='account'));`;

describe("authorized isolated portable row staging", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest: migrations, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(migrations, "hosted", sources));
    await database.sql(fixture);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const last = async (sql: string) => {
    const output = await database
      .sql(`BEGIN;${auth()}${sql}ROLLBACK;`)
      .catch(async () => {
        const diagnostic = await database.sql(`BEGIN;${auth()}
        SELECT set_config('synthetic.restore_error','none',true);
        DO $diagnostic$ BEGIN EXECUTE $subject$${sql}$subject$;
        EXCEPTION WHEN OTHERS THEN PERFORM set_config('synthetic.restore_error',SQLSTATE||' '||left(SQLERRM,200),true); END $diagnostic$;
        SELECT current_setting('synthetic.restore_error');ROLLBACK;`);
        throw new Error(
          "Synthetic staging control: " + diagnostic.split("\n").at(-2),
        );
      });
    return output.split("\n").at(-2);
  };

  it("binds exact manifest metadata to the shared format and refuses malformed roots", async () => {
    for (const root of [
      manifest(),
      manifest({ "file-object": 1 }),
      manifest({}, true),
    ]) {
      expect(portableManifestSchema.safeParse(root).success).toBe(true);
      expect(
        await database.sql(
          `SELECT eb_private.fn_portable_restore_manifest_valid(${json(root)})`,
        ),
      ).toBe("t");
    }
    const root = manifest();
    const bad: unknown[] = [
      null,
      [],
      { ...root, secret: true },
      { ...root, scope: "foreign" },
      { ...root, createdAt: "2026-02-30T03:04:05.000Z" },
      { ...root, createdAt: "2026-01-02T03:04:05.000+00:00" },
      { ...root, sourceId: "foreign" },
      { ...root, contentVersion: 2 },
      { ...root, imageCount: 1 },
      { ...root, key: { ...root.key, encryptedIdentity: "secret" } },
      { ...root, key: { ...root.key, recipient: "foreign" } },
      { ...root, firstPage: { ...root.firstPage, ciphertextBytes: 4198401 } },
      { ...root, contents: { ...root.contents, budget: 0 } },
      { ...root, contents: { ...root.contents, account: -1 } },
      { ...root, contents: { ...root.contents, account: 0.5 } },
      { ...root, contents: { ...root.contents, account: "1" } },
      { ...root, contents: { ...root.contents, users: 1 } },
      { ...root, partCount: 1 },
      { ...root, pageCount: 3 },
      { ...root, partCount: 9007199254740991, pageCount: 9007199254740991 },
      { ...root, contents: { ...root.contents, account: 9007199254740991 } },
      {
        ...manifest({}, true),
        contents: { ...manifest({}, true).contents, "user-settings": 0 },
      },
    ];
    for (const value of bad) {
      expect(portableManifestSchema.safeParse(value).success).toBe(false);
      expect(
        await database.sql(
          `SELECT eb_private.fn_portable_restore_manifest_valid(${json(value)})`,
        ),
      ).toBe("f");
    }
    const unsupported = manifest({ attribution: 1 });
    expect(portableManifestSchema.safeParse(unsupported).success).toBe(true);
    expect(
      await database.sql(
        `SELECT eb_private.fn_portable_restore_manifest_valid(${json(unsupported)})`,
      ),
    ).toBe("f");
  });

  it("replays exact begins but refuses changed metadata without creating live data", async () => {
    expect(
      await last(`${open()}
      SELECT (${begin()}->>'stageId')::uuid=${target};`),
    ).toBe("t");
    expect(
      await last(`${open()}
      ${refuse(`PERFORM ${begin({ ...manifest(), createdAt: "2026-01-03T03:04:05.000Z" })}`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}
      SELECT (SELECT count(*) FROM eb_private.portable_restore_sessions),(SELECT count(*) FROM public.budgets),(SELECT count(*) FROM public.accounts);`),
    ).toBe("1|1|0");
    expect(
      await last(`${invalid("eb_private.fn_portable_restore_begin('{}'::jsonb)")}
      SELECT count(*) FROM eb_private.portable_restore_sessions;`),
    ).toBe("0");
  });

  it("stages actual snapshot serializers, seals exact rows and leaves financial data untouched", async () => {
    const root = manifest({ account: 1 });
    const output = await last(`${seed}${accountSeed}${remember}
      SELECT set_config('synthetic.restore',(eb_private.fn_portable_restore_begin(jsonb_build_object('requestId','${id(2100)}','manifest',
        jsonb_set(${json(root)},'{currencyLocked}',(SELECT to_jsonb(currency_locked) FROM eb_private.budget_guards WHERE budget_id='${budget}'))))->>'stageId'),true);
      DO $copy$ DECLARE r record; BEGIN FOR r IN SELECT * FROM eb_private.backup_snapshot_rows ORDER BY entity LOOP
        PERFORM eb_private.fn_portable_restore_append(${target},r.entity,0,replace(encode(convert_to(r.payload,'UTF8'),'base64'),E'\n',''));
      END LOOP; END $copy$;
      SELECT eb_private.fn_portable_restore_rows_finish(${target});
      DO $replay$ DECLARE r record; receipt jsonb; BEGIN
        IF eb_private.fn_portable_restore_rows_finish(${target})<>jsonb_build_object('stageId',${target},'state','rows-ready') THEN RAISE EXCEPTION 'Expected sealed replay'; END IF;
        SELECT * INTO r FROM eb_private.backup_snapshot_rows WHERE entity='account';
        receipt:=eb_private.fn_portable_restore_append(${target},'account',0,replace(encode(convert_to(r.payload,'UTF8'),'base64'),E'\\n',''));
        IF receipt<>(SELECT result FROM eb_private.portable_restore_receipts WHERE stage_id=${target} AND entity='account') THEN RAISE EXCEPTION 'Expected original append receipt';END IF;
      END $replay$;
      ${invalid(append("account", encodedRow(account).length, encodedRow({ ...account, id: id(2299) })))}
      SELECT bool_and(s.payload=r.payload::jsonb),count(*) FROM eb_private.portable_restore_rows s
        JOIN eb_private.backup_snapshot_rows r ON s.entity=r.entity WHERE s.stage_id=${target};`);
    expect(output).toBe("t|3");
    expect(await database.sql("SELECT count(*) FROM public.accounts")).toBe(
      "0",
    );
  });

  it("refuses a permanent currency guard that contradicts the authenticated root", async () => {
    expect(
      await last(`${seed}${remember}${open()}
      DO $copy$ DECLARE r record; body text; BEGIN FOR r IN SELECT * FROM eb_private.backup_snapshot_rows ORDER BY entity LOOP
        body:=CASE WHEN r.entity='budget-guard' THEN jsonb_set(r.payload::jsonb,'{currency_locked}','true'::jsonb)::text||chr(10) ELSE r.payload END;
        PERFORM eb_private.fn_portable_restore_append(${target},r.entity,0,replace(encode(convert_to(body,'UTF8'),'base64'),E'\\n',''));
      END LOOP; END $copy$;
      ${invalid(`eb_private.fn_portable_restore_rows_finish(${target})`)}
      SELECT state FROM eb_private.portable_restore_sessions WHERE id=${target};`),
    ).toBe("receiving");
  });

  it("refuses mixed personal and budget ownership for dual-scope objects", async () => {
    const image = {
      id: id(2300),
      owner_user_id: id(1),
      budget_id: null,
      kind: "image",
      state: "confirmed",
      mime_type: "image/png",
      sha256: "a".repeat(64),
      byte_size: "100",
      width: 5,
      height: 5,
      confirmed_at: account.created_at,
      created_at: account.created_at,
    };
    expect(
      await last(`${open(manifest({ "file-object": 1 }, true))}
      ${invalid(append("file-object", 0, encodedRow({ ...image, budget_id: budget })))}
      SELECT ${append("file-object", 0, encodedRow(image))};
      SELECT count(*) FROM eb_private.portable_restore_rows;`),
    ).toBe("1");
    expect(
      await last(`${open(manifest({ "file-object": 1 }))}
      ${invalid(append("file-object", 0, encodedRow({ ...image, budget_id: budget })))}
      SELECT ${append("file-object", 0, encodedRow({ ...image, owner_user_id: null, budget_id: budget }))};
      SELECT count(*) FROM eb_private.portable_restore_rows;`),
    ).toBe("1");
  });

  it("rolls back initial staging if a late insert expires its lease", async () => {
    expect(
      await last(`
      CREATE FUNCTION pg_temp.expire_new_restore() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN
        UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.id;RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_new_restore AFTER INSERT ON eb_private.portable_restore_sessions FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_new_restore();
      ${refuse(`PERFORM ${begin()}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT count(*) FROM eb_private.portable_restore_sessions),(SELECT count(*) FROM eb_private.portable_restore_streams);`),
    ).toBe("0|0");
  });

  it("assembles UTF-8 across arbitrary units and replays a lost committed acknowledgment exactly", async () => {
    const bytes = encodedRow(account),
      split = bytes.indexOf(Buffer.from("🌲")) + 1;
    expect(
      await last(`${open(manifest({ account: 1 }))}
      SELECT ${append("account", 0, bytes.subarray(0, split))};
      SELECT ${append("account", split, bytes.subarray(split))};
      SELECT ${append("account", 0, bytes.subarray(0, split))};
      SELECT payload=${json(account)},(SELECT count(*) FROM eb_private.portable_restore_receipts WHERE stage_id=${target})
        FROM eb_private.portable_restore_rows WHERE stage_id=${target};`),
    ).toBe("t|2");
    const result = await last(`${open(manifest({ account: 1 }))}
      SELECT ${append("account", 0, bytes)};
      ${refuse(`PERFORM ${append("account", 0, encodedRow({ ...account, name: "Changed" }))}`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}
      ${tally}`);
    expect(JSON.parse(result!) as unknown).toEqual([1, 1, 0, bytes.length]);
  });

  it("rolls back the complete unit when a later row or duplicate key fails", async () => {
    const bytes = encodedRow(account);
    for (const next of [{ ...account, id: id(2201), version: "0" }, account]) {
      expect(
        JSON.parse(
          (await last(`${open(manifest({ account: 2 }))}
        ${invalid(append("account", 0, Buffer.concat([bytes, encodedRow(next)])))}${tally}`))!,
        ) as unknown,
      ).toEqual([0, 0, 0, 0]);
    }
    expect(
      JSON.parse(
        (await last(`${open(manifest({ account: 2 }))}
      SELECT ${append("account", 0, bytes)};
      ${invalid(append("account", bytes.length, bytes))}${tally}`))!,
      ) as unknown,
    ).toEqual([1, 1, 0, bytes.length]);
  });

  it("rejects wrong offsets, encoding, scope, unsafe counters and unfinished rows", async () => {
    const bytes = encodedRow(account);
    const bad = [
      append("account", 1, bytes),
      append("account", -1, bytes),
      append("account", 9007199254740991, bytes),
      append("foreign", 0, bytes),
      append("account", 0, Buffer.alloc(65537, 32)),
      append("account", 0, Buffer.from([0xff, 10])),
      append("account", 0, Buffer.from("\n")),
      append("account", 0, encodedRow({ ...account, budget_id: id(999) })),
      `eb_private.fn_portable_restore_append(${target},'account',0,'e30=\n')`,
      `eb_private.fn_portable_restore_append(${target},'account',0,'!!!!')`,
      `eb_private.fn_portable_restore_append(${target},'account',0,'')`,
      `eb_private.fn_portable_restore_append(${target},'account',0,NULL)`,
    ];
    for (const expression of bad)
      expect(
        await last(`${open(manifest({ account: 1 }))}${invalid(expression)}
        SELECT count(*) FROM eb_private.portable_restore_receipts;`),
      ).toBe("0");
    expect(
      await last(`${open(manifest({ account: 1 }))}
      SELECT ${append("account", 0, bytes.subarray(0, bytes.length - 1))};
      ${invalid(`eb_private.fn_portable_restore_rows_finish(${target})`)}
      SELECT count(*) FROM eb_private.portable_restore_rows;`),
    ).toBe("0");
  });

  it("binds personal ownership without treating referenced budgets as owned data", async () => {
    const preference = { user_id: id(1), kind: "system", enabled: true };
    const root = manifest({ "notification-kind-preferences": 1 }, true);
    expect(
      await last(`${open(root)}
      ${invalid(append("notification-kind-preferences", 0, encodedRow({ ...preference, user_id: id(2) })))}
      SELECT ${append("notification-kind-preferences", 0, encodedRow(preference))};
      SELECT payload=${json(preference)} FROM eb_private.portable_restore_rows;`),
    ).toBe("t");
  });

  it("requires a current session, membership, actor, instance and unexpired lease", async () => {
    const bytes = encodedRow(account),
      expression = append("account", 0, bytes);
    for (const [change, code, message] of [
      [auth(2), "42501", "EB_DENIED"],
      [auth(3), "42501", "EB_MEMBERSHIP_REQUIRED"],
      [
        "SELECT set_config('request.jwt.claims','{}',true);",
        "42501",
        "EB_UNAUTHENTICATED",
      ],
      [
        `DELETE FROM auth.sessions WHERE id='${id(101)}';`,
        "42501",
        "EB_UNAUTHENTICATED",
      ],
      [
        `UPDATE eb_private.identity_state SET instance_id='${id(999)}';`,
        "42501",
        "EB_DENIED",
      ],
      [
        `UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second';`,
        "55000",
        "EB_RECOVERY_FAILED",
      ],
    ]) {
      expect(
        await last(`${open(manifest({ account: 1 }))}${change}
        ${refuse(`PERFORM ${expression}`, code!, message!)}
        SELECT count(*) FROM eb_private.portable_restore_rows;`),
      ).toBe("0");
    }
  });

  it("rolls back rows and receipts if the lease expires during the final write", async () => {
    expect(
      await last(`${open(manifest({ account: 1 }))}
      CREATE FUNCTION pg_temp.expire_restore() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN
        UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_late_restore AFTER INSERT ON eb_private.portable_restore_receipts FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_restore();
      ${refuse(`PERFORM ${append("account", 0, encodedRow(account))}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT count(*) FROM eb_private.portable_restore_rows),(SELECT count(*) FROM eb_private.portable_restore_receipts),
        (SELECT expires_at>clock_timestamp() FROM eb_private.portable_restore_sessions WHERE id=${target});`),
    ).toBe("0|0|t");
  });

  it("assembles a captured row larger than 4 MiB from bounded units entirely inside PostgreSQL", async () => {
    expect(
      await last(`${seed}
      INSERT INTO public.import_batches(budget_id,source_account_key,source_kind,currency,options)
        VALUES('${budget}','synthetic-large','manual','JPY',jsonb_build_object('value',repeat('x',5*1024*1024)));
      ${remember}${open(manifest({ "import-batch": 1 }))}
      DO $copy$ DECLARE body bytea; start_byte integer:=0; BEGIN
        SELECT convert_to(payload,'UTF8') INTO body FROM eb_private.backup_snapshot_rows WHERE entity='import-batch';
        WHILE start_byte<octet_length(body) LOOP
          PERFORM eb_private.fn_portable_restore_append(${target},'import-batch',start_byte,replace(encode(substring(body FROM start_byte+1 FOR 65536),'base64'),E'\n',''));
          start_byte:=start_byte+65536;
        END LOOP; END $copy$;
      SELECT length((payload->>'options')::jsonb->>'value'),(SELECT count(*) FROM eb_private.portable_restore_fragments),
        (SELECT max(byte_count)<=65536 FROM eb_private.portable_restore_receipts)
        FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND entity='import-batch';`),
    ).toBe(`${5 * 1024 * 1024}|0|t`);
  });

  it("cancels and purges in bounded batches while expired cleanup survives actor loss", async () => {
    const output = await last(`${open(manifest({ account: 1 }))}
      ${refuse(`PERFORM eb_private.fn_portable_restore_purge(${target},true)`, "42501", "EB_DENIED")}
      DO $parts$ BEGIN FOR n IN 0..149 LOOP PERFORM eb_private.fn_portable_restore_append(${target},'account',n,'IA==');END LOOP;END $parts$;
      DO $bounded$ DECLARE result jsonb; BEGIN result:=eb_private.fn_portable_restore_purge(${target},false);
        IF result<>jsonb_build_object('state','discarding','removed',256) THEN RAISE EXCEPTION 'Expected exact bounded cleanup';END IF;END $bounded$;
      ${refuse(`PERFORM ${append("account", 150, Buffer.from(" "))}`, "55000", "EB_RECOVERY_FAILED")}
      DELETE FROM auth.sessions WHERE id='${id(101)}';
      SELECT eb_private.fn_portable_restore_purge(${target},true);
      SELECT eb_private.fn_portable_restore_purge(${target},true);`);
    expect(JSON.parse(output!) as unknown).toEqual({
      state: "absent",
      removed: 0,
    });
    expect(
      await last(`${open()}
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second';
      DELETE FROM auth.sessions WHERE id='${id(101)}';
      SELECT eb_private.fn_portable_restore_purge(${target},true);
      SELECT count(*) FROM eb_private.portable_restore_sessions;`),
    ).toBe("0");
  });

  it("serializes concurrent exact retries to one committed unit", async () => {
    const output = await database.sql(
      `BEGIN;${auth()}SELECT ${begin(manifest({ account: 1 }), id(2400))};COMMIT;`,
    );
    const receipt = JSON.parse(
      output.split("\n").find((line) => line.startsWith('{"stageId":'))!,
    ) as { stageId: string };
    const stage = quote(receipt.stageId) + "::uuid",
      bytes = encodedRow(account);
    const sql = `BEGIN;${auth()}SELECT ${append("account", 0, bytes, stage)};COMMIT;`;
    const results = await Promise.all([database.sql(sql), database.sql(sql)]);
    expect(results[0]).toBe(results[1]);
    expect(
      await database.sql(`SELECT (SELECT count(*) FROM eb_private.portable_restore_rows WHERE stage_id=${stage}),
      (SELECT count(*) FROM eb_private.portable_restore_receipts WHERE stage_id=${stage});`),
    ).toBe("1|1");
    await database.sql(
      `BEGIN;${auth()}SELECT eb_private.fn_portable_restore_purge(${stage},false);COMMIT;`,
    );
  });

  it("keeps staging tables and routines private, protected by RLS and hardened invoker search paths", async () => {
    expect(
      await database.sql(`SELECT count(*),bool_and(c.relrowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='eb_private' AND c.relkind='r' AND c.relname LIKE 'portable_restore_%'`),
    ).toBe("5|t");
    expect(
      await database.sql(`SELECT count(*),bool_and(NOT p.prosecdef),bool_and(p.proconfig @> ARRAY['search_path=pg_catalog'])
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eb_private' AND p.proname LIKE 'fn_portable_restore_%'`),
    ).toBe("6|t|t");
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect(
        await database.sql(`SELECT bool_or(has_table_privilege('${role}',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eb_private' AND c.relkind='r' AND c.relname LIKE 'portable_restore_%'`),
      ).toBe("f");
      expect(
        await database.sql(`SELECT bool_or(has_function_privilege('${role}',p.oid,'EXECUTE'))
        FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eb_private' AND p.proname LIKE 'fn_portable_restore_%'`),
      ).toBe("f");
    }
  });
});
