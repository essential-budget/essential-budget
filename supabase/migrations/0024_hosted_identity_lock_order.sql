-- Hosted lifecycle changes acquire the same lock before touching Auth rows or
-- cascading into shared identity/membership rows.
CREATE TRIGGER tr_auth_users_00_lock BEFORE UPDATE OF banned_until, deleted_at OR DELETE ON auth.users
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();
