-- ============================================================================
-- Migration 055: cents-based deposit minimum, per-coin rates, live rates
-- ============================================================================
-- Additive only. Existing deposit requests, quotes, review RPCs and wallet
-- crediting stay untouched. The Owner-configured minimum becomes the single
-- source of truth, and each payment method can use a manual or Binance live
-- rate. Binance Pay is always manual.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Minimum deposit in cents (the integer column cannot store $0.20)
-- ---------------------------------------------------------------------------
ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS min_crypto_deposit_usd_cents bigint;

UPDATE public.platform_settings
SET min_crypto_deposit_usd_cents = GREATEST(min_crypto_deposit_usd, 0)::bigint * 100
WHERE min_crypto_deposit_usd_cents IS NULL;

ALTER TABLE public.platform_settings
  ALTER COLUMN min_crypto_deposit_usd_cents SET DEFAULT 1000,
  ALTER COLUMN min_crypto_deposit_usd_cents SET NOT NULL;

ALTER TABLE public.platform_settings
  DROP CONSTRAINT IF EXISTS platform_settings_min_crypto_deposit_usd_check;
ALTER TABLE public.platform_settings
  ADD CONSTRAINT platform_settings_min_crypto_deposit_usd_check
    CHECK (min_crypto_deposit_usd >= 0),
  ADD CONSTRAINT platform_settings_min_deposit_cents_check
    CHECK (min_crypto_deposit_usd_cents >= 20),
  ADD CONSTRAINT platform_settings_max_deposit_cents_check
    CHECK (max_crypto_deposit_usd::bigint * 100 >= min_crypto_deposit_usd_cents);

-- ---------------------------------------------------------------------------
-- 2. Live-rate staleness setting
-- ---------------------------------------------------------------------------
ALTER TABLE public.deposit_settings
  ADD COLUMN IF NOT EXISTS live_rate_max_staleness_seconds integer NOT NULL DEFAULT 900;

ALTER TABLE public.deposit_settings
  DROP CONSTRAINT IF EXISTS deposit_settings_live_staleness;
ALTER TABLE public.deposit_settings
  ADD CONSTRAINT deposit_settings_live_staleness
    CHECK (live_rate_max_staleness_seconds BETWEEN 60 AND 86400);

-- ---------------------------------------------------------------------------
-- 3. Per-coin rate configuration on each payment method
-- ---------------------------------------------------------------------------
ALTER TABLE public.deposit_payment_methods
  ADD COLUMN IF NOT EXISTS rate_source text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS manual_rate_usd numeric(20, 8),
  ADD COLUMN IF NOT EXISTS binance_symbol text,
  ADD COLUMN IF NOT EXISTS live_rate_usd numeric(20, 8),
  ADD COLUMN IF NOT EXISTS live_rate_fetched_at timestamptz,
  ADD COLUMN IF NOT EXISTS live_rate_error text;

UPDATE public.deposit_payment_methods m
SET manual_rate_usd = COALESCE(
  (SELECT ds.usdt_usd_rate FROM public.deposit_settings ds WHERE ds.id = 1),
  1
)
WHERE m.manual_rate_usd IS NULL;

UPDATE public.deposit_payment_methods
SET manual_rate_usd = 1
WHERE manual_rate_usd IS NULL;

ALTER TABLE public.deposit_payment_methods
  ALTER COLUMN manual_rate_usd SET NOT NULL;

ALTER TABLE public.deposit_payment_methods
  DROP CONSTRAINT IF EXISTS chk_deposit_method_rate_source,
  DROP CONSTRAINT IF EXISTS chk_deposit_method_manual_rate,
  DROP CONSTRAINT IF EXISTS chk_deposit_method_live_rate,
  DROP CONSTRAINT IF EXISTS chk_deposit_method_binance_symbol,
  DROP CONSTRAINT IF EXISTS chk_deposit_method_live_pair,
  DROP CONSTRAINT IF EXISTS chk_binance_pay_manual_only;

