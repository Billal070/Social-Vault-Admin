-- ============================================================================
-- Migration 018: Require a written reason when rejecting or flagging a deposit
-- ============================================================================
-- Owner decisions on manual crypto deposits must always be explainable to the
-- buyer. This replaces the reject/flag functions so an empty or trivial note is
-- refused before any status change is written. Approval semantics unchanged.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.reject_crypto_deposit(
  p_deposit_id uuid,
  p_owner_note text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid;
  v_deposit public.crypto_deposit_requests%ROWTYPE;
BEGIN
  IF NOT public.is_authorized_owner_caller() THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  IF p_owner_note IS NULL OR pg_catalog.length(pg_catalog.btrim(p_owner_note)) < 3 THEN
    RAISE EXCEPTION 'A rejection reason is required.' USING ERRCODE = '22023';
  END IF;

  v_actor := COALESCE(
    auth.uid(),
    (SELECT p.id FROM public.profiles p WHERE p.role = 'owner' AND p.standing = 'active' LIMIT 1)
  );

  SELECT * INTO v_deposit
  FROM public.crypto_deposit_requests d
  WHERE d.id = p_deposit_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit request not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_deposit.status NOT IN ('pending_review', 'flagged') THEN
    RAISE EXCEPTION 'Deposit request cannot be rejected from status %.', v_deposit.status
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.crypto_deposit_requests
  SET
    status = 'rejected',
    owner_review_note = pg_catalog.btrim(p_owner_note),
    reviewed_by = v_actor,
    reviewed_at = pg_catalog.now()
  WHERE id = p_deposit_id;

  INSERT INTO public.audit_logs (actor_user_id, category, action, target_entity, sensitivity, metadata)
  VALUES (
    v_actor,
    'crypto_finance',
    'crypto_deposit.rejected',
    'crypto_deposit_request:' || p_deposit_id::text,
    'elevated',
    pg_catalog.jsonb_build_object('deposit_id', p_deposit_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.flag_crypto_deposit(
  p_deposit_id uuid,
  p_owner_note text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid;
  v_deposit public.crypto_deposit_requests%ROWTYPE;
BEGIN
  IF NOT public.is_authorized_owner_caller() THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  IF p_owner_note IS NULL OR pg_catalog.length(pg_catalog.btrim(p_owner_note)) < 3 THEN
    RAISE EXCEPTION 'A reason is required to flag a deposit.' USING ERRCODE = '22023';
  END IF;

  v_actor := COALESCE(
    auth.uid(),
    (SELECT p.id FROM public.profiles p WHERE p.role = 'owner' AND p.standing = 'active' LIMIT 1)
  );

  SELECT * INTO v_deposit
  FROM public.crypto_deposit_requests d
  WHERE d.id = p_deposit_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit request not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_deposit.status NOT IN ('pending_review', 'flagged') THEN
    RAISE EXCEPTION 'Deposit request cannot be flagged from status %.', v_deposit.status
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.crypto_deposit_requests
  SET
    status = 'flagged',
    owner_review_note = pg_catalog.btrim(p_owner_note),
    reviewed_by = v_actor,
    reviewed_at = pg_catalog.now()
  WHERE id = p_deposit_id;

  INSERT INTO public.audit_logs (actor_user_id, category, action, target_entity, sensitivity, metadata)
  VALUES (
    v_actor,
    'crypto_finance',
    'crypto_deposit.flagged',
    'crypto_deposit_request:' || p_deposit_id::text,
    'elevated',
    pg_catalog.jsonb_build_object('deposit_id', p_deposit_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reject_crypto_deposit(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.flag_crypto_deposit(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reject_crypto_deposit(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.flag_crypto_deposit(uuid, text) TO service_role;
