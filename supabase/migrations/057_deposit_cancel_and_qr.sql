-- ============================================================================
-- Migration 057: Deposit quote cancellation + Owner-managed QR images
-- ============================================================================
-- 1. A Buyer can cancel an unpaid quote from Step 2. Cancellation is recorded
--    permanently (deposit_cancellations), the quote is invalidated, and a
--    submitted deposit can never be cancelled as if it were unpaid.
-- 2. Wallet balances are untouched: a cancellation is an activity record, not
--    a ledger entry.
-- 3. The Owner can attach a custom QR image to any deposit method; the image
--    lives in a private bucket and is served to Buyers through short-lived
--    signed URLs.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Quote cancellation state
-- ---------------------------------------------------------------------------

ALTER TABLE public.deposit_quotes
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.deposit_quotes.cancelled_at IS
  'Set when the Buyer cancels an unpaid quote. A cancelled quote can never be submitted.';

CREATE INDEX IF NOT EXISTS idx_deposit_quotes_cancelled_at
  ON public.deposit_quotes (cancelled_at)
  WHERE cancelled_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.deposit_cancellations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES public.deposit_quotes(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  payment_method_id uuid REFERENCES public.deposit_payment_methods(id) ON DELETE SET NULL,
  public_reference text NOT NULL,
  usd_cents bigint NOT NULL,
  fee_usd_cents bigint NOT NULL DEFAULT 0,
  total_usd_cents bigint NOT NULL,
  coin_amount numeric(20, 6) NOT NULL,
  rate_usdt_usd numeric(20, 8) NOT NULL,
  asset text NOT NULL,
  network text NOT NULL,
  method_snapshot jsonb,
  cancelled_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT deposit_cancellations_quote_unique UNIQUE (quote_id),
  CONSTRAINT deposit_cancellations_reference_unique UNIQUE (public_reference),
  CONSTRAINT deposit_cancellations_amount_positive CHECK (usd_cents > 0)
);

COMMENT ON TABLE public.deposit_cancellations IS
  'Immutable record of a Buyer cancelling an unpaid deposit quote. Never affects wallet balance.';

CREATE INDEX IF NOT EXISTS idx_deposit_cancellations_user
  ON public.deposit_cancellations (user_id, cancelled_at DESC);

ALTER TABLE public.deposit_cancellations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS deposit_cancellations_select_own_or_owner ON public.deposit_cancellations;
CREATE POLICY deposit_cancellations_select_own_or_owner
  ON public.deposit_cancellations
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_owner());

GRANT SELECT ON public.deposit_cancellations TO authenticated, service_role;
REVOKE INSERT, UPDATE, DELETE ON public.deposit_cancellations FROM authenticated, anon;

