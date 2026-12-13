-- ============================================================================
-- Migration 016: Fix ambiguous status reference in adjust_product_stock()
-- ============================================================================
-- The RETURNS TABLE output column named "status" shadowed the products.status
-- column inside the UPDATE ... CASE expression, which made the function fail at
-- runtime with SQLSTATE 42702 (ambiguous column reference). This replaces the
-- function with fully qualified column references. No table changes.
-- ============================================================================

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

  SELECT pr.* INTO v_product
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

  UPDATE public.products AS pr
  SET
    stock_quantity = v_after,
    status = CASE
      WHEN v_after = 0 AND pr.status = 'active' THEN 'out_of_stock'::public.product_status
      WHEN v_after > 0 AND pr.status = 'out_of_stock' THEN 'active'::public.product_status
      ELSE pr.status
    END
  WHERE pr.id = p_product_id
  RETURNING pr.* INTO v_product;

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
