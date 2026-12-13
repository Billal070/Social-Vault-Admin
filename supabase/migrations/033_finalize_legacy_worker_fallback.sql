-- ============================================================================
-- Migration 033: Keep a legacy worker delivery file when child orders exist
-- ============================================================================
-- Deployment-order safety only. The new platform worker passes a null storage
-- path and records one artifact per Delivery Type. An older worker that still
-- passes a single path keeps its existing delivery record.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.finalize_order_fulfillment(
  p_job_id uuid,
  p_lease_token uuid,
  p_storage_path text,
  p_file_name text,
  p_size_bytes bigint,
  p_sha256_checksum text,
  p_retention_days integer DEFAULT 30
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_job public.fulfillment_jobs%ROWTYPE;
  v_order public.orders%ROWTYPE;
BEGIN
  SELECT * INTO v_job
  FROM public.fulfillment_jobs fj
  WHERE fj.id = p_job_id
    AND fj.status = 'processing'
    AND fj.lease_token = p_lease_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = v_job.order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_job.job_type IN ('initial_order', 'dispute_replacement') THEN
    IF v_job.job_type = 'initial_order' AND EXISTS (
      SELECT 1 FROM public.platform_child_orders pco
      WHERE pco.parent_order_id = v_order.id
    ) THEN
      -- The worker stored one private_delivery_files row per Delivery Type and
      -- only calls this function once every child order is delivered.
            -- Backward compatibility: a worker deployed before per-type artifacts
      -- passes one storage path. Never drop its delivery file.
      IF p_storage_path IS NOT NULL THEN
        INSERT INTO public.private_delivery_files (
          order_id, buyer_user_id, delivery_version, storage_bucket, storage_path,
          file_name, size_bytes, sha256_checksum, expires_at
        )
        VALUES (
          v_order.id, v_order.user_id, v_job.delivery_version, 'private-deliveries',
          p_storage_path, p_file_name, p_size_bytes, p_sha256_checksum,
          pg_catalog.now() + pg_catalog.make_interval(days => GREATEST(1, COALESCE(p_retention_days, 30)))
        )
        ON CONFLICT (order_id, delivery_version) WHERE delivery_type_id IS NULL DO UPDATE
        SET
          storage_path = EXCLUDED.storage_path,
          file_name = EXCLUDED.file_name,
          size_bytes = EXCLUDED.size_bytes,
          sha256_checksum = EXCLUDED.sha256_checksum,
          revoked_at = NULL,
          expires_at = EXCLUDED.expires_at;
      END IF;

      UPDATE public.vault_items vi
      SET status = 'delivered'
      WHERE vi.id IN (
        SELECT a.vault_item_id
        FROM public.order_item_allocations a
        JOIN public.order_items oi ON oi.id = a.order_item_id
        LEFT JOIN public.platform_child_orders pco ON pco.id = oi.child_order_id
        WHERE a.order_id = v_order.id
          AND (oi.child_order_id IS NULL OR pco.delivery_status = 'delivered')
      )
        AND vi.status = 'reserved';

      IF NOT EXISTS (
        SELECT 1 FROM public.platform_child_orders pco
        WHERE pco.parent_order_id = v_order.id
          AND pco.delivery_status <> 'delivered'
      ) THEN
        UPDATE public.orders
        SET fulfillment_status = CASE
          WHEN v_job.job_type = 'dispute_replacement' THEN 'replaced'::public.order_fulfillment_status
          ELSE 'delivered'::public.order_fulfillment_status
        END
        WHERE id = v_order.id;
      END IF;
    ELSE
      -- Legacy single-file behavior, unchanged.
      INSERT INTO public.private_delivery_files (
        order_id,
        buyer_user_id,
        delivery_version,
        storage_bucket,
        storage_path,
        file_name,
        size_bytes,
        sha256_checksum,
        expires_at
      )
      VALUES (
        v_order.id,
        v_order.user_id,
        v_job.delivery_version,
        'private-deliveries',
        p_storage_path,
        p_file_name,
        p_size_bytes,
        p_sha256_checksum,
        pg_catalog.now() + pg_catalog.make_interval(days => GREATEST(1, COALESCE(p_retention_days, 30)))
      )
      ON CONFLICT (order_id, delivery_version) WHERE delivery_type_id IS NULL DO UPDATE
      SET
        storage_path = EXCLUDED.storage_path,
        file_name = EXCLUDED.file_name,
        size_bytes = EXCLUDED.size_bytes,
        sha256_checksum = EXCLUDED.sha256_checksum,
        revoked_at = NULL,
        expires_at = EXCLUDED.expires_at;

      UPDATE public.vault_items vi
      SET status = 'delivered'
      WHERE vi.id IN (
        SELECT a.vault_item_id
        FROM public.order_item_allocations a
        WHERE a.order_id = v_order.id
      )
        AND vi.status = 'reserved';

      UPDATE public.orders
      SET fulfillment_status = CASE
        WHEN v_job.job_type = 'dispute_replacement' THEN 'replaced'::public.order_fulfillment_status
        ELSE 'delivered'::public.order_fulfillment_status
      END
      WHERE id = v_order.id;
    END IF;
  END IF;

  UPDATE public.fulfillment_jobs
  SET
    status = 'completed',
    storage_object_path = COALESCE(p_storage_path, storage_object_path),
    last_error = NULL,
    completed_at = pg_catalog.now(),
    lease_token = NULL,
    lease_expires_at = NULL
  WHERE id = v_job.id;

  RETURN true;
END;
$$;
