-- ============================================================================
-- Migration 056: Fix coin amount unit conversion in create_deposit_quote
-- ============================================================================
-- 055 divided a cents total by the USD-per-coin rate, producing a coin amount
-- 100x too large for non-USDT rates. This replaces the function with the
-- correct dollar conversion. No table or data changes.
-- ============================================================================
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
  v_coin := pg_catalog.round((v_total::numeric / 100.0) / v_rate, 6);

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
