import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";

it("loads complete ten-year snapshots and resumes the same interrupted job with all constraints enabled", async () => {
  const database = await DisposableDatabase.create();
  try {
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    const budget = "00000000-0000-4000-8000-000000000001";
    const owner = "00000000-0000-4000-8000-000000000500";
    const session = "00000000-0000-4000-8000-000000009800";
    await database.sql(
      `INSERT INTO auth.users(id) VALUES('${owner}');
       INSERT INTO public.users(id) VALUES('${owner}') ON CONFLICT DO NOTHING;
       INSERT INTO auth.sessions(id,user_id) VALUES('${session}','${owner}');
       SELECT public.fn_provision_first_owner('${owner}');
       INSERT INTO public.budgets(id,name,currency) VALUES('${budget}','Synthetic worker budget','USD');
       INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${owner}','owner');
       INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${budget}'),('personal','${owner}') ON CONFLICT DO NOTHING;`,
    );
    await database.sql(
      readFileSync(
        "packages/feasibility/probes/worker-history.sql",
        "utf8",
      ).replaceAll("$1::uuid", `'${budget}'::uuid`),
    );
    const result =
      await database.sql(`SELECT jsonb_build_array(count(*),min(due_date)::text,max(due_date)::text,
      sum(amount),bool_and(search_vector IS NOT NULL),count(DISTINCT schedule_id)) FROM public.history;`);
    expect(JSON.parse(result.split("\n").at(-1) ?? "")).toEqual([
      3653,
      "2016-01-01",
      "2025-12-31",
      -365300,
      true,
      3653,
    ]);
    const expiry = readFileSync(
      "packages/feasibility/probes/worker-expire-job.sql",
      "utf8",
    )
      .replaceAll("$1::uuid", "(claim->>'jobId')::uuid")
      .replaceAll("$2::uuid", "(claim->>'claimToken')::uuid");
    await database.sql(`BEGIN;
      SELECT set_config('request.jwt.claims',jsonb_build_object('sub','${owner}',
        'role','authenticated','session_id','${session}')::text,true);
      DO $control$ DECLARE receipt jsonb; claim jsonb; newer jsonb; result jsonb; iteration integer;
      BEGIN
        receipt:=public.fn_search_reindex(jsonb_build_object('requestId',gen_random_uuid(),
          'scope',jsonb_build_object('kind','budget','budgetId','${budget}'),'resource','history','language','es'));
        claim:=public.fn_job_claim('{}');
        IF claim->>'state'<>'claimed' OR claim->>'jobId'<>receipt->>'jobId' THEN RAISE EXCEPTION 'Expected fixture claim'; END IF;
        ${expiry}
        IF public.fn_job_claim('{}')->>'state'<>'settled' THEN RAISE EXCEPTION 'Expected expired settlement'; END IF;
        UPDATE public.jobs SET next_run_at=clock_timestamp() WHERE id=(claim->>'jobId')::uuid AND state='retry-wait';
        newer:=public.fn_job_claim('{}');
        IF newer->>'state'<>'claimed' OR (newer->>'claimFence')::bigint<=(claim->>'claimFence')::bigint THEN RAISE EXCEPTION 'Expected newer fenced claim'; END IF;
        IF public.fn_job_run((claim-ARRAY['state','kind','leaseExpiresAt'])||'{"batchSize":200}'::jsonb)<>'{"state":"lease-lost"}'::jsonb THEN RAISE EXCEPTION 'Stale fixture wrote'; END IF;
        FOR iteration IN 1..20 LOOP
          result:=public.fn_job_run((newer-ARRAY['state','kind','leaseExpiresAt'])||'{"batchSize":200}'::jsonb);
          EXIT WHEN result->>'state'='complete';
          IF result->>'state'<>'progress' THEN RAISE EXCEPTION 'Unexpected fixture progress'; END IF;
        END LOOP;
        IF result->>'state'<>'complete' OR (result->>'done')::integer<>3653 THEN RAISE EXCEPTION 'Fixture did not finish'; END IF;
      END $control$;
      COMMIT;`);
    const recovered = await database.sql(`SELECT jsonb_build_array(
      (SELECT count(*) FROM public.history WHERE search_language='spanish'),
      (SELECT sum(amount) FROM public.history),
      (SELECT state FROM public.jobs),(SELECT progress_done FROM public.jobs));`);
    expect(JSON.parse(recovered.split("\n").at(-1) ?? "")).toEqual([
      3653,
      -365300,
      "succeeded",
      3653,
    ]);
  } finally {
    await database.dispose();
  }
});
