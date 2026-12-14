-- ============================================================================
-- Migration 052: Quota-enforcing message RPCs (Buyer and Owner)
-- ============================================================================
-- Ticket row + Buyer profile row are locked before quota checks, so concurrent
-- submissions cannot exceed the ticket/Buyer limits.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.buyer_create_support_ticket_with_attachments(
  p_subject text, p_message text, p_priority public.ticket_priority DEFAULT 'normal',
  p_order_id uuid DEFAULT NULL, p_related_ticket_id uuid DEFAULT NULL,
  p_request_id uuid DEFAULT NULL, p_files jsonb DEFAULT '[]'::jsonb
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_ticket_id uuid;
  v_message_id uuid;
  v_bytes bigint;
  v_count integer;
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

  IF p_request_id IS NOT NULL THEN
    SELECT tm.ticket_id INTO v_ticket_id
    FROM public.ticket_messages tm
    JOIN public.support_tickets st ON st.id = tm.ticket_id
    WHERE tm.request_id = p_request_id AND st.buyer_user_id = v_user;
    IF FOUND THEN RETURN v_ticket_id; END IF;
  END IF;

  IF p_order_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.orders o WHERE o.id = p_order_id AND o.user_id = v_user
  ) THEN
    RAISE EXCEPTION 'Related order not found.' USING ERRCODE = 'P0002';
  END IF;

  IF p_related_ticket_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.support_tickets st
    WHERE st.id = p_related_ticket_id AND st.buyer_user_id = v_user
      AND st.status IN ('resolved','closed')
  ) THEN
    RAISE EXCEPTION 'Related ticket must be your resolved or closed ticket.' USING ERRCODE = 'P0002';
  END IF;

  PERFORM private.validate_ticket_attachments(v_user, COALESCE(p_files, '[]'::jsonb));

  -- Serialize Buyer-wide quota accounting.
  PERFORM 1 FROM public.profiles p WHERE p.id = v_user FOR UPDATE;

  SELECT COALESCE(SUM((f ->> 'size')::bigint), 0), COUNT(*)::integer
    INTO v_bytes, v_count
  FROM pg_catalog.jsonb_array_elements(COALESCE(p_files, '[]'::jsonb)) AS f;

  INSERT INTO public.support_tickets (
    buyer_user_id, order_id, subject, status, priority, related_ticket_id
  )
  VALUES (v_user, p_order_id, pg_catalog.btrim(p_subject), 'open',
    COALESCE(p_priority,'normal'), p_related_ticket_id)
  RETURNING id INTO v_ticket_id;

  PERFORM private.assert_attachment_quotas(v_ticket_id, v_user, v_bytes, v_count);

  INSERT INTO public.ticket_messages (ticket_id, sender_user_id, sender_role, body, request_id)
  VALUES (v_ticket_id, v_user, 'buyer', pg_catalog.btrim(p_message), p_request_id)
  RETURNING id INTO v_message_id;

  PERFORM private.insert_ticket_attachments(v_ticket_id, v_message_id, v_user, COALESCE(p_files,'[]'::jsonb));
  RETURN v_ticket_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.buyer_send_ticket_message_with_attachments(
  p_ticket_id uuid, p_body text, p_request_id uuid DEFAULT NULL, p_files jsonb DEFAULT '[]'::jsonb
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_ticket public.support_tickets%ROWTYPE;
  v_message_id uuid;
  v_body text := pg_catalog.btrim(COALESCE(p_body, ''));
  v_bytes bigint;
  v_count integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF v_body = '' AND pg_catalog.jsonb_array_length(COALESCE(p_files,'[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'Reply cannot be empty.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_ticket FROM public.support_tickets st
  WHERE st.id = p_ticket_id FOR UPDATE;

  IF NOT FOUND OR v_ticket.buyer_user_id <> v_user THEN
    RAISE EXCEPTION 'Support ticket not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_ticket.status IN ('resolved','closed') THEN
    RAISE EXCEPTION 'This support ticket is read-only. Open a new ticket for further help.'
      USING ERRCODE = '22023';
  END IF;

  IF p_request_id IS NOT NULL THEN
    SELECT tm.id INTO v_message_id FROM public.ticket_messages tm
    WHERE tm.request_id = p_request_id AND tm.ticket_id = p_ticket_id;
    IF FOUND THEN RETURN v_message_id; END IF;
  END IF;

  PERFORM private.validate_ticket_attachments(v_user, COALESCE(p_files,'[]'::jsonb));

  PERFORM 1 FROM public.profiles p WHERE p.id = v_user FOR UPDATE;

  SELECT COALESCE(SUM((f ->> 'size')::bigint), 0), COUNT(*)::integer
    INTO v_bytes, v_count
  FROM pg_catalog.jsonb_array_elements(COALESCE(p_files,'[]'::jsonb)) AS f;

  PERFORM private.assert_attachment_quotas(p_ticket_id, v_user, v_bytes, v_count);

  INSERT INTO public.ticket_messages (ticket_id, sender_user_id, sender_role, body, request_id)
  VALUES (p_ticket_id, v_user, 'buyer', v_body, p_request_id)
  RETURNING id INTO v_message_id;

  PERFORM private.insert_ticket_attachments(p_ticket_id, v_message_id, v_user, COALESCE(p_files,'[]'::jsonb));

  UPDATE public.support_tickets SET status='in_progress'
  WHERE id=p_ticket_id AND status='awaiting_buyer';

  RETURN v_message_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.owner_send_support_message_with_attachments(
  p_ticket_id uuid,
  p_body text,
  p_actor_user_id uuid,
  p_request_id uuid DEFAULT NULL,
  p_files jsonb DEFAULT '[]'::jsonb,
  p_next_status public.ticket_status DEFAULT NULL
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ticket public.support_tickets%ROWTYPE;
  v_message_id uuid;
  v_body text := pg_catalog.btrim(COALESCE(p_body, ''));
  v_bytes bigint;
  v_count integer;
BEGIN
  IF p_actor_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = p_actor_user_id AND p.role = 'owner' AND p.standing = 'active'
  ) THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_ticket FROM public.support_tickets st
  WHERE st.id = p_ticket_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Support ticket not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_ticket.status IN ('resolved','closed') THEN
    RAISE EXCEPTION 'This support ticket is read-only.' USING ERRCODE = '22023';
  END IF;

  IF p_request_id IS NOT NULL THEN
    SELECT tm.id INTO v_message_id FROM public.ticket_messages tm
    WHERE tm.request_id = p_request_id AND tm.ticket_id = p_ticket_id;
    IF FOUND THEN RETURN v_message_id; END IF;
  END IF;

  PERFORM private.validate_ticket_attachments(p_actor_user_id, COALESCE(p_files,'[]'::jsonb));

  PERFORM 1 FROM public.profiles p WHERE p.id = v_ticket.buyer_user_id FOR UPDATE;

  SELECT COALESCE(SUM((f ->> 'size')::bigint), 0), COUNT(*)::integer
    INTO v_bytes, v_count
  FROM pg_catalog.jsonb_array_elements(COALESCE(p_files,'[]'::jsonb)) AS f;

  PERFORM private.assert_attachment_quotas(p_ticket_id, v_ticket.buyer_user_id, v_bytes, v_count);

  INSERT INTO public.ticket_messages (ticket_id, sender_user_id, sender_role, body, request_id)
  VALUES (p_ticket_id, p_actor_user_id, 'owner', v_body, p_request_id)
  RETURNING id INTO v_message_id;

  PERFORM private.insert_ticket_attachments(p_ticket_id, v_message_id, p_actor_user_id, COALESCE(p_files,'[]'::jsonb));

  IF p_next_status IS NOT NULL AND p_next_status <> v_ticket.status THEN
    UPDATE public.support_tickets SET status = p_next_status WHERE id = p_ticket_id;
  END IF;

  RETURN v_message_id;
END;
$$;

REVOKE ALL ON FUNCTION public.owner_send_support_message_with_attachments(uuid, text, uuid, uuid, jsonb, public.ticket_status) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_send_support_message_with_attachments(uuid, text, uuid, uuid, jsonb, public.ticket_status) TO service_role;
