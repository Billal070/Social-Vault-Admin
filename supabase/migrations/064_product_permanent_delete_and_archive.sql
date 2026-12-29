-- ============================================================================
-- Migration 064: Safe Product Permanent Delete & Archive (Owner-only RPCs)
-- ============================================================================
-- Business rules:
--   * A product may be PERMANENTLY deleted only when nothing historical or
--     operational references it: order_items, vault_items (legacy inventory),
--     inventory_sync_sources, and active fulfillment jobs (pending/processing)
--     reached through order_items.
--   * product_images, product_specs, product_internal_configs and
--     product_stock_adjustments cascade with the product. Any stock
--     adjustment linked to an order implies an order exists, which already
--     blocks deletion — so every remaining adjustment is an Owner-only
--     initial/manual record that is safe to remove with the product.
--   * The eligibility decision and the DELETE run in ONE transaction with the
--     product row locked FOR UPDATE, so a checkout that is debiting the same
--     product either finishes first (new order_item blocks deletion) or waits
--     and finds the product gone. No reference can appear between the check
--     and the delete.
--   * Archiving reuses the existing product_status architecture
--     (status = 'archived'): the Buyer catalog selects only
--     active/out_of_stock rows and checkout_create_order() only accepts
--     status = 'active', so archived products disappear from the storefront
--     and can never be purchased while every historical record stays intact.
--   * Both RPCs are Owner-only: is_authorized_owner_caller() + an explicit
--     active-Owner profile check, EXECUTE granted to service_role only
--     (called by /api/admin/* after requireOwnerSession).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Eligibility report (read-only; also drives the Admin confirmation dialog)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.owner_get_product_delete_eligibility(
  p_product_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_exists boolean;
  v_order_items integer;
  v_vault_items integer;
  v_sync_sources integer;
  v_active_jobs integer;
  v_active_detail text;
  v_adjustments integer;
  v_can boolean := true;
  v_blockers jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.is_authorized_owner_caller() THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.products p WHERE p.id = p_product_id)
  INTO v_exists;
  IF NOT v_exists THEN
    RAISE EXCEPTION 'Product not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT
    (SELECT count(*) FROM public.order_items oi WHERE oi.product_id = p_product_id),
    (SELECT count(*) FROM public.vault_items vi WHERE vi.product_id = p_product_id),
    (SELECT count(*) FROM public.inventory_sync_sources s WHERE s.target_product_id = p_product_id),
    (
      SELECT count(*)
      FROM public.fulfillment_jobs fj
      JOIN public.order_items oi ON oi.order_id = fj.order_id
      WHERE oi.product_id = p_product_id
        AND fj.status IN ('pending', 'processing')
    ),
    (
      SELECT count(*)
      FROM public.product_stock_adjustments sa
      WHERE sa.product_id = p_product_id
    )
  INTO v_order_items, v_vault_items, v_sync_sources, v_active_jobs, v_adjustments;

  IF v_active_jobs > 0 THEN
    v_can := false;
    v_blockers := v_blockers || jsonb_build_object(
      'code', 'ACTIVE_OPERATION',
      'message', 'A fulfillment job is pending or processing for this product. Wait for it to finish (or fail) before deleting.'
    );
  END IF;

  IF v_order_items > 0 THEN
    v_can := false;
    v_blockers := v_blockers || jsonb_build_object(
      'code', 'ORDER_HISTORY',
      'message', 'This product appears in ' || v_order_items || ' historical order item(s). Order history, refunds and delivery records must stay intact, so the product cannot be permanently deleted.'
    );
  END IF;

  IF v_vault_items > 0 THEN
    v_can := false;
    v_blockers := v_blockers || jsonb_build_object(
      'code', 'LEGACY_INVENTORY',
      'message', 'The legacy credential vault still references this product (' || v_vault_items || ' row(s)). Historical inventory records are preserved read-only and block deletion.'
    );
  END IF;

  IF v_sync_sources > 0 THEN
    v_can := false;
    v_blockers := v_blockers || jsonb_build_object(
      'code', 'SYNC_SOURCE',
      'message', 'A Google Sheets sync source targets this product. Remove or retarget the sync source first, or archive the product instead.'
    );
  END IF;

  IF v_active_jobs = 0 AND v_order_items = 0 AND v_vault_items = 0 AND v_sync_sources = 0 THEN
    v_active_detail := NULL;
  END IF;

  RETURN jsonb_build_object(
    'canPermanentlyDelete', v_can,
    'blockers', v_blockers,
    'orderItemCount', v_order_items,
    'vaultItemCount', v_vault_items,
    'syncSourceCount', v_sync_sources,
    'activeJobCount', v_active_jobs,
    'stockAdjustmentCount', v_adjustments
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Permanent delete (transactional, race-safe, cascades display content)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.owner_delete_product(
  p_product_id uuid,
  p_actor_user_id uuid,
  p_expected_title text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_product public.products%ROWTYPE;
  v_order_items integer;
  v_vault_items integer;
  v_sync_sources integer;
  v_active_jobs integer;
  v_image_paths text[] := ARRAY[]::text[];
  v_path record;
BEGIN
  IF p_actor_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = p_actor_user_id AND p.role = 'owner' AND p.standing = 'active'
  ) THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_authorized_owner_caller() THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  -- Lock the product row first: a concurrent checkout (which locks the same
  -- row before inserting order_items) serializes against this transaction.
  SELECT * INTO v_product
  FROM public.products
  WHERE id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found.' USING ERRCODE = 'P0002';
  END IF;

  IF p_expected_title IS NULL OR pg_catalog.btrim(p_expected_title) <> v_product.title THEN
    RAISE EXCEPTION 'The typed product name does not match. Permanent deletion was not performed.'
      USING ERRCODE = '22023';
  END IF;

  -- Re-check every protected dependency INSIDE the locked transaction.
  SELECT
    (SELECT count(*) FROM public.order_items oi WHERE oi.product_id = p_product_id),
    (SELECT count(*) FROM public.vault_items vi WHERE vi.product_id = p_product_id),
    (SELECT count(*) FROM public.inventory_sync_sources s WHERE s.target_product_id = p_product_id),
    (
      SELECT count(*)
      FROM public.fulfillment_jobs fj
      JOIN public.order_items oi ON oi.order_id = fj.order_id
      WHERE oi.product_id = p_product_id
        AND fj.status IN ('pending', 'processing')
    )
  INTO v_order_items, v_vault_items, v_sync_sources, v_active_jobs;

  IF v_active_jobs > 0 THEN
    RAISE EXCEPTION 'Deletion blocked: a fulfillment job is pending or processing for this product.'
      USING ERRCODE = 'P0003';
  END IF;
  IF v_order_items > 0 THEN
    RAISE EXCEPTION 'Deletion blocked: this product is referenced by historical order items.'
      USING ERRCODE = 'P0003';
  END IF;
  IF v_vault_items > 0 THEN
    RAISE EXCEPTION 'Deletion blocked: the legacy credential vault still references this product.'
      USING ERRCODE = 'P0003';
  END IF;
  IF v_sync_sources > 0 THEN
    RAISE EXCEPTION 'Deletion blocked: a Google Sheets sync source targets this product.'
      USING ERRCODE = 'P0003';
  END IF;

  -- Collect storage paths BEFORE the delete so the API can clean the bucket
  -- only after the database commit has succeeded.
  FOR v_path IN
    SELECT storage_path FROM public.product_images WHERE product_id = p_product_id
  LOOP
    v_image_paths := v_image_paths || v_path.storage_path;
  END LOOP;

  -- Cascades: product_images, product_specs, product_internal_configs,
  -- product_stock_adjustments (all Owner-only initial/manual rows at this
  -- point). Categories, orders, ledger, sheets mappings are untouched.
  DELETE FROM public.products WHERE id = p_product_id;

  INSERT INTO public.audit_logs (
    actor_user_id, category, action, target_entity, sensitivity, metadata
  ) VALUES (
    p_actor_user_id,
    'catalog',
    'product.permanently_deleted',
    'product:' || p_product_id,
    'elevated',
    jsonb_build_object(
      'title', v_product.title,
      'slug', v_product.slug,
      'removedImageCount', pg_catalog.array_length(v_image_paths, 1)
    )
  );

  RETURN jsonb_build_object(
    'deleted', true,
    'removedImagePaths', to_jsonb(v_image_paths)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Safe archive (reuses the existing product_status architecture)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.owner_archive_product(
  p_product_id uuid,
  p_actor_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_product public.products%ROWTYPE;
  v_already boolean := false;
BEGIN
  IF p_actor_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = p_actor_user_id AND p.role = 'owner' AND p.standing = 'active'
  ) THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_authorized_owner_caller() THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_product
  FROM public.products
  WHERE id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_product.status = 'archived' THEN
    v_already := true;
  ELSE
    UPDATE public.products
    SET status = 'archived'
    WHERE id = p_product_id;
  END IF;

  INSERT INTO public.audit_logs (
    actor_user_id, category, action, target_entity, sensitivity, metadata
  ) VALUES (
    p_actor_user_id,
    'catalog',
    'product.archived',
    'product:' || p_product_id,
    'standard',
    jsonb_build_object(
      'title', v_product.title,
      'previousStatus', v_product.status,
      'alreadyArchived', v_already
    )
  );

  RETURN jsonb_build_object('archived', true, 'alreadyArchived', v_already);
END;
$$;

-- Owner-only: callable by the Admin Next.js server (service_role after
-- requireOwnerSession). Direct buyer/anon access is revoked.
REVOKE ALL ON FUNCTION public.owner_get_product_delete_eligibility(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.owner_delete_product(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.owner_archive_product(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_get_product_delete_eligibility(uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.owner_delete_product(uuid, uuid, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.owner_archive_product(uuid, uuid)
  TO service_role;
