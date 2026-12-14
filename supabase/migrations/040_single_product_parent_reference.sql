-- ============================================================================
-- Migration 040: Single-product checkouts use the platform reference publicly
-- ============================================================================
-- The parent row and UUID stay internal. For a checkout with ONE distinct
-- product/variant, the parent's public reference becomes the platform child
-- reference (FB-/IG-/TW-/GM-). Two or more distinct products keep SV-.
-- Quantity never affects the decision.
--
-- The sync runs as a DEFERRED constraint trigger at commit, after every order
-- item and child order exists, so a mixed checkout can never be renamed early.
-- Historical order references are NOT rewritten.
-- ============================================================================

-- Wallet descriptions AND their context reference use the same public ID.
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

    IF v_public_order_id IS NOT NULL THEN
      NEW.reference := v_public_order_id;
    END IF;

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

-- Deferred: all order items and child orders exist by the time this runs.
CREATE OR REPLACE FUNCTION public.sync_parent_public_reference()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_distinct_products integer;
  v_child_reference text;
  v_parent_reference text;
BEGIN
  SELECT pg_catalog.count(DISTINCT oi.product_id)::integer
    INTO v_distinct_products
  FROM public.order_items oi
  WHERE oi.order_id = NEW.parent_order_id;

  IF COALESCE(v_distinct_products, 0) > 1 THEN
    RETURN NEW; -- multi-product keeps the SV Parent reference
  END IF;

  SELECT pco.reference INTO v_child_reference
  FROM public.platform_child_orders pco
  WHERE pco.parent_order_id = NEW.parent_order_id
  ORDER BY pco.reference
  LIMIT 1;

  SELECT o.reference INTO v_parent_reference
  FROM public.orders o
  WHERE o.id = NEW.parent_order_id;

  IF v_child_reference IS NOT NULL
    AND v_parent_reference IS DISTINCT FROM v_child_reference
    AND v_parent_reference LIKE 'SV-%' THEN
    UPDATE public.orders
    SET reference = v_child_reference
    WHERE id = NEW.parent_order_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_parent_public_reference ON public.platform_child_orders;
CREATE CONSTRAINT TRIGGER trg_sync_parent_public_reference
  AFTER INSERT ON public.platform_child_orders
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_parent_public_reference();
