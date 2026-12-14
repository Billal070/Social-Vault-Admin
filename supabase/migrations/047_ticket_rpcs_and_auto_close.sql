-- ============================================================================
-- Migration 047: Ticket RPCs and 72-hour automatic closure
-- ============================================================================

DROP FUNCTION IF EXISTS public.buyer_create_support_ticket(text, text, public.ticket_priority, uuid);

CREATE OR REPLACE FUNCTION public.buyer_create_support_ticket(
  p_subject text,
  p_message text,
  p_priority public.ticket_priority DEFAULT 'normal',
  p_order_id uuid DEFAULT NULL,
  p_related_ticket_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_ticket_id uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_subject IS NULL OR pg_catalog.length(pg_catalog.btrim(p_subject)) < 5 THEN
    RAISE EXCEPTION 'Ticket subject must be at least 5 characters.' USING ERRCODE = '22023';
  END IF;

  IF p_message IS NULL OR pg_catalog.length(pg_catalog.btrim(p_message)) < 10 THEN
    RAISE EXCEPTION 'Describe your issue in at least 10 characters.' USING ERRCODE = '22023';
  END IF;

  IF p_order_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.orders o WHERE o.id = p_order_id AND o.user_id = v_user
  ) THEN
    RAISE EXCEPTION 'Related order not found.' USING ERRCODE = 'P0002';
  END IF;

  IF p_related_ticket_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.support_tickets st
    WHERE st.id = p_related_ticket_id
      AND st.buyer_user_id = v_user
      AND st.status IN ('resolved', 'closed')
  ) THEN
    RAISE EXCEPTION 'Related ticket must be your resolved or closed ticket.'
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.support_tickets (
    buyer_user_id, order_id, subject, status, priority, related_ticket_id
  )
  VALUES (
    v_user, p_order_id, pg_catalog.btrim(p_subject), 'open',
    COALESCE(p_priority, 'normal'), p_related_ticket_id
  )
  RETURNING id INTO v_ticket_id;

  INSERT INTO public.ticket_messages (ticket_id, sender_user_id, sender_role, body)
  VALUES (v_ticket_id, v_user, 'buyer', pg_catalog.btrim(p_message));

  RETURN v_ticket_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.buyer_reply_support_ticket(
  p_ticket_id uuid,
  p_body text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_ticket public.support_tickets%ROWTYPE;
  v_message_id uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_body IS NULL OR pg_catalog.length(pg_catalog.btrim(p_body)) < 1 THEN
    RAISE EXCEPTION 'Reply cannot be empty.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_ticket
  FROM public.support_tickets st
  WHERE st.id = p_ticket_id
  FOR UPDATE;

  IF NOT FOUND OR v_ticket.buyer_user_id <> v_user THEN
    RAISE EXCEPTION 'Support ticket not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_ticket.status IN ('resolved', 'closed') THEN
    RAISE EXCEPTION 'This support ticket is read-only. Open a new ticket for further help.'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.ticket_messages (ticket_id, sender_user_id, sender_role, body)
  VALUES (p_ticket_id, v_user, 'buyer', pg_catalog.btrim(p_body))
  RETURNING id INTO v_message_id;

  -- Waiting for Buyer -> In Progress on Buyer reply.
  UPDATE public.support_tickets
  SET status = 'in_progress'
  WHERE id = p_ticket_id AND status = 'awaiting_buyer';

  RETURN v_message_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.buyer_close_support_ticket(
  p_ticket_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_ticket public.support_tickets%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_ticket
  FROM public.support_tickets st
  WHERE st.id = p_ticket_id AND st.buyer_user_id = v_user
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Support ticket not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_ticket.status IN ('resolved', 'closed') THEN
    RETURN; -- idempotent; never reopens
  END IF;

  UPDATE public.support_tickets
  SET status = 'resolved'
  WHERE id = p_ticket_id;
END;
$$;

REVOKE ALL ON FUNCTION public.buyer_create_support_ticket(text, text, public.ticket_priority, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.buyer_reply_support_ticket(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.buyer_close_support_ticket(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.buyer_create_support_ticket(text, text, public.ticket_priority, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.buyer_reply_support_ticket(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.buyer_close_support_ticket(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 72-hour automatic closure (idempotent, race-safe, audited)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.auto_close_resolved_tickets()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer := 0;
BEGIN
  WITH closed AS (
    UPDATE public.support_tickets st
    SET status = 'closed',
        closed_at = COALESCE(st.closed_at, pg_catalog.now())
    WHERE st.status = 'resolved'
      AND COALESCE(st.resolved_at, st.updated_at)
        <= pg_catalog.now() - pg_catalog.make_interval(hours => 72)
    RETURNING st.id, st.resolved_at
  ),
  logged AS (
    INSERT INTO public.ticket_events (
      ticket_id, event_type, from_status, to_status, metadata
    )
    SELECT id, 'auto_closed', 'resolved', 'closed',
      pg_catalog.jsonb_build_object('resolvedAt', resolved_at)
    FROM closed
    RETURNING 1
  )
  SELECT pg_catalog.count(*)::integer INTO v_count FROM closed;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.auto_close_resolved_tickets() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_close_resolved_tickets() TO service_role;

-- Schedule the idempotent sweep (same pg_cron infrastructure as rate refresh).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ticket-auto-close-every-15-minutes') THEN
    PERFORM cron.unschedule('ticket-auto-close-every-15-minutes');
  END IF;
  PERFORM cron.schedule(
    'ticket-auto-close-every-15-minutes',
    '*/15 * * * *',
    'select public.auto_close_resolved_tickets();'
  );
END;
$$;
