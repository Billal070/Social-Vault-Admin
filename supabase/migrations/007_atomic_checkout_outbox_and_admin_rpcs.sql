-- ============================================================================
-- Migration 007: Atomic Checkout, Outbox Lease Claiming, Nonce Consumption &
--                Privileged Owner RPCs (All SECURITY DEFINER, SET search_path = '')
-- ============================================================================

-- Explicit prerequisite check: Migration 006 must create is_owner() and is_authorized_owner_caller()
DO $$
BEGIN
  IF to_regprocedure('public.is_owner()') IS NULL
     OR to_regprocedure('public.is_authorized_owner_caller()') IS NULL THEN
    RAISE EXCEPTION 'Migration 006 must be executed before Migration 007 (missing public.is_owner() / public.is_authorized_owner_caller()).'
      USING ERRCODE = '42883';
  END IF;
END
$$;

-- 1. Atomic Buyer Checkout RPC
-- Reserves FIFO vault items, enforces 1:1 locked allocations, debits USD wallet,
-- writes immutable ledger entry, AND enqueues a durable fulfillment_jobs outbox
-- record inside a SINGLE PostgreSQL transaction.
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

  -- Idempotent replay check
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

  -- Second pass: create order_items and atomically reserve FIFO vault stock
  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(p_items) LOOP
    v_qty := (v_elem ->> 'quantity')::integer;

    SELECT * INTO v_product
    FROM public.products pr
    WHERE pr.id = (v_elem ->> 'product_id')::uuid;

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

    -- FIFO reservation with SKIP LOCKED to prevent duplicate concurrent allocation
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

    IF v_vault_ids IS NULL OR pg_catalog.array_length(v_vault_ids, 1) <> v_qty THEN
      RAISE EXCEPTION 'Insufficient available vault inventory for product %.', v_product.title
        USING ERRCODE = 'P0001';
    END IF;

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

