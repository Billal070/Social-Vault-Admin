-- ============================================================================
-- Migration 051: Attachment quotas, retention cleanup and storage hardening
-- ============================================================================
-- Limits (bytes):
--   10 MB per file · 5 files · 25 MB per message
--   50 MB per ticket · 250 MB per Buyer (active attachments)
-- Retention: 180 days after a Ticket is CLOSED (Resolved does not qualify).
-- ============================================================================

ALTER TABLE public.ticket_attachments
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_reason text,
  ADD COLUMN IF NOT EXISTS cleanup_claimed_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_ticket_attachments_active_ticket
  ON public.ticket_attachments (ticket_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_ticket_attachments_active_uploader
  ON public.ticket_attachments (uploader_user_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_ticket_attachments_cleanup
  ON public.ticket_attachments (cleanup_claimed_at)
  WHERE deleted_at IS NULL;

-- Direct browser uploads/deletes into support-attachments are no longer
-- allowed. Uploads go through authenticated server APIs using service role.
DROP POLICY IF EXISTS support_attachments_buyer_insert ON storage.objects;
DROP POLICY IF EXISTS support_attachments_buyer_delete_orphans ON storage.objects;

-- ---------------------------------------------------------------------------
-- Authoritative quota check (callers lock the ticket and Buyer profile first)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.assert_attachment_quotas(
  p_ticket_id uuid,
  p_buyer_user_id uuid,
  p_new_bytes bigint,
  p_new_count integer
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_ticket_bytes bigint;
  v_buyer_bytes bigint;
BEGIN
  IF p_new_count > 5 THEN
    RAISE EXCEPTION 'Attach at most 5 files per message.' USING ERRCODE = '22023';
  END IF;

  IF p_new_bytes > 26214400 THEN
    RAISE EXCEPTION 'Combined attachments must be 25 MB or less per message.'
      USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(SUM(a.file_size_bytes), 0) INTO v_ticket_bytes
  FROM public.ticket_attachments a
  WHERE a.ticket_id = p_ticket_id AND a.deleted_at IS NULL;

  IF v_ticket_bytes + p_new_bytes > 52428800 THEN
    RAISE EXCEPTION 'This ticket has reached its 50 MB attachment limit.'
      USING ERRCODE = '22023';
  END IF;

  IF p_buyer_user_id IS NOT NULL THEN
    SELECT COALESCE(SUM(a.file_size_bytes), 0) INTO v_buyer_bytes
    FROM public.ticket_attachments a
    JOIN public.support_tickets t ON t.id = a.ticket_id
    WHERE t.buyer_user_id = p_buyer_user_id AND a.deleted_at IS NULL;

    IF v_buyer_bytes + p_new_bytes > 262144000 THEN
      RAISE EXCEPTION 'This Buyer has reached the 250 MB active attachment limit.'
        USING ERRCODE = '22023';
    END IF;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION private.assert_attachment_quotas(uuid, uuid, bigint, integer) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Retention: report + claim + complete (Storage deletion happens server-side)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.report_expired_ticket_attachments(
  p_retention_days integer DEFAULT 180
)
RETURNS TABLE (eligible_count bigint, eligible_bytes bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COUNT(*)::bigint, COALESCE(SUM(a.file_size_bytes), 0)::bigint
  FROM public.ticket_attachments a
  JOIN public.support_tickets t ON t.id = a.ticket_id
  WHERE a.deleted_at IS NULL
    AND t.status = 'closed'
    AND t.closed_at IS NOT NULL
    AND t.closed_at <= pg_catalog.now() - pg_catalog.make_interval(days => p_retention_days);
$$;

CREATE OR REPLACE FUNCTION public.claim_expired_ticket_attachments(
  p_limit integer DEFAULT 200,
  p_retention_days integer DEFAULT 180
)
RETURNS TABLE (
  attachment_id uuid,
  ticket_id uuid,
  storage_path text,
  file_size_bytes bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT a.id
    FROM public.ticket_attachments a
    JOIN public.support_tickets t ON t.id = a.ticket_id
    WHERE a.deleted_at IS NULL
      AND a.cleanup_claimed_at IS NULL
      AND t.status = 'closed'
      AND t.closed_at IS NOT NULL
      AND t.closed_at <= pg_catalog.now() - pg_catalog.make_interval(days => p_retention_days)
    ORDER BY t.closed_at ASC, a.created_at ASC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 200), 500))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.ticket_attachments a
  SET cleanup_claimed_at = pg_catalog.now()
  FROM candidates c
  WHERE a.id = c.id
  RETURNING a.id, a.ticket_id, a.storage_path, a.file_size_bytes;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_attachment_cleanup(
  p_deleted_ids uuid[],
  p_failed_ids uuid[] DEFAULT ARRAY[]::uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer := 0;
BEGIN
  WITH expired AS (
    UPDATE public.ticket_attachments a
    SET deleted_at = pg_catalog.now(),
        deleted_reason = '180-day retention after ticket close',
        cleanup_claimed_at = NULL
    WHERE a.id = ANY(p_deleted_ids) AND a.deleted_at IS NULL
    RETURNING a.id, a.ticket_id, a.file_size_bytes
  ),
  grouped AS (
    SELECT
      ticket_id,
      pg_catalog.array_agg(id) AS attachment_ids,
      pg_catalog.count(*)::integer AS attachment_count,
      pg_catalog.sum(file_size_bytes)::bigint AS total_bytes
    FROM expired
    GROUP BY ticket_id
  ),
  logged AS (
    INSERT INTO public.ticket_events (ticket_id, event_type, metadata)
    SELECT
      ticket_id,
      'attachments_expired',
      pg_catalog.jsonb_build_object(
        'attachmentIds', attachment_ids,
        'attachmentCount', attachment_count,
        'totalBytes', total_bytes,
        'retentionDays', 180
      )
    FROM grouped
    RETURNING 1
  )
  SELECT COALESCE(SUM(attachment_count), 0)::integer INTO v_count FROM grouped;

  UPDATE public.ticket_attachments
  SET cleanup_claimed_at = NULL
  WHERE id = ANY(p_failed_ids) AND deleted_at IS NULL;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.report_expired_ticket_attachments(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_expired_ticket_attachments(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_attachment_cleanup(uuid[], uuid[]) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.report_expired_ticket_attachments(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_expired_ticket_attachments(integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_attachment_cleanup(uuid[], uuid[]) TO service_role;
