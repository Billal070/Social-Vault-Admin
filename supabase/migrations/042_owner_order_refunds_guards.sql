-- ============================================================================
-- Migration 042: Owner-only manual order refunds
-- ============================================================================
-- Refunds are manual, Owner-authorized and atomic:
--   * amount computed server-side from immutable order-item snapshots
--   * wallet credit + refund record in one transaction
--   * one refund per order item (idempotent)
--   * stock restored exactly once with an auditable adjustment
--   * delivery/file guards make refund and delivery mutually exclusive
-- ============================================================================

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS refunded_quantity integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS refunded_usd_cents bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stock_restored_quantity integer NOT NULL DEFAULT 0;

ALTER TABLE public.order_items
  DROP CONSTRAINT IF EXISTS chk_order_items_refunded_quantity;
ALTER TABLE public.order_items
  ADD CONSTRAINT chk_order_items_refunded_quantity CHECK (
    refunded_quantity >= 0 AND refunded_quantity <= quantity
  );

ALTER TABLE public.order_items
  DROP CONSTRAINT IF EXISTS chk_order_items_stock_restored_quantity;
ALTER TABLE public.order_items
  ADD CONSTRAINT chk_order_items_stock_restored_quantity CHECK (
    stock_restored_quantity >= 0 AND stock_restored_quantity <= quantity
  );

CREATE TABLE IF NOT EXISTS public.order_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders (id) ON DELETE RESTRICT,
  order_item_id uuid NOT NULL REFERENCES public.order_items (id) ON DELETE RESTRICT,
  child_order_id uuid REFERENCES public.platform_child_orders (id) ON DELETE SET NULL,
  delivery_type_id uuid REFERENCES public.delivery_types (id) ON DELETE SET NULL,
  buyer_user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  quantity integer NOT NULL CHECK (quantity > 0),
  amount_usd_cents bigint NOT NULL CHECK (amount_usd_cents > 0),
  reason text NOT NULL CHECK (pg_catalog.length(pg_catalog.btrim(reason)) >= 8),
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'released')),
  wallet_transaction_id uuid REFERENCES public.wallet_transactions (id) ON DELETE RESTRICT,
  stock_adjustment_id uuid REFERENCES public.product_stock_adjustments (id) ON DELETE SET NULL,
  idempotency_key text UNIQUE,
  actor_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_order_refunds_order_item UNIQUE (order_item_id)
);

CREATE INDEX IF NOT EXISTS idx_order_refunds_order
  ON public.order_refunds (order_id, created_at DESC);

ALTER TABLE public.order_refunds ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.order_refunds FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.order_refunds TO service_role;

-- ---------------------------------------------------------------------------
-- Delivery/file guards (the losing side of a refund/delivery race fails)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_refunded_delivery_file()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.order_items oi
    WHERE oi.order_id = NEW.order_id
      AND oi.delivery_type_id IS NOT NULL
      AND oi.delivery_type_id = NEW.delivery_type_id
      AND oi.refunded_quantity >= oi.quantity
  ) THEN
    RAISE EXCEPTION 'Cannot store a delivery file for a refunded order item.'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.child_order_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.platform_child_orders pco
    WHERE pco.id = NEW.child_order_id AND pco.delivery_status = 'refunded'
  ) THEN
    RAISE EXCEPTION 'Cannot store a delivery file for a refunded platform child order.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_refunded_delivery_file ON public.private_delivery_files;
CREATE TRIGGER trg_guard_refunded_delivery_file
  BEFORE INSERT OR UPDATE ON public.private_delivery_files
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_refunded_delivery_file();

CREATE OR REPLACE FUNCTION public.guard_child_delivery_after_refund()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.delivery_status = 'delivered' AND OLD.delivery_status IS DISTINCT FROM 'delivered' THEN
    IF EXISTS (
      SELECT 1 FROM public.order_items oi
      WHERE oi.child_order_id = NEW.id AND oi.refunded_quantity > 0
    ) THEN
      RAISE EXCEPTION 'Cannot mark a platform child order delivered after a refund.'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_child_delivery_after_refund ON public.platform_child_orders;
CREATE TRIGGER trg_guard_child_delivery_after_refund
  BEFORE UPDATE OF delivery_status ON public.platform_child_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_child_delivery_after_refund();

-- ---------------------------------------------------------------------------
-- Owner refund RPC
-- ---------------------------------------------------------------------------
