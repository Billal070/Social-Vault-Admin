-- ============================================================================
-- Migration 017: Crypto deposit payment evidence
-- ============================================================================
-- Buyers can attach a payment screenshot / receipt when submitting a manual
-- crypto deposit request. Files live in a private bucket, are scoped to the
-- buyer's own folder (<auth.uid()>/...), and are readable by that buyer and by
-- the Owner only. Deposit approval logic is unchanged.
-- ============================================================================

ALTER TABLE public.crypto_deposit_requests
  ADD COLUMN IF NOT EXISTS proof_storage_path text;

COMMENT ON COLUMN public.crypto_deposit_requests.proof_storage_path IS
  'Optional private storage object path for the buyer-supplied payment evidence.';

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'deposit-proofs',
  'deposit-proofs',
  false,
  10485760,
  ARRAY['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS deposit_proofs_buyer_insert ON storage.objects;
CREATE POLICY deposit_proofs_buyer_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'deposit-proofs'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS deposit_proofs_buyer_or_owner_read ON storage.objects;
CREATE POLICY deposit_proofs_buyer_or_owner_read
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'deposit-proofs'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_owner()
    )
  );
