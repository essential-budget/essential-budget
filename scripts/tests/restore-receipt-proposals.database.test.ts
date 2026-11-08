import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { requireReceiptProposal } from "../../packages/core/src/receipt-proposal.js";
import {
  emptyReceiptProposal,
  invalidReceiptProposals,
  receiptProposalFixture,
} from "../../packages/core/tests/receipt-proposal-fixture.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { seed, remember, refuse } from "./backup-snapshot-fixture.js";
import {
  auth,
  captureStage,
  invalid,
  runRestoreControl,
  target,
} from "./portable-restore-fixture.js";
const proposal = id(23000);
const graph = (body: unknown = receiptProposalFixture(), version = 1) =>
  `INSERT INTO public.receipt_sync_proposals(id,budget_id,requested_by,input_revision,input_sha256,schema_version,taxonomy_version,currency,provider_model,proposal,expires_at)
  VALUES('${proposal}','${budget}','${id(4)}',1,repeat('a',64),${version},1,'JPY','synthetic-capability',${json(body)},clock_timestamp()+interval '1 hour');`;
const liveGraph = `INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${id(23001)}','${budget}','Synthetic account','checking');
  INSERT INTO public.categories(id,budget_id,name,type) VALUES('${id(10)}','${budget}','Synthetic changed category','expense');
  INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${id(20)}','${budget}','${id(23001)}','${id(10)}','Synthetic changed flow');
  INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${id(30)}','${budget}','${id(20)}',999,'one-time','2024-02-29');`;
const captured = `${remember}${captureStage}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);`;
const map = `eb_private.fn_portable_restore_history_map(${target})`;
const prepare = `SELECT ${map};SELECT eb_private.fn_portable_restore_actor_map(${target});`;
const project = `eb_private.fn_portable_restore_project_budget_row(${target},'receipt-sync-proposal',${json([proposal])})`;
const step = `eb_private.fn_portable_restore_project_step(${target},0)`;
const trial = `eb_private.fn_portable_restore_validate_financial(${target})`;
const valid = (body: unknown, version = 1) =>
  `eb_private.fn_receipt_proposal_valid(${json(body)},${version})`;
const mapped = (kind: string, sourceId: number) =>
  `eb_private.fn_portable_restore_history_key(${target},'${kind}','${id(sourceId)}')`;

