CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE FUNCTION eb_observation.dispatch()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE s eb_observation.settings;
BEGIN
  SELECT * INTO STRICT s FROM eb_observation.settings;
  IF clock_timestamp() >= s.ends_at THEN
    PERFORM cron.unschedule('eb-observation-self');
    RETURN;
  END IF;
  PERFORM net.http_post(
    url := s.project_url || '/rest/v1/rpc/fn_eb_observation_ping',
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', s.publishable_key),
    body := jsonb_build_object('capability', s.capability),
    timeout_milliseconds := 10000
  );
END;
$$;
REVOKE ALL ON FUNCTION eb_observation.dispatch() FROM PUBLIC, anon, authenticated;
SELECT cron.schedule('eb-observation-self', '17 */6 * * *', 'SELECT eb_observation.dispatch()');
SELECT eb_observation.dispatch();
