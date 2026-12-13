-- ============================================================================
-- Migration 028: Product automated-delivery configuration
-- ============================================================================
-- 025/026/027 remain untouched. This migration only adds the per-product
-- enable switch and human-readable tab titles used by the Admin UI.
--
--   * products.delivery_enabled    - Owner switch for automated delivery.
--                                    Default false: an unmapped product never
--                                    silently starts automated delivery.
--   * delivery_types.*_sheet_title - Display labels captured when the Owner
--                                    picks a tab. Routing still uses the gid.
--
-- Many products may reference one Delivery Type (no unique constraint on
-- products.delivery_type_id).
-- ============================================================================

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS delivery_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE public.delivery_types
  ADD COLUMN IF NOT EXISTS source_sheet_title text,
  ADD COLUMN IF NOT EXISTS template_sheet_title text;

CREATE INDEX IF NOT EXISTS idx_products_delivery_type_id
  ON public.products (delivery_type_id)
  WHERE delivery_type_id IS NOT NULL;

COMMENT ON COLUMN public.products.delivery_enabled IS
  'Owner switch for automated delivery. Requires an active Delivery Type when true.';
COMMENT ON COLUMN public.delivery_types.source_sheet_title IS
  'Inventory tab display label. Routing always uses source_sheet_gid.';
COMMENT ON COLUMN public.delivery_types.template_sheet_title IS
  'Buyer template tab display label. Routing always uses template_sheet_gid.';
