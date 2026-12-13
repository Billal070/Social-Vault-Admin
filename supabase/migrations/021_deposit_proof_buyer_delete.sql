-- ============================================================================
-- Migration 021: Let buyers delete their own deposit proof uploads
-- ============================================================================
-- The deposit form uploads the payment proof before inserting the request.
-- When the insert is rejected (for example a duplicate transaction hash) the
-- buyer code removes the uploaded file again, but storage had no DELETE
-- policy for buyers, so the file was left orphaned. This policy allows a
-- buyer to delete files inside their own `<auth.uid()>/` folder only.
-- ============================================================================

CREATE POLICY deposit_proofs_buyer_delete
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'deposit-proofs'
  AND (storage.foldername(name))[1] = (auth.uid())::text
);
