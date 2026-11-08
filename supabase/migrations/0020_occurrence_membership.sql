-- Historical occurrence IDs stay stable after their live schedule disappears.
ALTER TABLE public.history
  ADD CONSTRAINT idx_history_membership UNIQUE (budget_id, id, schedule_id, position),
  ADD CONSTRAINT idx_history_position_state UNIQUE (budget_id, id, schedule_id, position, status),
  ADD CONSTRAINT fk_history_schedule_flow FOREIGN KEY (budget_id, flow_id, live_schedule_id)
    REFERENCES public.schedules(budget_id, flow_id, id) ON DELETE SET NULL (live_schedule_id);
ALTER TABLE public.occurrence_changes
  ADD CONSTRAINT idx_occurrence_changes_membership UNIQUE (budget_id, id, schedule_id, position);
ALTER TABLE public.history
  DROP CONSTRAINT fk_history_change,
  ADD CONSTRAINT fk_history_change FOREIGN KEY (budget_id, change_id, schedule_id, position)
    REFERENCES public.occurrence_changes(budget_id, id, schedule_id, position) ON DELETE SET NULL (change_id);
ALTER TABLE public.schedule_positions
  DROP CONSTRAINT fk_schedule_positions_history,
  ADD CONSTRAINT fk_schedule_positions_history FOREIGN KEY (budget_id, history_id, schedule_id, position, state)
    REFERENCES public.history(budget_id, id, schedule_id, position, status) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE public.transactions
  DROP CONSTRAINT fk_transactions_history,
  ADD CONSTRAINT fk_transactions_history FOREIGN KEY (budget_id, history_id, schedule_id, position)
    REFERENCES public.history(budget_id, id, schedule_id, position) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_transactions_schedule_flow FOREIGN KEY (budget_id, flow_id, live_schedule_id)
    REFERENCES public.schedules(budget_id, flow_id, id) ON DELETE SET NULL (live_schedule_id);
ALTER TABLE public.receipts
  ADD CONSTRAINT ck_receipts_history_occurrence CHECK (history_id IS NULL OR (schedule_id IS NOT NULL AND position IS NOT NULL)),
  DROP CONSTRAINT fk_receipts_history,
  ADD CONSTRAINT fk_receipts_history FOREIGN KEY (budget_id, history_id, schedule_id, position)
    REFERENCES public.history(budget_id, id, schedule_id, position) ON DELETE RESTRICT;

-- A durable import identity may outlive its transaction, but when linked both
-- directions must identify the same pair. Deferred checks permit atomic linking.
ALTER TABLE public.transactions
  ADD CONSTRAINT idx_transactions_source_identity UNIQUE (source_identity),
  ADD CONSTRAINT idx_transactions_source_pair UNIQUE (budget_id, id, source_identity);
ALTER TABLE public.source_identities
  ADD CONSTRAINT idx_source_identities_transaction_pair UNIQUE (budget_id, id, transaction_id),
  DROP CONSTRAINT fk_source_identities_transaction,
  ADD CONSTRAINT fk_source_identities_transaction FOREIGN KEY (budget_id, transaction_id, id)
    REFERENCES public.transactions(budget_id, id, source_identity) ON DELETE SET NULL (transaction_id)
    DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE public.transactions
  ADD CONSTRAINT fk_transactions_source_pair FOREIGN KEY (budget_id, source_identity, id)
    REFERENCES public.source_identities(budget_id, id, transaction_id) DEFERRABLE INITIALLY DEFERRED;

CREATE FUNCTION eb_private.fn_guard_history_identity() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.budget_id IS DISTINCT FROM OLD.budget_id
    OR NEW.schedule_id IS DISTINCT FROM OLD.schedule_id OR NEW.position IS DISTINCT FROM OLD.position THEN
    RAISE EXCEPTION 'EB_IMMUTABLE_IDENTITY' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $function$;
-- Identity validation precedes the existing financial-currency trigger.
CREATE TRIGGER tr_history_00_identity BEFORE UPDATE OF id, budget_id, schedule_id, position ON public.history
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_history_identity();

REVOKE ALL ON FUNCTION eb_private.fn_guard_history_identity() FROM PUBLIC;
DO $private_privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_guard_history_identity() FROM %I', role_name);
  END LOOP;
END $private_privileges$;
