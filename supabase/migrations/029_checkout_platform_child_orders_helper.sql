-- ============================================================================
-- Migration 029: Platform child orders at checkout
-- ============================================================================
-- ONE CHECKOUT = ONE PARENT ORDER (public.orders).
-- Every distinct delivery platform in that checkout gets ONE child order.
--
-- Wallet debit and product stock deduction remain parent-level and happen
-- exactly once, exactly as in Migration 015. This migration ONLY:
--   * adds an idempotent, collision-safe reference allocator,
--   * creates/locates the platform child order,
--   * links the corresponding order_items.child_order_id.
--
-- Platform comes strictly from delivery_types.platform. It is never inferred
-- from a product name, category or slug. WhatsApp Page BM is seeded as
-- Facebook, so it receives an FB- reference.
--
-- Non-delivery products (no Delivery Type, or automated delivery disabled)
-- create no child order and keep their existing behavior.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Idempotent + concurrency-safe child order creation
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_platform_child_order(
  p_parent_order_id uuid,
  p_platform text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_child_id uuid;
  v_reference text;
  v_prefix text;
  v_alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  v_attempt integer := 0;
  v_char integer;
BEGIN
  IF p_parent_order_id IS NULL THEN
    RAISE EXCEPTION 'Parent order is required.' USING ERRCODE = '22023';
  END IF;

  v_prefix := CASE p_platform
    WHEN 'facebook' THEN 'FB'
    WHEN 'instagram' THEN 'IG'
    WHEN 'twitter' THEN 'TW'
    WHEN 'gmail' THEN 'GM'
    ELSE NULL
  END;

  IF v_prefix IS NULL THEN
    RAISE EXCEPTION 'Unsupported delivery platform: %', p_platform USING ERRCODE = '22023';
  END IF;

  LOOP
    -- Re-read first: an earlier call or a concurrent checkout may already
    -- have created the single child order for this parent + platform.
    SELECT pco.id
      INTO v_child_id
    FROM public.platform_child_orders pco
    WHERE pco.parent_order_id = p_parent_order_id
      AND pco.platform = p_platform;

    IF FOUND THEN
      RETURN v_child_id;
    END IF;

    v_reference := v_prefix || '-';
    FOR i IN 1..6 LOOP
      v_char := 1 + pg_catalog.floor(pg_catalog.random() * 36)::integer;
      v_reference := v_reference || pg_catalog.substr(v_alphabet, v_char, 1);
    END LOOP;

    BEGIN
      INSERT INTO public.platform_child_orders (parent_order_id, platform, reference)
      VALUES (p_parent_order_id, p_platform, v_reference)
      ON CONFLICT (parent_order_id, platform) DO NOTHING
      RETURNING id INTO v_child_id;

      IF v_child_id IS NOT NULL THEN
        RETURN v_child_id;
      END IF;
    EXCEPTION WHEN unique_violation THEN
      -- Reference collision only: retry with a fresh reference.
      NULL;
    END;

    v_attempt := v_attempt + 1;
    IF v_attempt >= 20 THEN
      RAISE EXCEPTION 'Unable to allocate a unique platform reference.'
        USING ERRCODE = 'P0001';
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_platform_child_order(uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_platform_child_order(uuid, text)
  TO service_role;
