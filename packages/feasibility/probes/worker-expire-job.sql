-- Controlled interruption fixture in a positively identified disposable project.
-- Preserve the running-state invariant while advancing only the owned claim.
UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 minutes',
  lease_expires_at=clock_timestamp()-interval '1 minute'
WHERE id=$1::uuid AND lease_token=$2::uuid;
