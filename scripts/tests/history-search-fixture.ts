import { dependencies, schedules, seed } from "./account-deletion-fixture.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";

export const searchRequest = {
  budgetId: budget,
  query: { kind: "text", text: "" },
  statuses: ["resolved", "deleted"],
  expectedScopeRevision: null,
  expectedSearchRevision: null,
  after: null,
};
export const absentRevision = { generation: 0, afterId: null, completed: true };
export const searchEntities =
  seed +
  schedules +
  dependencies +
  `
UPDATE public.history SET created_at='2026-10-02T12:00:00.000Z',updated_at='2026-10-02T12:00:00.000Z';
UPDATE public.history SET status='deleted' WHERE id='${id(91)}';
INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state,history_id)
VALUES ('${id(81)}','${budget}','${id(52)}','${id(62)}','${id(62)}',1,'2026-10-01',25,'manual','applied','${id(90)}');`;
export const searchRows = fixture + searchEntities;

/** Separate archived occurrence identities, with millisecond-precise action times. */
export function historyCopies(first: number, last: number) {
  return `INSERT INTO public.history(id,budget_id,flow_id,schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot,created_at,updated_at)
    SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,budget_id,NULL,
      ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,1,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,
      jsonb_set(schedule_snapshot,'{id}',to_jsonb('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))),created_at,updated_at
    FROM public.history CROSS JOIN generate_series(${first},${last}) n WHERE id='${id(91)}';`;
}
export const historySearchCall = (request: unknown = searchRequest) =>
  `public.fn_history_search_read(${json(request)})`;
export const assertRefusal = (call: string, message: string, code: string) =>
  `DO $assert$ BEGIN BEGIN PERFORM ${call};
    EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
    RAISE EXCEPTION 'Expected exact History search refusal';END $assert$;`;
export const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");