ALTER TABLE public.deposit_payment_methods
  ADD CONSTRAINT chk_deposit_method_rate_source
    CHECK (rate_source IN ('manual', 'live')),
  ADD CONSTRAINT chk_deposit_method_manual_rate
    CHECK (manual_rate_usd > 0),
  ADD CONSTRAINT chk_deposit_method_live_rate
    CHECK (live_rate_usd IS NULL OR live_rate_usd > 0),
  ADD CONSTRAINT chk_deposit_method_binance_symbol
    CHECK (binance_symbol IS NULL OR binance_symbol ~ '^[A-Z0-9]{5,20}$'),
  ADD CONSTRAINT chk_deposit_method_live_pair
    CHECK (rate_source <> 'live' OR binance_symbol IS NOT NULL),
  ADD CONSTRAINT chk_binance_pay_manual_only
    CHECK (method_type <> 'binance_pay' OR (rate_source = 'manual' AND binance_symbol IS NULL));

-- ---------------------------------------------------------------------------
-- 4. Service-role-only writer for fetched live rates
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_coin_live_rate(
  p_method_id uuid,
  p_rate numeric,
  p_fetched_at timestamptz,
  p_error text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_error IS NOT NULL THEN
    UPDATE public.deposit_payment_methods
    SET live_rate_error = pg_catalog.left(p_error, 200)
    WHERE id = p_method_id;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN v_rows = 1;
  END IF;

  IF p_rate IS NULL OR p_rate <> p_rate OR p_rate <= 0 OR p_fetched_at IS NULL THEN
    RAISE EXCEPTION 'Invalid coin rate.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.deposit_payment_methods
  SET live_rate_usd = p_rate,
      live_rate_fetched_at = p_fetched_at,
      live_rate_error = NULL
  WHERE id = p_method_id
    AND method_type = 'crypto'
    AND rate_source = 'live'
    AND (live_rate_fetched_at IS NULL OR live_rate_fetched_at < p_fetched_at);

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.record_coin_live_rate(uuid, numeric, timestamptz, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_coin_live_rate(uuid, numeric, timestamptz, text)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Public configuration: cents minimum + per-method active rate/source
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_deposit_config()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'rate', ds.usdt_usd_rate,
    'quoteDurationSeconds', ds.quote_duration_seconds,
    'minUsdCents', ps.min_crypto_deposit_usd_cents,
    'maxUsdCents', ps.max_crypto_deposit_usd::bigint * 100,
    'methods', COALESCE(
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'id', m.id,
            'methodType', m.method_type,
            'asset', m.asset,
            'network', m.network,
            'networkDisplayName', m.network_display_name,
            'minUsdCents', m.min_usd_cents,
            'maxUsdCents', m.max_usd_cents,
            'avgProcessingMinutes', m.avg_processing_minutes,
            'feeType', m.fee_type,
            'feeFixedUsdCents', m.fee_fixed_usd_cents,
            'feePercent', m.fee_percent,
            'feeMinUsdCents', m.fee_min_usd_cents,
            'feeMaxUsdCents', m.fee_max_usd_cents,
            'proofRequired', m.proof_required,
            'instructions', m.instructions,
            'sortOrder', m.sort_order,
            'rateSource', CASE
              WHEN m.method_type = 'binance_pay' THEN 'manual'
              ELSE m.rate_source
            END,
            'manualRateUsd', m.manual_rate_usd,
            'binanceSymbol', m.binance_symbol,
            'activeRateUsd', CASE
              WHEN m.method_type = 'binance_pay' THEN m.manual_rate_usd
              WHEN m.rate_source = 'manual' THEN m.manual_rate_usd
              WHEN m.live_rate_usd IS NOT NULL
                AND m.live_rate_fetched_at IS NOT NULL
                AND m.live_rate_fetched_at >= pg_catalog.now()
                  - pg_catalog.make_interval(secs => ds.live_rate_max_staleness_seconds)
                THEN m.live_rate_usd
              ELSE NULL
            END,
            'rateAsOf', CASE
              WHEN m.method_type = 'binance_pay' OR m.rate_source = 'manual' THEN m.updated_at
              ELSE m.live_rate_fetched_at
            END,
            'rateStale', CASE
              WHEN m.method_type = 'binance_pay' OR m.rate_source = 'manual' THEN false
              WHEN m.live_rate_usd IS NOT NULL
                AND m.live_rate_fetched_at IS NOT NULL
                AND m.live_rate_fetched_at >= pg_catalog.now()
                  - pg_catalog.make_interval(secs => ds.live_rate_max_staleness_seconds)
                THEN false
              ELSE true
            END,
            'liveRateEnabled', (m.method_type = 'crypto' AND m.rate_source = 'live')
          )
          ORDER BY m.sort_order, m.asset, m.network
        )
        FROM public.deposit_payment_methods m
        WHERE m.is_enabled
      ),
      '[]'::jsonb
    )
  )
  FROM public.deposit_settings ds
  CROSS JOIN public.platform_settings ps
  WHERE ds.id = 1 AND ps.id = 1;
