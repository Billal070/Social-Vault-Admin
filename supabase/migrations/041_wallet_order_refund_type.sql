-- ============================================================================
-- Migration 041: Wallet transaction type for Owner-issued order refunds
-- ============================================================================
-- Kept separate from 042 because PostgreSQL cannot use a newly added enum
-- value in the same transaction that adds it.
-- ============================================================================

ALTER TYPE public.wallet_transaction_type
  ADD VALUE IF NOT EXISTS 'order_refund';
