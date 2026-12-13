-- ============================================================================
-- Migration 020: Grant buyer write access required by existing RLS policies
-- ============================================================================
-- RLS policies for buyer actions (deposit requests, disputes, profile edits,
-- support tickets and ticket messages) were created in earlier migrations,
-- but the matching table-level privileges for the `authenticated` role were
-- never granted. PostgREST therefore rejected every buyer write with 403
-- before RLS was even evaluated. RLS remains the authority on which rows can
-- be written; these grants only allow the policies to run.
-- ============================================================================

GRANT INSERT ON public.crypto_deposit_requests TO authenticated;

GRANT INSERT, UPDATE ON public.disputes TO authenticated;

GRANT UPDATE ON public.profiles TO authenticated;

GRANT INSERT, UPDATE ON public.support_tickets TO authenticated;

GRANT INSERT ON public.ticket_messages TO authenticated;
