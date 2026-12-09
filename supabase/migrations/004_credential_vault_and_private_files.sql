-- ============================================================================
-- Migration 004: Encrypted Credential Vault & Private Delivery Storage Bucket
-- ============================================================================

-- Metadata table for Credential Vault items (NEVER stores plaintext credentials)
CREATE TABLE IF NOT EXISTS public.vault_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fifo_sequence bigserial NOT NULL UNIQUE,
  product_id uuid NOT NULL REFERENCES public.products (id) ON DELETE RESTRICT,
  batch_code text NOT NULL,
  source_type public.vault_source_type NOT NULL DEFAULT 'manual_batch',
  sync_source_id uuid REFERENCES public.inventory_sync_sources (id) ON DELETE SET NULL,
  -- Stable unique ID from Google Sheets (required when source_type = 'google_sheets')
  source_record_id text,
  -- Server-keyed HMAC fingerprint over source_record_id + primary credential identifier
  source_row_fingerprint text,
  masked_identifier text NOT NULL,
  status public.vault_item_status NOT NULL DEFAULT 'available',
  sheet_writeback_status public.sheet_writeback_status NOT NULL DEFAULT 'not_applicable',
  sheet_writeback_attempts integer NOT NULL DEFAULT 0 CHECK (sheet_writeback_attempts >= 0),
  sheet_writeback_error text,
  sheet_written_back_at timestamptz,
  last_audited_at timestamptz,
  created_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT chk_vault_sheets_stable_id CHECK (
    (source_type = 'manual_batch')
    OR (
      source_type = 'google_sheets'
      AND sync_source_id IS NOT NULL
      AND source_record_id IS NOT NULL
      AND pg_catalog.btrim(source_record_id) <> ''
      AND source_row_fingerprint IS NOT NULL
      AND pg_catalog.btrim(source_row_fingerprint) <> ''
    )
  )
);

-- Prevent duplicate import of the same stable Sheet record from a sync source
CREATE UNIQUE INDEX IF NOT EXISTS idx_vault_items_sync_source_record_unique
  ON public.vault_items (sync_source_id, source_record_id)
  WHERE source_record_id IS NOT NULL;

-- Fast FIFO allocation lookup for checkout & dispute replacement
CREATE INDEX IF NOT EXISTS idx_vault_items_fifo_available
  ON public.vault_items (product_id, status, created_at ASC, fifo_sequence ASC);

CREATE INDEX IF NOT EXISTS idx_vault_items_writeback_pending
  ON public.vault_items (sheet_writeback_status, updated_at)
  WHERE sheet_writeback_status IN ('pending', 'failed');

DROP TRIGGER IF EXISTS trg_vault_items_touch_updated_at ON public.vault_items;
CREATE TRIGGER trg_vault_items_touch_updated_at
  BEFORE UPDATE ON public.vault_items
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- Encrypted credential ciphertext table (AES-256-GCM, row-bound AAD = vault_item_id)
-- RLS enabled in Migration 006 with ZERO client policies (Admin server service_role exclusive)
CREATE TABLE IF NOT EXISTS public.vault_item_secrets (
  vault_item_id uuid PRIMARY KEY REFERENCES public.vault_items (id) ON DELETE CASCADE,
  ciphertext text NOT NULL,
  iv text NOT NULL,
  auth_tag text NOT NULL,
  key_version smallint NOT NULL DEFAULT 1 CHECK (key_version >= 1),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_vault_item_secrets_key_version
  ON public.vault_item_secrets (key_version);

DROP TRIGGER IF EXISTS trg_vault_item_secrets_touch_updated_at ON public.vault_item_secrets;
CREATE TRIGGER trg_vault_item_secrets_touch_updated_at
  BEFORE UPDATE ON public.vault_item_secrets
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- Provision private Supabase Storage bucket for per-order XLSX delivery files
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'private-deliveries',
  'private-deliveries',
  false,
  10485760,
  ARRAY[
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/octet-stream'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
