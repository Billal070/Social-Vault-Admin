-- ============================================================================
-- Migration 015: Owner-Managed Product Stock (single source of truth)
-- ============================================================================
-- Business rule:
--   Product availability is controlled manually by the Owner from the Admin
--   Panel. Stock is NEVER derived from Google Sheets and NEVER from vault row
--   counts. Google Sheets remains a delivery-only system for later phases.
--
-- This migration:
--   1. Adds products.stock_quantity (authoritative availability counter).
--   2. Adds an immutable product_stock_adjustments history table.
--   3. Adds adjust_product_stock() (Owner/service-role only, row-locked).
--   4. Repoints get_public_product_stock_counts() at stock_quantity.
--   5. Repoints dashboard "available units" metric at stock_quantity.
--   6. Rewrites checkout_create_order() to atomically decrement stock exactly
--      once per committed order, with overselling prevention and idempotency
--      preserved. Vault allocation becomes delivery-only (non-blocking).
-- ============================================================================

-- 1. Authoritative availability counter -------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS stock_quantity integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'products_stock_quantity_non_negative'
      AND conrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_stock_quantity_non_negative CHECK (stock_quantity >= 0);
  END IF;
END;
$$;

-- One-time backfill from the legacy vault-derived counter. Only rows that have
-- never been given a manual stock value are touched, and the DB is empty in
-- practice, so this is a no-op safety net rather than a real migration step.
UPDATE public.products p
SET stock_quantity = src.available_count
FROM (
  SELECT vi.product_id, pg_catalog.count(*)::integer AS available_count
  FROM public.vault_items vi
  WHERE vi.status = 'available'
  GROUP BY vi.product_id
) src
WHERE src.product_id = p.id
  AND p.stock_quantity = 0;

