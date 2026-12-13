-- ============================================================================
-- Migration 034: Delivery Type inventory ingestion
-- ============================================================================
-- Connects Delivery Types to the EXISTING inventory synchronization pipeline.
-- No second inventory or stock system is introduced.
--
--   * inventory_sync_sources may target a Delivery Type instead of a product.
--   * vault_items may be scoped to a Delivery Type (shared by many products).
--   * one source record can exist only once per Delivery Type.
--   * allocation integrity accepts a Delivery Type match, never a mismatch.
--
-- Admin-managed product stock, wallet debits and checkout totals are untouched.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Sync source can target a Delivery Type
-- ---------------------------------------------------------------------------
ALTER TABLE public.inventory_sync_sources
  ADD COLUMN IF NOT EXISTS delivery_type_id uuid
    REFERENCES public.delivery_types (id) ON DELETE CASCADE;

ALTER TABLE public.inventory_sync_sources
  ALTER COLUMN target_product_id DROP NOT NULL;

ALTER TABLE public.inventory_sync_sources
  DROP CONSTRAINT IF EXISTS chk_sync_source_single_target;
ALTER TABLE public.inventory_sync_sources
  ADD CONSTRAINT chk_sync_source_single_target CHECK (
    (target_product_id IS NOT NULL)::integer
    + (delivery_type_id IS NOT NULL)::integer = 1
  );

-- One ingestion configuration per Delivery Type.
CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_sync_sources_delivery_type
  ON public.inventory_sync_sources (delivery_type_id)
  WHERE delivery_type_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Vault items can be Delivery-Type scoped
-- ---------------------------------------------------------------------------
ALTER TABLE public.vault_items
  ADD COLUMN IF NOT EXISTS delivery_type_id uuid
    REFERENCES public.delivery_types (id) ON DELETE RESTRICT;

ALTER TABLE public.vault_items
  ALTER COLUMN product_id DROP NOT NULL;

ALTER TABLE public.vault_items
  DROP CONSTRAINT IF EXISTS chk_vault_item_single_scope;
ALTER TABLE public.vault_items
  ADD CONSTRAINT chk_vault_item_single_scope CHECK (
    (product_id IS NOT NULL)::integer + (delivery_type_id IS NOT NULL)::integer = 1
  );

-- The same source record is imported at most once per Delivery Type, even when
-- many products share it. (The sync_source + record unique index still holds.)
CREATE UNIQUE INDEX IF NOT EXISTS idx_vault_items_delivery_type_record_unique
  ON public.vault_items (delivery_type_id, source_record_id)
  WHERE delivery_type_id IS NOT NULL AND source_record_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_vault_items_fifo_available_delivery_type
  ON public.vault_items (delivery_type_id, status, created_at ASC, fifo_sequence ASC)
  WHERE delivery_type_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Allocation integrity: product match for legacy, Delivery Type match for
-- shared inventory. A Delivery Type row can never satisfy a different type.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_allocation_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_item_product_id uuid;
  v_item_delivery_type_id uuid;
  v_item_quantity integer;
  v_vault_product_id uuid;
  v_vault_delivery_type_id uuid;
  v_existing_initial_count integer;
  v_dispute_order_id uuid;
  v_dispute_status public.dispute_status;
BEGIN
  -- Serialize concurrent allocations against the parent order_items row
  SELECT oi.product_id, oi.quantity, pr.delivery_type_id
    INTO v_item_product_id, v_item_quantity, v_item_delivery_type_id
  FROM public.order_items oi
  JOIN public.products pr ON pr.id = oi.product_id
  WHERE oi.id = NEW.order_item_id
    AND oi.order_id = NEW.order_id
  FOR UPDATE OF oi;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order item % does not belong to order %.', NEW.order_item_id, NEW.order_id
      USING ERRCODE = '23503';
  END IF;

  SELECT vi.product_id, vi.delivery_type_id
    INTO v_vault_product_id, v_vault_delivery_type_id
  FROM public.vault_items vi
  WHERE vi.id = NEW.vault_item_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vault item % does not exist.', NEW.vault_item_id
      USING ERRCODE = '23503';
  END IF;

  IF v_vault_delivery_type_id IS NOT NULL THEN
    IF v_item_delivery_type_id IS NULL
      OR v_item_delivery_type_id <> v_vault_delivery_type_id THEN
      RAISE EXCEPTION 'Delivery Type inventory % does not match order item Delivery Type %.',
        v_vault_delivery_type_id, v_item_delivery_type_id
        USING ERRCODE = '23514';
    END IF;
  ELSIF v_vault_product_id IS DISTINCT FROM v_item_product_id THEN
    RAISE EXCEPTION 'Vault item % does not match order item product %.', NEW.vault_item_id, v_item_product_id
      USING ERRCODE = '23514';
  END IF;

  IF NEW.allocation_kind = 'initial' THEN
    SELECT pg_catalog.count(*)::integer
      INTO v_existing_initial_count
    FROM public.order_item_allocations a
    WHERE a.order_item_id = NEW.order_item_id
      AND a.allocation_kind = 'initial';

    IF v_existing_initial_count >= v_item_quantity THEN
      RAISE EXCEPTION 'Initial allocation count (%) cannot exceed order item quantity (%).',
        v_existing_initial_count + 1, v_item_quantity
        USING ERRCODE = '23514';
    END IF;
  ELSE
    -- Replacement allocations must reference an approved/active dispute on the exact same order
    SELECT d.order_id, d.status
      INTO v_dispute_order_id, v_dispute_status
    FROM public.disputes d
    WHERE d.id = NEW.dispute_id
    FOR UPDATE;

    IF NOT FOUND OR v_dispute_order_id <> NEW.order_id THEN
      RAISE EXCEPTION 'Replacement allocation dispute % does not match order %.', NEW.dispute_id, NEW.order_id
        USING ERRCODE = '23514';
    END IF;

    IF v_dispute_status NOT IN ('open', 'under_review', 'resolved_replaced') THEN
      RAISE EXCEPTION 'Dispute % with status % is not eligible for replacement allocation.',
        NEW.dispute_id, v_dispute_status
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
