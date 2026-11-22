import { readFileSync } from "node:fs";
import { z } from "zod";
import { expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, json } from "./mutation-fixture.js";
import {
  historySearchCall,
  lastJson,
  searchRequest,
} from "./history-search-fixture.js";

it.each([1, 10])(
  "measures scoped search over %s ten-year daily histories with actual indexed reads",
  async (copies) => {
    const database = await DisposableDatabase.create();
    try {
      await database.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
      const { manifest, sources } = readMigrations(process.cwd());
      await database.sql(migrationTransaction(manifest, "hosted", sources));
      // This isolated harness has a 256 MiB temporary volume. Recycle WAL during
      // bulk fixture loading without disabling durability or any row constraints.
      await database.sql(
        "ALTER SYSTEM SET max_wal_size='32MB';ALTER SYSTEM SET min_wal_size='32MB';SELECT pg_reload_conf();CHECKPOINT;",
      );
      await database.sql(fixture);
      const rows = readFileSync(
        "packages/feasibility/probes/worker-history.sql",
        "utf8",
      )
        .replaceAll("$1::uuid", `'${budget}'::uuid`)
        .replace("schedule_snapshot)", "schedule_snapshot,created_at)")
        .replace(
          "FROM days;",
          ", (day::timestamp+interval '12 hours') AT TIME ZONE 'UTC' FROM days;",
        );
      for (let copy = 0; copy < copies; copy++) {
        await database.sql(rows);
        await database.sql("CHECKPOINT;");
      }
      await database.sql("VACUUM (ANALYZE) public.history;");
      expect(
        JSON.parse(
          await database.sql(
            "SELECT jsonb_build_array(count(*),min(due_date)::text,max(due_date)::text,min(created_at AT TIME ZONE 'UTC')::date::text,max(created_at AT TIME ZONE 'UTC')::date::text) FROM public.history;",
          ),
        ),
      ).toEqual([
        3653 * copies,
        "2016-01-01",
        "2025-12-31",
        "2016-01-01",
        "2025-12-31",
      ]);
      const queries = [
        { kind: "text", text: "" },
        { kind: "text", text: '"daily history"' },
        { kind: "text", text: "unfindableterm" },
        { kind: "money", text: "$1.00", amount: 100 },
        {
          kind: "date",
          text: "June 15, 2020",
          date: "2020-06-15",
          timeZone: "America/New_York",
        },
      ];
      const measurements: unknown[] = [];
      for (const [index, query] of queries.entries()) {
        const result = z
          .array(
            z.strictObject({
              milliseconds: z.number().nonnegative(),
              count: z.number().int(),
              loaded: z.number().int(),
            }),
          )
          .length(5)
          .parse(
            lastJson(
              await database.sql(`BEGIN;${claims(6)}
        DO $measure$ DECLARE started timestamptz;result jsonb;measurements jsonb:='[]';
        BEGIN FOR iteration IN 1..5 LOOP
          started:=clock_timestamp();result:=${historySearchCall({ ...searchRequest, query })};
          measurements:=measurements||jsonb_build_array(jsonb_build_object('milliseconds',extract(epoch FROM clock_timestamp()-started)*1000,'count',result->'totalCount','loaded',jsonb_array_length(result->'items')));
        END LOOP;PERFORM set_config('synthetic.measurements',measurements::text,true);END $measure$;
        SELECT current_setting('synthetic.measurements')::jsonb;ROLLBACK;`),
            ),
          );
        const count = index === 2 ? 0 : index === 4 ? copies : 3653 * copies;
        expect(
          result.every(
            (item) =>
              item.count === count && item.loaded === Math.min(count, 100),
          ),
        ).toBe(true);
        // A local regression ceiling, not a hosted latency claim or a history quota.
        expect(
          Math.max(...result.map((item) => item.milliseconds)),
        ).toBeLessThan(5000);
        measurements.push({ query, samples: result });
      }
      const actionPlan = await database.sql(
        `EXPLAIN (ANALYZE, FORMAT JSON) SELECT id FROM public.history WHERE budget_id='${budget}' ORDER BY created_at DESC,id DESC LIMIT 100;`,
      );
      expect(actionPlan).toContain('"Index Name": "idx_history_action_cursor"');
      expect(actionPlan).not.toContain('"Node Type": "Sort"');
      const literalPlan = await database.sql(
        `EXPLAIN (ANALYZE, FORMAT JSON) SELECT count(*) FROM public.history WHERE budget_id='${budget}' AND search_text ILIKE '%unfindableterm%';`,
      );
      const literalEligibility = await database.sql(
        `BEGIN;SET LOCAL enable_seqscan=off;EXPLAIN (FORMAT JSON) SELECT count(*) FROM public.history WHERE search_text ILIKE '%unfindableterm%';ROLLBACK;`,
      );
      expect(literalEligibility).toContain(
        '"Index Name": "idx_history_partial"',
      );
      const functionPlan = await database.sql(
        `BEGIN;${claims(6)}EXPLAIN (ANALYZE, FORMAT JSON) SELECT ${historySearchCall({ ...searchRequest, query: queries[4] })};ROLLBACK;`,
      );
      expect(functionPlan).toContain('"Execution Time":');
      const traversal = z
        .strictObject({
          milliseconds: z.number().nonnegative(),
          pages: z.number().int(),
          received: z.number().int(),
          distinct: z.number().int(),
          complete: z.boolean(),
        })
        .parse(
          lastJson(
            await database.sql(`BEGIN;${claims(6)}
      DO $traverse$ DECLARE request jsonb:=${json(searchRequest)};result jsonb;seen uuid[]:='{}';started timestamptz:=clock_timestamp();pages integer:=0;
      BEGIN FOR iteration IN 1..${Math.ceil((3653 * copies) / 100) + 1} LOOP
        result:=public.fn_history_search_read(request);pages:=pages+1;
        IF (result->>'totalCount')::integer<>${3653 * copies} OR result->'after'<>request->'after' THEN RAISE EXCEPTION 'History traversal changed identity';END IF;
        seen:=seen||ARRAY(SELECT (value->>'id')::uuid FROM jsonb_array_elements(result->'items'));
        EXIT WHEN result->'nextAfter'='null'::jsonb;
        request:=request||jsonb_build_object('after',result->'nextAfter','expectedScopeRevision',result->'scopeRevision','expectedSearchRevision',result->'searchRevision');
      END LOOP;
      PERFORM set_config('synthetic.traversal',jsonb_build_object('milliseconds',extract(epoch FROM clock_timestamp()-started)*1000,'pages',pages,'received',cardinality(seen),'distinct',(SELECT count(DISTINCT value) FROM unnest(seen) value),'complete',result->'nextAfter'='null'::jsonb)::text,true);
      END $traverse$;SELECT current_setting('synthetic.traversal')::jsonb;ROLLBACK;`),
          ),
        );
      expect(traversal).toMatchObject({
        pages: Math.ceil((3653 * copies) / 100),
        received: 3653 * copies,
        distinct: 3653 * copies,
        complete: true,
      });
      expect(traversal.milliseconds).toBeLessThan(30000);
      console.info(
        JSON.stringify({
          rows: 3653 * copies,
          dates: ["2016-01-01", "2025-12-31"],
          measurements,
          traversal,
          actionPlan: JSON.parse(actionPlan),
          literalPlan: JSON.parse(literalPlan),
        }),
      );
      // Verify a filtered cursor still points into the actual indexed result.
      const first = lastJson(
        await database.sql(
          `BEGIN;${claims(6)}SELECT ${historySearchCall()};ROLLBACK;`,
        ),
      );
      const result = z
        .object({
          nextAfter: z.object({ id: z.string(), createdAt: z.string() }),
        })
        .parse(first);
      const cursorPlan = await database.sql(
        `EXPLAIN (ANALYZE, FORMAT JSON) SELECT id FROM public.history WHERE budget_id='${budget}' AND (created_at,id)<((${json(result.nextAfter)}->>'createdAt')::timestamptz,(${json(result.nextAfter)}->>'id')::uuid) ORDER BY created_at DESC,id DESC LIMIT 100;`,
      );
      expect(cursorPlan).toContain('"Index Name": "idx_history_action_cursor"');
      expect(cursorPlan).not.toContain('"Node Type": "Sort"');
    } finally {
      await database.dispose();
    }
  },
);
