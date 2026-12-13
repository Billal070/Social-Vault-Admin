-- ============================================================================
-- Migration 036: Direct Google Sheets FIFO reservations
-- ============================================================================
-- Account rows stay in Google Sheets. Supabase stores only reservation
-- metadata and row fingerprints - never account values or credentials.
--
-- The unique active reservation index is the concurrency arbiter: two
-- fulfillment workers cannot reserve the same source row.
-- ============================================================================

-- Buyer Template is no longer required for delivery. Historical values are
-- preserved for existing rows; new Account Types may omit them.
ALTER TABLE public.delivery_types
  ALTER COLUMN template_spreadsheet_id DROP NOT NULL;
ALTER TABLE public.delivery_types
  ALTER COLUMN template_sheet_gid DROP NOT NULL;

-- Snapshot the chosen Account Type on the order item at checkout so later
-- product edits cannot change what was purchased.
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS delivery_type_id uuid
    REFERENCES public.delivery_types (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_order_items_delivery_type
  ON public.order_items (delivery_type_id)
  WHERE delivery_type_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.delivery_row_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_type_id uuid NOT NULL REFERENCES public.delivery_types (id) ON DELETE RESTRICT,
  order_id uuid NOT NULL REFERENCES public.orders (id) ON DELETE RESTRICT,
  order_item_id uuid REFERENCES public.order_items (id) ON DELETE SET NULL,
  child_order_id uuid REFERENCES public.platform_child_orders (id) ON DELETE SET NULL,
  buyer_user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  source_spreadsheet_id text NOT NULL,
  source_sheet_gid bigint NOT NULL,
  row_fingerprint text NOT NULL,
  status text NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'delivered', 'released')),
  tracking_status text NOT NULL DEFAULT 'pending'
    CHECK (tracking_status IN ('pending', 'synced', 'failed')),
  tracking_error text,
  storage_path text,
  reserved_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  delivered_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

-- One active reservation per source row. Released rows become available again.
CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_row_reservation_active
  ON public.delivery_row_reservations (delivery_type_id, row_fingerprint)
  WHERE status <> 'released';

CREATE INDEX IF NOT EXISTS idx_delivery_row_reservations_order
  ON public.delivery_row_reservations (order_id, delivery_type_id, status);

CREATE INDEX IF NOT EXISTS idx_delivery_row_reservations_type_delivered
  ON public.delivery_row_reservations (delivery_type_id, delivered_at DESC)
  WHERE status = 'delivered';

CREATE INDEX IF NOT EXISTS idx_delivery_row_reservations_tracking
  ON public.delivery_row_reservations (tracking_status)
  WHERE tracking_status <> 'synced';

DROP TRIGGER IF EXISTS trg_delivery_row_reservations_touch_updated_at
  ON public.delivery_row_reservations;
CREATE TRIGGER trg_delivery_row_reservations_touch_updated_at
  BEFORE UPDATE ON public.delivery_row_reservations
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.delivery_row_reservations ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.delivery_row_reservations IS
  'Reservation metadata and source-row fingerprints only. No account values or credentials.';
