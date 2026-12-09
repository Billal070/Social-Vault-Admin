-- ============================================================================
-- Migration 006: Strict RLS Policies, Storage RLS & Safe Public Read Functions
-- ============================================================================

-- 0. Non-destructive prerequisite schema equivalence check (Migrations 002–005)
DO $$
DECLARE
  v_missing_table text;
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
  FOREACH v_missing_table IN ARRAY v_required_tables LOOP
    IF to_regclass('public.' || v_missing_table) IS NULL THEN
      RAISE EXCEPTION 'Migration 006 prerequisite missing: table public.% does not exist. Run Migrations 001–005 first.',
        v_missing_table
        USING ERRCODE = '42P01';
    END IF;
  END LOOP;

  -- Verify critical security columns & composite ownership constraint exist
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'role'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'standing'
  ) THEN
    RAISE EXCEPTION 'Schema mismatch: public.profiles is missing required role/standing columns.'
      USING ERRCODE = '42703';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'coupons' AND column_name = 'code'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'coupons' AND column_name = 'status'
  ) THEN
    RAISE EXCEPTION 'Schema mismatch: public.coupons does not match Migration 005 definition.'
      USING ERRCODE = '42703';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'uq_orders_id_user_id'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    RAISE EXCEPTION 'Schema mismatch: public.orders is missing UNIQUE (id, user_id) constraint uq_orders_id_user_id.'
      USING ERRCODE = '42704';
  END IF;
END
$$;

-- Ensure existing databases where Migration 002 already ran receive the hardened
-- PostgREST v12+ JWT claim check on profiles privilege-escalation trigger.
CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_jwt_role text;
  v_claims_text text;
BEGIN
  v_jwt_role := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
  v_claims_text := NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '');
  IF v_jwt_role IS NULL AND v_claims_text IS NOT NULL THEN
    v_jwt_role := NULLIF(v_claims_text::jsonb ->> 'role', '');
  END IF;

  IF (current_user = 'service_role' AND v_jwt_role = 'service_role')
     OR (
       current_user IN ('postgres', 'supabase_admin')
       AND session_user IN ('postgres', 'supabase_admin')
       AND v_jwt_role IS NULL
       AND v_claims_text IS NULL
     ) THEN
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Modifying profiles.role from client sessions is forbidden.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.standing IS DISTINCT FROM OLD.standing THEN
    RAISE EXCEPTION 'Modifying profiles.standing requires Owner authorization.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'Modifying profiles.email directly is forbidden.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

-- Hardened Owner check helper for RLS policies and authenticated Owner checks
CREATE OR REPLACE FUNCTION public.is_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role = 'owner'
      AND p.standing = 'active'
  );
$$;

REVOKE ALL ON FUNCTION public.is_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_owner() TO authenticated, service_role;

-- Strict caller authorization helper for SECURITY DEFINER Owner RPCs (Migration 007).
-- NEVER relies on current_user (which becomes the function owner inside SECURITY DEFINER).
-- Explicitly validates PostgREST JWT role, active transaction role, and direct DB admin context.
CREATE OR REPLACE FUNCTION public.is_authorized_owner_caller()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_jwt_role text;
  v_claims_text text;
  v_session_role text;
BEGIN
  v_jwt_role := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
  v_claims_text := NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '');
  IF v_jwt_role IS NULL AND v_claims_text IS NOT NULL THEN
    v_jwt_role := NULLIF(v_claims_text::jsonb ->> 'role', '');
  END IF;

  v_session_role := NULLIF(pg_catalog.current_setting('role', true), '');

  -- 1. Verified PostgREST service_role (Admin Next.js server after requireOwnerSession)
  IF v_jwt_role = 'service_role' AND v_session_role = 'service_role' THEN
    RETURN true;
  END IF;

  -- 2. Authenticated end-user JWT: strictly requires active Owner profile (blocks all buyers)
  IF v_jwt_role = 'authenticated' THEN
    RETURN public.is_owner();
  END IF;

  -- 3. Direct DB admin session (Supabase SQL Editor / migration runner) with ZERO HTTP JWT context
  IF v_jwt_role IS NULL
     AND v_claims_text IS NULL
     AND session_user IN ('postgres', 'supabase_admin')
     AND (v_session_role IS NULL OR v_session_role IN ('none', 'postgres', 'supabase_admin')) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.is_authorized_owner_caller() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_authorized_owner_caller() TO service_role;

