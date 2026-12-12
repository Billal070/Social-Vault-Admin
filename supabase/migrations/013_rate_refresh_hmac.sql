-- ============================================================================
-- Migration 013: HMAC-signed rate refresh plumbing
-- Social Vault — Admin-owned migration (shared Supabase backend)
-- ============================================================================
-- Dependencies:
--   * 001 pgcrypto (hmac, gen_random_bytes)
--   * 009 market_rates
--   * supabase_vault (installed)
--   * pg_cron + pg_net (available; enable only with explicit approval)
--   * Edge Function refresh-market-rate (deploy before scheduling)
--
-- This migration deliberately does NOT schedule any cron job and does NOT
-- create Vault secrets. Both are operational steps that require separate
-- approval and must be performed outside this file.
--
-- pg_net note: Supabase owns the net schema objects as supabase_admin. Do not
-- add REVOKE/GRANT statements for net.*: Supabase does not support changing
-- those grants, and revoking the PUBLIC grants breaks pg_net.
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;

-- ----------------------------------------------------------------------------
-- One-time nonce store (replay protection)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS private.rate_refresh_nonces (
  nonce text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_refresh_nonces_expires
  ON private.rate_refresh_nonces (expires_at);

REVOKE ALL ON TABLE private.rate_refresh_nonces FROM PUBLIC;

-- ----------------------------------------------------------------------------
-- Vault helpers (never exposed to anon/authenticated)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.get_vault_secret(p_name text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT ds.decrypted_secret
  FROM vault.decrypted_secrets ds
  WHERE ds.name = p_name
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION private.get_vault_secret(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION private.get_rate_refresh_hmac_config()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_raw text;
BEGIN
  SELECT private.get_vault_secret('rate_refresh_hmac') INTO v_raw;
  IF v_raw IS NULL OR pg_catalog.btrim(v_raw) = '' THEN
    RAISE EXCEPTION 'rate refresh HMAC secret is not configured in Vault';
  END IF;
  RETURN v_raw::jsonb;
END;
$$;

REVOKE ALL ON FUNCTION private.get_rate_refresh_hmac_config() FROM PUBLIC;

-- ----------------------------------------------------------------------------
-- Signer: enqueue one HMAC-signed request into pg_net
-- ----------------------------------------------------------------------------
-- The controlled search_path lets pgcrypto resolve whether it lives in the
-- `extensions` schema (Supabase default) or `public`. All project objects are
-- schema-qualified.
CREATE OR REPLACE FUNCTION private.enqueue_rate_refresh()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'pg_catalog, extensions, public'
AS $$
DECLARE
  v_project_url text;
  v_config jsonb;
  v_active text;
  v_secret text;
  v_timestamp bigint;
  v_nonce text;
  v_body text := '{}';
  v_message text;
  v_signature text;
BEGIN
  v_project_url := private.get_vault_secret('social_vault_project_url');
  IF v_project_url IS NULL OR pg_catalog.btrim(v_project_url) = '' THEN
    RAISE EXCEPTION 'social_vault_project_url is not configured in Vault';
  END IF;

  v_config := private.get_rate_refresh_hmac_config();
  v_active := v_config ->> 'active';
  v_secret := v_config -> 'keys' ->> v_active;

  IF v_active IS NULL OR v_secret IS NULL OR pg_catalog.length(v_secret) < 32 THEN
    RAISE EXCEPTION 'rate refresh HMAC config is invalid';
  END IF;

  v_timestamp := extract(epoch FROM pg_catalog.clock_timestamp())::bigint;
  v_nonce := pg_catalog.encode(gen_random_bytes(16), 'hex');
  v_message := v_timestamp::text || '.' || v_nonce || '.' || v_body;
  v_signature := pg_catalog.encode(
    hmac(
      pg_catalog.convert_to(v_message, 'UTF8'),
      pg_catalog.convert_to(v_secret, 'UTF8'),
      'sha256'
    ),
    'hex'
  );

  RETURN net.http_post(
    url := pg_catalog.rtrim(v_project_url, '/') || '/functions/v1/refresh-market-rate',
    headers := pg_catalog.jsonb_build_object(
      'Content-Type', 'application/json',
      'x-timestamp', v_timestamp::text,
      'x-nonce', v_nonce,
      'x-signature', v_signature
    ),
    body := v_body::jsonb,
    timeout_milliseconds := 10000
  );
END;
$$;

REVOKE ALL ON FUNCTION private.enqueue_rate_refresh() FROM PUBLIC;

-- ----------------------------------------------------------------------------
-- Verifier-side helpers, exposed only to service_role (Edge Function)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_rate_refresh_hmac_config()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.get_rate_refresh_hmac_config();
$$;

REVOKE ALL ON FUNCTION public.get_rate_refresh_hmac_config()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_rate_refresh_hmac_config() TO service_role;

CREATE OR REPLACE FUNCTION public.consume_rate_refresh_nonce(
  p_nonce text,
  p_expires_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_rows integer;
BEGIN
  INSERT INTO private.rate_refresh_nonces (nonce, expires_at)
  VALUES (p_nonce, p_expires_at)
  ON CONFLICT (nonce) DO NOTHING;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_rate_refresh_nonce(text, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_rate_refresh_nonce(text, timestamptz)
  TO service_role;

CREATE OR REPLACE FUNCTION public.record_binance_rate(
  p_rate numeric,
  p_fetched_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_rate IS NULL OR p_rate <> p_rate OR p_rate <= 0 OR p_fetched_at IS NULL THEN
    RAISE EXCEPTION 'Invalid Binance rate';
  END IF;

  UPDATE public.market_rates
  SET live_usdt_usd = p_rate,
      live_fetched_at = p_fetched_at,
      live_source = 'binance'
  WHERE id = 1
    AND (live_fetched_at IS NULL OR live_fetched_at < p_fetched_at);

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.record_binance_rate(numeric, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_binance_rate(numeric, timestamptz)
  TO service_role;

-- ============================================================================
-- OPERATIONAL STEPS (do not run without separate approval)
-- ============================================================================
-- 1. Vault (Owner, dashboard/SQL; never committed):
--    select vault.create_secret('https://<project-ref>.supabase.co',
--                               'social_vault_project_url');
--    select vault.create_secret(
--      '{"active":"v1","keys":{"v1":"<32-byte-random-base64>"}}',
--      'rate_refresh_hmac');
--
-- 2. After the Edge Function is deployed and one manual invocation passes:
--    select cron.schedule(
--      'rate-refresh-every-5-minutes',
--      '*/5 * * * *',
--      $$select private.enqueue_rate_refresh();$$);
--
-- 3. Nonce cleanup:
--    select cron.schedule(
--      'rate-refresh-nonce-cleanup',
--      '*/15 * * * *',
--      $$delete from private.rate_refresh_nonces where expires_at < now();$$);
-- ============================================================================
