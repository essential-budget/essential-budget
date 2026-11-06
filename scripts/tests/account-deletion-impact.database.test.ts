import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accountDeletionImpactSchema } from "../../packages/core/src/account-deletion.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";

const request = { budgetId: budget, accountId: id(30) };
const seed = `INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES
  ('${id(30)}','${budget}','Synthetic original','checking',-125,1),
  ('${id(31)}','${budget}','Synthetic transfer peer','checking',500,4),
  ('${id(32)}','${budget}','Synthetic override peer','savings',100,3),
  ('${id(33)}','${budget}','Synthetic safe replacement','checking',0,2);
INSERT INTO public.categories(id,budget_id,name,type) VALUES
  ('${id(40)}','${budget}','Synthetic expense','expense'),('${id(41)}','${budget}','Synthetic transfer','transfer');
INSERT INTO public.flows(id,budget_id,account_id,category_id,transfer_to_account_id,name) VALUES
  ('${id(50)}','${budget}','${id(30)}','${id(40)}',NULL,'Synthetic source'),
  ('${id(51)}','${budget}','${id(31)}','${id(41)}','${id(30)}','Synthetic destination'),
  ('${id(52)}','${budget}','${id(31)}','${id(40)}',NULL,'Synthetic override source'),
  ('${id(53)}','${budget}','${id(32)}','${id(41)}','${id(31)}','Synthetic overridden transfer'),
  ('${id(54)}','${budget}','${id(32)}','${id(40)}',NULL,'Synthetic unrelated'),
  ('${id(55)}','${budget}','${id(32)}','${id(41)}','${id(31)}','Synthetic override destination');
`;
// Each flow has one distinct occurrence; the three override-only flows must not disappear from impact.
const schedules = [50, 51, 52, 53, 54, 55]
  .map(
    (n) =>
      `INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES
  ('${id(n + 10)}','${budget}','${id(n)}',10,'one-time','2026-10-01');`,
  )
  .join("\n");
const dependencies = `INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES
 ('${id(72)}','${budget}','${id(52)}','${id(62)}',1,'{"accountId":"${id(30)}"}'),
 ('${id(73)}','${budget}','${id(53)}','${id(63)}',1,'{"accountId":"${id(30)}"}'),
 ('${id(75)}','${budget}','${id(55)}','${id(65)}',1,'{"transferToAccountId":"${id(30)}"}');
INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES
 ('${id(80)}','${budget}','${id(50)}','${id(60)}','${id(60)}',1,'2026-10-01',10,'manual','applied'),
 ('${id(84)}','${budget}','${id(54)}','${id(64)}','${id(64)}',1,'2026-10-01',10,'manual','applied');
INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_id,category_id,account_snapshot,category_snapshot,schedule_snapshot) VALUES
 ('${id(90)}','${budget}','${id(52)}','${id(62)}','${id(62)}',1,'resolved','2026-10-01','2026-10-01','Synthetic retained history',-10,'${id(30)}','${id(40)}',
 '{"id":"${id(30)}","name":"Synthetic original label","type":"checking","iconName":null}',
 '{"id":"${id(40)}","name":"Synthetic original category","type":"expense","iconName":null,"parent":null,"paletteIndex":null}',
 '{"id":"${id(62)}","flowId":"${id(52)}","amount":10,"timing":{"kind":"one-time","oneTimeDate":"2026-10-01","startingPosition":1,"endDate":null}}'),
 ('${id(91)}','${budget}',NULL,'${id(69)}',NULL,1,'resolved','2026-10-01','2026-10-01','Synthetic detached history',-20,'${id(30)}',NULL,
 '{"id":"${id(30)}","name":"Synthetic older label","type":"checking","iconName":null}',
 '{"id":"${id(49)}","name":"Synthetic older category","type":"expense","iconName":null,"parent":null,"paletteIndex":null}',
 '{"id":"${id(69)}","flowId":"${id(59)}","amount":20,"timing":{"kind":"one-time","oneTimeDate":"2026-10-01","startingPosition":1,"endDate":null}}');`;