-- Enable Row Level Security on EVERY application table
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_sync_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_sync_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_internal_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vault_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vault_item_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_item_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.private_delivery_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fulfillment_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.internal_request_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crypto_deposit_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ticket_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Defense-in-depth: ZERO client policies AND zero table privileges on server-only tables:
--   public.vault_item_secrets
--   public.fulfillment_jobs
--   public.internal_request_nonces
-- Only Admin server-side service_role routes/RPCs may touch these tables.
REVOKE ALL ON TABLE
  public.vault_item_secrets,
  public.fulfillment_jobs,
  public.internal_request_nonces
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
  public.vault_item_secrets,
  public.fulfillment_jobs,
  public.internal_request_nonces
TO service_role;

-- PROFILES
DROP POLICY IF EXISTS profiles_select_own_or_owner ON public.profiles;
CREATE POLICY profiles_select_own_or_owner ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_owner());

DROP POLICY IF EXISTS profiles_update_own_display_name ON public.profiles;
CREATE POLICY profiles_update_own_display_name ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_owner())
  WITH CHECK (id = auth.uid() OR public.is_owner());

-- WALLETS (read-only for buyers/owner; writes happen strictly in hardened RPCs)
DROP POLICY IF EXISTS wallets_select_own_or_owner ON public.wallets;
CREATE POLICY wallets_select_own_or_owner ON public.wallets
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_owner());

-- PLATFORM SETTINGS (Owner-only direct access)
DROP POLICY IF EXISTS platform_settings_owner_all ON public.platform_settings;
CREATE POLICY platform_settings_owner_all ON public.platform_settings
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

-- CATEGORIES (Split anon vs authenticated so anon never invokes public.is_owner())
DROP POLICY IF EXISTS categories_public_select_visible ON public.categories;
DROP POLICY IF EXISTS categories_anon_select_visible ON public.categories;
CREATE POLICY categories_anon_select_visible ON public.categories
  FOR SELECT TO anon
  USING (is_visible = true);

DROP POLICY IF EXISTS categories_authenticated_select_visible ON public.categories;
CREATE POLICY categories_authenticated_select_visible ON public.categories
  FOR SELECT TO authenticated
  USING (is_visible = true OR public.is_owner());

DROP POLICY IF EXISTS categories_owner_write ON public.categories;
CREATE POLICY categories_owner_write ON public.categories
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

-- PRODUCTS (Split anon vs authenticated so anon never invokes public.is_owner())
DROP POLICY IF EXISTS products_public_select_storefront ON public.products;
DROP POLICY IF EXISTS products_anon_select_storefront ON public.products;
CREATE POLICY products_anon_select_storefront ON public.products
  FOR SELECT TO anon
  USING (
    status IN ('active', 'out_of_stock')
    AND EXISTS (
      SELECT 1 FROM public.categories c
      WHERE c.id = products.category_id AND c.is_visible = true
    )
  );

DROP POLICY IF EXISTS products_authenticated_select_storefront ON public.products;
CREATE POLICY products_authenticated_select_storefront ON public.products
  FOR SELECT TO authenticated
  USING (
    public.is_owner()
    OR (
      status IN ('active', 'out_of_stock')
      AND EXISTS (
        SELECT 1 FROM public.categories c
        WHERE c.id = products.category_id AND c.is_visible = true
      )
    )
  );

DROP POLICY IF EXISTS products_owner_write ON public.products;
CREATE POLICY products_owner_write ON public.products
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

-- OWNER-ONLY INTERNAL TABLES
DROP POLICY IF EXISTS inventory_sync_sources_owner_all ON public.inventory_sync_sources;
CREATE POLICY inventory_sync_sources_owner_all ON public.inventory_sync_sources
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

DROP POLICY IF EXISTS inventory_sync_runs_owner_all ON public.inventory_sync_runs;
CREATE POLICY inventory_sync_runs_owner_all ON public.inventory_sync_runs
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

