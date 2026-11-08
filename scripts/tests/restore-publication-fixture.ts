import { budget, id, json } from "./mutation-fixture.js";
import {
  account,
  settings,
  stage,
  target,
} from "./portable-restore-fixture.js";

export const personalStage =
  "current_setting('synthetic.personal_stage')::uuid";
export const budgetStage = "current_setting('synthetic.budget_stage')::uuid";
export const destination = `(SELECT destination_id FROM eb_private.portable_restore_rows WHERE stage_id=${budgetStage} AND entity='budget')`;
export const publish =
  "eb_private.fn_portable_restore_publish(current_setting('synthetic.publish_request')::jsonb)";
const preferenceRow = {
  user_id: id(1),
  push_enabled: true,
  delivery_hour: 18,
  timezone: "America/New_York",
  digest_frequency: "weekly",
  digest_weekday: 3,
  include_past_due: true,
  updated_at: account.updated_at,
  version: "99",
};
const notification = {
  id: id(41001),
  recipient_id: id(1),
  kind: "system",
  budget_id: null,
  invitation_id: null,
  historical_budget_id: null,
  historical_invitation_id: null,
  parameters: '{"version":1,"message":"Synthetic restored notice"}',
  read_at: null,
  actioned_at: null,
  response: null,
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "7",
};
export const imageRow = {
  id: id(41002),
  owner_user_id: id(1),
  budget_id: null,
  kind: "image",
  state: "confirmed",
  mime_type: "image/png",
  sha256: "a".repeat(64),
  byte_size: "100",
  width: 1,
  height: 1,
  confirmed_at: account.created_at,
  created_at: account.created_at,
};
const request = (
  settingsChoice = "use-backup",
  notificationsChoice = "use-backup",
  requestId = id(41100),
) =>
  `SELECT set_config('synthetic.publish_request',jsonb_build_object('requestId','${requestId}','stageId',${target},'preferences',jsonb_build_object('settings',${json(settingsChoice)},'notifications',${json(notificationsChoice)},'expectedSha256',eb_private.fn_portable_restore_preferences(${target})->'sha256'))::text,true);`;
export function setup(
  options: {
    settingsChoice?: string;
    notificationsChoice?: string;
    rows?: Record<string, unknown[]>;
    budgetOnly?: boolean;
    budgetRows?: Record<string, unknown[]>;
    requestOffset?: number;
    budgetContentVersion?: number;
  } = {},
) {
  const requestOffset = options.requestOffset ?? 0;
  const rows = {
    "user-settings": [
      {
        ...settings,
        interface_language: "es",
        format_locale: "es-ES",
        appearance: "dark",
        last_selected_budget_id: budget,
        version: "87",
      },
    ],
    "user-budget-sort": [
      {
        user_id: id(1),
        budget_id: budget,
        sort_order: "123.12345678",
        version: "5",
      },
    ],
    notification: [notification],
    "notification-preferences": [preferenceRow],
    "notification-kind-preferences": [
      { user_id: id(1), kind: "system", enabled: false },
    ],
    ...options.rows,
  };
  let sql = `INSERT INTO public.notification_kind_preferences(user_id,kind,enabled) VALUES('${id(1)}','budget-updated',false);`;
  if (!options.budgetOnly)
    sql += `${stage(rows, true, id(41101 + requestOffset))}SELECT set_config('synthetic.personal_stage',${target}::text,true);`;
  sql += `${stage(options.budgetRows ?? {}, false, id(41102 + requestOffset), budget, false, options.budgetContentVersion ?? 1)}SELECT set_config('synthetic.budget_stage',${target}::text,true);`;
  const selected = options.budgetOnly
    ? `ARRAY[${budgetStage}]`
    : `ARRAY[${personalStage},${budgetStage}]`;
  sql += `SELECT eb_private.fn_portable_restore_map(${target},${selected});
    SELECT eb_private.fn_portable_restore_history_map(${budgetStage});SELECT eb_private.fn_portable_restore_actor_map(${budgetStage});
    SELECT eb_private.fn_portable_restore_project_step(${budgetStage},0);`;
  if (!options.budgetOnly)
    sql += `SELECT eb_private.fn_portable_restore_project_step(${personalStage},0);SELECT set_config('synthetic.restore',${personalStage}::text,true);`;
  sql += request(
    options.settingsChoice ??
      (options.budgetOnly ? "keep-current" : "use-backup"),
    options.notificationsChoice ??
      (options.budgetOnly ? "keep-current" : "use-backup"),
    id(41100 + requestOffset),
  );
  return sql;
}