-- 2. Immutable stock adjustment history -------------------------------------
CREATE TABLE IF NOT EXISTS public.product_stock_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products (id) ON DELETE CASCADE,
  delta integer NOT NULL CHECK (delta <> 0),
  quantity_before integer NOT NULL CHECK (quantity_before >= 0),
  quantity_after integer NOT NULL CHECK (quantity_after >= 0),
  reason text NOT NULL CHECK (pg_catalog.length(pg_catalog.btrim(reason)) >= 3),
  source text NOT NULL DEFAULT 'manual'
    CHECK (source IN ('initial', 'manual', 'checkout', 'refund', 'restore')),
  order_id uuid REFERENCES public.orders (id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_product_stock_adjustments_product_created
  ON public.product_stock_adjustments (product_id, created_at DESC);

ALTER TABLE public.product_stock_adjustments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS product_stock_adjustments_owner_select ON public.product_stock_adjustments;
CREATE POLICY product_stock_adjustments_owner_select ON public.product_stock_adjustments
  FOR SELECT TO authenticated
  USING (public.is_owner());

-- 3. Owner/service-role stock adjustment RPC --------------------------------
CREATE OR REPLACE FUNCTION public.adjust_product_stock(
  p_product_id uuid,
  p_delta integer,
  p_reason text,
  p_source text DEFAULT 'manual',
  p_order_id uuid DEFAULT NULL
)
RETURNS TABLE (
  product_id uuid,
  stock_quantity integer,
  status public.product_status
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_product public.products%ROWTYPE;
  v_before integer;
  v_after integer;
  v_source text := COALESCE(NULLIF(pg_catalog.btrim(p_source), ''), 'manual');
BEGIN
  IF NOT public.is_authorized_owner_caller() THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  IF p_delta IS NULL OR p_delta = 0 THEN
    RAISE EXCEPTION 'Stock adjustment must be a non-zero whole number.' USING ERRCODE = '22023';
  END IF;

  IF p_reason IS NULL OR pg_catalog.length(pg_catalog.btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'A stock adjustment reason is required.' USING ERRCODE = '22023';
  END IF;

  IF v_source NOT IN ('initial', 'manual', 'checkout', 'refund', 'restore') THEN
    RAISE EXCEPTION 'Unsupported stock adjustment source.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_product
  FROM public.products pr
  WHERE pr.id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found.' USING ERRCODE = 'P0002';
  END IF;

  v_before := v_product.stock_quantity;
  v_after := v_before + p_delta;

  IF v_after < 0 THEN
    RAISE EXCEPTION 'Stock cannot be reduced below zero (available: %).', v_before
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.products
  SET
    stock_quantity = v_after,
    status = CASE
      WHEN v_after = 0 AND status = 'active' THEN 'out_of_stock'::public.product_status
      WHEN v_after > 0 AND status = 'out_of_stock' THEN 'active'::public.product_status
      ELSE status
    END
  WHERE id = p_product_id
  RETURNING * INTO v_product;

  INSERT INTO public.product_stock_adjustments (
    product_id,
    delta,
    quantity_before,
    quantity_after,
    reason,
    source,
    order_id,
    actor_user_id
  )
  VALUES (
    p_product_id,
    p_delta,
    v_before,
    v_after,
    pg_catalog.btrim(p_reason),
    v_source,
    p_order_id,
    auth.uid()
  );

  RETURN QUERY SELECT v_product.id, v_product.stock_quantity, v_product.status;
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_product_stock(uuid, integer, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_product_stock(uuid, integer, text, text, uuid) TO service_role;

-- 4. Public storefront stock reads from the authoritative counter -----------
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
    GREATEST(p.stock_quantity, 0)::integer AS available_count
  FROM public.products p
  JOIN public.categories c ON c.id = p.category_id
  WHERE c.is_visible = true
    AND p.status IN ('active', 'out_of_stock');
$$;

REVOKE ALL ON FUNCTION public.get_public_product_stock_counts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_product_stock_counts() TO anon, authenticated, service_role;

-- 5. Dashboard metric now reflects Admin-managed stock ----------------------
CREATE OR REPLACE FUNCTION public.get_owner_dashboard_metrics()
RETURNS TABLE (
  gross_revenue_usd_cents bigint,
  pending_crypto_deposits_count integer,
  available_vault_units_count integer,
  open_disputes_and_tickets_count integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    COALESCE((
      SELECT SUM(o.total_usd_cents)
      FROM public.orders o
      WHERE o.fulfillment_status IN ('delivered', 'replaced', 'pending_delivery')
    ), 0)::bigint AS gross_revenue_usd_cents,
    (
      SELECT pg_catalog.count(*)::integer
      FROM public.crypto_deposit_requests d
      WHERE d.status IN ('pending_review', 'flagged')
    ) AS pending_crypto_deposits_count,
    COALESCE((
      SELECT SUM(p.stock_quantity)
      FROM public.products p
      WHERE p.status IN ('active', 'out_of_stock')
    ), 0)::integer AS available_vault_units_count,
    (
      (SELECT pg_catalog.count(*)::integer FROM public.disputes di WHERE di.status IN ('open', 'under_review'))
      + (SELECT pg_catalog.count(*)::integer FROM public.support_tickets st WHERE st.status IN ('open', 'awaiting_buyer'))
    ) AS open_disputes_and_tickets_count
  WHERE public.is_authorized_owner_caller();
$$;

REVOKE ALL ON FUNCTION public.get_owner_dashboard_metrics() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_owner_dashboard_metrics() TO service_role;

-- 6. Atomic checkout with manual stock decrement ----------------------------
CREATE OR REPLACE FUNCTION public.checkout_create_order(
  p_idempotency_key text,
  p_items jsonb,
  p_coupon_code text DEFAULT NULL
)
RETURNS TABLE (
  order_id uuid,
  order_reference text,
  total_usd_cents bigint,
  fulfillment_job_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_standing public.customer_standing;
  v_existing_order public.orders%ROWTYPE;
  v_existing_job_id uuid;
  v_elem jsonb;
  v_product public.products%ROWTYPE;
  v_qty integer;
  v_subtotal bigint := 0;
  v_discount bigint := 0;
  v_total bigint := 0;
  v_coupon public.coupons%ROWTYPE;
  v_wallet_balance bigint;
  v_new_balance bigint;
  v_order_id uuid;
  v_order_ref text;
  v_order_item_id uuid;
  v_vault_ids uuid[];
  v_vault_id uuid;
  v_job_id uuid;
  v_lock_id uuid;
  v_lock_price integer;
  v_lock_stock integer;
  v_requested integer;
  v_rechecked_subtotal bigint := 0;
  v_new_stock integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_idempotency_key IS NULL OR pg_catalog.btrim(p_idempotency_key) = '' THEN
    RAISE EXCEPTION 'Idempotency key is required.' USING ERRCODE = '22023';
  END IF;

  IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array' OR pg_catalog.jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'At least one order item is required.' USING ERRCODE = '22023';
  END IF;

  -- Idempotent replay check: returning the existing order must NOT touch stock.
  SELECT * INTO v_existing_order
  FROM public.orders o
  WHERE o.user_id = v_user_id
    AND o.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    SELECT fj.id INTO v_existing_job_id
    FROM public.fulfillment_jobs fj
    WHERE fj.order_id = v_existing_order.id
    ORDER BY fj.created_at DESC
    LIMIT 1;

    RETURN QUERY SELECT v_existing_order.id, v_existing_order.reference, v_existing_order.total_usd_cents, v_existing_job_id;
    RETURN;
  END IF;

  -- Check buyer standing
  SELECT p.standing INTO v_standing
  FROM public.profiles p
  WHERE p.id = v_user_id;

  IF NOT FOUND OR v_standing <> 'active' THEN
    RAISE EXCEPTION 'Buyer account is not eligible to place orders.' USING ERRCODE = '42501';
  END IF;

  -- Lock wallet first for consistent lock ordering
  SELECT w.balance_usd_cents INTO v_wallet_balance
  FROM public.wallets w
  WHERE w.user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Buyer wallet not found.' USING ERRCODE = 'P0002';
  END IF;

  -- First pass: compute subtotal & validate products
  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(p_items) LOOP
    v_qty := (v_elem ->> 'quantity')::integer;
    IF v_qty IS NULL OR v_qty <= 0 OR v_qty > 500 THEN
      RAISE EXCEPTION 'Invalid item quantity.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_product
    FROM public.products pr
    WHERE pr.id = (v_elem ->> 'product_id')::uuid
      AND pr.status = 'active';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product % is unavailable.', (v_elem ->> 'product_id') USING ERRCODE = 'P0002';
    END IF;

    v_subtotal := v_subtotal + (v_product.price_usd_cents::bigint * v_qty::bigint);
  END LOOP;

  -- Optional coupon locking & validation
  IF p_coupon_code IS NOT NULL AND pg_catalog.btrim(p_coupon_code) <> '' THEN
    SELECT * INTO v_coupon
    FROM public.coupons c
    WHERE c.code = pg_catalog.upper(pg_catalog.btrim(p_coupon_code))
    FOR UPDATE;

    IF NOT FOUND OR v_coupon.status <> 'active' THEN
      RAISE EXCEPTION 'Coupon is invalid or inactive.' USING ERRCODE = '22023';
    END IF;

    IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at <= pg_catalog.now() THEN
      RAISE EXCEPTION 'Coupon has expired.' USING ERRCODE = '22023';
    END IF;

    IF v_coupon.max_redemptions IS NOT NULL AND v_coupon.redemption_count >= v_coupon.max_redemptions THEN
      RAISE EXCEPTION 'Coupon redemption limit reached.' USING ERRCODE = '22023';
    END IF;

    IF v_subtotal < v_coupon.min_spend_usd_cents THEN
      RAISE EXCEPTION 'Order subtotal does not meet coupon minimum spend.' USING ERRCODE = '22023';
    END IF;

    IF v_coupon.discount_type = 'percentage' THEN
      v_discount := (v_subtotal * v_coupon.discount_value) / 100;
    ELSE
      v_discount := LEAST(v_subtotal, v_coupon.discount_value::bigint);
    END IF;
  END IF;

  v_total := v_subtotal - v_discount;

  IF v_wallet_balance < v_total THEN
    RAISE EXCEPTION 'Insufficient USD wallet balance.' USING ERRCODE = '22023';
  END IF;

  -- Lock every referenced product row in a deterministic (ascending id) order
  -- and re-validate price + availability against the locked values. This
  -- prevents concurrent price changes and serializes competing checkouts.
  FOR v_lock_id IN
    SELECT DISTINCT (elem ->> 'product_id')::uuid AS pid
    FROM pg_catalog.jsonb_array_elements(p_items) AS elem
    ORDER BY pid
  LOOP
    SELECT pr.price_usd_cents, pr.stock_quantity
      INTO v_lock_price, v_lock_stock
    FROM public.products pr
    WHERE pr.id = v_lock_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product % is unavailable.', v_lock_id USING ERRCODE = 'P0002';
    END IF;

    SELECT SUM((elem ->> 'quantity')::integer)::integer INTO v_requested
    FROM pg_catalog.jsonb_array_elements(p_items) AS elem
    WHERE (elem ->> 'product_id')::uuid = v_lock_id;

    IF v_lock_stock < COALESCE(v_requested, 0) THEN
      RAISE EXCEPTION 'Insufficient stock for one or more items in your cart.'
        USING ERRCODE = 'P0001';
    END IF;

    v_rechecked_subtotal := v_rechecked_subtotal + (v_lock_price::bigint * COALESCE(v_requested, 0)::bigint);
  END LOOP;

  IF v_rechecked_subtotal <> v_subtotal THEN
    RAISE EXCEPTION 'Product pricing changed. Please refresh your cart and try again.'
      USING ERRCODE = 'P0001';
  END IF;

  v_order_ref := 'SV-' || pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 10));

  INSERT INTO public.orders (
    reference,
    user_id,
    idempotency_key,
    subtotal_usd_cents,
    discount_usd_cents,
    total_usd_cents,
    coupon_id,
    fulfillment_status
  )
  VALUES (
    v_order_ref,
    v_user_id,
    p_idempotency_key,
    v_subtotal,
    v_discount,
    v_total,
    v_coupon.id,
    'pending_delivery'
  )
  RETURNING id INTO v_order_id;

  IF v_coupon.id IS NOT NULL THEN
    UPDATE public.coupons
    SET redemption_count = redemption_count + 1
    WHERE id = v_coupon.id;

    INSERT INTO public.coupon_redemptions (coupon_id, order_id, user_id, discount_applied_usd_cents)
    VALUES (v_coupon.id, v_order_id, v_user_id, v_discount);
  END IF;

  -- Second pass: decrement Owner-managed stock, create order_items, and
  -- best-effort reserve delivery assets (vault items are delivery-only).
  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(p_items) LOOP
    v_qty := (v_elem ->> 'quantity')::integer;

    SELECT * INTO v_product
    FROM public.products pr
    WHERE pr.id = (v_elem ->> 'product_id')::uuid;

    UPDATE public.products
    SET
      stock_quantity = stock_quantity - v_qty,
      status = CASE
        WHEN stock_quantity - v_qty = 0 AND status = 'active'
          THEN 'out_of_stock'::public.product_status
        ELSE status
      END
    WHERE id = v_product.id
      AND stock_quantity >= v_qty
    RETURNING stock_quantity INTO v_new_stock;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Insufficient stock for product %.', v_product.title
        USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.product_stock_adjustments (
      product_id,
      delta,
      quantity_before,
      quantity_after,
      reason,
      source,
      order_id,
      actor_user_id
    )
    VALUES (
      v_product.id,
      -v_qty,
      v_new_stock + v_qty,
      v_new_stock,
      'Order checkout ' || v_order_ref,
      'checkout',
      v_order_id,
      v_user_id
    );

    INSERT INTO public.order_items (
      order_id,
      product_id,
      product_title_snapshot,
      unit_price_usd_cents,
      quantity,
      warranty_expires_at
    )
    VALUES (
      v_order_id,
      v_product.id,
      v_product.title,
      v_product.price_usd_cents,
      v_qty,
      CASE WHEN v_product.warranty_hours > 0
        THEN pg_catalog.now() + pg_catalog.make_interval(hours => v_product.warranty_hours)
        ELSE NULL
      END
    )
    RETURNING id INTO v_order_item_id;

    -- Delivery-asset reservation is BEST-EFFORT and never blocks a sale:
    -- manual stock governs availability, Google Sheets/vault is delivery-only.
    SELECT pg_catalog.array_agg(sel.id ORDER BY sel.created_at ASC, sel.fifo_sequence ASC)
      INTO v_vault_ids
    FROM (
      SELECT vi.id, vi.created_at, vi.fifo_sequence
      FROM public.vault_items vi
      WHERE vi.product_id = v_product.id
        AND vi.status = 'available'
      ORDER BY vi.created_at ASC, vi.fifo_sequence ASC
      LIMIT v_qty
      FOR UPDATE SKIP LOCKED
    ) sel;

    IF v_vault_ids IS NOT NULL AND pg_catalog.array_length(v_vault_ids, 1) = v_qty THEN
      UPDATE public.vault_items
      SET status = 'reserved'
      WHERE id = ANY(v_vault_ids);

      FOREACH v_vault_id IN ARRAY v_vault_ids LOOP
        INSERT INTO public.order_item_allocations (
          vault_item_id,
          order_item_id,
          order_id,
          allocation_kind,
          dispute_id
        )
        VALUES (
          v_vault_id,
          v_order_item_id,
          v_order_id,
          'initial',
          NULL
        );
      END LOOP;
    END IF;
  END LOOP;

  -- Debit USD wallet and append immutable ledger record
  v_new_balance := v_wallet_balance - v_total;

  UPDATE public.wallets
  SET balance_usd_cents = v_new_balance
  WHERE user_id = v_user_id;

  IF v_total > 0 THEN
    INSERT INTO public.wallet_transactions (
      user_id,
      type,
      amount_usd_cents,
      balance_after_usd_cents,
      reference,
      order_id,
      note,
      created_by
    )
    VALUES (
      v_user_id,
      'order_purchase',
      -v_total,
      v_new_balance,
      v_order_ref,
      v_order_id,
      'Marketplace order checkout',
      v_user_id
    );
  END IF;

  -- Enqueue durable transactional outbox job in the SAME transaction
  INSERT INTO public.fulfillment_jobs (
    order_id,
    job_type,
    delivery_version,
    idempotency_key,
    status,
    next_retry_at
  )
  VALUES (
    v_order_id,
    'initial_order',
    1,
    'order:' || v_order_id::text || ':v1',
    'pending',
    pg_catalog.now()
  )
  RETURNING id INTO v_job_id;

  RETURN QUERY SELECT v_order_id, v_order_ref, v_total, v_job_id;
END;
$$;

REVOKE ALL ON FUNCTION public.checkout_create_order(text, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.checkout_create_order(text, jsonb, text) TO authenticated, service_role;
