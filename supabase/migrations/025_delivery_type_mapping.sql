-- ============================================================================
-- Migration 025: Explicit delivery-type mapping on products
-- ============================================================================
-- Each product type is mapped explicitly (never inferred from name/slug) to:
--   * the Inventory spreadsheet tab, identified by numeric sheetId (gid)
--   * the Buyer XLSX template tab, identified by numeric sheetId (gid)
--   * a per-column mapping used when filling the template
--
-- gid is the stable identifier: renaming a tab does not break routing.
-- A deleted/recreated tab gets a new gid and therefore requires remapping.
--
-- Google Sheets never controls product stock; these columns are delivery-only.
-- ============================================================================

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS delivery_source_spreadsheet_id text,
  ADD COLUMN IF NOT EXISTS delivery_source_sheet_gid bigint,
  ADD COLUMN IF NOT EXISTS delivery_template_spreadsheet_id text,
  ADD COLUMN IF NOT EXISTS delivery_template_sheet_gid bigint,
  ADD COLUMN IF NOT EXISTS delivery_column_mapping jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.products.delivery_source_sheet_gid IS
  'Numeric Google Sheets sheetId (gid) of the Inventory tab. Stable across tab renames.';
COMMENT ON COLUMN public.products.delivery_template_sheet_gid IS
  'Numeric Google Sheets sheetId (gid) of the Buyer XLSX template tab.';

-- One product type per source tab, and one source tab per product type.
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_delivery_source_gid
  ON public.products (delivery_source_spreadsheet_id, delivery_source_sheet_gid)
  WHERE delivery_source_spreadsheet_id IS NOT NULL
    AND delivery_source_sheet_gid IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_delivery_template_gid
  ON public.products (delivery_template_spreadsheet_id, delivery_template_sheet_gid)
  WHERE delivery_template_spreadsheet_id IS NOT NULL
    AND delivery_template_sheet_gid IS NOT NULL;