describe("current account deletion impact", () => {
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
  async function read(
    actor = 1,
    setup = "",
    target: unknown = request,
    rows = true,
  ) {
    const output =
      await database.sql(`BEGIN;${fixture}${rows ? seed + schedules + dependencies : ""}${setup}${claims(actor)}
      SELECT public.fn_account_deletion_read(${json(target)});ROLLBACK;`);
    return accountDeletionImpactSchema.parse(
      JSON.parse(output.split("\n").at(-2) ?? ""),
    );
  }
  async function refuses(
    message: string,
    actor: number | null = 1,
    setup = "",
    target: unknown = request,
  ) {
    const code = message === "EB_INVALID_INPUT" ? "22023" : "42501";
    await database.sql(`BEGIN;${fixture}${seed}${schedules}${dependencies}${setup}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}
      DO $assert$ BEGIN
        BEGIN PERFORM public.fn_account_deletion_read(${json(target)});
        EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN; END IF; RAISE; END;
        RAISE EXCEPTION 'Expected deletion impact rejection';
      END $assert$;ROLLBACK;`);
  }
  it.each([1, 2, 4])(
    "writer %s sees complete distinct dependencies and ordered replacement eligibility",
    async (actor) => {
      const result = await read(actor);
      expect(result).toMatchObject({
        budgetId: budget,
        scopeRevision: 0,
        permission: actor === 2 ? "edit" : "owner",
        account: { id: id(30), balance: -125, version: 1 },
        affected: {
          flows: 5,
          schedules: 5,
          occurrenceChanges: 3,
          transactions: 1,
          history: 2,
        },
      });
      expect(
        result.replacements.map(({ account, blockedByTransfer }) => [
          account.id,
          blockedByTransfer,
        ]),
      ).toEqual([
        [id(33), false],
        [id(32), true],
        [id(31), true],
      ]);
    },
  );
  it("returns explicit zero impact for a standalone account without replacement options", async () => {
    const result = await read(
      1,
      `INSERT INTO public.accounts(id,budget_id,name,type) VALUES ('${id(30)}','${budget}','Synthetic empty','checking');`,
      request,
      false,
    );
    expect(result.affected).toEqual({
      flows: 0,
      schedules: 0,
      occurrenceChanges: 0,
      transactions: 0,
      history: 0,
    });
    expect(result.replacements).toEqual([]);
  });
  it("respects explicit null destination overrides and includes override-only transfer conflicts", async () => {
    const result = await read(
      1,
      `DELETE FROM public.transactions;DELETE FROM public.history;
      DELETE FROM public.flows WHERE id NOT IN ('${id(53)}','${id(55)}');
      UPDATE public.occurrence_changes SET patch=patch||'{"transferToAccountId":null,"categoryId":"${id(40)}"}' WHERE id='${id(73)}';`,
    );
    expect(result.affected.flows).toBe(2);
    expect(
      result.replacements.map(({ account, blockedByTransfer }) => [
        account.id,
        blockedByTransfer,
      ]),
    ).toEqual([
      [id(33), false],
      [id(32), true],
      [id(31), false],
    ]);
  });
  it("counts surviving schedule references after the live flow link is detached", async () => {
    const result = await read(
      1,
      `UPDATE public.transactions SET flow_id=NULL WHERE id='${id(80)}';
      UPDATE public.history SET flow_id=NULL,account_id=NULL WHERE id='${id(90)}';`,
    );
    expect(result.affected).toEqual({
      flows: 5,
      schedules: 5,
      occurrenceChanges: 3,
      transactions: 1,
      history: 2,
    });
  });
  it("returns current versions and budget revision while excluding another budget", async () => {
    const result = await read(
      1,
      `UPDATE public.scope_revisions SET revision=7 WHERE kind='budget' AND id='${budget}';
      UPDATE public.accounts SET version=3 WHERE id='${id(30)}';
      INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic other','USD');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ('${id(21)}','${id(1)}','owner');
      INSERT INTO public.accounts(id,budget_id,name,type) VALUES ('${id(34)}','${id(21)}','Synthetic foreign','checking');`,
    );
    expect(result.scopeRevision).toBe(7);
    expect(result.account.version).toBe(3);
    expect(result.replacements).toHaveLength(3);
    await refuses("EB_DENIED", 1, "", { budgetId: budget, accountId: id(999) });
  });
  it("refuses viewers, unrelated administrators, revoked writers and missing live identities", async () => {
    await refuses("EB_DENIED", 6);
    await refuses("EB_DENIED", 5);
    await refuses("EB_MEMBERSHIP_REQUIRED", 3);
    await refuses("EB_UNAUTHENTICATED", null);
    await refuses(
      "EB_DENIED",
      2,
      `DELETE FROM public.budget_access WHERE user_id='${id(2)}';`,
    );
    await refuses(
      "EB_MEMBERSHIP_REQUIRED",
      2,
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
    );
    await refuses(
      "EB_UNAUTHENTICATED",
      2,
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
    );
    await refuses("EB_DENIED", 1, "", { budgetId: id(999), accountId: id(30) });
  });
  it("requires current ownership when deletion would detach a bank link", async () => {
    const linked = `INSERT INTO public.bank_connections(id,budget_id,owner_user_id) VALUES ('${id(200)}','${budget}','${id(1)}');
      INSERT INTO public.bank_accounts(id,budget_id,connection_id,external_id,name,currency) VALUES ('${id(201)}','${budget}','${id(200)}','synthetic','Synthetic bank','JPY');
      UPDATE public.accounts SET bank_account_id='${id(201)}' WHERE id='${id(30)}';`;
    expect((await read(1, linked)).account.bankAccountId).toBe(id(201));
    await refuses("EB_DENIED", 2, linked);
  });
  it.each(
    [
      null,
      {},
      [],
      { ...request, accountId: "bad" },
      { ...request, budgetId: "bad" },
      { ...request, userId: id(1) },
      { ...request, limit: 0 },
    ].map((target) => ({ target })),
  )(
    "rejects malformed or client-identity inputs $target",
    async ({ target }) => {
      await refuses("EB_INVALID_INPUT", 1, "", target);
    },
  );
  it("grants only the authenticated read and keeps the dependency helper private", async () => {
    const output = await database.sql(`SELECT jsonb_build_object(
      'authenticated',has_function_privilege('authenticated','public.fn_account_deletion_read(jsonb)','EXECUTE'),
      'anon',has_function_privilege('anon','public.fn_account_deletion_read(jsonb)','EXECUTE'),
      'service',has_function_privilege('service_role','public.fn_account_deletion_read(jsonb)','EXECUTE'),
      'helper',has_function_privilege('authenticated','eb_private.fn_account_affected_flows(uuid,uuid)','EXECUTE'),
      'definer',p.prosecdef,'volatility',p.provolatile,'config',p.proconfig)
      FROM pg_proc p WHERE p.oid='public.fn_account_deletion_read(jsonb)'::regprocedure;`);
    expect(JSON.parse(output)).toEqual({
      authenticated: true,
      anon: false,
      service: false,
      helper: false,
      definer: true,
      volatility: "s",
      config: ["search_path=pg_catalog"],
    });
  });
});
