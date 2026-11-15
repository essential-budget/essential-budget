-- Existing token invitations retain their required expiry; named intent has no token.
ALTER TABLE public.invitations
  ADD COLUMN invitation_kind text NOT NULL DEFAULT 'join-link'
    CONSTRAINT ck_invitations_kind CHECK (invitation_kind IN ('join-link','named')),
  ALTER COLUMN token_digest DROP NOT NULL,
  ALTER COLUMN expires_at DROP NOT NULL,
  ADD CONSTRAINT ck_invitations_delivery_identity CHECK (
    (invitation_kind='join-link' AND token_digest IS NOT NULL AND expires_at IS NOT NULL)
    OR (invitation_kind='named' AND token_digest IS NULL AND budget_id IS NOT NULL
      AND recipient_email IS NOT NULL AND recipient_email=lower(recipient_email)
      AND length(recipient_email)<=254));

CREATE UNIQUE INDEX idx_invitations_named_pending_email
  ON public.invitations(budget_id,recipient_email)
  WHERE invitation_kind='named' AND accepted_at IS NULL AND declined_at IS NULL AND revoked_at IS NULL;
CREATE UNIQUE INDEX idx_invitations_named_pending_recipient
  ON public.invitations(budget_id,recipient_id)
  WHERE invitation_kind='named' AND recipient_id IS NOT NULL
    AND accepted_at IS NULL AND declined_at IS NULL AND revoked_at IS NULL;

-- Email lookup and identity insertion share the authorization serialization order.
CREATE TRIGGER tr_users_01_email_lock BEFORE INSERT OR UPDATE OF email ON public.users
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();

CREATE INDEX idx_users_email_lookup ON public.users(lower(email));
