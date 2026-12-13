-- ============================================================================
-- Migration 026: Delivery Type entity + platform child orders
-- ============================================================================
-- Corrects the mapping uniqueness introduced in 025: a Delivery Type is now a
-- first-class record (one source tab + one template tab + platform + column
-- mapping) and MANY products may share it. 025's per-product unique indexes
-- are dropped; 025 itself is left untouched.
--
-- Also introduces platform child orders:
--   ONE CHECKOUT = ONE PARENT ORDER (public.orders)
--   each distinct platform in that checkout = one child order with its own
--   durable id, reference (FB-/IG-/TW-/GM- + 6 chars) and delivery status.
-- Wallet debit/checkout payment remains parent-level only.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.delivery_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL
    CHECK (platform IN ('facebook', 'instagram', 'twitter', 'gmail')),
  label text NOT NULL,
  source_spreadsheet_id text NOT NULL,
  source_sheet_gid bigint NOT NULL,
  template_spreadsheet_id text NOT NULL,
  template_sheet_gid bigint NOT NULL,
  column_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.delivery_types IS
  'Explicit product delivery mapping. gid identifies tabs; tab names are display labels only.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_types_source_gid
  ON public.delivery_types (source_spreadsheet_id, source_sheet_gid);

CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_types_template_gid
  ON public.delivery_types (template_spreadsheet_id, template_sheet_gid);

ALTER TABLE public.delivery_types ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS delivery_type_id uuid
    REFERENCES public.delivery_types(id) ON DELETE SET NULL;

-- Remove 025's per-product uniqueness (and its now-duplicated columns).
DROP INDEX IF EXISTS public.idx_products_delivery_source_gid;
DROP INDEX IF EXISTS public.idx_products_delivery_template_gid;

ALTER TABLE public.products
  DROP COLUMN IF EXISTS delivery_source_spreadsheet_id,
  DROP COLUMN IF EXISTS delivery_source_sheet_gid,
  DROP COLUMN IF EXISTS delivery_template_spreadsheet_id,
  DROP COLUMN IF EXISTS delivery_template_sheet_gid,
  DROP COLUMN IF EXISTS delivery_column_mapping;

-- ---------------------------------------------------------------------------
-- Platform child orders
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_child_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  platform text NOT NULL
    CHECK (platform IN ('facebook', 'instagram', 'twitter', 'gmail')),
  reference text NOT NULL,
  delivery_status public.order_fulfillment_status NOT NULL DEFAULT 'pending_delivery',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_child_orders_reference_key UNIQUE (reference),
  CONSTRAINT platform_child_orders_parent_platform_key UNIQUE (parent_order_id, platform)
);

CREATE INDEX IF NOT EXISTS idx_platform_child_orders_parent
  ON public.platform_child_orders (parent_order_id);

ALTER TABLE public.platform_child_orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY platform_child_orders_select_own_or_owner
ON public.platform_child_orders
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = platform_child_orders.parent_order_id
      AND (o.user_id = (SELECT auth.uid()) OR public.is_owner())
  )
);

GRANT SELECT ON public.platform_child_orders TO authenticated;

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS child_order_id uuid
    REFERENCES public.platform_child_orders(id) ON DELETE SET NULL;

ALTER TABLE public.private_delivery_files
  ADD COLUMN IF NOT EXISTS child_order_id uuid
    REFERENCES public.platform_child_orders(id) ON DELETE SET NULL;
