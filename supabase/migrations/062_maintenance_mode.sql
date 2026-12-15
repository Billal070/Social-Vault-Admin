-- ============================================================================
-- Migration 062: Website Maintenance Mode
-- ============================================================================
-- Stored on the Owner-only platform_settings row. Buyers only ever see the
-- four public notice fields through get_public_maintenance_config().
-- ============================================================================

ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS maintenance_mode boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS maintenance_heading text NOT NULL DEFAULT 'Website Under Maintenance',
  ADD COLUMN IF NOT EXISTS maintenance_message text NOT NULL DEFAULT 'We are currently performing scheduled maintenance to improve your experience. We apologize for the inconvenience. Please check back soon.',
  ADD COLUMN IF NOT EXISTS maintenance_reopens_at timestamptz;

COMMENT ON COLUMN public.platform_settings.maintenance_mode IS
  'When true every Buyer-facing page shows the standalone maintenance notice and Buyer commerce writes are blocked.';

CREATE OR REPLACE FUNCTION public.get_public_maintenance_config()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT pg_catalog.jsonb_build_object(
    'enabled', COALESCE(ps.maintenance_mode, false),
    'heading', COALESCE(NULLIF(pg_catalog.btrim(ps.maintenance_heading), ''), 'Website Under Maintenance'),
    'message', COALESCE(
      NULLIF(pg_catalog.btrim(ps.maintenance_message), ''),
      'We are currently performing scheduled maintenance to improve your experience. We apologize for the inconvenience. Please check back soon.'
    ),
    'reopensAt', ps.maintenance_reopens_at
  )
  FROM public.platform_settings ps
  WHERE ps.id = 1;
$function$;

REVOKE ALL ON FUNCTION public.get_public_maintenance_config() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_maintenance_config() TO anon, authenticated, service_role;

-- Buyer-initiated commerce writes are blocked while maintenance is ON.
-- Admin/Owner actions and internal service-role jobs (no JWT) stay unaffected.
CREATE OR REPLACE FUNCTION public.block_buyer_commerce_during_maintenance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_maintenance boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF public.is_owner() THEN
    RETURN NEW;
  END IF;

  SELECT maintenance_mode INTO v_maintenance FROM public.platform_settings WHERE id = 1;
  IF COALESCE(v_maintenance, false) THEN
    RAISE EXCEPTION 'The Social Vault storefront is under maintenance. Please try again later.'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.block_buyer_commerce_during_maintenance() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_block_buyer_commerce_orders ON public.orders;
CREATE TRIGGER trg_block_buyer_commerce_orders
  BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.block_buyer_commerce_during_maintenance();

DROP TRIGGER IF EXISTS trg_block_buyer_commerce_quotes ON public.deposit_quotes;
CREATE TRIGGER trg_block_buyer_commerce_quotes
  BEFORE INSERT ON public.deposit_quotes
  FOR EACH ROW EXECUTE FUNCTION public.block_buyer_commerce_during_maintenance();

DROP TRIGGER IF EXISTS trg_block_buyer_commerce_deposits ON public.crypto_deposit_requests;
CREATE TRIGGER trg_block_buyer_commerce_deposits
  BEFORE INSERT ON public.crypto_deposit_requests
  FOR EACH ROW EXECUTE FUNCTION public.block_buyer_commerce_during_maintenance();

-- Realtime delivery of new notifications (RLS still applies per subscriber).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END;
$$;
