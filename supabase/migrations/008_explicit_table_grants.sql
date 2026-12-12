-- ============================================================================
-- Migration 008: Explicit Table & Sequence Grants for Admin Server Operations
-- Social Vault — Additive Least-Privilege Grants (Migrations 001–007 Preserved)
-- ============================================================================
-- Purpose:
--   On Supabase projects where newly created public tables do not inherit
--   automatic table privileges, PostgREST returns PostgreSQL 42501
--   ("permission denied for table ...") even for service_role (because
--   BYPASSRLS skips RLS policies, not PostgreSQL table-level GRANT checks).
--
-- Scope:
--   - Grants service_role explicit DML privileges on all 25 public tables and
--     sequence privileges for Admin server-side operations.
--   - Grants authenticated ONLY SELECT on public.profiles (strictly bounded by
--     existing RLS policy profiles_select_own_or_owner) for Edge middleware
--     Owner verification (middleware.ts).
--   - Grants ZERO table privileges to anon or PUBLIC.
--   - Explicitly reaffirms REVOKE ALL on server-only tables from PUBLIC, anon,
--     and authenticated.
--   - Configures default privileges for future tables/sequences strictly for
--     service_role without broadening public, anon, or authenticated access.
--   - Preserves all existing RLS enablement and policies untouched.
-- ============================================================================

-- 0. Non-destructive prerequisite check: verify all 25 tables exist and have RLS enabled
DO $$
DECLARE
  v_table text;
  v_rls_enabled boolean;
  v_required_tables text[] := ARRAY[
    'profiles',
    'wallets',
    'platform_settings',
    'categories',
    'products',
    'inventory_sync_sources',
    'inventory_sync_runs',
    'product_internal_configs',
    'vault_items',
    'vault_item_secrets',
    'coupons',
    'coupon_redemptions',
    'orders',
    'order_items',
    'order_item_allocations',
    'disputes',
    'private_delivery_files',
    'fulfillment_jobs',
    'internal_request_nonces',
    'crypto_deposit_requests',
    'wallet_transactions',
    'support_tickets',
    'ticket_messages',
    'announcements',
    'audit_logs'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_required_tables LOOP
    IF to_regclass('public.' || v_table) IS NULL THEN
      RAISE EXCEPTION 'Migration 008 prerequisite missing: table public.% does not exist. Apply Migrations 001–007 first.',
        v_table
        USING ERRCODE = '42P01';
    END IF;

    SELECT c.relrowsecurity
      INTO v_rls_enabled
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relname = v_table
       AND c.relkind = 'r';

    IF COALESCE(v_rls_enabled, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'Migration 008 security check failed: RLS is not enabled on public.%. Apply Migration 006 first.',
        v_table
        USING ERRCODE = '42501';
    END IF;
  END LOOP;
END
$$;

-- 1. Schema USAGE (grants object name resolution only; grants no table privileges by itself)
GRANT USAGE ON SCHEMA public TO service_role;
GRANT USAGE ON SCHEMA public TO authenticated;

-- 2. Explicit DML table privileges for service_role across all 25 public tables
--    (Admin Next.js server routes and internal workers run exclusively via service_role)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.profiles,
  public.wallets,
  public.platform_settings,
  public.categories,
  public.products,
  public.inventory_sync_sources,
  public.inventory_sync_runs,
  public.product_internal_configs,
  public.vault_items,
  public.vault_item_secrets,
  public.coupons,
  public.coupon_redemptions,
  public.orders,
  public.order_items,
  public.order_item_allocations,
  public.disputes,
  public.private_delivery_files,
  public.fulfillment_jobs,
  public.internal_request_nonces,
  public.crypto_deposit_requests,
  public.wallet_transactions,
  public.support_tickets,
  public.ticket_messages,
  public.announcements,
  public.audit_logs
TO service_role;

-- 3. Sequence privileges for service_role (supports any current or future sequences in public)
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- 4. Minimal authenticated privilege: SELECT on public.profiles ONLY
--    Required by Edge middleware (middleware.ts) to verify the signed-in Owner's
--    id, role, and standing without using service_role on the Edge.
--    Protected by existing RLS policy profiles_select_own_or_owner:
--      USING (id = auth.uid() OR public.is_owner())
--    Zero INSERT/UPDATE/DELETE granted to authenticated; zero grants to anon.
GRANT SELECT ON TABLE public.profiles TO authenticated;

-- 5. Defense-in-depth: explicitly reaffirm server-only tables remain locked down
--    from PUBLIC, anon, and authenticated (preserves Migration 006 invariants)
REVOKE ALL ON TABLE
  public.vault_item_secrets,
  public.fulfillment_jobs,
  public.internal_request_nonces
FROM PUBLIC, anon, authenticated;

-- 6. Default privileges for future tables and sequences created in public
--    Scoped strictly to service_role; does NOT grant default access to PUBLIC,
--    anon, or authenticated.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;
