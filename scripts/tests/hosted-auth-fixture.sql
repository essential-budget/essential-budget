-- Synthetic database contract only. No signature verification or live Auth service.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE ROLE authenticator;
CREATE SCHEMA auth;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  encrypted_password text,
  email text,
  raw_user_meta_data jsonb DEFAULT '{}'::jsonb,
  raw_app_meta_data jsonb DEFAULT '{}'::jsonb,
  email_confirmed_at timestamptz,
  banned_until timestamptz,
  deleted_at timestamptz
);
CREATE TABLE auth.sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  not_after timestamptz
);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $fixture$
  SELECT (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid;
$fixture$;

-- Synthetic managed-schema contract for local policy execution only. This does
-- not implement the Storage API, blob persistence or the provider's helper.
-- Actual endpoint/operation behavior requires the separate hosted proof.
CREATE SCHEMA storage;
CREATE TABLE storage.buckets (
  id text PRIMARY KEY,
  name text NOT NULL,
  public boolean NOT NULL DEFAULT false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
CREATE TABLE storage.objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id text NOT NULL REFERENCES storage.buckets(id),
  name text NOT NULL,
  metadata jsonb,
  UNIQUE(bucket_id,name)
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO anon,authenticated,service_role;
CREATE POLICY synthetic_storage_service ON storage.objects TO service_role USING (true) WITH CHECK (true);
CREATE FUNCTION storage.allow_only_operation(operation text) RETURNS boolean LANGUAGE sql STABLE AS $fixture$
  SELECT COALESCE(current_setting('synthetic.storage_operation',true)=operation,false);
$fixture$;

-- Synthetic Vault permissions/transaction facade only. It deliberately keeps
-- synthetic values in a separate test table and performs NO encryption. Actual
-- encryption, helper behavior and logging require the isolated hosted proof.
CREATE SCHEMA vault;
CREATE TABLE vault.secrets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), secret text NOT NULL);
CREATE TABLE vault.synthetic_values (id uuid PRIMARY KEY REFERENCES vault.secrets(id) ON DELETE CASCADE, value text NOT NULL);
CREATE VIEW vault.decrypted_secrets AS SELECT s.id,v.value AS decrypted_secret
  FROM vault.secrets s JOIN vault.synthetic_values v USING(id);
CREATE FUNCTION vault.create_secret(new_secret text, new_name text DEFAULT NULL, new_description text DEFAULT '', new_key_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog AS $fixture$
DECLARE target uuid;
BEGIN
  -- Mirror the observed creation-helper ordering, including its unsafe initial
  -- plaintext INSERT, so wrapper tests must prove a nonsecret placeholder.
  INSERT INTO vault.secrets(secret) VALUES(new_secret) RETURNING id INTO target;
  INSERT INTO vault.synthetic_values VALUES(target,new_secret);
  UPDATE vault.secrets SET secret='synthetic-opaque-placeholder' WHERE id=target;
  RETURN target;
END $fixture$;
CREATE FUNCTION vault.update_secret(secret_id uuid, new_secret text DEFAULT NULL, new_name text DEFAULT NULL, new_description text DEFAULT NULL, new_key_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $fixture$
BEGIN
  UPDATE vault.synthetic_values SET value=new_secret WHERE id=secret_id;
  UPDATE vault.secrets SET secret='synthetic-opaque-placeholder' WHERE id=secret_id;
END $fixture$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA vault FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA vault TO service_role;
GRANT SELECT ON vault.secrets,vault.decrypted_secrets TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA vault TO service_role;

-- Synthetic Realtime managed schema for SQL policy/transaction tests. This does
-- not prove WebSocket admission, service settings, replication or token expiry.
CREATE SCHEMA realtime;
CREATE TABLE realtime.messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  topic text NOT NULL,
  extension text NOT NULL,
  payload jsonb NOT NULL,
  event text NOT NULL,
  private boolean NOT NULL DEFAULT false
);
ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA realtime TO anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON realtime.messages TO anon,authenticated;
GRANT USAGE,SELECT ON SEQUENCE realtime.messages_id_seq TO anon,authenticated;
CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $fixture$
  SELECT current_setting('realtime.topic',true);
$fixture$;
CREATE FUNCTION realtime.send(payload jsonb,event text,topic text,private boolean DEFAULT true)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fixture$
BEGIN
  PERFORM set_config('realtime.topic',topic,true);
  INSERT INTO realtime.messages(topic,extension,payload,event,private)
  VALUES(topic,'broadcast',CASE WHEN payload ? 'id' THEN payload ELSE payload || jsonb_build_object('id',gen_random_uuid()) END,event,private);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Synthetic Broadcast could not be submitted';
END;
$fixture$;
