-- ============================================================================
-- Migration 009: Owner-controlled USDT/USD market rate & deposit rate snapshots
-- Social Vault — Admin + Buyer shared Supabase schema
-- ============================================================================
-- Notes:
--   * Additive only. Does not modify existing tables' columns or constraints
--     beyond adding new nullable snapshot columns to crypto_deposit_requests.
--   * No policy for anon/authenticated on market_rates. Admin server access uses
--     service_role; buyers read the effective rate through the safe RPC below.
--   * Never seeds a fallback rate. Owner must configure it explicitly.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.market_rates (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  pair text NOT NULL DEFAULT 'USDTUSD' CHECK (pair = 'USDTUSD'),
  mode text NOT NULL DEFAULT 'live' CHECK (mode IN ('live', 'manual')),
  manual_usdt_usd numeric(20, 8)
    CHECK (manual_usdt_usd IS NULL OR manual_usdt_usd > 0),
  fallback_usdt_usd numeric(20, 8)
    CHECK (fallback_usdt_usd IS NULL OR fallback_usdt_usd > 0),
  live_usdt_usd numeric(20, 8)
    CHECK (live_usdt_usd IS NULL OR live_usdt_usd > 0),
  live_fetched_at timestamptz,
  live_source text NOT NULL DEFAULT 'binance' CHECK (live_source = 'binance'),
  max_staleness_minutes integer NOT NULL DEFAULT 15
    CHECK (max_staleness_minutes BETWEEN 1 AND 60),
  updated_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

INSERT INTO public.market_rates (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS trg_market_rates_touch_updated_at ON public.market_rates;
CREATE TRIGGER trg_market_rates_touch_updated_at
  BEFORE UPDATE ON public.market_rates
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.market_rates ENABLE ROW LEVEL SECURITY;

-- Deliberately no RLS policy for anon/authenticated.
-- Admin server routes use service_role; buyers use get_effective_usdt_usd_rate().
REVOKE ALL ON TABLE public.market_rates FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.market_rates TO service_role;

-- ----------------------------------------------------------------------------
-- Safe effective-rate reader (no configuration details exposed)
-- Resolution: manual -> fresh live -> explicit fallback -> NULL
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_effective_usdt_usd_rate()
RETURNS TABLE (
  effective_rate numeric,
  rate_source text,
  as_of timestamptz,
  is_stale boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    CASE
      WHEN mr.mode = 'manual' THEN mr.manual_usdt_usd
      WHEN mr.mode = 'live'
        AND mr.live_fetched_at IS NOT NULL
        AND mr.live_fetched_at >= pg_catalog.now()
          - pg_catalog.make_interval(mins => mr.max_staleness_minutes)
        THEN mr.live_usdt_usd
      ELSE mr.fallback_usdt_usd
    END AS effective_rate,
    CASE
      WHEN mr.mode = 'manual' THEN 'manual'
      WHEN mr.mode = 'live'
        AND mr.live_fetched_at IS NOT NULL
        AND mr.live_fetched_at >= pg_catalog.now()
          - pg_catalog.make_interval(mins => mr.max_staleness_minutes)
        THEN 'binance_live'
      ELSE 'fallback'
    END AS rate_source,
    CASE
      WHEN mr.mode = 'manual' THEN mr.updated_at
      WHEN mr.mode = 'live'
        AND mr.live_fetched_at IS NOT NULL
        AND mr.live_fetched_at >= pg_catalog.now()
          - pg_catalog.make_interval(mins => mr.max_staleness_minutes)
        THEN mr.live_fetched_at
      ELSE mr.updated_at
    END AS as_of,
    CASE
      WHEN mr.mode = 'manual' THEN false
      WHEN mr.mode = 'live'
        AND mr.live_fetched_at IS NOT NULL
        AND mr.live_fetched_at >= pg_catalog.now()
          - pg_catalog.make_interval(mins => mr.max_staleness_minutes)
        THEN false
      ELSE true
    END AS is_stale
  FROM public.market_rates mr
  WHERE mr.id = 1;
$$;

REVOKE ALL ON FUNCTION public.get_effective_usdt_usd_rate() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_effective_usdt_usd_rate()
  TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- Deposit request rate snapshots (additive, immutable after insert)
-- USDT TRC20 has 6 decimals; expected_usdt_amount is stored at that precision.
-- ----------------------------------------------------------------------------
ALTER TABLE public.crypto_deposit_requests
  ADD COLUMN IF NOT EXISTS rate_usdt_usd_snapshot numeric(20, 8),
  ADD COLUMN IF NOT EXISTS rate_source_snapshot text,
  ADD COLUMN IF NOT EXISTS rate_snapshot_at timestamptz,
  ADD COLUMN IF NOT EXISTS expected_usdt_amount numeric(20, 6);

CREATE OR REPLACE FUNCTION public.prevent_deposit_snapshot_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.rate_usdt_usd_snapshot IS DISTINCT FROM OLD.rate_usdt_usd_snapshot
     OR NEW.rate_source_snapshot IS DISTINCT FROM OLD.rate_source_snapshot
     OR NEW.rate_snapshot_at IS DISTINCT FROM OLD.rate_snapshot_at
     OR NEW.expected_usdt_amount IS DISTINCT FROM OLD.expected_usdt_amount THEN
    RAISE EXCEPTION 'Deposit rate snapshots are immutable.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_crypto_deposits_snapshot_immutable
  ON public.crypto_deposit_requests;
CREATE TRIGGER trg_crypto_deposits_snapshot_immutable
  BEFORE UPDATE ON public.crypto_deposit_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_deposit_snapshot_mutation();
