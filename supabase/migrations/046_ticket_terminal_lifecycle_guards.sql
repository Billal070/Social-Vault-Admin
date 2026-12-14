-- ============================================================================
-- Migration 046: Terminal support-ticket lifecycle (no reopen)
-- ============================================================================
-- Resolved and Closed are read-only. Resolved auto-closes after 72 hours.
-- No transition out of Resolved (except Closed) or Closed exists.
-- ============================================================================

ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
  ADD COLUMN IF NOT EXISTS closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS related_ticket_id uuid
    REFERENCES public.support_tickets (id) ON DELETE SET NULL;

-- Existing resolved tickets start their 72-hour clock from their last update.
UPDATE public.support_tickets
SET resolved_at = updated_at
WHERE status = 'resolved' AND resolved_at IS NULL;

CREATE TABLE IF NOT EXISTS public.ticket_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets (id) ON DELETE CASCADE,
  event_type text NOT NULL,
  from_status public.ticket_status,
  to_status public.ticket_status,
  actor_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_ticket_events_ticket
  ON public.ticket_events (ticket_id, created_at DESC);

ALTER TABLE public.ticket_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ticket_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.ticket_events TO service_role;

-- ---------------------------------------------------------------------------
-- Status transition guard
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_ticket_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'Closed tickets are final.' USING ERRCODE = '22023';
  END IF;

  IF OLD.status = 'resolved' THEN
    IF NEW.status = 'closed' THEN
      NEW.closed_at := COALESCE(NEW.closed_at, pg_catalog.now());
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Resolved tickets can only be closed.' USING ERRCODE = '22023';
  END IF;

  IF NEW.status = 'resolved' THEN
    NEW.resolved_at := COALESCE(NEW.resolved_at, pg_catalog.now());
    RETURN NEW;
  END IF;

  IF NEW.status = 'closed' THEN
    RAISE EXCEPTION 'Only resolved tickets can be closed.' USING ERRCODE = '22023';
  END IF;

  -- Active <-> active transitions (Open, In Progress, Waiting for Buyer,
  -- Waiting for Support) are allowed.
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_ticket_status_transition ON public.support_tickets;
CREATE TRIGGER trg_enforce_ticket_status_transition
  BEFORE UPDATE OF status ON public.support_tickets
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_ticket_status_transition();

-- ---------------------------------------------------------------------------
-- Terminal tickets are read-only for messages (Buyer AND Owner)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.block_terminal_ticket_messages()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_status public.ticket_status;
BEGIN
  -- Row lock serializes with a concurrent resolve/close.
  SELECT st.status INTO v_status
  FROM public.support_tickets st
  WHERE st.id = NEW.ticket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Support ticket not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_status IN ('resolved', 'closed') THEN
    RAISE EXCEPTION 'This support ticket is read-only (%). Open a new ticket for further help.', v_status
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_terminal_ticket_messages ON public.ticket_messages;
CREATE TRIGGER trg_block_terminal_ticket_messages
  BEFORE INSERT ON public.ticket_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.block_terminal_ticket_messages();

-- ---------------------------------------------------------------------------
-- Buyer RPCs
-- ---------------------------------------------------------------------------
