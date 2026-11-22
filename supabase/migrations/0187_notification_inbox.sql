-- Reuse the existing payload validators on both local and hosted installations.
CREATE OR REPLACE FUNCTION eb_private.fn_notification_digest_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $function$
DECLARE bill jsonb;reference jsonb;total jsonb;field text;currencies bigint;
BEGIN
  IF NOT eb_private.fn_json_object_shape(value,ARRAY['version','digestDate','leadDays','bills','totals'])
    OR NOT eb_private.fn_json_integer_valid(value->'version',1,1)
    OR NOT eb_private.fn_json_date_valid(value->'digestDate')
    OR NOT eb_private.fn_json_integer_valid(value->'leadDays',0,9007199254740991)
    OR jsonb_typeof(value->'bills') IS DISTINCT FROM 'array' OR jsonb_typeof(value->'totals') IS DISTINCT FROM 'array' THEN RETURN false;END IF;
  FOR bill IN SELECT jsonb_array_elements(value->'bills') LOOP
    IF NOT eb_private.fn_json_object_shape(bill,ARRAY['budget','flow','currency','amount','dueDate'])
      OR NOT eb_private.fn_json_integer_valid(bill->'amount',0,9007199254740991)
      OR NOT eb_private.fn_json_date_valid(bill->'dueDate')
      OR jsonb_typeof(bill->'currency') IS DISTINCT FROM 'string'
      OR NOT EXISTS(SELECT 1 FROM public.currencies WHERE code=bill->>'currency') THEN RETURN false;END IF;
    FOREACH field IN ARRAY ARRAY['budget','flow'] LOOP
      reference:=bill->field;
      IF NOT eb_private.fn_json_object_shape(reference,ARRAY['kind','id','name'])
        OR NOT COALESCE(reference->>'kind'=ANY(ARRAY[field,'historical-'||field]),false)
        OR NOT eb_private.fn_json_uuid_valid(reference->'id')
        OR jsonb_typeof(reference->'name') IS DISTINCT FROM 'string' OR btrim(reference->>'name')='' THEN RETURN false;END IF;
    END LOOP;
    IF bill->'budget'->>'kind'='historical-budget' AND bill->'flow'->>'kind'<>'historical-flow' THEN RETURN false;END IF;
  END LOOP;
  FOR total IN SELECT jsonb_array_elements(value->'totals') LOOP
    IF NOT eb_private.fn_json_object_shape(total,ARRAY['currency','amount'])
      OR jsonb_typeof(total->'currency') IS DISTINCT FROM 'string'
      OR NOT EXISTS(SELECT 1 FROM public.currencies WHERE code=total->>'currency')
      OR NOT eb_private.fn_json_integer_valid(total->'amount',0,9007199254740991) THEN RETURN false;END IF;
  END LOOP;
  SELECT count(DISTINCT b->>'currency') INTO currencies FROM jsonb_array_elements(value->'bills') b;
  IF currencies<>jsonb_array_length(value->'totals') OR currencies<>(SELECT count(DISTINCT t->>'currency') FROM jsonb_array_elements(value->'totals') t) THEN RETURN false;END IF;
  IF EXISTS(SELECT 1 FROM (SELECT b->>'currency' AS currency,sum((b->>'amount')::numeric) AS amount FROM jsonb_array_elements(value->'bills') b GROUP BY b->>'currency') sums
    WHERE sums.amount>9007199254740991 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(value->'totals') t WHERE t->>'currency'=sums.currency AND (t->>'amount')::numeric=sums.amount)) THEN RETURN false;END IF;
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_notification_notice_valid(kind text,value jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $function$
DECLARE required text[];optional text[]:='{}';field text;actor jsonb;connection jsonb;
BEGIN
  CASE kind
    WHEN 'budget-invite' THEN required:=ARRAY['version','budgetName','actor','permission'];
    WHEN 'instance-invite' THEN required:=ARRAY['version','instanceName','actor','role'];
    WHEN 'budget-updated','access-revoked','budget-deleted','user-left' THEN required:=ARRAY['version','budgetName','actor'];
    WHEN 'access-changed' THEN required:=ARRAY['version','budgetName','actor','newPermission'];optional:=ARRAY['previousPermission'];
    WHEN 'owner-demoted' THEN required:=ARRAY['version','budgetName','newPermission'];optional:=ARRAY['actor'];
    WHEN 'bank-reauth-required' THEN required:=ARRAY['version','connection','reason'];
    WHEN 'bank-connection-restored' THEN required:=ARRAY['version','connection'];
    WHEN 'receipt-price-low' THEN required:=ARRAY['version','productKey','productName','amount','currency'];optional:=ARRAY['budgetName','store'];
    WHEN 'receipt-recap-annual' THEN required:=ARRAY['version','year'];optional:=ARRAY['budgetName','receiptsScanned'];
    WHEN 'account-removal-notice' THEN required:=ARRAY['version','graceDays'];
    ELSE RETURN false;
  END CASE;
  IF jsonb_typeof(value) IS DISTINCT FROM 'object' OR NOT value ?& required OR value-(required||optional)<>'{}'::jsonb
    OR NOT eb_private.fn_json_integer_valid(value->'version',1,1) THEN RETURN false;END IF;
  FOREACH field IN ARRAY ARRAY['budgetName','instanceName','productKey','productName','store'] LOOP
    IF value ? field AND (jsonb_typeof(value->field) IS DISTINCT FROM 'string' OR btrim(value->>field)='') THEN RETURN false;END IF;
  END LOOP;
  IF value ? 'actor' THEN
    actor:=value->'actor';
    IF NOT eb_private.fn_json_object_shape(actor,ARRAY['kind','id','label']) OR actor->>'kind' IS DISTINCT FROM 'historical-user'
      OR NOT (actor->'id'='null'::jsonb OR eb_private.fn_json_uuid_valid(actor->'id'))
      OR jsonb_typeof(actor->'label') IS DISTINCT FROM 'string' OR btrim(actor->>'label')='' THEN RETURN false;END IF;
  END IF;
  FOREACH field IN ARRAY ARRAY['permission','previousPermission','newPermission'] LOOP
    IF value ? field AND NOT COALESCE(value->>field=ANY(ARRAY['view','edit','owner']),false) THEN RETURN false;END IF;
  END LOOP;
  IF kind='owner-demoted' AND value->>'newPermission'='owner' THEN RETURN false;END IF;
  IF kind='instance-invite' AND NOT COALESCE(value->>'role'=ANY(ARRAY['member','administrator']),false) THEN RETURN false;END IF;
  IF value ? 'connection' THEN
    connection:=value->'connection';
    IF NOT eb_private.fn_json_object_shape(connection,ARRAY['kind','id','institutionName'])
      OR NOT COALESCE(connection->>'kind'=ANY(ARRAY['bank-connection','historical-bank-connection']),false)
      OR NOT eb_private.fn_json_uuid_valid(connection->'id')
      OR jsonb_typeof(connection->'institutionName') IS DISTINCT FROM 'string' OR btrim(connection->>'institutionName')='' THEN RETURN false;END IF;
  END IF;
  IF kind='bank-reauth-required' AND NOT COALESCE(value->>'reason'=ANY(ARRAY['login-required','permission-revoked','connection-ended']),false) THEN RETURN false;END IF;
  IF kind='receipt-price-low' THEN
    IF NOT eb_private.fn_json_integer_valid(value->'amount',0,9007199254740991)
      OR jsonb_typeof(value->'currency') IS DISTINCT FROM 'string'
      OR NOT EXISTS(SELECT 1 FROM public.currencies WHERE code=value->>'currency') THEN RETURN false;END IF;
  ELSIF kind='receipt-recap-annual' THEN
    IF NOT eb_private.fn_json_integer_valid(value->'year',1,9999)
      OR (value ? 'receiptsScanned' AND NOT eb_private.fn_json_integer_valid(value->'receiptsScanned',0,9007199254740991)) THEN RETURN false;END IF;
  ELSIF kind='account-removal-notice' AND NOT eb_private.fn_json_integer_valid(value->'graceDays',1,9007199254740991) THEN RETURN false;END IF;
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_notification_system_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE field text;
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'object' OR NOT value ? 'version'
    OR value-ARRAY['version','title','message']<>'{}'::jsonb
    OR NOT eb_private.fn_json_integer_valid(value->'version',1,1) THEN RETURN false;END IF;
  FOREACH field IN ARRAY ARRAY['title','message'] LOOP
    IF value ? field AND jsonb_typeof(value->field) IS DISTINCT FROM 'string' THEN RETURN false;END IF;
  END LOOP;
  RETURN true;
END $function$;

-- Personal history remains distinct from current resource and invitation authority.
CREATE FUNCTION public.fn_notifications_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE actor uuid;revision bigint;cursor_value jsonb;after_stamp timestamptz;after_id uuid;
  total_count bigint;unread_count bigint;row_value record;item jsonb;items jsonb:='[]'::jsonb;
  last_id uuid;last_stamp timestamptz;next_cursor jsonb:='null'::jsonb;
  envelope jsonb;envelope_bytes bigint;page_bytes bigint;item_bytes bigint;
BEGIN
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN
    RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501';END IF;
  IF eb_private.fn_json_object_shape(request,ARRAY['after','expectedScopeRevision']) IS NOT TRUE
    OR (request->'expectedScopeRevision'<>'null'::jsonb
      AND eb_private.fn_json_integer_valid(request->'expectedScopeRevision',0,9007199254740991) IS NOT TRUE) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  cursor_value:=request->'after';
  IF cursor_value<>'null'::jsonb THEN
    IF request->'expectedScopeRevision'='null'::jsonb
      OR eb_private.fn_json_object_shape(cursor_value,ARRAY['createdAt','id']) IS NOT TRUE
      OR eb_private.fn_json_uuid_valid(cursor_value->'id') IS NOT TRUE
      OR jsonb_typeof(cursor_value->'createdAt') IS DISTINCT FROM 'string'
      OR cursor_value->>'createdAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    after_stamp:=(cursor_value->>'createdAt')::timestamptz;
    after_id:=(cursor_value->>'id')::uuid;
    IF to_char(after_stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')<>cursor_value->>'createdAt' THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  END IF;
  SELECT COALESCE((SELECT r.revision FROM public.scope_revisions r WHERE r.kind='personal' AND r.id=actor),0) INTO revision;
  IF request->'expectedScopeRevision'<>'null'::jsonb AND (request->>'expectedScopeRevision')::bigint<>revision THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  IF after_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.notifications n
    WHERE n.recipient_id=actor AND n.id=after_id AND n.created_at=after_stamp) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT count(*),count(*) FILTER(WHERE read_at IS NULL) INTO total_count,unread_count
    FROM public.notifications WHERE recipient_id=actor;
  IF total_count>9007199254740991 THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003';END IF;
  envelope:=jsonb_build_object('actorId',actor,'scopeRevision',revision,'after',cursor_value,
    'totalCount',total_count,'unreadCount',unread_count);
  -- A page targets 1 MiB; one larger valid notice can occupy a page up to 8 MiB.
  -- These operational bounds never limit the total retained notification count.
  envelope_bytes:=octet_length((envelope||jsonb_build_object('items','[]'::jsonb,
    'nextAfter',jsonb_build_object('id','00000000-0000-4000-8000-000000000000','createdAt','9999-12-31T23:59:59.999Z')))::text);
  page_bytes:=envelope_bytes;
  FOR row_value IN SELECT n.* FROM public.notifications n WHERE n.recipient_id=actor
    AND (after_id IS NULL OR n.created_at<after_stamp OR (n.created_at=after_stamp AND n.id>after_id))
    ORDER BY n.created_at DESC,n.id ASC LIMIT 100 LOOP
    IF (CASE row_value.kind
      WHEN 'system' THEN eb_private.fn_notification_system_valid(row_value.parameters)
      WHEN 'bill-due-digest' THEN eb_private.fn_notification_digest_valid(row_value.parameters)
      ELSE eb_private.fn_notification_notice_valid(row_value.kind,row_value.parameters)
      END) IS NOT TRUE THEN RAISE EXCEPTION 'EB_NOTIFICATION_CONTENT_INVALID' USING ERRCODE='55000';END IF;
    item:=jsonb_build_object('id',row_value.id,
      'content',jsonb_build_object('kind',row_value.kind,'parameters',row_value.parameters),
      'budgetId',row_value.budget_id,'historicalBudgetId',row_value.historical_budget_id,
      'invitationId',row_value.invitation_id,'historicalInvitationId',row_value.historical_invitation_id,
      'readAt',to_char(row_value.read_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'actionedAt',to_char(row_value.actioned_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'response',row_value.response,'version',row_value.version,
      'createdAt',to_char(row_value.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'updatedAt',to_char(row_value.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
    item_bytes:=octet_length(item::text)+2;
    IF item_bytes>8388608-envelope_bytes THEN RAISE EXCEPTION 'EB_NOTIFICATION_READ_CAPACITY' USING ERRCODE='54000';END IF;
    IF jsonb_array_length(items)>0 AND page_bytes+item_bytes>1048576 THEN EXIT;END IF;
    items:=items||jsonb_build_array(item);page_bytes:=page_bytes+item_bytes;
    last_id:=row_value.id;last_stamp:=row_value.created_at;
  END LOOP;
  IF last_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.notifications n WHERE n.recipient_id=actor
    AND (n.created_at<last_stamp OR (n.created_at=last_stamp AND n.id>last_id))) THEN
    next_cursor:=jsonb_build_object('id',last_id,'createdAt',to_char(last_stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  END IF;
  RETURN envelope||jsonb_build_object('items',items,'nextAfter',next_cursor);
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
  RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_notification_digest_valid(jsonb),eb_private.fn_notification_notice_valid(text,jsonb),eb_private.fn_notification_system_valid(jsonb),public.fn_notifications_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_notification_digest_valid(jsonb),eb_private.fn_notification_notice_valid(text,jsonb),eb_private.fn_notification_system_valid(jsonb),public.fn_notifications_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_notifications_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_notifications_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;
