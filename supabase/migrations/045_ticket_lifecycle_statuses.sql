-- ============================================================================
-- Migration 045: Support ticket lifecycle statuses
-- ============================================================================
-- Additive only. Existing values (open, awaiting_buyer, resolved) are kept so
-- historical tickets remain valid. No reopen value is introduced.
-- ============================================================================

ALTER TYPE public.ticket_status ADD VALUE IF NOT EXISTS 'in_progress';
ALTER TYPE public.ticket_status ADD VALUE IF NOT EXISTS 'waiting_for_support';
ALTER TYPE public.ticket_status ADD VALUE IF NOT EXISTS 'closed';