$$;

-- ---------------------------------------------------------------------------
-- 6. Quote creation: per-method rate, snapshot locked, cents minimum
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_deposit_quote(
  p_payment_method_id uuid,
  p_usd_cents bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_method public.deposit_payment_methods%ROWTYPE;
  v_settings public.deposit_settings%ROWTYPE;
  v_platform public.platform_settings%ROWTYPE;
  v_fee bigint := 0;
  v_total bigint;
  v_rate numeric(20, 8);
  v_rate_source text;
  v_rate_asof timestamptz;
  v_coin numeric(20, 6);
  v_min bigint;
  v_max bigint;
  v_snapshot jsonb;
  v_quote public.deposit_quotes%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in to create a deposit quote.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_user_id AND p.standing = 'active'
  ) THEN
    RAISE EXCEPTION 'Deposits are blocked while your account is restricted or suspended.'
      USING ERRCODE = '42501';
  END IF;

  IF p_usd_cents IS NULL OR p_usd_cents <= 0 THEN
    RAISE EXCEPTION 'Enter a deposit amount greater than zero.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_settings FROM public.deposit_settings WHERE id = 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit settings are not configured.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_platform FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Storefront settings are not configured.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_method
  FROM public.deposit_payment_methods m
  WHERE m.id = p_payment_method_id AND m.is_enabled;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This payment method is not available.' USING ERRCODE = 'P0002';
  END IF;

  v_min := GREATEST(v_method.min_usd_cents, v_platform.min_crypto_deposit_usd_cents);
  IF p_usd_cents < v_min THEN
    RAISE EXCEPTION 'The minimum deposit is $%.', pg_catalog.to_char(v_min / 100.0, 'FM999999990.00')
      USING ERRCODE = '22023';
  END IF;

  v_max := LEAST(v_method.max_usd_cents, v_platform.max_crypto_deposit_usd::bigint * 100);
  IF v_max IS NOT NULL AND p_usd_cents > v_max THEN
    RAISE EXCEPTION 'The maximum deposit is $%.', pg_catalog.to_char(v_max / 100.0, 'FM999999990.00')
      USING ERRCODE = '22023';
  END IF;

  IF v_method.method_type = 'binance_pay' OR v_method.rate_source = 'manual' THEN
    v_rate := v_method.manual_rate_usd;
    v_rate_source := 'manual';
    v_rate_asof := v_method.updated_at;
  ELSIF v_method.rate_source = 'live' THEN
    IF v_method.live_rate_usd IS NULL
       OR v_method.live_rate_fetched_at IS NULL
       OR v_method.live_rate_fetched_at < pg_catalog.now()
         - pg_catalog.make_interval(secs => v_settings.live_rate_max_staleness_seconds) THEN
      RAISE EXCEPTION 'Live market rate is temporarily unavailable. Please try again shortly.'
        USING ERRCODE = '22023';
    END IF;
    v_rate := v_method.live_rate_usd;
    v_rate_source := 'binance_live';
    v_rate_asof := v_method.live_rate_fetched_at;
  ELSE
    RAISE EXCEPTION 'This payment method has no usable exchange rate.' USING ERRCODE = 'P0002';
  END IF;

  IF v_rate IS NULL OR v_rate <= 0 THEN
    RAISE EXCEPTION 'This payment method has no usable exchange rate.' USING ERRCODE = 'P0002';
  END IF;

  IF v_method.fee_type = 'fixed' THEN
    v_fee := v_method.fee_fixed_usd_cents;
  ELSIF v_method.fee_type = 'percent' THEN
    v_fee := pg_catalog.round(p_usd_cents * v_method.fee_percent / 100.0)::bigint;
    IF v_method.fee_min_usd_cents > 0 THEN
      v_fee := GREATEST(v_fee, v_method.fee_min_usd_cents);
    END IF;
    IF v_method.fee_max_usd_cents IS NOT NULL AND v_method.fee_max_usd_cents > 0 THEN
      v_fee := LEAST(v_fee, v_method.fee_max_usd_cents);
    END IF;
  END IF;

  v_total := p_usd_cents + v_fee;
  v_coin := pg_catalog.round(v_total::numeric / v_rate, 6);

  v_snapshot := pg_catalog.jsonb_build_object(
    'methodId', v_method.id,
    'methodType', v_method.method_type,
    'asset', v_method.asset,
    'network', v_method.network,
    'networkDisplayName', v_method.network_display_name,
    'walletAddress', v_method.wallet_address,
    'payIdentifier', v_method.pay_identifier,
    'payEmail', v_method.pay_email,
    'memo', v_method.memo,
    'instructions', v_method.instructions,
    'avgProcessingMinutes', v_method.avg_processing_minutes,
    'proofRequired', v_method.proof_required,
    'qrPayload', COALESCE(
      NULLIF(pg_catalog.btrim(v_method.qr_payload), ''),
      CASE WHEN v_method.method_type = 'crypto' THEN v_method.wallet_address ELSE NULL END
    ),
    'feeType', v_method.fee_type,
    'feeUsdCents', v_fee,
    'usdCents', p_usd_cents,
    'totalUsdCents', v_total,
    'rateUsdtUsd', v_rate,
    'rateSource', v_rate_source,
    'rateAsOf', v_rate_asof,
    'activeRateUsd', v_rate,
    'manualRateUsd', v_method.manual_rate_usd,
    'binanceSymbol', v_method.binance_symbol
  );

  INSERT INTO public.deposit_quotes (
    user_id,
    payment_method_id,
    usd_cents,
    fee_usd_cents,
    total_usd_cents,
    usdt_amount,
    rate_usdt_usd,
    method_snapshot,
    expires_at
  )
  VALUES (
    v_user_id,
    v_method.id,
    p_usd_cents,
    v_fee,
    v_total,
    v_coin,
    v_rate,
    v_snapshot,
    pg_catalog.now() + pg_catalog.make_interval(secs => v_settings.quote_duration_seconds)
  )
  RETURNING * INTO v_quote;

  RETURN pg_catalog.jsonb_build_object(
    'quoteId', v_quote.id,
    'createdAt', v_quote.created_at,
    'expiresAt', v_quote.expires_at,
    'rate', v_quote.rate_usdt_usd,
    'rateSource', v_rate_source,
    'rateAsOf', v_rate_asof,
    'usdCents', v_quote.usd_cents,
    'feeUsdCents', v_quote.fee_usd_cents,
    'totalUsdCents', v_quote.total_usd_cents,
    'usdtAmount', v_quote.usdt_amount,
    'method', v_snapshot
  );
END;
$$;
