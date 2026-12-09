-- ============================================================================
-- Migration 003: Extensible Catalog, Google Sheets Sync Sources & Internal Configs
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  platform_name text NOT NULL DEFAULT 'Facebook',
  description text NOT NULL DEFAULT '',
  default_credential_template text NOT NULL DEFAULT 'fb-standard-4'
    CHECK (default_credential_template IN ('fb-standard-4', 'fb-2fa-5', 'fb-full-6')),
  sort_order integer NOT NULL DEFAULT 10 CHECK (sort_order >= 0 AND sort_order <= 999),
  is_visible boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_categories_platform_sort
  ON public.categories (platform_name, sort_order, name);

DROP TRIGGER IF EXISTS trg_categories_touch_updated_at ON public.categories;
CREATE TRIGGER trg_categories_touch_updated_at
  BEFORE UPDATE ON public.categories
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES public.categories (id) ON DELETE RESTRICT,
  title text NOT NULL,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  platform_name text NOT NULL DEFAULT 'Facebook',
  price_usd_cents integer NOT NULL CHECK (price_usd_cents > 0),
  fulfillment_mode public.fulfillment_asset_mode NOT NULL DEFAULT 'credential_vault',
  warranty_hours integer NOT NULL DEFAULT 24 CHECK (warranty_hours >= 0 AND warranty_hours <= 720),
  status public.product_status NOT NULL DEFAULT 'draft',
  buyer_summary text NOT NULL DEFAULT '',
  low_stock_threshold integer NOT NULL DEFAULT 10 CHECK (low_stock_threshold >= 0),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_products_category_status
  ON public.products (category_id, status);

DROP TRIGGER IF EXISTS trg_products_touch_updated_at ON public.products;
CREATE TRIGGER trg_products_touch_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- Owner-only Google Sheets two-way sync source configurations
CREATE TABLE IF NOT EXISTS public.inventory_sync_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL,
  spreadsheet_id text NOT NULL,
  sheet_tab_name text NOT NULL,
  target_product_id uuid NOT NULL REFERENCES public.products (id) ON DELETE RESTRICT,
  -- Expected keys:
  -- source_record_id_col, username_col, password_col, email_col, email_password_col,
  -- two_factor_secret_col, recovery_info_col, status_col, order_id_col, buyer_id_col
  column_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_enabled boolean NOT NULL DEFAULT true,
  status public.sync_source_status NOT NULL DEFAULT 'idle',
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT chk_sync_source_required_mapping CHECK (
    column_mapping ? 'source_record_id_col'
    AND column_mapping ? 'username_col'
    AND column_mapping ? 'password_col'
    AND column_mapping ? 'status_col'
    AND column_mapping ? 'order_id_col'
    AND column_mapping ? 'buyer_id_col'
  )
);

DROP TRIGGER IF EXISTS trg_inventory_sync_sources_touch_updated_at ON public.inventory_sync_sources;
CREATE TRIGGER trg_inventory_sync_sources_touch_updated_at
  BEFORE UPDATE ON public.inventory_sync_sources
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- Execution history for Google Sheets sync runs
CREATE TABLE IF NOT EXISTS public.inventory_sync_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sync_source_id uuid NOT NULL REFERENCES public.inventory_sync_sources (id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('import', 'writeback')),
  status text NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  rows_scanned integer NOT NULL DEFAULT 0 CHECK (rows_scanned >= 0),
  rows_imported integer NOT NULL DEFAULT 0 CHECK (rows_imported >= 0),
  rows_skipped integer NOT NULL DEFAULT 0 CHECK (rows_skipped >= 0),
  rows_failed integer NOT NULL DEFAULT 0 CHECK (rows_failed >= 0),
  error_summary text,
  triggered_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_inventory_sync_runs_source_started
  ON public.inventory_sync_runs (sync_source_id, started_at DESC);

-- Isolated Owner-only internal product fulfillment configuration (NEVER readable by buyers)
CREATE TABLE IF NOT EXISTS public.product_internal_configs (
  product_id uuid PRIMARY KEY REFERENCES public.products (id) ON DELETE CASCADE,
  internal_fulfillment_note text NOT NULL DEFAULT '',
  sync_source_id uuid REFERENCES public.inventory_sync_sources (id) ON DELETE SET NULL,
  private_file_prefix text NOT NULL DEFAULT 'social-vault-delivery',
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

DROP TRIGGER IF EXISTS trg_product_internal_configs_touch_updated_at ON public.product_internal_configs;
CREATE TRIGGER trg_product_internal_configs_touch_updated_at
  BEFORE UPDATE ON public.product_internal_configs
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();
