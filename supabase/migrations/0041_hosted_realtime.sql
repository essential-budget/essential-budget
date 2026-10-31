-- Only policy management is supported on the managed realtime.messages table.
-- Keep application helpers in public/eb_private and do not alter table ownership.
CREATE FUNCTION public.fn_can_receive_changes(topic text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid;
BEGIN
  actor := eb_private.fn_current_actor();
  IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN RETURN false; END IF;
  IF topic = 'eb:v1:personal:' || actor::text THEN RETURN true; END IF;
  IF EXISTS(SELECT 1 FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id
    WHERE a.user_id=actor AND topic='eb:v1:budget:' || a.budget_id::text) THEN RETURN true; END IF;
  RETURN EXISTS(SELECT 1 FROM eb_private.identity_state i JOIN public.instance_members m ON m.user_id=actor
    WHERE m.role='administrator' AND topic='eb:v1:instance:' || i.instance_id::text);
END $function$;
REVOKE ALL ON FUNCTION public.fn_can_receive_changes(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_can_receive_changes(text) TO authenticated;

-- Restrictive guards prevent an unrelated permissive policy from enabling client
-- publication or unrelated reads. There is deliberately no INSERT allow policy.
CREATE POLICY eb_changes_receive_guard ON realtime.messages AS RESTRICTIVE
  FOR SELECT TO authenticated USING(extension='broadcast' AND topic=(SELECT realtime.topic())
    AND public.fn_can_receive_changes((SELECT realtime.topic())));
CREATE POLICY eb_changes_receive ON realtime.messages FOR SELECT TO authenticated
  USING(extension='broadcast' AND topic=(SELECT realtime.topic())
    AND public.fn_can_receive_changes((SELECT realtime.topic())));
CREATE POLICY eb_changes_anonymous_guard ON realtime.messages AS RESTRICTIVE
  FOR SELECT TO anon USING(false);
CREATE POLICY eb_changes_insert_guard ON realtime.messages AS RESTRICTIVE
  FOR INSERT TO anon,authenticated WITH CHECK(false);
CREATE POLICY eb_changes_update_guard ON realtime.messages AS RESTRICTIVE
  FOR UPDATE TO anon,authenticated USING(false) WITH CHECK(false);
CREATE POLICY eb_changes_delete_guard ON realtime.messages AS RESTRICTIVE
  FOR DELETE TO anon,authenticated USING(false);

CREATE FUNCTION eb_private.fn_broadcast_committed_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE changes jsonb; message jsonb; topic text; event text;
BEGIN
  SELECT COALESCE(jsonb_agg(jsonb_build_object('entityKind',c.entity_kind,'entityId',c.entity_id,
    'operation',c.operation,'entityVersion',c.entity_version,'scopeRevision',c.revision,'requestId',c.request_id)
    ORDER BY c.ordinal),'[]'::jsonb) INTO changes
    FROM (SELECT * FROM public.scope_changes WHERE scope_kind=NEW.scope_kind AND scope_id=NEW.scope_id
      AND revision=NEW.revision ORDER BY ordinal LIMIT 201) c;
  topic := 'eb:v1:' || NEW.scope_kind || ':' || NEW.scope_id::text;
  IF jsonb_array_length(changes) BETWEEN 1 AND 200 THEN
    event := 'change';
    message := jsonb_build_object('protocolVersion',1,'scope',jsonb_build_object('kind',NEW.scope_kind,'id',NEW.scope_id),'changes',changes);
  ELSE
    event := 'reconcile';
    message := jsonb_build_object('protocolVersion',1,'scope',jsonb_build_object('kind',NEW.scope_kind,'id',NEW.scope_id),'reason','queue-overflow');
  END IF;
  BEGIN
    PERFORM realtime.send(message,event,topic,true);
  EXCEPTION WHEN OTHERS THEN
    -- A notification failure cannot erase a valid financial mutation. Durable
    -- scope revisions and the outbox remain available for bounded reconciliation.
    UPDATE public.change_delivery SET attempts=attempts+1,last_error_code='retry_later',
      next_attempt_at=clock_timestamp()+interval '30 seconds'
      WHERE scope_kind=NEW.scope_kind AND scope_id=NEW.scope_id AND revision=NEW.revision;
  END;
  -- send() has no delivery acknowledgement and may report internal failures as
  -- warnings. Never mark the durable outbox delivered from this best-effort hint.
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_broadcast_committed_changes() FROM PUBLIC,anon,authenticated,service_role;
CREATE CONSTRAINT TRIGGER tr_change_delivery_broadcast AFTER INSERT ON public.change_delivery
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eb_private.fn_broadcast_committed_changes();
