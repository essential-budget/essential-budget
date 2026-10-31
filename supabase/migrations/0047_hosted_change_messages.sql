-- Initial hints and acknowledged retries share one minimal payload contract.
-- Database Broadcast still does not acknowledge delivery.
CREATE OR REPLACE FUNCTION eb_private.fn_broadcast_committed_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE message jsonb;
BEGIN
  message:=eb_private.fn_change_message(NEW.scope_kind,NEW.scope_id,NEW.revision);
  BEGIN
    PERFORM realtime.send(message->'payload',message->>'event',message->>'topic',true);
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.change_delivery SET attempts=least(attempts+1,9007199254740991),last_error_code='retry_later',
      next_attempt_at=clock_timestamp()+interval '30 seconds'
      WHERE scope_kind=NEW.scope_kind AND scope_id=NEW.scope_id AND revision=NEW.revision;
  END;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_broadcast_committed_changes() FROM PUBLIC,anon,authenticated,service_role;
