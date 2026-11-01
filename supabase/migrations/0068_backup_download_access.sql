-- Edge byte reads use this current-user predicate before and after bounded Storage IO.
-- Direct bucket reads remain closed so cached Storage responses cannot outlive a hold.
CREATE FUNCTION public.fn_backup_object_read_allowed(object_name text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; generation_id_value uuid; object_id_value uuid;
BEGIN
  IF object_name IS NULL OR length(object_name)<>77
    OR object_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.age$'
    OR NOT eb_private.fn_json_uuid_valid(to_jsonb(split_part(object_name,'/',1)))
    OR NOT eb_private.fn_json_uuid_valid(to_jsonb(left(split_part(object_name,'/',2),36))) THEN RETURN false;END IF;
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN RETURN false;END IF;
  generation_id_value:=split_part(object_name,'/',1)::uuid;
  object_id_value:=left(split_part(object_name,'/',2),36)::uuid;
  RETURN EXISTS(
    SELECT 1 FROM eb_private.backup_downloads d
    JOIN public.backup_generations g ON g.id=d.held_generation_id AND g.id=d.generation_id AND g.budget_id=d.budget_id
    JOIN public.budget_access a ON a.budget_id=d.budget_id AND a.user_id=actor AND a.role='owner'
    JOIN eb_private.backup_publications publication ON publication.generation_id=g.id
    WHERE d.actor_id=actor AND g.id=generation_id_value AND d.expires_at>clock_timestamp()
      AND g.scope='budget' AND g.kind='logical' AND g.state IN ('published','retired')
      AND g.verified_at IS NOT NULL AND g.published_at IS NOT NULL
      AND EXISTS(SELECT 1 FROM public.object_pins pin WHERE pin.kind='download' AND pin.download_id=d.id
        AND pin.object_id=g.manifest_object_id AND pin.expires_at=d.expires_at)
      AND (
        EXISTS(SELECT 1 FROM eb_private.backup_upload_parts p WHERE p.generation_id=g.id AND p.id=object_id_value AND p.state='verified')
        OR EXISTS(SELECT 1 FROM eb_private.backup_catalog_objects c WHERE c.generation_id=g.id AND c.id=object_id_value AND c.state='verified')
      )
  );
END $function$;
REVOKE ALL ON FUNCTION public.fn_backup_object_read_allowed(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_object_read_allowed(text) TO authenticated;
