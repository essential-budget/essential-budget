-- Private fencing history survives removal/recreation of an Auth identity.
-- No password, password hash, recovery capability or application permission is stored here.
CREATE TABLE eb_private.instance_credential_generations (
  user_id uuid CONSTRAINT idx_instance_credential_generations_user PRIMARY KEY,
  generation public.positive_integer NOT NULL DEFAULT 1
);

-- Drain existing Auth writers before seeding and installing observers. The migration
-- transaction holds this table lock through installation, so no credential change is missed.
LOCK TABLE auth.users IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO eb_private.instance_credential_generations(user_id) SELECT id FROM auth.users;

CREATE FUNCTION eb_private.fn_record_auth_credential_generation() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE target uuid;
BEGIN
  IF TG_OP='DELETE' THEN target:=OLD.id; ELSE target:=NEW.id; END IF;
  INSERT INTO eb_private.instance_credential_generations AS current_generation(user_id,generation)
    VALUES(target,1)
    ON CONFLICT(user_id) DO UPDATE SET generation=current_generation.generation+1;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $function$;

-- Acquire the shared identity serialization row before any Auth tuple changes.
-- Re-encryption also advances the generation: old recovery intent fails closed.
CREATE TRIGGER tr_auth_users_03_credential_lock
  BEFORE INSERT OR UPDATE OF encrypted_password OR DELETE ON auth.users
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();
CREATE TRIGGER tr_auth_credential_generation_insert AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_record_auth_credential_generation();
CREATE TRIGGER tr_auth_credential_generation_delete AFTER DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_record_auth_credential_generation();
CREATE TRIGGER tr_auth_credential_generation_update AFTER UPDATE OF encrypted_password ON auth.users
  FOR EACH ROW WHEN (OLD.encrypted_password IS DISTINCT FROM NEW.encrypted_password)
  EXECUTE FUNCTION eb_private.fn_record_auth_credential_generation();

REVOKE ALL ON eb_private.instance_credential_generations FROM PUBLIC;
REVOKE ALL ON FUNCTION eb_private.fn_record_auth_credential_generation() FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON eb_private.instance_credential_generations FROM %I',role_name);
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_record_auth_credential_generation() FROM %I',role_name);
  END LOOP;
END $privileges$;