-- ============================================================================
-- 2. Atomic Crypto Deposit Approval, Rejection & Flagging RPCs (Owner / Server Only)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.approve_crypto_deposit(
  p_deposit_id uuid,
  p_approved_usd_cents bigint,
  p_owner_note text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid;
  v_deposit public.crypto_deposit_requests%ROWTYPE;
  v_balance bigint;
  v_new_balance bigint;
  v_tx_id uuid;
BEGIN
  IF NOT public.is_authorized_owner_caller() THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  v_actor := COALESCE(
    auth.uid(),
    (SELECT p.id FROM public.profiles p WHERE p.role = 'owner' AND p.standing = 'active' LIMIT 1)
  );

  IF p_approved_usd_cents IS NULL OR p_approved_usd_cents <= 0 THEN
    RAISE EXCEPTION 'Approved USD amount must be positive.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_deposit
  FROM public.crypto_deposit_requests d
  WHERE d.id = p_deposit_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit request not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_deposit.status NOT IN ('pending_review', 'flagged') THEN
    RAISE EXCEPTION 'Deposit request % cannot be approved from status %.', p_deposit_id, v_deposit.status
      USING ERRCODE = '22023';
  END IF;

  SELECT w.balance_usd_cents INTO v_balance
  FROM public.wallets w
  WHERE w.user_id = v_deposit.user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Buyer wallet not found.' USING ERRCODE = 'P0002';
  END IF;

  v_new_balance := v_balance + p_approved_usd_cents;

  UPDATE public.wallets
  SET balance_usd_cents = v_new_balance
  WHERE user_id = v_deposit.user_id;

  UPDATE public.crypto_deposit_requests
  SET
    status = 'approved',
    approved_usd_cents = p_approved_usd_cents,
    owner_review_note = p_owner_note,
    reviewed_by = v_actor,
    reviewed_at = pg_catalog.now()
  WHERE id = p_deposit_id;

  INSERT INTO public.wallet_transactions (
    user_id,
    type,
    amount_usd_cents,
    balance_after_usd_cents,
    reference,
    deposit_request_id,
    note,
    created_by
  )
  VALUES (
    v_deposit.user_id,
    'crypto_deposit',
    p_approved_usd_cents,
    v_new_balance,
    'DEP-' || pg_catalog.left(v_deposit.tx_hash, 12),
    p_deposit_id,
    COALESCE(p_owner_note, 'Verified ' || v_deposit.crypto_asset || ' (' || v_deposit.network || ') deposit'),
    v_actor
  )
  RETURNING id INTO v_tx_id;

  INSERT INTO public.audit_logs (actor_user_id, category, action, target_entity, sensitivity, metadata)
  VALUES (
    v_actor,
    'crypto_finance',
    'crypto_deposit.approved',
    'crypto_deposit_request:' || p_deposit_id::text,
    'elevated',
    pg_catalog.jsonb_build_object(
      'deposit_id', p_deposit_id,
      'approved_usd_cents', p_approved_usd_cents,
      'crypto_asset', v_deposit.crypto_asset,
      'network', v_deposit.network
    )
  );

  RETURN v_tx_id;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_crypto_deposit(uuid, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_crypto_deposit(uuid, bigint, text) TO service_role;

CREATE OR REPLACE FUNCTION public.reject_crypto_deposit(
  p_deposit_id uuid,
  p_owner_note text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid;
  v_deposit public.crypto_deposit_requests%ROWTYPE;
BEGIN
  IF NOT public.is_authorized_owner_caller() THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  v_actor := COALESCE(
    auth.uid(),
    (SELECT p.id FROM public.profiles p WHERE p.role = 'owner' AND p.standing = 'active' LIMIT 1)
  );

  SELECT * INTO v_deposit
  FROM public.crypto_deposit_requests d
  WHERE d.id = p_deposit_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit request not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_deposit.status NOT IN ('pending_review', 'flagged') THEN
    RAISE EXCEPTION 'Deposit request cannot be rejected from status %.', v_deposit.status
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.crypto_deposit_requests
  SET
    status = 'rejected',
    owner_review_note = p_owner_note,
    reviewed_by = v_actor,
    reviewed_at = pg_catalog.now()
  WHERE id = p_deposit_id;

  INSERT INTO public.audit_logs (actor_user_id, category, action, target_entity, sensitivity, metadata)
  VALUES (
    v_actor,
    'crypto_finance',
    'crypto_deposit.rejected',
    'crypto_deposit_request:' || p_deposit_id::text,
    'elevated',
    pg_catalog.jsonb_build_object('deposit_id', p_deposit_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reject_crypto_deposit(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reject_crypto_deposit(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.flag_crypto_deposit(
  p_deposit_id uuid,
  p_owner_note text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid;
  v_deposit public.crypto_deposit_requests%ROWTYPE;
BEGIN
  IF NOT public.is_authorized_owner_caller() THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  v_actor := COALESCE(
    auth.uid(),
    (SELECT p.id FROM public.profiles p WHERE p.role = 'owner' AND p.standing = 'active' LIMIT 1)
  );

  SELECT * INTO v_deposit
  FROM public.crypto_deposit_requests d
  WHERE d.id = p_deposit_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit request not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_deposit.status <> 'pending_review' THEN
    RAISE EXCEPTION 'Only pending deposits can be flagged.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.crypto_deposit_requests
  SET
    status = 'flagged',
    owner_review_note = p_owner_note,
    reviewed_by = v_actor,
    reviewed_at = pg_catalog.now()
  WHERE id = p_deposit_id;

  INSERT INTO public.audit_logs (actor_user_id, category, action, target_entity, sensitivity, metadata)
  VALUES (
    v_actor,
    'crypto_finance',
    'crypto_deposit.flagged',
    'crypto_deposit_request:' || p_deposit_id::text,
    'elevated',
    pg_catalog.jsonb_build_object('deposit_id', p_deposit_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.flag_crypto_deposit(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.flag_crypto_deposit(uuid, text) TO service_role;

-- 3. Manual Owner USD Wallet Adjustment RPC
CREATE OR REPLACE FUNCTION public.apply_owner_wallet_adjustment(
  p_buyer_email text,
  p_amount_usd_cents bigint,
  p_reference text,
  p_audit_reason text,
  p_actor_user_id uuid DEFAULT NULL
)
RETURNS TABLE (
  transaction_id uuid,
  buyer_email text,
  balance_after_usd_cents bigint,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid;
  v_profile public.profiles%ROWTYPE;
  v_balance bigint;
  v_new_balance bigint;
  v_tx_id uuid;
  v_created timestamptz;
BEGIN
  IF NOT public.is_authorized_owner_caller() THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  IF auth.uid() IS NOT NULL THEN
    v_actor := auth.uid();
  ELSIF p_actor_user_id IS NOT NULL THEN
    SELECT p.id INTO v_actor
    FROM public.profiles p
    WHERE p.id = p_actor_user_id
      AND p.role = 'owner'
      AND p.standing = 'active';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Specified actor_user_id is not an active Owner.' USING ERRCODE = '42501';
    END IF;
  ELSE
    SELECT p.id INTO v_actor
    FROM public.profiles p
    WHERE p.role = 'owner' AND p.standing = 'active'
    LIMIT 1;
  END IF;

  IF p_amount_usd_cents IS NULL OR p_amount_usd_cents = 0 THEN
    RAISE EXCEPTION 'Adjustment amount must be non-zero.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles p
  WHERE lower(btrim(p.email)) = lower(btrim(p_buyer_email));

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Buyer account with email % not found.', p_buyer_email USING ERRCODE = 'P0002';
  END IF;

  SELECT w.balance_usd_cents INTO v_balance
  FROM public.wallets w
  WHERE w.user_id = v_profile.id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Buyer wallet not found.' USING ERRCODE = 'P0002';
  END IF;

  v_new_balance := v_balance + p_amount_usd_cents;

  IF v_new_balance < 0 THEN
    RAISE EXCEPTION 'Adjustment would result in a negative USD balance.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.wallets
  SET balance_usd_cents = v_new_balance
  WHERE user_id = v_profile.id;

  INSERT INTO public.wallet_transactions (
    user_id,
    type,
    amount_usd_cents,
    balance_after_usd_cents,
    reference,
    note,
    created_by
  )
  VALUES (
    v_profile.id,
    'owner_adjustment',
    p_amount_usd_cents,
    v_new_balance,
    p_reference,
    p_audit_reason,
    v_actor
  )
  RETURNING id, wallet_transactions.created_at INTO v_tx_id, v_created;

  INSERT INTO public.audit_logs (actor_user_id, category, action, target_entity, sensitivity, metadata)
  VALUES (
    v_actor,
    'crypto_finance',
    'wallet.owner_adjustment',
    'wallet:' || v_profile.id::text,
    'critical',
    pg_catalog.jsonb_build_object(
      'transaction_id', v_tx_id,
      'amount_usd_cents', p_amount_usd_cents,
      'balance_after_usd_cents', v_new_balance,
      'reference', p_reference
    )
  );

  RETURN QUERY SELECT v_tx_id, v_profile.email, v_new_balance, v_created;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_owner_wallet_adjustment(text, bigint, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_owner_wallet_adjustment(text, bigint, text, text, uuid) TO service_role;

-- 4. Dispute Resolution RPCs (FIFO Replacement + Outbox Job, or USD Wallet Refund)
CREATE OR REPLACE FUNCTION public.resolve_dispute_with_replacement(
  p_dispute_id uuid,
  p_resolution_note text,
  p_actor_user_id uuid DEFAULT NULL
)
RETURNS TABLE (
  replacement_vault_item_id uuid,
  fulfillment_job_id uuid,
  delivery_version integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid;
  v_dispute public.disputes%ROWTYPE;
  v_order_item public.order_items%ROWTYPE;
  v_vault_id uuid;
  v_next_version integer;
  v_job_id uuid;
BEGIN
  IF NOT public.is_authorized_owner_caller() THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  IF auth.uid() IS NOT NULL THEN
    v_actor := auth.uid();
  ELSIF p_actor_user_id IS NOT NULL THEN
    SELECT p.id INTO v_actor
    FROM public.profiles p
    WHERE p.id = p_actor_user_id
      AND p.role = 'owner'
      AND p.standing = 'active';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Specified actor_user_id is not an active Owner.' USING ERRCODE = '42501';
    END IF;
  ELSE
    SELECT p.id INTO v_actor
    FROM public.profiles p
    WHERE p.role = 'owner' AND p.standing = 'active'
    LIMIT 1;
  END IF;

  SELECT * INTO v_dispute
  FROM public.disputes d
  WHERE d.id = p_dispute_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dispute not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_dispute.status NOT IN ('open', 'under_review') THEN
    RAISE EXCEPTION 'Dispute % is already resolved or closed.', p_dispute_id USING ERRCODE = '22023';
  END IF;

  -- Pick primary order item on the disputed order
  SELECT * INTO v_order_item
  FROM public.order_items oi
  WHERE oi.order_id = v_dispute.order_id
  ORDER BY oi.created_at ASC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No order item found for dispute order.' USING ERRCODE = 'P0002';
  END IF;

  -- Reserve 1 FIFO available vault unit for the exact product
  SELECT vi.id INTO v_vault_id
  FROM public.vault_items vi
  WHERE vi.product_id = v_order_item.product_id
    AND vi.status = 'available'
  ORDER BY vi.created_at ASC, vi.fifo_sequence ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF v_vault_id IS NULL THEN
    RAISE EXCEPTION 'No available FIFO vault inventory for replacement.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.vault_items
  SET status = 'reserved'
  WHERE id = v_vault_id;

  -- Insert replacement allocation linked to dispute (validated by BEFORE INSERT trigger)
  INSERT INTO public.order_item_allocations (
    vault_item_id,
    order_item_id,
    order_id,
    allocation_kind,
    dispute_id
  )
  VALUES (
    v_vault_id,
    v_order_item.id,
    v_dispute.order_id,
    'replacement',
    p_dispute_id
  );

  UPDATE public.disputes
  SET
    status = 'resolved_replaced',
    resolution_note = p_resolution_note,
    resolved_by = v_actor,
    resolved_at = pg_catalog.now()
  WHERE id = p_dispute_id;

  UPDATE public.orders
  SET fulfillment_status = 'replaced'
  WHERE id = v_dispute.order_id;

  SELECT COALESCE(MAX(fj.delivery_version), 1) + 1 INTO v_next_version
  FROM public.fulfillment_jobs fj
  WHERE fj.order_id = v_dispute.order_id;

  INSERT INTO public.fulfillment_jobs (
    order_id,
    dispute_id,
    job_type,
    delivery_version,
    idempotency_key,
    status,
    next_retry_at
  )
  VALUES (
    v_dispute.order_id,
    p_dispute_id,
    'dispute_replacement',
    v_next_version,
    'dispute:' || p_dispute_id::text || ':v' || v_next_version::text,
    'pending',
    pg_catalog.now()
  )
  RETURNING id INTO v_job_id;

  INSERT INTO public.audit_logs (actor_user_id, category, action, target_entity, sensitivity, metadata)
  VALUES (
    v_actor,
    'orders',
    'dispute.resolved_replaced',
    'dispute:' || p_dispute_id::text,
    'elevated',
    pg_catalog.jsonb_build_object(
      'order_id', v_dispute.order_id,
      'replacement_vault_item_id', v_vault_id,
      'delivery_version', v_next_version
    )
  );

  RETURN QUERY SELECT v_vault_id, v_job_id, v_next_version;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_dispute_with_replacement(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_dispute_with_replacement(uuid, text, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.resolve_dispute_with_refund(
  p_dispute_id uuid,
  p_refund_usd_cents bigint,
  p_resolution_note text,
  p_actor_user_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid;
  v_dispute public.disputes%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_balance bigint;
  v_new_balance bigint;
  v_tx_id uuid;
BEGIN
  IF NOT public.is_authorized_owner_caller() THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  IF auth.uid() IS NOT NULL THEN
    v_actor := auth.uid();
  ELSIF p_actor_user_id IS NOT NULL THEN
    SELECT p.id INTO v_actor
    FROM public.profiles p
    WHERE p.id = p_actor_user_id
      AND p.role = 'owner'
      AND p.standing = 'active';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Specified actor_user_id is not an active Owner.' USING ERRCODE = '42501';
    END IF;
  ELSE
    SELECT p.id INTO v_actor
    FROM public.profiles p
    WHERE p.role = 'owner' AND p.standing = 'active'
    LIMIT 1;
  END IF;

  SELECT * INTO v_dispute
  FROM public.disputes d
  WHERE d.id = p_dispute_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dispute not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_dispute.status NOT IN ('open', 'under_review') THEN
    RAISE EXCEPTION 'Dispute is already resolved or closed.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = v_dispute.order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dispute order not found.' USING ERRCODE = 'P0002';
  END IF;

  IF p_refund_usd_cents IS NULL OR p_refund_usd_cents <= 0 OR p_refund_usd_cents > v_order.total_usd_cents THEN
    RAISE EXCEPTION 'Refund amount must be between 1 cent and the order total.' USING ERRCODE = '22023';
  END IF;

  SELECT w.balance_usd_cents INTO v_balance
  FROM public.wallets w
  WHERE w.user_id = v_dispute.buyer_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Buyer wallet not found.' USING ERRCODE = 'P0002';
  END IF;

  v_new_balance := v_balance + p_refund_usd_cents;

  UPDATE public.wallets
  SET balance_usd_cents = v_new_balance
  WHERE user_id = v_dispute.buyer_user_id;

  UPDATE public.disputes
  SET
    status = 'resolved_refunded',
    resolution_note = p_resolution_note,
    resolved_by = v_actor,
    resolved_at = pg_catalog.now()
  WHERE id = p_dispute_id;

  UPDATE public.orders
  SET fulfillment_status = 'refunded'
  WHERE id = v_dispute.order_id;

  -- Revoke existing delivery files on full refund
  IF p_refund_usd_cents = v_order.total_usd_cents THEN
    UPDATE public.private_delivery_files
    SET revoked_at = pg_catalog.now()
    WHERE order_id = v_dispute.order_id
      AND revoked_at IS NULL;
  END IF;

  INSERT INTO public.wallet_transactions (
    user_id,
    type,
    amount_usd_cents,
    balance_after_usd_cents,
    reference,
    order_id,
    dispute_id,
    note,
    created_by
  )
  VALUES (
    v_dispute.buyer_user_id,
    'dispute_refund',
    p_refund_usd_cents,
    v_new_balance,
    'REF-' || v_order.reference,
    v_dispute.order_id,
    p_dispute_id,
    COALESCE(p_resolution_note, 'Dispute wallet refund'),
    v_actor
  )
  RETURNING id INTO v_tx_id;

  INSERT INTO public.audit_logs (actor_user_id, category, action, target_entity, sensitivity, metadata)
  VALUES (
    v_actor,
    'crypto_finance',
    'dispute.resolved_refunded',
    'dispute:' || p_dispute_id::text,
    'elevated',
    pg_catalog.jsonb_build_object(
      'order_id', v_dispute.order_id,
      'refund_usd_cents', p_refund_usd_cents
    )
  );

  RETURN v_tx_id;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_dispute_with_refund(uuid, bigint, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_dispute_with_refund(uuid, bigint, text, uuid) TO service_role;

-- ============================================================================
-- 5. Service-Role Exclusive HMAC Nonce, Outbox Lease Claiming & Finalization RPCs
-- ============================================================================

-- Correction #1: Atomic post-HMAC nonce consumption (called ONLY after valid HMAC)
CREATE OR REPLACE FUNCTION public.consume_internal_request_nonce(
  p_nonce text,
  p_ttl_seconds integer DEFAULT 600
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_inserted text;
BEGIN
  INSERT INTO public.internal_request_nonces (nonce, expires_at)
  VALUES (p_nonce, pg_catalog.now() + pg_catalog.make_interval(secs => GREATEST(60, LEAST(p_ttl_seconds, 3600))))
  ON CONFLICT (nonce) DO NOTHING
  RETURNING nonce INTO v_inserted;

  RETURN v_inserted IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_internal_request_nonce(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_internal_request_nonce(text, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.prune_expired_nonces()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_deleted integer;
BEGIN
  DELETE FROM public.internal_request_nonces
  WHERE expires_at <= pg_catalog.now();

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.prune_expired_nonces() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_expired_nonces() TO service_role;

-- Correction #4 & #5: Bounded atomic lease claiming (reclaims expired leases too)
CREATE OR REPLACE FUNCTION public.claim_fulfillment_jobs(
  p_limit integer DEFAULT 5,
  p_worker_id text DEFAULT 'fulfillment-worker',
  p_lease_seconds integer DEFAULT 90
)
RETURNS SETOF public.fulfillment_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_bounded_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 5), 10));
  v_lease_secs integer := GREATEST(30, LEAST(COALESCE(p_lease_seconds, 90), 300));
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT fj.id
    FROM public.fulfillment_jobs fj
    WHERE (
      (fj.status = 'pending' AND fj.next_retry_at <= pg_catalog.now())
      OR (fj.status = 'processing' AND fj.lease_expires_at IS NOT NULL AND fj.lease_expires_at <= pg_catalog.now())
    )
      AND fj.attempts < fj.max_attempts
    ORDER BY fj.next_retry_at ASC, fj.created_at ASC
    LIMIT v_bounded_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.fulfillment_jobs fj
  SET
    status = 'processing',
    attempts = fj.attempts + 1,
    lease_token = pg_catalog.gen_random_uuid(),
    locked_at = pg_catalog.now(),
    lease_expires_at = pg_catalog.now() + pg_catalog.make_interval(secs => v_lease_secs),
    locked_by = p_worker_id
  FROM candidates c
  WHERE fj.id = c.id
  RETURNING fj.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_fulfillment_jobs(integer, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_fulfillment_jobs(integer, text, integer) TO service_role;

-- Claim a single specific order's due/expired-lease job for fast-path HMAC trigger
CREATE OR REPLACE FUNCTION public.claim_single_fulfillment_job(
  p_order_id uuid,
  p_worker_id text DEFAULT 'hmac-fast-path',
  p_lease_seconds integer DEFAULT 90
)
RETURNS SETOF public.fulfillment_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lease_secs integer := GREATEST(30, LEAST(COALESCE(p_lease_seconds, 90), 300));
BEGIN
  RETURN QUERY
  WITH candidate AS (
    SELECT fj.id
    FROM public.fulfillment_jobs fj
    WHERE fj.order_id = p_order_id
      AND (
        fj.status = 'pending'
        OR (fj.status = 'processing' AND fj.lease_expires_at IS NOT NULL AND fj.lease_expires_at <= pg_catalog.now())
      )
      AND fj.attempts < fj.max_attempts
    ORDER BY fj.delivery_version DESC, fj.created_at DESC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.fulfillment_jobs fj
  SET
    status = 'processing',
    attempts = fj.attempts + 1,
    lease_token = pg_catalog.gen_random_uuid(),
    locked_at = pg_catalog.now(),
    lease_expires_at = pg_catalog.now() + pg_catalog.make_interval(secs => v_lease_secs),
    locked_by = p_worker_id
  FROM candidate c
  WHERE fj.id = c.id
  RETURNING fj.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_single_fulfillment_job(uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_single_fulfillment_job(uuid, text, integer) TO service_role;

-- Lease-verified idempotent finalization after deterministic Storage upload
CREATE OR REPLACE FUNCTION public.finalize_order_fulfillment(
  p_job_id uuid,
  p_lease_token uuid,
  p_storage_path text,
  p_file_name text,
  p_size_bytes bigint,
  p_sha256_checksum text,
  p_retention_days integer DEFAULT 30
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_job public.fulfillment_jobs%ROWTYPE;
  v_order public.orders%ROWTYPE;
BEGIN
  SELECT * INTO v_job
  FROM public.fulfillment_jobs fj
  WHERE fj.id = p_job_id
    AND fj.status = 'processing'
    AND fj.lease_token = p_lease_token
  FOR UPDATE;

  IF NOT FOUND THEN
    -- Lease was lost or expired and reclaimed by another worker; abort cleanly
    RETURN false;
  END IF;

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = v_job.order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_job.job_type IN ('initial_order', 'dispute_replacement') THEN
    -- Upsert deterministic delivery file metadata (idempotent on crash recovery)
    INSERT INTO public.private_delivery_files (
      order_id,
      buyer_user_id,
      delivery_version,
      storage_bucket,
      storage_path,
      file_name,
      size_bytes,
      sha256_checksum,
      expires_at
    )
    VALUES (
      v_order.id,
      v_order.user_id,
      v_job.delivery_version,
      'private-deliveries',
      p_storage_path,
      p_file_name,
      p_size_bytes,
      p_sha256_checksum,
      pg_catalog.now() + pg_catalog.make_interval(days => GREATEST(1, COALESCE(p_retention_days, 30)))
    )
    ON CONFLICT (order_id, delivery_version) DO UPDATE
    SET
      storage_path = EXCLUDED.storage_path,
      file_name = EXCLUDED.file_name,
      size_bytes = EXCLUDED.size_bytes,
      sha256_checksum = EXCLUDED.sha256_checksum,
      revoked_at = NULL,
      expires_at = EXCLUDED.expires_at;

    -- Transition allocated reserved vault items to delivered
    UPDATE public.vault_items vi
    SET status = 'delivered'
    WHERE vi.id IN (
      SELECT a.vault_item_id
      FROM public.order_item_allocations a
      WHERE a.order_id = v_order.id
    )
      AND vi.status = 'reserved';

    UPDATE public.orders
    SET fulfillment_status = CASE
      WHEN v_job.job_type = 'dispute_replacement' THEN 'replaced'::public.order_fulfillment_status
      ELSE 'delivered'::public.order_fulfillment_status
    END
    WHERE id = v_order.id;
  END IF;

  UPDATE public.fulfillment_jobs
  SET
    status = 'completed',
    storage_object_path = COALESCE(p_storage_path, storage_object_path),
    last_error = NULL,
    completed_at = pg_catalog.now(),
    lease_token = NULL,
    lease_expires_at = NULL
  WHERE id = v_job.id;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_order_fulfillment(uuid, uuid, text, text, bigint, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_order_fulfillment(uuid, uuid, text, text, bigint, text, integer) TO service_role;

-- Lease-verified exponential backoff failure recording
CREATE OR REPLACE FUNCTION public.fail_fulfillment_job(
  p_job_id uuid,
  p_lease_token uuid,
  p_error_message text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_job public.fulfillment_jobs%ROWTYPE;
  v_backoff_seconds integer;
BEGIN
  SELECT * INTO v_job
  FROM public.fulfillment_jobs fj
  WHERE fj.id = p_job_id
    AND fj.status = 'processing'
    AND fj.lease_token = p_lease_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- Exponential backoff capped at 3600s (1 hour)
  v_backoff_seconds := LEAST(3600, (30 * POWER(2, GREATEST(0, v_job.attempts - 1)))::integer);

  UPDATE public.fulfillment_jobs
  SET
    status = CASE WHEN v_job.attempts >= v_job.max_attempts THEN 'failed'::public.fulfillment_job_status ELSE 'pending'::public.fulfillment_job_status END,
    last_error = pg_catalog.left(COALESCE(p_error_message, 'Unknown fulfillment error'), 1000),
    next_retry_at = pg_catalog.now() + pg_catalog.make_interval(secs => v_backoff_seconds),
    lease_token = NULL,
    lease_expires_at = NULL
  WHERE id = v_job.id;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.fail_fulfillment_job(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_fulfillment_job(uuid, uuid, text) TO service_role;

-- 6. Owner Dashboard Aggregate Metrics RPC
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
    (
      SELECT pg_catalog.count(*)::integer
      FROM public.vault_items vi
      WHERE vi.status = 'available'
    ) AS available_vault_units_count,
    (
      (SELECT pg_catalog.count(*)::integer FROM public.disputes di WHERE di.status IN ('open', 'under_review'))
      + (SELECT pg_catalog.count(*)::integer FROM public.support_tickets st WHERE st.status IN ('open', 'awaiting_buyer'))
    ) AS open_disputes_and_tickets_count
  WHERE public.is_authorized_owner_caller();
$$;

REVOKE ALL ON FUNCTION public.get_owner_dashboard_metrics() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_owner_dashboard_metrics() TO service_role;