DROP POLICY IF EXISTS product_internal_configs_owner_all ON public.product_internal_configs;
CREATE POLICY product_internal_configs_owner_all ON public.product_internal_configs
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

DROP POLICY IF EXISTS vault_items_owner_all ON public.vault_items;
CREATE POLICY vault_items_owner_all ON public.vault_items
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

-- COUPONS & REDEMPTIONS
DROP POLICY IF EXISTS coupons_owner_all ON public.coupons;
CREATE POLICY coupons_owner_all ON public.coupons
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

DROP POLICY IF EXISTS coupon_redemptions_select_own_or_owner ON public.coupon_redemptions;
CREATE POLICY coupon_redemptions_select_own_or_owner ON public.coupon_redemptions
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_owner());

-- ORDERS & ORDER ITEMS
DROP POLICY IF EXISTS orders_select_own_or_owner ON public.orders;
CREATE POLICY orders_select_own_or_owner ON public.orders
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_owner());

DROP POLICY IF EXISTS order_items_select_own_or_owner ON public.order_items;
CREATE POLICY order_items_select_own_or_owner ON public.order_items
  FOR SELECT TO authenticated
  USING (
    public.is_owner()
    OR EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id AND o.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS order_item_allocations_owner_select ON public.order_item_allocations;
CREATE POLICY order_item_allocations_owner_select ON public.order_item_allocations
  FOR SELECT TO authenticated
  USING (public.is_owner());

-- PRIVATE DELIVERY FILES (Buyer may read own active metadata; Owner reads all)
DROP POLICY IF EXISTS private_delivery_files_select_own_or_owner ON public.private_delivery_files;
CREATE POLICY private_delivery_files_select_own_or_owner ON public.private_delivery_files
  FOR SELECT TO authenticated
  USING (
    public.is_owner()
    OR (
      buyer_user_id = auth.uid()
      AND revoked_at IS NULL
      AND (expires_at IS NULL OR expires_at > pg_catalog.now())
    )
  );

-- DISPUTES
DROP POLICY IF EXISTS disputes_select_own_or_owner ON public.disputes;
CREATE POLICY disputes_select_own_or_owner ON public.disputes
  FOR SELECT TO authenticated
  USING (buyer_user_id = auth.uid() OR public.is_owner());

DROP POLICY IF EXISTS disputes_buyer_insert ON public.disputes;
CREATE POLICY disputes_buyer_insert ON public.disputes
  FOR INSERT TO authenticated
  WITH CHECK (
    buyer_user_id = auth.uid()
    AND status = 'open'
    AND EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = disputes.order_id AND o.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS disputes_owner_update ON public.disputes;
CREATE POLICY disputes_owner_update ON public.disputes
  FOR UPDATE TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

-- CRYPTO DEPOSIT REQUESTS
DROP POLICY IF EXISTS crypto_deposits_select_own_or_owner ON public.crypto_deposit_requests;
CREATE POLICY crypto_deposits_select_own_or_owner ON public.crypto_deposit_requests
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_owner());

DROP POLICY IF EXISTS crypto_deposits_buyer_insert ON public.crypto_deposit_requests;
CREATE POLICY crypto_deposits_buyer_insert ON public.crypto_deposit_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND status = 'pending_review'
    AND approved_usd_cents IS NULL
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
  );

-- WALLET TRANSACTIONS (Read-only for buyer own rows or Owner)
DROP POLICY IF EXISTS wallet_transactions_select_own_or_owner ON public.wallet_transactions;
CREATE POLICY wallet_transactions_select_own_or_owner ON public.wallet_transactions
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_owner());

-- SUPPORT TICKETS & MESSAGES
DROP POLICY IF EXISTS support_tickets_select_own_or_owner ON public.support_tickets;
CREATE POLICY support_tickets_select_own_or_owner ON public.support_tickets
  FOR SELECT TO authenticated
  USING (buyer_user_id = auth.uid() OR public.is_owner());

DROP POLICY IF EXISTS support_tickets_buyer_insert ON public.support_tickets;
CREATE POLICY support_tickets_buyer_insert ON public.support_tickets
  FOR INSERT TO authenticated
  WITH CHECK (buyer_user_id = auth.uid() AND status = 'open');

