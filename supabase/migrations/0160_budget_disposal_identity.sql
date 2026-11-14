-- A deletion receipt retains recovery authority without preserving live membership.
-- This operational identity is never part of a portable financial backup.
CREATE TABLE eb_private.budget_disposals (
  budget_id uuid PRIMARY KEY,
  owner_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 200),
  currency text NOT NULL REFERENCES public.currencies(code) ON DELETE RESTRICT,
  version public.positive_integer NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp())
);
ALTER TABLE eb_private.budget_disposals ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_budget_disposals_owner ON eb_private.budget_disposals(owner_user_id,deleted_at DESC,budget_id DESC);

-- Only the eventual disposal transaction calls this before removing the parent.
-- Its rollback also removes this record; there is no application execution grant.
CREATE FUNCTION eb_private.fn_record_budget_disposal(target_budget uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; current_budget public.budgets%ROWTYPE;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  SELECT * INTO current_budget FROM public.budgets WHERE id=target_budget FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role='owner') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF (SELECT count(*) FROM public.budget_access WHERE budget_id=target_budget AND role='owner')<>1 THEN
    RAISE EXCEPTION 'EB_BUDGET_HAS_COOWNERS' USING ERRCODE='23514';END IF;
  INSERT INTO eb_private.budget_disposals(budget_id,owner_user_id,name,currency,version)
    VALUES(target_budget,actor,current_budget.name,current_budget.currency,current_budget.version);
END $function$;

-- Historical generation creators and former members confer no recovery authority.
-- A retained identity applies only after the live parent is absent.
CREATE FUNCTION eb_private.fn_budget_recovery_allowed(target_budget uuid,actor uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT actor IS NOT NULL AND actor IS NOT DISTINCT FROM eb_private.fn_current_actor()
    AND EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor)
    AND (EXISTS(SELECT 1 FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id
      WHERE b.id=target_budget AND a.user_id=actor AND a.role='owner')
      OR (NOT EXISTS(SELECT 1 FROM public.budgets WHERE id=target_budget)
        AND EXISTS(SELECT 1 FROM eb_private.budget_disposals WHERE budget_id=target_budget AND owner_user_id=actor)));
$function$;

CREATE FUNCTION eb_private.fn_require_budget_recovery_owner(target_budget uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;
BEGIN
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501';END IF;
  IF NOT eb_private.fn_budget_recovery_allowed(target_budget,actor) THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  RETURN actor;
END $function$;
REVOKE ALL ON TABLE eb_private.budget_disposals FROM PUBLIC;
REVOKE ALL ON FUNCTION eb_private.fn_record_budget_disposal(uuid),eb_private.fn_budget_recovery_allowed(uuid,uuid),eb_private.fn_require_budget_recovery_owner(uuid) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON TABLE eb_private.budget_disposals FROM %I',role_name);
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_record_budget_disposal(uuid),eb_private.fn_budget_recovery_allowed(uuid,uuid),eb_private.fn_require_budget_recovery_owner(uuid) FROM %I',role_name);
  END LOOP;
END $privileges$;
