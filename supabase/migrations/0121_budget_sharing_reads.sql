-- Authorized fresh reads and new receipts include the persisted grouping state.
-- Existing mutation receipts remain immutable and replay their original bytes.
CREATE OR REPLACE FUNCTION eb_private.fn_budget_json(target_budget_id uuid, actor_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT jsonb_build_object('id', b.id, 'name', b.name, 'currency', b.currency,
    'receiptsFirst', b.receipts_first, 'shareDetailsVisibleToAll', b.share_details_visible_to_all,
    'sharingMode', b.sharing_mode, 'isAiGenerated', b.is_ai_generated, 'themeId', b.theme_id, 'iconSetId', b.icon_set_id, 'permission', a.role,
    'createdAt', to_char(b.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt', to_char(b.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'version', b.version)
  FROM public.budgets b JOIN public.budget_access a ON a.budget_id = b.id AND a.user_id = actor_id
  WHERE b.id = target_budget_id
$function$;
