-- ============================================================================
-- Migration 006: Strict RLS Policies, Storage RLS & Safe Public Read Functions
-- ============================================================================

-- Hardened Owner check helper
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

REVOKE ALL ON FUNCTION public.is_owner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_owner() TO authenticated, service_role;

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

-- Explicitly enforce ZERO client policies on:
--   public.vault_item_secrets
--   public.fulfillment_jobs
--   public.internal_request_nonces
-- Only Admin server-side service_role routes/RPCs may touch these tables.

-- PROFILES
CREATE POLICY profiles_select_own_or_owner ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_owner());

CREATE POLICY profiles_update_own_display_name ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_owner())
  WITH CHECK (id = auth.uid() OR public.is_owner());

-- WALLETS (read-only for buyers/owner; writes happen strictly in hardened RPCs)
CREATE POLICY wallets_select_own_or_owner ON public.wallets
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_owner());

-- PLATFORM SETTINGS (Owner-only direct access)
CREATE POLICY platform_settings_owner_all ON public.platform_settings
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

-- CATEGORIES (Publicly readable when visible; Owner full control)
CREATE POLICY categories_public_select_visible ON public.categories
  FOR SELECT TO anon, authenticated
  USING (is_visible = true OR public.is_owner());

CREATE POLICY categories_owner_write ON public.categories
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

-- PRODUCTS (Publicly readable when active/out_of_stock in visible category; Owner full control)
CREATE POLICY products_public_select_storefront ON public.products
  FOR SELECT TO anon, authenticated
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

CREATE POLICY products_owner_write ON public.products
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

-- OWNER-ONLY INTERNAL TABLES
CREATE POLICY inventory_sync_sources_owner_all ON public.inventory_sync_sources
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

CREATE POLICY inventory_sync_runs_owner_all ON public.inventory_sync_runs
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

CREATE POLICY product_internal_configs_owner_all ON public.product_internal_configs
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

CREATE POLICY vault_items_owner_all ON public.vault_items
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

-- COUPONS & REDEMPTIONS
CREATE POLICY coupons_owner_all ON public.coupons
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

CREATE POLICY coupon_redemptions_select_own_or_owner ON public.coupon_redemptions
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_owner());

-- ORDERS & ORDER ITEMS
CREATE POLICY orders_select_own_or_owner ON public.orders
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_owner());

CREATE POLICY order_items_select_own_or_owner ON public.order_items
  FOR SELECT TO authenticated
  USING (
    public.is_owner()
    OR EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id AND o.user_id = auth.uid()
    )
  );

CREATE POLICY order_item_allocations_owner_select ON public.order_item_allocations
  FOR SELECT TO authenticated
  USING (public.is_owner());

-- PRIVATE DELIVERY FILES (Buyer may read own active metadata; Owner reads all)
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
CREATE POLICY disputes_select_own_or_owner ON public.disputes
  FOR SELECT TO authenticated
  USING (buyer_user_id = auth.uid() OR public.is_owner());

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

CREATE POLICY disputes_owner_update ON public.disputes
  FOR UPDATE TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

-- CRYPTO DEPOSIT REQUESTS
CREATE POLICY crypto_deposits_select_own_or_owner ON public.crypto_deposit_requests
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_owner());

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
CREATE POLICY wallet_transactions_select_own_or_owner ON public.wallet_transactions
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_owner());

-- SUPPORT TICKETS & MESSAGES
CREATE POLICY support_tickets_select_own_or_owner ON public.support_tickets
  FOR SELECT TO authenticated
  USING (buyer_user_id = auth.uid() OR public.is_owner());

CREATE POLICY support_tickets_buyer_insert ON public.support_tickets
  FOR INSERT TO authenticated
  WITH CHECK (buyer_user_id = auth.uid() AND status = 'open');

CREATE POLICY support_tickets_owner_update ON public.support_tickets
  FOR UPDATE TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

CREATE POLICY ticket_messages_select_own_or_owner ON public.ticket_messages
  FOR SELECT TO authenticated
  USING (
    public.is_owner()
    OR EXISTS (
      SELECT 1 FROM public.support_tickets st
      WHERE st.id = ticket_messages.ticket_id AND st.buyer_user_id = auth.uid()
    )
  );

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

-- ANNOUNCEMENTS
CREATE POLICY announcements_public_select_published ON public.announcements
  FOR SELECT TO anon, authenticated
  USING (is_published = true OR public.is_owner());

CREATE POLICY announcements_owner_write ON public.announcements
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

-- AUDIT LOGS (Owner read-only; inserts via service_role / server RPCs)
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
