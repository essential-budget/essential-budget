-- Private historical response text never restores live invitation/block policy.
ALTER TABLE public.access_audit DROP CONSTRAINT ck_access_audit_action;
ALTER TABLE public.access_audit ADD CONSTRAINT ck_access_audit_action
  CHECK (action IN ('grant','change','revoke','invite','accept','decline','administrator-change'));
ALTER TABLE public.notifications DROP CONSTRAINT ck_notifications_response;
ALTER TABLE public.notifications ADD CONSTRAINT ck_notifications_response
  CHECK (response IN ('accepted','declined','declined_blocked'));
