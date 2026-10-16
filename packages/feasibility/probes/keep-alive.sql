-- Disposable feasibility only. No financial data or product schema.
CREATE SCHEMA eb_observation;
REVOKE ALL ON SCHEMA eb_observation FROM PUBLIC, anon, authenticated;
CREATE TABLE eb_observation.settings (
  singleton boolean PRIMARY KEY CHECK (singleton),
  arm text NOT NULL CHECK (arm IN ('self', 'desktop')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  capability uuid NOT NULL,
  project_url text NOT NULL,
  publishable_key text NOT NULL
);
CREATE TABLE eb_observation.receipts (
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON ALL TABLES IN SCHEMA eb_observation FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.fn_eb_observation_ping(capability uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM eb_observation.settings s
    WHERE s.capability = fn_eb_observation_ping.capability
      AND clock_timestamp() >= s.starts_at AND clock_timestamp() < s.ends_at
  ) THEN
    RAISE EXCEPTION 'Observation capability unavailable' USING ERRCODE = '42501';
  END IF;
  INSERT INTO eb_observation.receipts DEFAULT VALUES;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_eb_observation_ping(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_eb_observation_ping(uuid) TO anon;

-- Installed only on the self arm. The desktop arm has no cron or pg_net job.
-- The runner installs the dispatcher after creating the hosted extensions.