DROP POLICY IF EXISTS support_tickets_owner_update ON public.support_tickets;
CREATE POLICY support_tickets_owner_update ON public.support_tickets
  FOR UPDATE TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

DROP POLICY IF EXISTS ticket_messages_select_own_or_owner ON public.ticket_messages;
CREATE POLICY ticket_messages_select_own_or_owner ON public.ticket_messages
  FOR SELECT TO authenticated
  USING (
    public.is_owner()
    OR EXISTS (
      SELECT 1 FROM public.support_tickets st
      WHERE st.id = ticket_messages.ticket_id AND st.buyer_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS ticket_messages_insert_participant ON public.ticket_messages;
CREATE POLICY ticket_messages_insert_participant ON public.ticket_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_user_id = auth.uid()
    AND (
      (public.is_owner() AND sender_role = 'owner')
      OR (
        sender_role = 'buyer'
        AND EXISTS (
          SELECT 1 FROM public.support_tickets st
          WHERE st.id = ticket_messages.ticket_id AND st.buyer_user_id = auth.uid()
        )
      )
    )
  );

-- ANNOUNCEMENTS (Split anon vs authenticated so anon never invokes public.is_owner())
DROP POLICY IF EXISTS announcements_public_select_published ON public.announcements;
DROP POLICY IF EXISTS announcements_anon_select_published ON public.announcements;
CREATE POLICY announcements_anon_select_published ON public.announcements
  FOR SELECT TO anon
  USING (is_published = true);

DROP POLICY IF EXISTS announcements_authenticated_select_published ON public.announcements;
CREATE POLICY announcements_authenticated_select_published ON public.announcements
  FOR SELECT TO authenticated
  USING (is_published = true OR public.is_owner());

DROP POLICY IF EXISTS announcements_owner_write ON public.announcements;
CREATE POLICY announcements_owner_write ON public.announcements
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

-- AUDIT LOGS (Owner read-only; inserts via service_role / server RPCs)
DROP POLICY IF EXISTS audit_logs_owner_select ON public.audit_logs;
CREATE POLICY audit_logs_owner_select ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.is_owner());

-- ============================================================================
-- Correction #2: Storage RLS Policy on storage.objects for private-deliveries
-- Matches exact bucket_id, storage_path = storage.objects.name, buyer/owner,
-- and rejects revoked or expired delivery records.
-- ============================================================================
DROP POLICY IF EXISTS private_deliveries_buyer_or_owner_read ON storage.objects;

CREATE POLICY private_deliveries_buyer_or_owner_read
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'private-deliveries'
    AND EXISTS (
      SELECT 1
      FROM public.private_delivery_files f
      WHERE f.storage_bucket = storage.objects.bucket_id
        AND f.storage_path = storage.objects.name
        AND f.revoked_at IS NULL
        AND (f.expires_at IS NULL OR f.expires_at > pg_catalog.now())
        AND (
          f.buyer_user_id = auth.uid()
          OR public.is_owner()
        )
    )
  );

-- ============================================================================
-- Safe Public Read Functions (Aggregate Stock & Storefront Settings Only)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_public_product_stock_counts()
RETURNS TABLE (
  product_id uuid,
  available_count integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    p.id AS product_id,
    pg_catalog.count(vi.id)::integer AS available_count
  FROM public.products p
  JOIN public.categories c ON c.id = p.category_id
  LEFT JOIN public.vault_items vi
    ON vi.product_id = p.id
   AND vi.status = 'available'
  WHERE c.is_visible = true
    AND p.status IN ('active', 'out_of_stock')
  GROUP BY p.id;
$$;

REVOKE ALL ON FUNCTION public.get_public_product_stock_counts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_product_stock_counts() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_public_storefront_settings()
RETURNS TABLE (
  marketplace_name text,
  support_email text,
  currency text,
  accepted_crypto_assets text,
  min_crypto_deposit_usd integer,
  max_crypto_deposit_usd integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    ps.marketplace_name,
    ps.support_email,
    ps.currency,
    ps.accepted_crypto_assets,
    ps.min_crypto_deposit_usd,
    ps.max_crypto_deposit_usd
  FROM public.platform_settings ps
  WHERE ps.id = 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_storefront_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_storefront_settings() TO anon, authenticated, service_role;
