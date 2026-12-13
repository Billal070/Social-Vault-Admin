-- ============================================================================
-- Migration 022: Buyer-side support ticket workflows
-- ============================================================================
-- The buyer app previously had no support backend. These SECURITY DEFINER
-- functions give a signed-in buyer exactly three capabilities on their own
-- tickets, without granting broad UPDATE on support_tickets:
--   * create a ticket together with its first message (atomic),
--   * reply to their own ticket (reopens it for the Owner),
--   * close their own ticket (marks it resolved).
-- Owner review through the Admin panel is unchanged.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.buyer_create_support_ticket(
  p_subject text,
  p_message text,
  p_priority public.ticket_priority DEFAULT 'normal',
  p_order_id uuid DEFAULT NULL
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

  INSERT INTO public.support_tickets (buyer_user_id, order_id, subject, status, priority)
  VALUES (v_user, p_order_id, pg_catalog.btrim(p_subject), 'open', COALESCE(p_priority, 'normal'))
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

  INSERT INTO public.ticket_messages (ticket_id, sender_user_id, sender_role, body)
  VALUES (p_ticket_id, v_user, 'buyer', pg_catalog.btrim(p_body))
  RETURNING id INTO v_message_id;

  UPDATE public.support_tickets
  SET status = 'open'
  WHERE id = p_ticket_id AND status <> 'open';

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
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.support_tickets
  SET status = 'resolved'
  WHERE id = p_ticket_id
    AND buyer_user_id = v_user
    AND status <> 'resolved';

  IF NOT FOUND THEN
    -- Either the ticket is not the caller's, or it was already resolved.
    IF NOT EXISTS (
      SELECT 1 FROM public.support_tickets WHERE id = p_ticket_id AND buyer_user_id = v_user
    ) THEN
      RAISE EXCEPTION 'Support ticket not found.' USING ERRCODE = 'P0002';
    END IF;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.buyer_create_support_ticket(text, text, public.ticket_priority, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.buyer_reply_support_ticket(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.buyer_close_support_ticket(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.buyer_create_support_ticket(text, text, public.ticket_priority, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.buyer_reply_support_ticket(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.buyer_close_support_ticket(uuid) TO authenticated;
