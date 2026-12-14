-- ============================================================================
-- Migration 043: Owner refund RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.owner_refund_order_item(
  p_order_item_id uuid,
  p_reason text,
  p_actor_user_id uuid,
  p_idempotency_key text DEFAULT NULL
)
RETURNS TABLE (
  refund_id uuid,
  amount_usd_cents bigint,
  wallet_transaction_id uuid,
  already_refunded boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_item public.order_items%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_child public.platform_child_orders%ROWTYPE;
  v_wallet public.wallets%ROWTYPE;
  v_existing public.order_refunds%ROWTYPE;
  v_amount bigint;
  v_item_subtotal bigint;
  v_prorated_discount bigint;
  v_item_paid bigint;
  v_already_refunded bigint;
  v_remaining_order bigint;
  v_public_order_id text;
  v_child_reference text;
  v_distinct_products integer;
  v_note text;
  v_wallet_tx_id uuid;
  v_refund_id uuid;
  v_stock_before integer;
  v_stock_after integer;
  v_stock_adjustment_id uuid;
  v_other_unrefunded integer;
BEGIN
  IF p_actor_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = p_actor_user_id AND p.role = 'owner' AND p.standing = 'active'
  ) THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  IF p_reason IS NULL OR pg_catalog.length(pg_catalog.btrim(p_reason)) < 8 THEN
    RAISE EXCEPTION 'A refund reason of at least 8 characters is required.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_item
  FROM public.order_items oi
  WHERE oi.id = p_order_item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order item not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = v_item.order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Parent order not found.' USING ERRCODE = 'P0002';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.order_refunds r WHERE r.idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN QUERY SELECT v_existing.id, v_existing.amount_usd_cents, v_existing.wallet_transaction_id, true;
      RETURN;
    END IF;
  END IF;

  IF v_item.refunded_quantity >= v_item.quantity THEN
    SELECT * INTO v_existing FROM public.order_refunds r WHERE r.order_item_id = v_item.id;
    IF FOUND THEN
      RETURN QUERY SELECT v_existing.id, v_existing.amount_usd_cents, v_existing.wallet_transaction_id, true;
      RETURN;
    END IF;
    RAISE EXCEPTION 'This order item is already fully refunded.' USING ERRCODE = '22023';
  END IF;

  IF v_item.child_order_id IS NOT NULL THEN
    SELECT * INTO v_child
    FROM public.platform_child_orders pco
    WHERE pco.id = v_item.child_order_id
    FOR UPDATE;

    IF FOUND AND v_child.delivery_status IN ('delivered', 'replaced') THEN
      RAISE EXCEPTION 'Delivered inventory cannot be refunded through cancellation.'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.private_delivery_files f
    WHERE f.order_id = v_order.id
      AND f.revoked_at IS NULL
      AND (
        (v_item.delivery_type_id IS NOT NULL AND f.delivery_type_id = v_item.delivery_type_id)
        OR (v_item.delivery_type_id IS NULL AND f.child_order_id = v_item.child_order_id)
      )
  ) THEN
    RAISE EXCEPTION 'A delivery file already exists for this item; it cannot be refunded as undelivered.'
      USING ERRCODE = '22023';
  END IF;

  IF v_item.delivery_type_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.delivery_row_reservations r
    WHERE r.order_id = v_order.id
      AND r.delivery_type_id = v_item.delivery_type_id
      AND r.status = 'reserved'
  ) THEN
    RAISE EXCEPTION 'Delivery is in progress for this item. Retry the refund after it finishes or fails.'
      USING ERRCODE = '22023';
  END IF;

  v_item_subtotal := v_item.unit_price_usd_cents::bigint * v_item.quantity::bigint;
  v_prorated_discount := CASE
    WHEN v_order.subtotal_usd_cents > 0
      THEN (v_order.discount_usd_cents::bigint * v_item_subtotal) / v_order.subtotal_usd_cents
    ELSE 0
  END;
  v_item_paid := v_item_subtotal - v_prorated_discount;

  SELECT COALESCE(SUM(r.amount_usd_cents), 0)::bigint
    INTO v_already_refunded
  FROM public.order_refunds r
  WHERE r.order_id = v_order.id AND r.status = 'completed';

  v_remaining_order := v_order.total_usd_cents - v_already_refunded;
  IF v_remaining_order <= 0 THEN
    RAISE EXCEPTION 'The order has no refundable amount remaining.' USING ERRCODE = '22023';
  END IF;

  SELECT pg_catalog.count(*)::integer
    INTO v_other_unrefunded
  FROM public.order_items oi
  WHERE oi.order_id = v_order.id
    AND oi.refunded_quantity < oi.quantity
    AND oi.id <> v_item.id;

  IF v_other_unrefunded = 0 THEN
    -- Last refundable item reconciles the exact remaining paid amount.
    v_amount := v_remaining_order;
  ELSE
    v_amount := LEAST(v_remaining_order, v_item_paid - v_item.refunded_usd_cents);
  END IF;

  IF v_amount IS NULL OR v_amount <= 0 THEN
    RAISE EXCEPTION 'No refundable amount remains for this item.' USING ERRCODE = '22023';
  END IF;

  SELECT pg_catalog.count(DISTINCT oi.product_id)::integer
    INTO v_distinct_products
  FROM public.order_items oi
  WHERE oi.order_id = v_order.id;

  SELECT pco.reference INTO v_child_reference
  FROM public.platform_child_orders pco
  WHERE pco.parent_order_id = v_order.id
  ORDER BY pco.reference
  LIMIT 1;

  v_public_order_id := CASE
    WHEN COALESCE(v_distinct_products, 0) <= 1 AND v_child_reference IS NOT NULL
      THEN v_child_reference
    ELSE v_order.reference
  END;

  UPDATE public.order_items
  SET
    refunded_quantity = quantity,
    refunded_usd_cents = refunded_usd_cents + v_amount
  WHERE id = v_item.id;

  SELECT * INTO v_wallet
  FROM public.wallets w
  WHERE w.user_id = v_order.user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Buyer wallet not found.' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.wallets
  SET balance_usd_cents = balance_usd_cents + v_amount
  WHERE user_id = v_order.user_id;

  v_note := 'Cancelled & Refunded: ' || v_item.product_title_snapshot
    || ' × ' || v_item.quantity::text || ' | Order: ' || v_public_order_id;

  INSERT INTO public.wallet_transactions (
    user_id, type, amount_usd_cents, balance_after_usd_cents, reference,
    order_id, note, created_by
  )
  VALUES (
    v_order.user_id, 'order_refund', v_amount, v_wallet.balance_usd_cents + v_amount,
    v_public_order_id, v_order.id, v_note, p_actor_user_id
  )
  RETURNING id INTO v_wallet_tx_id;

  IF v_item.stock_restored_quantity = 0 AND v_item.product_id IS NOT NULL THEN
    SELECT pr.stock_quantity INTO v_stock_before
    FROM public.products pr
    WHERE pr.id = v_item.product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product not found; stock restoration cannot be established safely.'
        USING ERRCODE = 'P0002';
    END IF;

    v_stock_after := v_stock_before + v_item.quantity;

    UPDATE public.products
    SET
      stock_quantity = v_stock_after,
      status = CASE
        WHEN status = 'out_of_stock' AND v_stock_after > 0 THEN 'active'::public.product_status
        ELSE status
      END
    WHERE id = v_item.product_id;

    INSERT INTO public.product_stock_adjustments (
      product_id, delta, quantity_before, quantity_after, reason, source,
      order_id, actor_user_id
    )
    VALUES (
      v_item.product_id, v_item.quantity, v_stock_before, v_stock_after,
      'Refund ' || v_public_order_id, 'refund', v_order.id, p_actor_user_id
    )
    RETURNING id INTO v_stock_adjustment_id;

    UPDATE public.order_items
    SET stock_restored_quantity = quantity
    WHERE id = v_item.id;
  END IF;

  INSERT INTO public.order_refunds (
    order_id, order_item_id, child_order_id, delivery_type_id, buyer_user_id,
    quantity, amount_usd_cents, reason, status, wallet_transaction_id,
    stock_adjustment_id, idempotency_key, actor_user_id
  )
  VALUES (
    v_order.id, v_item.id, v_item.child_order_id, v_item.delivery_type_id,
    v_order.user_id, v_item.quantity, v_amount, pg_catalog.btrim(p_reason),
    'completed', v_wallet_tx_id, v_stock_adjustment_id, p_idempotency_key,
    p_actor_user_id
  )
  RETURNING id INTO v_refund_id;

  IF v_item.child_order_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.order_items oi
    WHERE oi.child_order_id = v_item.child_order_id
      AND oi.refunded_quantity < oi.quantity
  ) THEN
    UPDATE public.platform_child_orders
    SET delivery_status = 'refunded', last_error = 'Cancelled & refunded by Owner'
    WHERE id = v_item.child_order_id;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.order_items oi
    WHERE oi.order_id = v_order.id AND oi.refunded_quantity < oi.quantity
  ) AND NOT EXISTS (
    SELECT 1 FROM public.private_delivery_files f
    WHERE f.order_id = v_order.id AND f.revoked_at IS NULL
  ) THEN
    UPDATE public.orders
    SET fulfillment_status = 'refunded'
    WHERE id = v_order.id;

    UPDATE public.fulfillment_jobs
    SET status = 'failed', last_error = 'Cancelled & refunded by Owner'
    WHERE order_id = v_order.id AND status IN ('pending', 'processing');
  END IF;

  RETURN QUERY SELECT v_refund_id, v_amount, v_wallet_tx_id, false;
END;
$$;

REVOKE ALL ON FUNCTION public.owner_refund_order_item(uuid, text, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_refund_order_item(uuid, text, uuid, text)
  TO service_role;
