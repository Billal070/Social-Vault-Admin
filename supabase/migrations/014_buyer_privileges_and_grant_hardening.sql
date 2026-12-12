-- ============================================================================
-- Migration 014: Buyer least-privilege grants & public-privilege hardening
-- Social Vault — Admin-owned migration (shared Supabase backend)
-- ============================================================================
-- Context:
--   Supabase's platform defaults gave anon/authenticated MAINTAIN, REFERENCES,
--   TRIGGER and TRUNCATE on application tables, but no usable SELECT grants for
--   the Buyer storefront. This migration removes the non-DML privileges and
--   adds only the minimum Buyer permissions required by existing RLS policies.
--
-- It does NOT touch:
--   * net.* / vault.* grants (platform-owned; Supabase does not support changes)
--   * service_role or postgres privileges
--   * the HMAC/Cron rate-refresh implementation (009/013)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Remove privileges that no Buyer policy uses
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_table record;
BEGIN
  FOR v_table IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
  LOOP
    EXECUTE pg_catalog.format(
      'REVOKE MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public.%I
       FROM PUBLIC, anon, authenticated',
      v_table.relname
    );
  END LOOP;
END;
$$;

-- Future tables created by postgres inherit the same least-privilege defaults.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLES
  FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Remove inherited function execution, then re-grant only Buyer-safe RPCs
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_function record;
BEGIN
  FOR v_function IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
  LOOP
    EXECUTE pg_catalog.format(
      'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated',
      v_function.signature
    );
  END LOOP;
END;
$$;

-- Public storefront reads (all existing RLS policies still apply)
GRANT EXECUTE ON FUNCTION public.get_public_product_stock_counts()
  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_storefront_settings()
  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_effective_usdt_usd_rate()
  TO anon, authenticated;

-- Signed-in Buyer operations
GRANT EXECUTE ON FUNCTION public.checkout_create_order(text, jsonb, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_owner()
  TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Minimum table privileges required by existing RLS policies
-- ----------------------------------------------------------------------------
-- Public storefront (anon + authenticated; RLS limits rows)
GRANT SELECT ON TABLE
  public.products,
  public.categories,
  public.announcements
TO anon, authenticated;

-- Buyer-owned reads (RLS limits each row to auth.uid() or Owner)
GRANT SELECT ON TABLE
  public.profiles,
  public.wallets,
  public.orders,
  public.order_items,
  public.private_delivery_files,
  public.wallet_transactions,
  public.crypto_deposit_requests,
  public.disputes,
  public.support_tickets,
  public.ticket_messages,
  public.coupon_redemptions
TO authenticated;

-- Only display_name may be edited by the profile owner.
GRANT UPDATE (display_name) ON TABLE public.profiles TO authenticated;

-- Deferred until the matching Buyer flow is integrated (policies already exist):
--   INSERT crypto_deposit_requests, disputes, support_tickets, ticket_messages
--   Prefer SECURITY DEFINER submit RPCs over direct INSERT.
