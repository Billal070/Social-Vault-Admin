-- ============================================================================
-- Migration 050: Verify attachment objects before recording metadata
-- ============================================================================
-- The claimed path, size and MIME must match a real private Storage object in
-- the uploader's own prefix. Content sniffing happens in the Buyer server API.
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

    -- The object must exist in the private bucket, under the uploader's prefix,
    -- with matching size and MIME metadata.
    IF NOT EXISTS (
      SELECT 1
      FROM storage.objects so
      WHERE so.bucket_id = 'support-attachments'
        AND so.name = v_file ->> 'path'
        AND COALESCE(so.metadata ->> 'mimetype', so.metadata ->> 'contentType') = v_file ->> 'mime'
        AND COALESCE((so.metadata ->> 'size')::bigint, 0) = (v_file ->> 'size')::bigint
    ) THEN
      RAISE EXCEPTION 'Uploaded attachment object was not found or does not match.' USING ERRCODE = 'P0002';
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION private.validate_ticket_attachments(uuid, jsonb) FROM PUBLIC;
