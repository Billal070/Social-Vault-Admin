-- ============================================================================
-- Migration 023: Only Active buyers may submit new deposit requests
-- ============================================================================
-- Restricted and Suspended buyers cannot use the wallet normally, so they
-- must not create new crypto deposit requests. RLS enforces this server-side;
-- the buyer UI only mirrors the rule.
--
-- Guarantees preserved:
--   * Existing deposit requests (any status) are untouched and stay visible
--     to their buyer and the Owner for review.
--   * Wallet balances are never modified here.
--   * Active buyers keep the original insert rules.
-- ============================================================================

DROP POLICY IF EXISTS crypto_deposits_buyer_insert ON public.crypto_deposit_requests;

CREATE POLICY crypto_deposits_buyer_insert
ON public.crypto_deposit_requests
FOR INSERT
TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND status = 'pending_review'
  AND approved_usd_cents IS NULL
  AND reviewed_by IS NULL
  AND reviewed_at IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = (SELECT auth.uid())
      AND p.standing = 'active'
  )
);
