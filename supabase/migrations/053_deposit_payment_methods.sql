-- ============================================================================
-- Migration 053: Manual deposit payment methods + request quote metadata
-- ============================================================================
-- Additive. Reuses crypto_deposit_requests and the existing approval RPCs.
-- Launch methods: USDT TRC20 and USDT BEP20, disabled until a real address is
-- configured by the Owner. Fixed rate 1 USDT = 1.000000 USD.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.deposit_payment_methods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset text NOT NULL DEFAULT 'USDT' CHECK (asset IN ('USDT')),
  network text NOT NULL CHECK (network IN ('TRC20', 'BEP20')),
  network_display_name text NOT NULL,
  wallet_address text,
  qr_payload text,
  memo text,
  instructions text NOT NULL DEFAULT '',
  min_usd_cents bigint NOT NULL DEFAULT 20 CHECK (min_usd_cents >= 20),
  max_usd_cents bigint NOT NULL DEFAULT 500000 CHECK (max_usd_cents > min_usd_cents),
  proof_required boolean NOT NULL DEFAULT false,
  is_enabled boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_deposit_payment_method UNIQUE (asset, network),
  CONSTRAINT chk_deposit_method_enabled_address CHECK (
    NOT is_enabled OR (wallet_address IS NOT NULL AND pg_catalog.btrim(wallet_address) <> '')
  )
);

ALTER TABLE public.deposit_payment_methods ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS deposit_methods_select_enabled_or_owner ON public.deposit_payment_methods;
CREATE POLICY deposit_methods_select_enabled_or_owner ON public.deposit_payment_methods
  FOR SELECT TO authenticated
  USING (is_enabled OR public.is_owner());

REVOKE ALL ON TABLE public.deposit_payment_methods FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.deposit_payment_methods TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.deposit_payment_methods TO service_role;

DROP TRIGGER IF EXISTS trg_deposit_payment_methods_touch_updated_at ON public.deposit_payment_methods;
CREATE TRIGGER trg_deposit_payment_methods_touch_updated_at
  BEFORE UPDATE ON public.deposit_payment_methods
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

INSERT INTO public.deposit_payment_methods
  (asset, network, network_display_name, instructions, sort_order, is_enabled)
VALUES
  ('USDT', 'TRC20', 'Tron (TRC20)',
   'Send only USDT on the TRC20 network. Sending another asset or network may permanently lose funds.', 1, false),
  ('USDT', 'BEP20', 'BNB Smart Chain (BEP20)',
   'Send only USDT on the BEP20 network. Sending another asset or network may permanently lose funds.', 2, false)
ON CONFLICT (asset, network) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Request quote / public reference metadata
-- ---------------------------------------------------------------------------
ALTER TABLE public.crypto_deposit_requests
  ADD COLUMN IF NOT EXISTS payment_method_id uuid
    REFERENCES public.deposit_payment_methods (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS public_deposit_reference text,
  ADD COLUMN IF NOT EXISTS request_id uuid,
  ADD COLUMN IF NOT EXISTS quote_created_at timestamptz,
  ADD COLUMN IF NOT EXISTS quote_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS quoted_usd_cents bigint,
  ADD COLUMN IF NOT EXISTS quoted_usdt_amount numeric(20, 6),
  ADD COLUMN IF NOT EXISTS payment_address_snapshot text,
  ADD COLUMN IF NOT EXISTS payment_instructions_snapshot text,
  ADD COLUMN IF NOT EXISTS payment_method_snapshot jsonb,
  ADD COLUMN IF NOT EXISTS normalized_tx_id text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_deposit_requests_public_reference
  ON public.crypto_deposit_requests (public_deposit_reference)
  WHERE public_deposit_reference IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_deposit_requests_request_id
  ON public.crypto_deposit_requests (request_id)
  WHERE request_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_deposit_requests_network_normalized_tx
  ON public.crypto_deposit_requests (network, normalized_tx_id)
  WHERE normalized_tx_id IS NOT NULL;

-- Backfill the single existing request safely (table is not append-only).
UPDATE public.crypto_deposit_requests
SET normalized_tx_id = pg_catalog.upper(pg_catalog.btrim(tx_hash))
WHERE normalized_tx_id IS NULL;

DO $$
DECLARE
  v_row record;
  v_ref text;
  v_alphabet text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
BEGIN
  FOR v_row IN
    SELECT id FROM public.crypto_deposit_requests WHERE public_deposit_reference IS NULL
  LOOP
    LOOP
      v_ref := 'DEP-';
      FOR i IN 1..8 LOOP
        v_ref := v_ref || pg_catalog.substr(
          v_alphabet,
          1 + pg_catalog.floor(pg_catalog.random() * 36)::integer,
          1
        );
      END LOOP;
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM public.crypto_deposit_requests d
        WHERE d.public_deposit_reference = v_ref
      );
    END LOOP;

    UPDATE public.crypto_deposit_requests
    SET public_deposit_reference = v_ref
    WHERE id = v_row.id;
  END LOOP;
END;
$$;

ALTER TABLE public.crypto_deposit_requests
  ALTER COLUMN public_deposit_reference SET NOT NULL;

CREATE OR REPLACE FUNCTION public.set_deposit_request_public_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_alphabet text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  v_ref text;
BEGIN
  IF NEW.public_deposit_reference IS NULL OR pg_catalog.btrim(NEW.public_deposit_reference) = '' THEN
    LOOP
      v_ref := 'DEP-';
      FOR i IN 1..8 LOOP
        v_ref := v_ref || pg_catalog.substr(
          v_alphabet,
          1 + pg_catalog.floor(pg_catalog.random() * 36)::integer,
          1
        );
      END LOOP;
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM public.crypto_deposit_requests d
        WHERE d.public_deposit_reference = v_ref
      );
    END LOOP;
    NEW.public_deposit_reference := v_ref;
  END IF;

  NEW.normalized_tx_id := pg_catalog.upper(pg_catalog.btrim(NEW.tx_hash));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_deposit_requests_public_fields ON public.crypto_deposit_requests;
CREATE TRIGGER trg_deposit_requests_public_fields
  BEFORE INSERT ON public.crypto_deposit_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.set_deposit_request_public_fields();
