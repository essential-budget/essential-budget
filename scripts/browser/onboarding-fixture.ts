import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { claims, fixture, id, json } from "../tests/mutation-fixture.js";
import {
  authSession,
  browserConnection,
  browserOrigin,
} from "../../packages/platform/tests/browser-auth-fixture.js";
import { routeSyntheticRealtime } from "../../apps/web/tests/e2e/realtime-fixture.js";
import { gateways } from "./pwa-app-fixture.js";
const names = z.enum([
  "fn_session_bootstrap",
  "fn_budgets_read",
  "fn_home_dashboard_read",
  "fn_budget_navigation_read",
  "fn_budget_navigation_mutate",
  "fn_budget_ownership_read",
  "fn_budget_deletion_read",
  "fn_retained_budgets_read",
  "fn_changes_read",
  "fn_accounts_read",
  "fn_account_deletion_read",
  "fn_category_deletion_read",
  "fn_flow_deletion_read",
  "fn_schedule_deletion_read",
  "fn_schedule_timing_read",
  "fn_flow_schedule_overview_read",
  "fn_budget_occurrences_read",
  "fn_categories_read",
  "fn_flows_read",
  "fn_flow_mutate",
  "fn_occurrence_mutate",
  "fn_occurrence_save",
  "fn_occurrence_move",
  "fn_resolution_mutate",
  "fn_history_search_read",
  "fn_history_transactions_read",
  "fn_history_delete",
  "fn_account_mutate",
  "fn_category_mutate",
  "fn_budget_mutate",
  "fn_onboarding_complete",
  "fn_timezone_mutate",
  "fn_notifications_read",
  "fn_notifications_mark_read",
  "fn_pending_budget_invitations_read",
  "fn_budget_invitation_respond",
  "fn_invitation_blocks_read",
  "fn_invitation_block_mutate",
  "fn_budget_members_read",
  "fn_budget_member_mutate",
  "fn_budget_sharing_invitations_read",
  "fn_budget_invitation_issue",
  "fn_budget_invitation_role_set",
  "fn_budget_invitation_bind",
  "fn_budget_invitation_cancel",
  "fn_budget_sharing_mode_set",
]);
const reply = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), value: z.unknown() }),
  z.object({
    ok: z.literal(false),
    error: z.object({ code: z.string(), message: z.string() }),
  }),
]);
/** Actual disposable SQL behind an isolated Auth/Realtime protocol peer. */
export async function createOnboardingFixture(
  language: "en" | "es" = "en",
  existing = false,
) {
  const database = await DisposableDatabase.create();
  try {
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(
      fixture +
        (existing ? "" : "DELETE FROM public.budgets;") +
        `UPDATE public.user_settings SET interface_language='${language}',format_locale='${language === "en" ? "en-US" : "es-ES"}' WHERE user_id='${id(1)}';`,
    );
  } catch (error) {
    await database.dispose();
    throw error;
  }
  const query = async (sql: string): Promise<unknown> => {
    const output = await database.sql("\\set QUIET on\n" + sql);
    return JSON.parse(output.split("\n").at(-1) ?? "null");
  };
  const requests: Array<{ name: z.infer<typeof names>; request?: unknown }> =
    [];
  const failures: unknown[] = [];
  let before:
    { name: z.infer<typeof names>; run: () => Promise<void> } | undefined;
  let beforeWork: Promise<void> | undefined;
  let lose: z.infer<typeof names> | undefined;
  let loseBefore: z.infer<typeof names> | undefined;
  let lostRepliesRemaining = 0;
  let changesWithheld = false;
  let hold: z.infer<typeof names> | undefined;
  let holdAll = false;
  let release: () => void = () => {};
  let waiting = 0;
  let waitingFor: Promise<void> | undefined;
  const session = authSession(
    browserConnection.projectReference,
    id(1),
    id(101),
  );
  return {
    requests,
    failures,
    beforeNext(name: z.infer<typeof names>, run: () => Promise<void>) {
      if (before || beforeWork)
        throw new Error("Synthetic before-request step already pending");
      before = { name, run };
    },
    query,
    dispose: () => database.dispose(),
    loseNext: (name: z.infer<typeof names>, count: 1 | 2 = 1) => {
      lose = name;
      lostRepliesRemaining = count;
    },
    /** Background sync may settle a lost reply or read before the person does.
     * Withhold its change feed where the case is about the person's own retry. */
    withholdChanges: () => {
      changesWithheld = true;
    },
    loseBeforeNext: (name: z.infer<typeof names>) => {
      loseBefore = name;
    },
    holdNext: (name: z.infer<typeof names>, all = false) => {
      hold = name;
      holdAll = all;
      waitingFor = new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    release: () => {
      hold = undefined;
      release();
    },
    waiting: () => waiting > 0,
    async connect(page: Page, appOrigin: string, path = "/budgets") {
      const realtime = await routeSyntheticRealtime(page.context());
      await page.addInitScript(
        ({ connection, session }) => {
          localStorage.setItem(
            "essential-budget:connections:v1",
            JSON.stringify({
              selectedId: connection.id,
              connections: [connection],
            }),
          );
          localStorage.setItem(
            `essential-budget:auth:${connection.projectReference}`,
            JSON.stringify(session),
          );
        },
        { connection: browserConnection, session },
      );
      const gateway = gateways.get(page.context());
      if (!gateway) throw new Error("Synthetic gateway missing");
      gateway.handle(async (request) => {
        try {
          const url = new URL(request.url);
          expect(url.origin).toBe(browserOrigin);
          expect(request.headers.get("authorization")).toBe(
            "Bearer " + session.access_token,
          );
          expect(request.headers.get("apikey")).toBe(
            browserConnection.publishableKey,
          );
          expect(url.pathname.startsWith("/rest/v1/rpc/")).toBe(true);
          const name = names.parse(url.pathname.split("/").at(-1));
          const body = z
            .object({ request: z.unknown().optional() })
            .strict()
            .parse(await request.json());
          requests.push({ name, ...body });
          if (before?.name === name) {
            const run = before.run;
            before = undefined;
            beforeWork = run();
          }
          if (beforeWork) {
            await beforeWork;
            beforeWork = undefined;
          }
          if (changesWithheld && name === "fn_changes_read")
            return Response.json(
              { message: "Synthetic change feed withheld" },
              { status: 503 },
            );
          if (name === loseBefore) {
            loseBefore = undefined;
            return Response.json(
              { message: "Synthetic request lost before commit" },
              { status: 503 },
            );
          }
          const args =
            name === "fn_session_bootstrap" ? "" : json(body.request);
          const value = reply.parse(
            await query(`BEGIN;${claims()}
            DO $capture$ DECLARE value jsonb; state text; message text; BEGIN
              BEGIN value:=public.${name}(${args});value:=jsonb_build_object('ok',true,'value',value);
              EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE,message=MESSAGE_TEXT;
                value:=jsonb_build_object('ok',false,'error',jsonb_build_object('code',state,'message',message));END;
              PERFORM set_config('synthetic.onboarding',value::text,true);
            END $capture$;SELECT current_setting('synthetic.onboarding')::jsonb;COMMIT;`),
          );
          if (name === hold) {
            if (!holdAll) hold = undefined;
            waiting += 1;
            try {
              await waitingFor;
            } finally {
              waiting -= 1;
            }
          }
          if (value.ok && name === lose) {
            lostRepliesRemaining -= 1;
            if (lostRepliesRemaining === 0) lose = undefined;
            return Response.json(
              { message: "Synthetic lost response" },
              { status: 503 },
            );
          }
          return Response.json(value.ok ? value.value : value.error, {
            status: value.ok ? 200 : 400,
          });
        } catch (error) {
          failures.push(error);
          throw error;
        }
      });
      await page.goto(appOrigin + path);
      return realtime;
    },
    async state() {
      return query(`SELECT jsonb_build_object('welcome',(SELECT welcome_complete FROM public.user_settings WHERE user_id='${id(1)}'),
      'selected',(SELECT last_selected_budget_id FROM public.user_settings WHERE user_id='${id(1)}'),
      'budgets',(SELECT count(*) FROM public.budgets),'accounts',(SELECT count(*) FROM public.accounts),
      'categories',(SELECT count(*) FROM public.categories),'flows',(SELECT count(*) FROM public.flows),'schedules',(SELECT count(*) FROM public.schedules),
      'completions',(SELECT count(*) FROM public.mutation_receipts WHERE command='onboarding.complete'),
      'samples',(SELECT count(*) FROM public.mutation_receipts WHERE command='budget.sample'));`);
    },
  };
}
