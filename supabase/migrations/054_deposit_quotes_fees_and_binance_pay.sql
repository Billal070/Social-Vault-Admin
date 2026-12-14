-- ============================================================================
-- Migration 054: Deposit quotes, fees, Binance Pay and dynamic settings
-- ============================================================================
-- Additive only. Existing deposit requests, review RPCs and wallet crediting
-- stay untouched. The buyer receives a server-validated quote and submits the
-- payment reference through a SECURITY DEFINER RPC; only the Owner review RPCs
-- can credit a wallet.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Payment methods: Binance Pay, processing time and fees
-- ---------------------------------------------------------------------------
ALTER TABLE public.deposit_payment_methods
  ADD COLUMN IF NOT EXISTS method_type text NOT NULL DEFAULT 'crypto',
  ADD COLUMN IF NOT EXISTS pay_identifier text,
  ADD COLUMN IF NOT EXISTS pay_email text,
  ADD COLUMN IF NOT EXISTS avg_processing_minutes integer,
  ADD COLUMN IF NOT EXISTS fee_type text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS fee_fixed_usd_cents bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fee_percent numeric(7, 4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fee_min_usd_cents bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fee_max_usd_cents bigint;

-- 053 constrained the table to USDT TRC20/BEP20. The Owner can now add any
-- token/network pair, so those two inline checks are replaced with broader,
-- configuration-aware checks.
ALTER TABLE public.deposit_payment_methods
  DROP CONSTRAINT IF EXISTS deposit_payment_methods_asset_check,
  DROP CONSTRAINT IF EXISTS deposit_payment_methods_network_check,
  DROP CONSTRAINT IF EXISTS chk_deposit_method_enabled_address,
  DROP CONSTRAINT IF EXISTS chk_deposit_method_type,
  DROP CONSTRAINT IF EXISTS chk_deposit_method_fee,
  DROP CONSTRAINT IF EXISTS chk_deposit_method_target,
  DROP CONSTRAINT IF EXISTS chk_deposit_method_processing;

ALTER TABLE public.deposit_payment_methods
  ADD CONSTRAINT chk_deposit_method_type
    CHECK (method_type IN ('crypto', 'binance_pay')),
  ADD CONSTRAINT chk_deposit_method_processing
    CHECK (avg_processing_minutes IS NULL OR avg_processing_minutes BETWEEN 1 AND 10080),
  ADD CONSTRAINT chk_deposit_method_fee
    CHECK (
      (fee_type = 'none' AND fee_fixed_usd_cents = 0 AND fee_percent = 0)
      OR (fee_type = 'fixed' AND fee_fixed_usd_cents >= 0)
      OR (fee_type = 'percent' AND fee_percent >= 0 AND fee_percent <= 100)
    ),
  ADD CONSTRAINT chk_deposit_method_target
    CHECK (
      NOT is_enabled
      OR (
        method_type = 'crypto'
        AND wallet_address IS NOT NULL
        AND pg_catalog.btrim(wallet_address) <> ''
      )
      OR (
        method_type = 'binance_pay'
        AND (
          (pay_identifier IS NOT NULL AND pg_catalog.btrim(pay_identifier) <> '')
          OR (pay_email IS NOT NULL AND pg_catalog.btrim(pay_email) <> '')
        )
      )
    );

CREATE INDEX IF NOT EXISTS idx_deposit_methods_enabled
  ON public.deposit_payment_methods (sort_order, asset, network)
  WHERE is_enabled;

INSERT INTO public.deposit_payment_methods
  (asset, network, network_display_name, method_type, instructions, sort_order, is_enabled)
VALUES
  (
    'USDT',
    'BINANCE_PAY',
    'Binance Pay',
    'binance_pay',
    'Send USDT through Binance Pay to the Binance ID or email shown. Add your deposit reference in the payment note when possible.',
    3,
    false
  )
ON CONFLICT (asset, network) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Deposit settings: exchange rate + quote duration
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.deposit_settings (
  id smallint PRIMARY KEY DEFAULT 1,
  usdt_usd_rate numeric(20, 8) NOT NULL DEFAULT 1,
  quote_duration_seconds integer NOT NULL DEFAULT 600,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  CONSTRAINT deposit_settings_singleton CHECK (id = 1),
  CONSTRAINT deposit_settings_rate_positive CHECK (usdt_usd_rate > 0),
  CONSTRAINT deposit_settings_quote_duration CHECK (quote_duration_seconds BETWEEN 60 AND 86400)
);

INSERT INTO public.deposit_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.deposit_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.deposit_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.deposit_settings TO service_role;

DROP TRIGGER IF EXISTS trg_deposit_settings_touch_updated_at ON public.deposit_settings;
CREATE TRIGGER trg_deposit_settings_touch_updated_at
  BEFORE UPDATE ON public.deposit_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- 3. Quotes (server-validated, short-lived, one request per quote)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.deposit_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  payment_method_id uuid NOT NULL REFERENCES public.deposit_payment_methods (id) ON DELETE RESTRICT,
  usd_cents bigint NOT NULL CHECK (usd_cents > 0),
  fee_usd_cents bigint NOT NULL DEFAULT 0 CHECK (fee_usd_cents >= 0),
  total_usd_cents bigint NOT NULL CHECK (total_usd_cents > 0),
  usdt_amount numeric(20, 6) NOT NULL CHECK (usdt_amount > 0),
  rate_usdt_usd numeric(20, 8) NOT NULL CHECK (rate_usdt_usd > 0),
  method_snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  consumed_request_id uuid REFERENCES public.crypto_deposit_requests (id) ON DELETE SET NULL,
  CONSTRAINT deposit_quotes_total_matches CHECK (total_usd_cents >= usd_cents + fee_usd_cents),
  CONSTRAINT deposit_quotes_expiry_after_creation CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_deposit_quotes_user_created
  ON public.deposit_quotes (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_deposit_quotes_open_expiry
  ON public.deposit_quotes (expires_at)
  WHERE consumed_at IS NULL;

ALTER TABLE public.deposit_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.deposit_quotes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.deposit_quotes TO service_role;

-- Request-side audit fields. Legacy rows keep NULL total/fee = 0.
ALTER TABLE public.crypto_deposit_requests
  ADD COLUMN IF NOT EXISTS quote_id uuid REFERENCES public.deposit_quotes (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fee_usd_cents bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_usd_cents bigint;

ALTER TABLE public.crypto_deposit_requests
  DROP CONSTRAINT IF EXISTS chk_deposit_request_fee;
ALTER TABLE public.crypto_deposit_requests
  ADD CONSTRAINT chk_deposit_request_fee
    CHECK (
      fee_usd_cents >= 0
      AND (total_usd_cents IS NULL OR total_usd_cents >= expected_usd_cents)
    );

CREATE INDEX IF NOT EXISTS idx_deposit_requests_quote
  ON public.crypto_deposit_requests (quote_id)
  WHERE quote_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4. Public buyer configuration (no addresses, no identifiers)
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
    'minUsdCents', ps.min_crypto_deposit_usd::bigint * 100,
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
            'sortOrder', m.sort_order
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
-- 5. Buyer RPC: create a quote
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
  v_usdt numeric(20, 6);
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

  v_min := GREATEST(v_method.min_usd_cents, v_platform.min_crypto_deposit_usd::bigint * 100);
  IF p_usd_cents < v_min THEN
    RAISE EXCEPTION 'The minimum deposit is $%.', pg_catalog.to_char(v_min / 100.0, 'FM999999990.00')
      USING ERRCODE = '22023';
  END IF;

  v_max := LEAST(v_method.max_usd_cents, v_platform.max_crypto_deposit_usd::bigint * 100);
  IF v_max IS NOT NULL AND p_usd_cents > v_max THEN
    RAISE EXCEPTION 'The maximum deposit is $%.', pg_catalog.to_char(v_max / 100.0, 'FM999999990.00')
      USING ERRCODE = '22023';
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
  v_usdt := pg_catalog.round(v_total::numeric / v_settings.usdt_usd_rate, 6);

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
    'rateUsdtUsd', v_settings.usdt_usd_rate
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
    v_usdt,
    v_settings.usdt_usd_rate,
    v_snapshot,
    pg_catalog.now() + pg_catalog.make_interval(secs => v_settings.quote_duration_seconds)
  )
  RETURNING * INTO v_quote;

  RETURN pg_catalog.jsonb_build_object(
    'quoteId', v_quote.id,
    'createdAt', v_quote.created_at,
    'expiresAt', v_quote.expires_at,
    'rate', v_quote.rate_usdt_usd,
    'usdCents', v_quote.usd_cents,
    'feeUsdCents', v_quote.fee_usd_cents,
    'totalUsdCents', v_quote.total_usd_cents,
    'usdtAmount', v_quote.usdt_amount,
    'method', v_snapshot
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Buyer RPC: submit payment reference against a quote
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_deposit_payment(
  p_quote_id uuid,
  p_tx_reference text,
  p_proof_path text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_quote public.deposit_quotes%ROWTYPE;
  v_method public.deposit_payment_methods%ROWTYPE;
  v_request public.crypto_deposit_requests%ROWTYPE;
  v_existing public.crypto_deposit_requests%ROWTYPE;
  v_tx text;
  v_proof text;
  v_address text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in to submit a deposit.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_user_id AND p.standing = 'active'
  ) THEN
    RAISE EXCEPTION 'Deposits are blocked while your account is restricted or suspended.'
      USING ERRCODE = '42501';
  END IF;

  v_tx := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_tx_reference, '')));
  IF v_tx !~ '^[A-Z0-9_-]{8,128}$' THEN
    RAISE EXCEPTION 'Enter a valid transaction ID or reference (8-128 letters, numbers, underscores or hyphens).'
      USING ERRCODE = '22023';
  END IF;

  v_proof := NULLIF(pg_catalog.btrim(COALESCE(p_proof_path, '')), '');
  IF v_proof IS NOT NULL THEN
    IF v_proof NOT LIKE (v_user_id::text || '/%') OR pg_catalog.strpos(v_proof, '..') > 0 THEN
      RAISE EXCEPTION 'Invalid payment proof path.' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT * INTO v_quote
  FROM public.deposit_quotes q
  WHERE q.id = p_quote_id
  FOR UPDATE;

  IF NOT FOUND OR v_quote.user_id <> v_user_id THEN
    RAISE EXCEPTION 'Deposit quote not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Idempotent retry: the same quote + same reference returns the first request.
  IF v_quote.consumed_at IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.crypto_deposit_requests r
    WHERE r.id = v_quote.consumed_request_id;

    IF FOUND AND pg_catalog.upper(pg_catalog.btrim(v_existing.tx_hash)) = v_tx THEN
      RETURN pg_catalog.jsonb_build_object(
        'requestId', v_existing.id,
        'reference', v_existing.public_deposit_reference,
        'status', v_existing.status,
        'submittedAt', v_existing.submitted_at,
        'idempotent', true
      );
    END IF;

    RAISE EXCEPTION 'This deposit quote has already been used.' USING ERRCODE = '22023';
  END IF;

  IF v_quote.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'This deposit quote has expired. Start a new deposit.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_method
  FROM public.deposit_payment_methods m
  WHERE m.id = v_quote.payment_method_id;

  IF NOT FOUND OR NOT v_method.is_enabled THEN
    RAISE EXCEPTION 'This payment method is no longer available.' USING ERRCODE = 'P0002';
  END IF;

  IF v_method.proof_required AND v_proof IS NULL THEN
    RAISE EXCEPTION 'A payment proof is required for this method.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.crypto_deposit_requests r
    WHERE r.normalized_tx_id = v_tx
       OR pg_catalog.upper(pg_catalog.btrim(r.tx_hash)) = v_tx
  ) THEN
    RAISE EXCEPTION 'This transaction reference has already been submitted.' USING ERRCODE = '23505';
  END IF;

  v_address := COALESCE(
    NULLIF(pg_catalog.btrim(v_method.wallet_address), ''),
    NULLIF(pg_catalog.btrim(v_method.pay_identifier), ''),
    NULLIF(pg_catalog.btrim(v_method.pay_email), ''),
    ''
  );

  INSERT INTO public.crypto_deposit_requests (
    user_id,
    crypto_asset,
    network,
    tx_hash,
    destination_address,
    expected_usd_cents,
    status,
    rate_usdt_usd_snapshot,
    rate_source_snapshot,
    rate_snapshot_at,
    expected_usdt_amount,
    proof_storage_path,
    payment_method_id,
    quote_created_at,
    quote_expires_at,
    quoted_usd_cents,
    quoted_usdt_amount,
    payment_address_snapshot,
    payment_instructions_snapshot,
    payment_method_snapshot,
    normalized_tx_id,
    quote_id,
    fee_usd_cents,
    total_usd_cents
  )
  VALUES (
    v_user_id,
    v_method.asset,
    v_method.network,
    v_tx,
    v_address,
    v_quote.usd_cents,
    'pending_review',
    v_quote.rate_usdt_usd,
    'deposit_settings',
    v_quote.created_at,
    v_quote.usdt_amount,
    v_proof,
    v_method.id,
    v_quote.created_at,
    v_quote.expires_at,
    v_quote.usd_cents,
    v_quote.usdt_amount,
    v_address,
    v_method.instructions,
    v_quote.method_snapshot,
    v_tx,
    v_quote.id,
    v_quote.fee_usd_cents,
    v_quote.total_usd_cents
  )
  RETURNING * INTO v_request;

  UPDATE public.deposit_quotes
  SET consumed_at = pg_catalog.now(), consumed_request_id = v_request.id
  WHERE id = v_quote.id;

  RETURN pg_catalog.jsonb_build_object(
    'requestId', v_request.id,
    'reference', v_request.public_deposit_reference,
    'status', v_request.status,
    'submittedAt', v_request.submitted_at,
    'idempotent', false
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.get_public_deposit_config() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_deposit_config() TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_deposit_quote(uuid, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_deposit_quote(uuid, bigint) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.submit_deposit_payment(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_deposit_payment(uuid, text, text) TO authenticated, service_role;

-- All buyer submissions must pass through submit_deposit_payment, which
-- validates the quote, method, limits, duplicate reference and proof path.
-- The old direct INSERT grant is no longer needed by the Buyer app.
REVOKE INSERT ON TABLE public.crypto_deposit_requests FROM PUBLIC, anon, authenticated;