-- ---------------------------------------------------------------------------
-- 2. Cancel an unpaid quote (idempotent, ownership-checked)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.cancel_deposit_quote(p_quote_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_quote public.deposit_quotes%ROWTYPE;
  v_method public.deposit_payment_methods%ROWTYPE;
  v_existing public.deposit_cancellations%ROWTYPE;
  v_cancel_id uuid := gen_random_uuid();
  v_reference text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in to cancel a deposit quote.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_quote
  FROM public.deposit_quotes q
  WHERE q.id = p_quote_id
  FOR UPDATE;

  IF NOT FOUND OR v_quote.user_id <> v_user_id THEN
    RAISE EXCEPTION 'Deposit quote not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Idempotent: a second request returns the original cancellation.
  SELECT * INTO v_existing
  FROM public.deposit_cancellations c
  WHERE c.quote_id = p_quote_id;

  IF FOUND THEN
    RETURN pg_catalog.jsonb_build_object(
      'quoteId', v_quote.id,
      'cancellationId', v_existing.id,
      'reference', v_existing.public_reference,
      'cancelledAt', v_existing.cancelled_at,
      'alreadyCancelled', true,
      'usdCents', v_existing.usd_cents,
      'coinAmount', v_existing.coin_amount,
      'asset', v_existing.asset,
      'network', v_existing.network
    );
  END IF;

  -- A submitted deposit is under review and must never be cancelled here.
  IF v_quote.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'This deposit payment was already submitted and is under review. It cannot be cancelled.'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_method
  FROM public.deposit_payment_methods m
  WHERE m.id = v_quote.payment_method_id;

  v_reference := 'DEP-' || pg_catalog.upper(
    pg_catalog.substr(pg_catalog.replace(v_cancel_id::text, '-', ''), 1, 8)
  );

  INSERT INTO public.deposit_cancellations (
    id,
    quote_id,
    user_id,
    payment_method_id,
    public_reference,
    usd_cents,
    fee_usd_cents,
    total_usd_cents,
    coin_amount,
    rate_usdt_usd,
    asset,
    network,
    method_snapshot,
    cancelled_at,
    cancelled_by
  )
  VALUES (
    v_cancel_id,
    v_quote.id,
    v_user_id,
    v_quote.payment_method_id,
    v_reference,
    v_quote.usd_cents,
    v_quote.fee_usd_cents,
    v_quote.total_usd_cents,
    v_quote.usdt_amount,
    v_quote.rate_usdt_usd,
    COALESCE(v_method.asset, 'USDT'),
    COALESCE(v_method.network, ''),
    v_quote.method_snapshot,
    pg_catalog.now(),
    v_user_id
  )
  ON CONFLICT (quote_id) DO NOTHING;

  IF NOT FOUND THEN
    -- A concurrent request already recorded the cancellation.
    SELECT * INTO v_existing
    FROM public.deposit_cancellations c
    WHERE c.quote_id = p_quote_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Could not cancel this deposit quote. Please try again.' USING ERRCODE = 'P0001';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'quoteId', v_quote.id,
      'cancellationId', v_existing.id,
      'reference', v_existing.public_reference,
      'cancelledAt', v_existing.cancelled_at,
      'alreadyCancelled', true,
      'usdCents', v_existing.usd_cents,
      'coinAmount', v_existing.coin_amount,
      'asset', v_existing.asset,
      'network', v_existing.network
    );
  END IF;

  UPDATE public.deposit_quotes
  SET cancelled_at = pg_catalog.now(),
      cancelled_by = v_user_id
  WHERE id = v_quote.id
    AND cancelled_at IS NULL;

  INSERT INTO public.audit_logs (
    actor_user_id,
    category,
    action,
    target_entity,
    sensitivity,
    metadata
  )
  VALUES (
    v_user_id,
    'crypto_finance',
    'deposit_quote.cancelled',
    'deposit_quote:' || v_quote.id::text,
    'standard',
    pg_catalog.jsonb_build_object(
      'reference', v_reference,
      'usdCents', v_quote.usd_cents,
      'coinAmount', v_quote.usdt_amount,
      'asset', v_method.asset,
      'network', v_method.network,
      'walletImpact', 'none'
    )
  );

  RETURN pg_catalog.jsonb_build_object(
    'quoteId', v_quote.id,
    'cancellationId', v_cancel_id,
    'reference', v_reference,
    'cancelledAt', pg_catalog.now(),
    'alreadyCancelled', false,
    'usdCents', v_quote.usd_cents,
    'coinAmount', v_quote.usdt_amount,
    'asset', COALESCE(v_method.asset, 'USDT'),
    'network', COALESCE(v_method.network, '')
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.cancel_deposit_quote(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_deposit_quote(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. A cancelled quote can never be submitted
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.submit_deposit_payment(p_quote_id uuid, p_tx_reference text, p_proof_path text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  -- Cancelled quotes are permanently invalid.
  IF v_quote.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'This deposit quote was cancelled. Start a new deposit.' USING ERRCODE = '22023';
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
$function$;

-- ---------------------------------------------------------------------------
-- 4. Owner-managed QR images
-- ---------------------------------------------------------------------------

ALTER TABLE public.deposit_payment_methods
  ADD COLUMN IF NOT EXISTS qr_mode text NOT NULL DEFAULT 'auto',
  ADD COLUMN IF NOT EXISTS qr_image_path text,
  ADD COLUMN IF NOT EXISTS qr_image_updated_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_deposit_method_qr_mode'
      AND conrelid = 'public.deposit_payment_methods'::regclass
  ) THEN
    ALTER TABLE public.deposit_payment_methods
      ADD CONSTRAINT chk_deposit_method_qr_mode
      CHECK (qr_mode IN ('auto', 'custom'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_deposit_method_qr_image'
      AND conrelid = 'public.deposit_payment_methods'::regclass
  ) THEN
    ALTER TABLE public.deposit_payment_methods
      ADD CONSTRAINT chk_deposit_method_qr_image
      CHECK (qr_mode <> 'custom' OR qr_image_path IS NOT NULL);
  END IF;
END;
$$;

COMMENT ON COLUMN public.deposit_payment_methods.qr_mode IS
  'auto = QR generated from qr_payload/wallet address, custom = Owner-uploaded image.';
COMMENT ON COLUMN public.deposit_payment_methods.qr_image_path IS
  'Private storage object path in the deposit-qr bucket for a custom QR image.';

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'deposit-qr',
  'deposit-qr',
  false,
  2097152,
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Buyers must be able to mint short-lived signed URLs for the configured QR.
DROP POLICY IF EXISTS deposit_qr_read ON storage.objects;
CREATE POLICY deposit_qr_read
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (bucket_id = 'deposit-qr');

DROP POLICY IF EXISTS deposit_qr_owner_insert ON storage.objects;
CREATE POLICY deposit_qr_owner_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'deposit-qr' AND public.is_owner());

DROP POLICY IF EXISTS deposit_qr_owner_update ON storage.objects;
CREATE POLICY deposit_qr_owner_update
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (bucket_id = 'deposit-qr' AND public.is_owner())
  WITH CHECK (bucket_id = 'deposit-qr' AND public.is_owner());

DROP POLICY IF EXISTS deposit_qr_owner_delete ON storage.objects;
CREATE POLICY deposit_qr_owner_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (bucket_id = 'deposit-qr' AND public.is_owner());

-- ---------------------------------------------------------------------------
-- 5. Quote snapshots carry the configured QR mode
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_deposit_quote(p_payment_method_id uuid, p_usd_cents bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    'qrMode', v_method.qr_mode,
    'qrImagePath', v_method.qr_image_path,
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
$function$;