describe("retained receipt proposal validation and scoped identity remapping", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);
  it("accepts complete retained facts, empty proposals, ignored rules and exact maximum minor units", async () => {
    const maximum = receiptProposalFixture();
    maximum.flows[0]!.amount = Number.MAX_SAFE_INTEGER;
    maximum.flows[0]!.basis.periodTotals = [Number.MAX_SAFE_INTEGER];
    for (const body of [
      receiptProposalFixture(),
      emptyReceiptProposal(),
      maximum,
    ]) {
      expect(requireReceiptProposal(1, body)).toEqual(body);
      expect(await database.sql(`SELECT ${valid(body)};`)).toBe("t");
    }
  });
  it.each(
    invalidReceiptProposals.filter(
      ([name]) => name !== "invalid database text",
    ),
  )("matches the shared refusal for %s", async (_name, mutate) => {
    const body = receiptProposalFixture();
    mutate(body);
    expect(() => requireReceiptProposal(1, body)).toThrow("invalid_input");
    expect(await database.sql(`SELECT ${valid(body)};`)).toBe("f");
  });
  it("rejects nulls, unknown authority and missing nested fields without SQL null fallthrough", async () => {
    for (const body of [
      null,
      {},
      [],
      { ...emptyReceiptProposal(), actorId: id(1) },
    ])
      expect(await database.sql(`SELECT ${valid(body)};`)).toBe("f");
    expect(
      await database.sql(
        `SELECT eb_private.fn_receipt_proposal_valid(NULL,1),eb_private.fn_receipt_proposal_valid(${json(emptyReceiptProposal())},NULL);`,
      ),
    ).toBe("f|f");
    for (const version of [0, 2])
      expect(
        await database.sql(`SELECT ${valid(emptyReceiptProposal(), version)};`),
      ).toBe("f");
    const body = receiptProposalFixture();
    for (const path of [
      "newCategories",
      "flows",
      "rules",
      "update",
      "update,amountRevisions",
      "update,obsoleteFlows",
      "newCategories,0,ref",
      "newCategories,0,name",
      "newCategories,0,parentCategoryId",
      "newCategories,0,parentRef",
      "flows,0,name",
      "flows,0,ref",
      "flows,0,categoryId",
      "flows,0,newCategoryRef",
      "flows,0,cadence",
      "flows,0,amountBasis",
      "flows,0,amount",
      "flows,0,basis",
      "flows,0,history",
      "flows,0,history,backdatedEvents",
      "flows,0,history,resolvedPeriods",
      "flows,0,basis,receipts",
      "flows,0,basis,coveredPeriods",
      "flows,0,basis,observedTotal",
      "flows,0,basis,periodTotals",
      "rules,0,kind",
      "rules,0,key",
      "rules,0,name",
      "rules,0,existingFlowId",
      "rules,0,newFlowRef",
      "update,amountRevisions,0,flowId",
      "update,amountRevisions,0,categoryId",
      "update,amountRevisions,0,scheduleId",
      "update,amountRevisions,0,flowName",
      "update,amountRevisions,0,categoryName",
      "update,amountRevisions,0,cadence",
      "update,amountRevisions,0,currentAmount",
      "update,amountRevisions,0,proposedAmount",
      "update,amountRevisions,0,basis",
      "update,obsoleteFlows,0,lastReceiptDate",
      "update,obsoleteFlows,0,quietPeriods",
    ]) {
      expect(
        await database.sql(
          `SELECT eb_private.fn_receipt_proposal_valid(${json(body)}#-'{${path}}',1),eb_private.fn_receipt_proposal_valid(jsonb_set(${json(body)},'{${path}}','false'),1);`,
        ),
        path,
      ).toBe("f|f");
    }
  });
  it("compares numeric references exactly and rejects decimals hidden by floating point rounding", async () => {
    const body = json(receiptProposalFixture());
    for (const path of [
      "newCategories,0,ref",
      "flows,0,amount",
      "flows,0,basis,receipts",
      "flows,0,basis,periodTotals,0",
      "update,obsoleteFlows,0,quietPeriods",
    ])
      expect(
        await database.sql(
          `SELECT eb_private.fn_receipt_proposal_valid(jsonb_set(${body},'{${path}}','9007199254740991.1'),1);`,
        ),
      ).toBe("f");
    expect(
      await database.sql(
        `SELECT eb_private.fn_receipt_proposal_valid(jsonb_set(${body},'{newCategories,1,parentRef}','1.0'),1),eb_private.fn_receipt_proposal_valid(jsonb_set(${body},'{newCategories,1,ref}','1.0'),1);`,
      ),
    ).toBe("t|f");
    expect(
      await database.sql(
        `SELECT eb_private.fn_receipt_proposal_valid(jsonb_set(${body},'{flows,0,basis,periodTotals}','[9007199254740991,1]'),1);`,
      ),
    ).toBe("f");
  });
  it("enumerates every retained resource reference once and refuses malformed proposals", async () => {
    expect(
      await database.sql(
        `SELECT count(*),count(DISTINCT r->'path'),count(DISTINCT (r->'entity',r->'sourceId')),bool_and(${json(receiptProposalFixture())}#>>ARRAY(SELECT jsonb_array_elements_text(r->'path'))=r->>'sourceId') FROM eb_private.fn_receipt_proposal_references(${json(receiptProposalFixture())},1) r;`,
      ),
    ).toBe("9|9|6|t");
    expect(
      await last(
        `${invalid("eb_private.fn_receipt_proposal_references('{}',1)")}SELECT count(*) FROM eb_private.fn_receipt_proposal_references(NULL,1);`,
      ),
    ).toBe("0");
  });
  it("maps live and deleted references consistently while preserving every proposal fact and inert author", async () => {
    const output =
      await last(`${seed}${liveGraph}${graph()}${captured}${prepare}
      SELECT jsonb_build_object('row',${project},'destinations',jsonb_build_array(${mapped("category", 10)},${mapped("category", 11)},${mapped("flow", 20)},${mapped("flow", 21)},${mapped("schedule", 30)},${mapped("schedule", 31)}));`);
    const result = JSON.parse(output ?? "null") as {
      row: Record<string, unknown>;
      destinations: string[];
    };
    const expected = receiptProposalFixture();
    const [category, oldCategory, flow, oldFlow, schedule, oldSchedule] =
      result.destinations;
    expected.newCategories[2]!.parentCategoryId = category!;
    expected.flows[1]!.categoryId = category!;
    expected.rules[0]!.existingFlowId = flow!;
    Object.assign(expected.update.amountRevisions[0]!, {
      categoryId: category,
      flowId: flow,
      scheduleId: schedule,
    });
    Object.assign(expected.update.obsoleteFlows[0]!, {
      categoryId: oldCategory,
      flowId: oldFlow,
      scheduleId: oldSchedule,
    });
    expect(JSON.parse(String(result.row.proposal))).toEqual(expected);
    expect(result.row.requested_by).toBeNull();
    expect(result.row.requested_by_attribution_id).not.toBe(id(4));
    expect(result.row.currency).toBe("JPY");
    expect(new Set(result.destinations).size).toBe(6);
    for (const sourceId of [10, 11, 20, 21, 30, 31])
      expect(result.destinations).not.toContain(id(sourceId));
    expect(
      await last(`${seed}${liveGraph}${graph()}${captured}${prepare}
      SELECT (SELECT count(*) FROM eb_private.portable_restore_historical_ids WHERE live_source),
      (SELECT count(*) FROM eb_private.portable_restore_historical_ids WHERE NOT live_source),
      ${mapped("category", 10)}::text=eb_private.fn_portable_restore_key(${target},'category',${json([id(10)])})->>0,
      ${mapped("flow", 20)}::text=eb_private.fn_portable_restore_key(${target},'flow',${json([id(20)])})->>0,
      ${mapped("schedule", 30)}::text=eb_private.fn_portable_restore_key(${target},'schedule',${json([id(30)])})->>0;`),
    ).toBe("3|3|t|t|t");
  });
  it("retains identical mapping and projection on replay and publishes no resources, users, grants or jobs", async () => {
    expect(
      await last(`${seed}${graph()}${captured}${prepare}
      SELECT set_config('synthetic.proposal',${project}::text,true);
      SELECT ${map};SELECT ${step};SELECT ${trial};
      SELECT ${project}=current_setting('synthetic.proposal')::jsonb,
        (SELECT count(*) FROM public.categories),(SELECT count(*) FROM public.flows),(SELECT count(*) FROM public.schedules),
        (SELECT count(*) FROM auth.users),(SELECT count(*) FROM public.budget_access),(SELECT count(*) FROM public.jobs),
        (SELECT count(*) FROM public.budget_attributions),(SELECT count(*) FROM public.receipt_sync_proposals);`),
    ).toBe("t|0|0|0|6|4|1|0|1");
  });
  it("passes actual native trial with selected live dependencies while keeping cached suggestions inactive", async () => {
    expect(
      await last(
        `${seed}${liveGraph}${graph()}${captured}${prepare}SELECT ${step};SELECT ${trial}->>'state';`,
      ),
    ).toBe("native-validated");
    expect(
      await last(
        `${seed}${graph(emptyReceiptProposal())}${captured}${prepare}SELECT ${step};SELECT ${trial}->>'state';`,
      ),
    ).toBe("native-validated");
  });
  it("rejects malformed bodies and unsupported versions before allocation commits, retaining lossless source JSON", async () => {
    for (const [body, version] of [
      [{}, 1],
      [{ ...emptyReceiptProposal(), secret: "synthetic-private" }, 1],
      [emptyReceiptProposal(), 2],
    ] as const)
      expect(
        await last(`${seed}${graph(body, version)}${captured}${invalid(map)}${invalid(step)}SELECT
      (SELECT count(*) FROM eb_private.portable_restore_historical_ids),
      (SELECT count(projected_payload) FROM eb_private.portable_restore_rows),
      (SELECT projection_offset FROM eb_private.portable_restore_sessions WHERE id=${target}),
      (SELECT (payload->>'proposal')::jsonb=${json(body)} FROM eb_private.portable_restore_rows WHERE entity='receipt-sync-proposal');`),
      ).toBe("0|0|0|t");
    expect(
      await last(`${seed}${graph()}UPDATE public.receipt_sync_proposals SET proposal='{"wide":9007199254740993,"decimal":0.1234567890123456789}';${captured}${invalid(map)}SELECT
      (payload->>'proposal')::jsonb=(SELECT proposal FROM public.receipt_sync_proposals) FROM eb_private.portable_restore_rows WHERE entity='receipt-sync-proposal';`),
    ).toBe("t");
  });
  it("refuses destination collisions without retaining partial historical allocations", async () => {
    expect(
      await last(`${seed}${liveGraph}${graph()}${captured}
      CREATE OR REPLACE FUNCTION public.fn_uuid_v7() RETURNS uuid LANGUAGE sql AS $fixed$ SELECT '${id(10)}'::uuid $fixed$;
      ${refuse(`PERFORM ${map}`, "40001", "EB_CONFLICT")}
      SELECT count(*) FROM eb_private.portable_restore_historical_ids;`),
    ).toBe("0");
  });
  it("rechecks authentication and late expiry atomically while preserving earlier committed staging", async () => {
    expect(
      await last(`${seed}${graph()}${captured}${auth(2)}${refuse(`PERFORM ${map}`, "42501", "EB_DENIED")}${auth()}
      CREATE FUNCTION pg_temp.expire_proposal_mapping() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN
        UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_proposal_expiry AFTER INSERT ON eb_private.portable_restore_historical_ids FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_proposal_mapping();
      ${refuse(`PERFORM ${map}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT count(*) FROM eb_private.portable_restore_historical_ids),
        (SELECT expires_at>clock_timestamp() FROM eb_private.portable_restore_sessions WHERE id=${target});`),
    ).toBe("0|t");
  });
  it("recomputes proposal semantics and mapped identities before native validation", async () => {
    for (const corruption of [
      `payload=jsonb_set(payload,'{proposal}',to_jsonb((${json(receiptProposalFixture())}||'{"authority":true}'::jsonb)::text))`,
      `projected_payload=jsonb_set(projected_payload,'{proposal}',payload->'proposal')`,
    ])
      expect(
        await last(`${seed}${graph()}${captured}${prepare}SELECT ${step};UPDATE eb_private.portable_restore_rows SET ${corruption} WHERE entity='receipt-sync-proposal';${invalid(trial)}
      SELECT (SELECT count(*) FROM public.budgets),(SELECT proposal=${json(receiptProposalFixture())} FROM public.receipt_sync_proposals);`),
      ).toBe("1|t");
  });
  it("keeps validation and extraction private with hardened invoker functions", async () => {
    for (const signature of [
      "fn_receipt_proposal_valid(jsonb,bigint)",
      "fn_receipt_proposal_basis_valid(jsonb)",
      "fn_receipt_proposal_references(jsonb,bigint)",
    ])
      expect(
        await database.sql(`SELECT NOT prosecdef,proconfig=ARRAY['search_path=pg_catalog'],
      has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE')
      FROM pg_proc WHERE oid='eb_private.${signature}'::regprocedure;`),
      ).toBe("t|t|f|f|f");
  });
});
