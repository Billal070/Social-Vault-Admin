-- ============================================================================
-- Migration 048: Private support-ticket attachments
-- ============================================================================
-- Metadata only in Postgres; file bytes live in the private
-- support-attachments Storage bucket. No credentials or Base64 in the DB.
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'support-attachments',
  'support-attachments',
  false,
  10485760,
  ARRAY[
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/pdf',
    'text/plain',
    'text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel'
  ]
)
ON CONFLICT (id) DO NOTHING;

-- Idempotency for message submissions (retries never duplicate).
ALTER TABLE public.ticket_messages
  ADD COLUMN IF NOT EXISTS request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ticket_messages_request_id
  ON public.ticket_messages (request_id)
  WHERE request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.ticket_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets (id) ON DELETE CASCADE,
  message_id uuid NOT NULL REFERENCES public.ticket_messages (id) ON DELETE CASCADE,
  uploader_user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  original_filename text NOT NULL CHECK (
    pg_catalog.length(pg_catalog.btrim(original_filename)) BETWEEN 1 AND 200
  ),
  storage_path text NOT NULL UNIQUE,
  file_size_bytes bigint NOT NULL CHECK (
    file_size_bytes > 0 AND file_size_bytes <= 10485760
  ),
  mime_type text NOT NULL CHECK (
    mime_type IN (
      'image/png',
      'image/jpeg',
      'image/webp',
      'application/pdf',
      'text/plain',
      'text/csv',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel'
    )
  ),
  upload_state text NOT NULL DEFAULT 'completed'
    CHECK (upload_state IN ('pending', 'completed', 'failed')),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_ticket_attachments_message
  ON public.ticket_attachments (message_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ticket_attachments_ticket
  ON public.ticket_attachments (ticket_id, created_at);

ALTER TABLE public.ticket_attachments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ticket_attachments_select_own_or_owner ON public.ticket_attachments;
CREATE POLICY ticket_attachments_select_own_or_owner ON public.ticket_attachments
  FOR SELECT TO authenticated
  USING (
    public.is_owner()
    OR EXISTS (
      SELECT 1 FROM public.support_tickets t
      WHERE t.id = ticket_attachments.ticket_id
        AND t.buyer_user_id = auth.uid()
    )
  );

REVOKE ALL ON TABLE public.ticket_attachments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.ticket_attachments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ticket_attachments TO service_role;

-- ---------------------------------------------------------------------------
-- Storage policies: private objects under the uploader's own prefix
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS support_attachments_buyer_insert ON storage.objects;
CREATE POLICY support_attachments_buyer_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'support-attachments'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS support_attachments_buyer_delete_orphans ON storage.objects;
CREATE POLICY support_attachments_buyer_delete_orphans ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'support-attachments'
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND NOT EXISTS (
      SELECT 1 FROM public.ticket_attachments a WHERE a.storage_path = storage.objects.name
    )
  );

DROP POLICY IF EXISTS support_attachments_select_own_or_owner ON storage.objects;
CREATE POLICY support_attachments_select_own_or_owner ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'support-attachments'
    AND EXISTS (
      SELECT 1
      FROM public.ticket_attachments a
      JOIN public.support_tickets t ON t.id = a.ticket_id
      WHERE a.storage_path = storage.objects.name
        AND (t.buyer_user_id = auth.uid() OR public.is_owner())
    )
  );
