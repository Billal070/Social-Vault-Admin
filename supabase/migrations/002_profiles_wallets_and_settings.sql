-- ============================================================================
-- Migration 002: Profiles, Single-Owner Guard, USD Wallets & Platform Settings
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  email text NOT NULL,
  display_name text NOT NULL DEFAULT '',
  role public.user_role NOT NULL DEFAULT 'buyer',
  standing public.customer_standing NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

-- Enforce single Owner/Super Admin at launch
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_single_owner
  ON public.profiles (role)
  WHERE role = 'owner';

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_email_lower_unique
  ON public.profiles (lower(btrim(email)));

DROP TRIGGER IF EXISTS trg_profiles_touch_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_touch_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- Prevent buyers or client sessions from escalating role, standing, or email.
-- SECURITY INVOKER: current_user reflects the true invoking database role.
-- Reads both request.jwt.claim.role and request.jwt.claims JSON (PostgREST v12+).
CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_jwt_role text;
  v_claims_text text;
BEGIN
  v_jwt_role := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
  v_claims_text := NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '');
  IF v_jwt_role IS NULL AND v_claims_text IS NOT NULL THEN
    v_jwt_role := NULLIF(v_claims_text::jsonb ->> 'role', '');
  END IF;

  -- Allow ONLY verified PostgREST service_role OR direct DB admin sessions (SQL Editor/migrations)
  -- Never allow authenticated/anon HTTP sessions to bypass privileged column checks.
  IF (current_user = 'service_role' AND v_jwt_role = 'service_role')
     OR (
       current_user IN ('postgres', 'supabase_admin')
       AND session_user IN ('postgres', 'supabase_admin')
       AND v_jwt_role IS NULL
       AND v_claims_text IS NULL
     ) THEN
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Modifying profiles.role from client sessions is forbidden.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.standing IS DISTINCT FROM OLD.standing THEN
    RAISE EXCEPTION 'Modifying profiles.standing requires Owner authorization.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'Modifying profiles.email directly is forbidden.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_guard_privileged ON public.profiles;
CREATE TRIGGER trg_profiles_guard_privileged
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_privileged_columns();

-- USD-only Wallet Balance (stored strictly as non-negative integer cents)
CREATE TABLE IF NOT EXISTS public.wallets (
  user_id uuid PRIMARY KEY REFERENCES public.profiles (id) ON DELETE CASCADE,
  balance_usd_cents bigint NOT NULL DEFAULT 0 CHECK (balance_usd_cents >= 0),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

DROP TRIGGER IF EXISTS trg_wallets_touch_updated_at ON public.wallets;
CREATE TRIGGER trg_wallets_touch_updated_at
  BEFORE UPDATE ON public.wallets
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- Auto-provision profile (strictly buyer) + zero-balance USD wallet on auth.users signup
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_display_name text;
BEGIN
  v_display_name := COALESCE(
    NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data ->> 'display_name'), ''),
    pg_catalog.split_part(COALESCE(NEW.email, 'buyer'), '@', 1)
  );

  INSERT INTO public.profiles (id, email, display_name, role, standing)
  VALUES (NEW.id, COALESCE(NEW.email, ''), v_display_name, 'buyer', 'active')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.wallets (user_id, balance_usd_cents)
  VALUES (NEW.id, 0)
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();

-- Singleton Platform Settings (Owner-only direct access; safe subset via RPC)
CREATE TABLE IF NOT EXISTS public.platform_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  marketplace_name text NOT NULL DEFAULT 'Social Vault',
  support_email text NOT NULL DEFAULT 'support@socialvault.example',
  timezone text NOT NULL DEFAULT 'UTC',
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  accepted_crypto_assets text NOT NULL DEFAULT 'USDT (TRC20), USDT (ERC20), BTC, ETH, LTC',
  min_crypto_deposit_usd integer NOT NULL DEFAULT 10 CHECK (min_crypto_deposit_usd >= 1),
  max_crypto_deposit_usd integer NOT NULL DEFAULT 5000 CHECK (max_crypto_deposit_usd >= min_crypto_deposit_usd),
  default_credential_delimiter text NOT NULL DEFAULT '|' CHECK (default_credential_delimiter IN (':', '|', ';')),
  default_warranty_hours integer NOT NULL DEFAULT 24 CHECK (default_warranty_hours >= 0 AND default_warranty_hours <= 720),
  private_file_retention_days integer NOT NULL DEFAULT 30 CHECK (private_file_retention_days >= 1 AND private_file_retention_days <= 365),
  google_sheets_sync_enabled boolean NOT NULL DEFAULT false,
  owner_display_name text NOT NULL DEFAULT 'Marketplace Owner',
  owner_email text NOT NULL DEFAULT 'owner@socialvault.example',
  session_timeout_minutes integer NOT NULL DEFAULT 60 CHECK (session_timeout_minutes >= 15 AND session_timeout_minutes <= 1440),
  optional_two_factor_enabled boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

DROP TRIGGER IF EXISTS trg_platform_settings_touch_updated_at ON public.platform_settings;
CREATE TRIGGER trg_platform_settings_touch_updated_at
  BEFORE UPDATE ON public.platform_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

INSERT INTO public.platform_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;
