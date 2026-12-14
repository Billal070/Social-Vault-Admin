-- ============================================================================
-- Migration 039: Wallet purchase descriptions use the correct public Order ID
-- ============================================================================
-- Single distinct product  -> platform child reference (FB-/IG-/TW-/GM-)
-- Multiple distinct products -> SV Parent reference
-- Quantity never changes the decision. Append-only amounts are untouched.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_wallet_transaction_public_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_description text;
  v_order_reference text;
  v_public_order_id text;
  v_distinct_products integer;
  v_child_reference text;
BEGIN
  IF NEW.type = 'order_purchase' AND NEW.order_id IS NOT NULL THEN
    SELECT
      'Purchase: '
      || pg_catalog.string_agg(
           oi.product_title_snapshot || ' × ' || oi.quantity::text,
           ', ' ORDER BY oi.created_at
         )
      INTO v_description
    FROM public.order_items oi
    WHERE oi.order_id = NEW.order_id;

    SELECT o.reference INTO v_order_reference
    FROM public.orders o
    WHERE o.id = NEW.order_id;

    SELECT pg_catalog.count(DISTINCT oi.product_id)::integer
      INTO v_distinct_products
    FROM public.order_items oi
    WHERE oi.order_id = NEW.order_id;

    SELECT pco.reference INTO v_child_reference
    FROM public.platform_child_orders pco
    WHERE pco.parent_order_id = NEW.order_id
    ORDER BY pco.reference
    LIMIT 1;

    v_public_order_id := CASE
      WHEN COALESCE(v_distinct_products, 0) <= 1 AND v_child_reference IS NOT NULL
        THEN v_child_reference
      ELSE v_order_reference
    END;

    IF v_description IS NOT NULL THEN
      NEW.note := v_description
        || CASE WHEN v_public_order_id IS NOT NULL THEN ' | Order: ' || v_public_order_id ELSE '' END;
    END IF;
  ELSIF NEW.note IS NULL OR pg_catalog.btrim(NEW.note) = '' THEN
    NEW.note := CASE NEW.type
      WHEN 'crypto_deposit' THEN 'Wallet deposit'
      WHEN 'dispute_refund' THEN 'Dispute refund'
      WHEN 'owner_adjustment' THEN 'Owner wallet adjustment'
      ELSE 'Wallet transaction'
    END;
  END IF;

  RETURN NEW;
END;
$$;
