-- Private relationships are scoped to live identities, never budget ownership.
CREATE TABLE public.invitation_blocks (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_invitation_blocks_pk PRIMARY KEY,
  owner_user_id uuid NOT NULL CONSTRAINT fk_invitation_blocks_owner REFERENCES public.users(id) ON DELETE CASCADE,
  blocked_user_id uuid NOT NULL CONSTRAINT fk_invitation_blocks_target REFERENCES public.users(id) ON DELETE CASCADE,
  reason text CONSTRAINT ck_invitation_blocks_reason CHECK (reason IN ('declined-invitation','manual')),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_invitation_blocks_pair UNIQUE(owner_user_id,blocked_user_id),
  CONSTRAINT ck_invitation_blocks_not_self CHECK (owner_user_id<>blocked_user_id)
);
CREATE INDEX idx_invitation_blocks_list ON public.invitation_blocks(owner_user_id,created_at DESC,id);
CREATE TRIGGER tr_invitation_blocks_00_lock BEFORE INSERT OR UPDATE OR DELETE ON public.invitation_blocks
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();
ALTER TABLE public.invitation_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invitation_blocks FROM PUBLIC;

-- Only narrowly authorized server routines may inspect the reverse relationship.
CREATE FUNCTION eb_private.fn_invitation_is_blocked(recipient uuid,inviter uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  SELECT EXISTS(SELECT 1 FROM public.invitation_blocks WHERE owner_user_id=recipient AND blocked_user_id=inviter);
$function$;
REVOKE ALL ON FUNCTION eb_private.fn_invitation_is_blocked(uuid,uuid) FROM PUBLIC;
DO $privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON public.invitation_blocks FROM %I',role_name);
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_invitation_is_blocked(uuid,uuid) FROM %I',role_name);
  END LOOP;
END $privileges$;
