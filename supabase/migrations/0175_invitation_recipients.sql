-- Recipient identity is explicit. Existing unbound tokens remain unbound.
ALTER TABLE public.invitations
  ADD COLUMN recipient_id uuid CONSTRAINT fk_invitations_target
    REFERENCES public.users(id) ON DELETE CASCADE,
  ADD COLUMN recipient_email text CONSTRAINT ck_invitations_target_email
    CHECK (length(recipient_email) BETWEEN 3 AND 320 AND recipient_email=btrim(recipient_email)),
  ADD COLUMN declined_at timestamptz,
  ADD CONSTRAINT ck_invitations_declined
    CHECK (declined_at IS NULL OR (accepted_at IS NULL AND revoked_at IS NULL));

CREATE INDEX idx_invitations_pending_recipient
  ON public.invitations(recipient_id,created_at DESC,id)
  WHERE accepted_at IS NULL AND revoked_at IS NULL AND declined_at IS NULL;
