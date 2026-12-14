-- ============================================================================
-- Migration 049: Buyer ticket message + attachment RPCs
-- ============================================================================
-- Atomic message + attachment metadata. File bytes were already uploaded to
-- the private bucket by the authenticated Buyer; these functions validate the
-- metadata, ownership and terminal state, and are idempotent by request_id.
-- ============================================================================

CREATE OR REPLACE FUNCTION private.validate_ticket_attachments(
  p_user_id uuid,
  p_files jsonb
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_file jsonb;
BEGIN
  IF p_files IS NULL OR pg_catalog.jsonb_typeof(p_files) <> 'array' THEN
    RAISE EXCEPTION 'Attachments must be an array.' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.jsonb_array_length(p_files) > 5 THEN
    RAISE EXCEPTION 'At most 5 attachments are allowed per message.' USING ERRCODE = '22023';
  END IF;

  FOR v_file IN SELECT * FROM pg_catalog.jsonb_array_elements(p_files) LOOP
    IF pg_catalog.split_part(COALESCE(v_file ->> 'path', ''), '/', 1) <> p_user_id::text THEN
      RAISE EXCEPTION 'Invalid attachment path.' USING ERRCODE = '42501';
    END IF;

    IF pg_catalog.length(pg_catalog.btrim(COALESCE(v_file ->> 'name', ''))) NOT BETWEEN 1 AND 200 THEN
      RAISE EXCEPTION 'Invalid attachment filename.' USING ERRCODE = '22023';
    END IF;

    IF COALESCE((v_file ->> 'size')::bigint, 0) NOT BETWEEN 1 AND 10485760 THEN
      RAISE EXCEPTION 'Attachment exceeds the 10 MB limit.' USING ERRCODE = '22023';
    END IF;

    IF (v_file ->> 'mime') NOT IN (
      'image/png', 'image/jpeg', 'image/webp', 'application/pdf',
      'text/plain', 'text/csv',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel'
    ) THEN
      RAISE EXCEPTION 'Unsupported attachment type.' USING ERRCODE = '22023';
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION private.validate_ticket_attachments(uuid, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION private.insert_ticket_attachments(
  p_ticket_id uuid,
  p_message_id uuid,
  p_user_id uuid,
  p_files jsonb
)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  INSERT INTO public.ticket_attachments (
    ticket_id, message_id, uploader_user_id, original_filename,
    storage_path, file_size_bytes, mime_type
  )
  SELECT
    p_ticket_id,
    p_message_id,
    p_user_id,
    pg_catalog.btrim(f ->> 'name'),
    f ->> 'path',
    (f ->> 'size')::bigint,
    f ->> 'mime'
  FROM pg_catalog.jsonb_array_elements(COALESCE(p_files, '[]'::jsonb)) AS f
  ON CONFLICT (storage_path) DO NOTHING;
$$;

REVOKE ALL ON FUNCTION private.insert_ticket_attachments(uuid, uuid, uuid, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.buyer_create_support_ticket_with_attachments(
  p_subject text,
  p_message text,
  p_priority public.ticket_priority DEFAULT 'normal',
  p_order_id uuid DEFAULT NULL,
  p_related_ticket_id uuid DEFAULT NULL,
  p_request_id uuid DEFAULT NULL,
  p_files jsonb DEFAULT '[]'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_ticket_id uuid;
  v_message_id uuid;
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

  -- Idempotent retry: return the ticket created by the same request.
  IF p_request_id IS NOT NULL THEN
    SELECT tm.ticket_id INTO v_ticket_id
    FROM public.ticket_messages tm
    JOIN public.support_tickets st ON st.id = tm.ticket_id
    WHERE tm.request_id = p_request_id AND st.buyer_user_id = v_user;
    IF FOUND THEN
      RETURN v_ticket_id;
    END IF;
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
    RAISE EXCEPTION 'Related ticket must be your resolved or closed ticket.' USING ERRCODE = 'P0002';
  END IF;

  PERFORM private.validate_ticket_attachments(v_user, COALESCE(p_files, '[]'::jsonb));

  INSERT INTO public.support_tickets (
    buyer_user_id, order_id, subject, status, priority, related_ticket_id
  )
  VALUES (
    v_user, p_order_id, pg_catalog.btrim(p_subject), 'open',
    COALESCE(p_priority, 'normal'), p_related_ticket_id
  )
  RETURNING id INTO v_ticket_id;

  INSERT INTO public.ticket_messages (ticket_id, sender_user_id, sender_role, body, request_id)
  VALUES (v_ticket_id, v_user, 'buyer', pg_catalog.btrim(p_message), p_request_id)
  RETURNING id INTO v_message_id;

  PERFORM private.insert_ticket_attachments(
    v_ticket_id, v_message_id, v_user, COALESCE(p_files, '[]'::jsonb)
  );

  RETURN v_ticket_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.buyer_send_ticket_message_with_attachments(
  p_ticket_id uuid,
  p_body text,
  p_request_id uuid DEFAULT NULL,
  p_files jsonb DEFAULT '[]'::jsonb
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
  v_body text := pg_catalog.btrim(COALESCE(p_body, ''));
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF v_body = '' AND pg_catalog.jsonb_array_length(COALESCE(p_files, '[]'::jsonb)) = 0 THEN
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

  IF p_request_id IS NOT NULL THEN
    SELECT tm.id INTO v_message_id
    FROM public.ticket_messages tm
    WHERE tm.request_id = p_request_id AND tm.ticket_id = p_ticket_id;
    IF FOUND THEN
      RETURN v_message_id;
    END IF;
  END IF;

  PERFORM private.validate_ticket_attachments(v_user, COALESCE(p_files, '[]'::jsonb));

  INSERT INTO public.ticket_messages (ticket_id, sender_user_id, sender_role, body, request_id)
  VALUES (p_ticket_id, v_user, 'buyer', v_body, p_request_id)
  RETURNING id INTO v_message_id;

  PERFORM private.insert_ticket_attachments(
    p_ticket_id, v_message_id, v_user, COALESCE(p_files, '[]'::jsonb)
  );

  UPDATE public.support_tickets
  SET status = 'in_progress'
  WHERE id = p_ticket_id AND status = 'awaiting_buyer';

  RETURN v_message_id;
END;
$$;

REVOKE ALL ON FUNCTION public.buyer_create_support_ticket_with_attachments(text, text, public.ticket_priority, uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.buyer_send_ticket_message_with_attachments(uuid, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.buyer_create_support_ticket_with_attachments(text, text, public.ticket_priority, uuid, uuid, uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.buyer_send_ticket_message_with_attachments(uuid, text, uuid, jsonb) TO authenticated;
