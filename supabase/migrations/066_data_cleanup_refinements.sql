-- ============================================================================
-- Migration 066: Clear Data refinements (Owner wallet reset + immutable audit)
-- ============================================================================
-- * Wallet category resets every wallet balance (including Owner test balance)
--   to zero alongside removing wallet ledger history. Owner identity is intact.
-- * Buyer-account cleanup removes non-Owner audit entries before profiles so the
--   audit_logs ON DELETE SET NULL FK never triggers the immutability guard.
-- * Audit-log cleanup preserves data_cleanup.* operation trail entries.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.data_cleanup_preview_internal(p_categories text[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_all text[] := ARRAY['buyer_accounts','products','orders','wallet','deposits','support','notifications','fulfillment','coupons','audit_logs'];
  v_cats text[];
  v_buyer boolean; v_products boolean; v_orders boolean; v_wallet boolean; v_deposits boolean;
  v_support boolean; v_notifications boolean; v_fulfillment boolean; v_coupons boolean; v_audit boolean;
  v_counts jsonb; v_paths jsonb; v_buckets jsonb; v_owner uuid; v_owner_wallet jsonb; v_unlinked integer := 0;
BEGIN
  IF p_categories IS NULL OR cardinality(p_categories) = 0 THEN
    RAISE EXCEPTION 'Select at least one cleanup category.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_categories) c WHERE c <> ALL(v_all)) THEN
    RAISE EXCEPTION 'Unknown cleanup category.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(array_agg(DISTINCT c), ARRAY[]::text[]) INTO v_cats FROM unnest(p_categories) c;
  v_buyer := 'buyer_accounts' = ANY(v_cats);
  v_products := 'products' = ANY(v_cats);
  v_orders := 'orders' = ANY(v_cats);
  v_wallet := 'wallet' = ANY(v_cats);
  v_deposits := 'deposits' = ANY(v_cats);
  v_support := 'support' = ANY(v_cats);
  v_notifications := 'notifications' = ANY(v_cats);
  v_fulfillment := 'fulfillment' = ANY(v_cats);
  v_coupons := 'coupons' = ANY(v_cats);
  v_audit := 'audit_logs' = ANY(v_cats);
  SELECT count(*) INTO v_unlinked FROM public.inventory_sync_sources WHERE v_products AND target_product_id IS NOT NULL;

  v_counts := jsonb_build_object(
    'profiles', CASE WHEN v_buyer THEN (SELECT count(*) FROM public.profiles WHERE role <> 'owner'::public.user_role) ELSE 0 END,
    'wallets', CASE WHEN v_buyer THEN (SELECT count(*) FROM public.wallets w JOIN public.profiles p ON p.id = w.user_id WHERE p.role <> 'owner'::public.user_role) ELSE 0 END,
    'wallet_balances_reset', CASE WHEN v_wallet THEN (SELECT count(*) FROM public.wallets WHERE balance_usd_cents <> 0) ELSE 0 END,
    'wallet_transactions', CASE WHEN v_wallet THEN (SELECT count(*) FROM public.wallet_transactions) ELSE (
      SELECT count(*) FROM public.wallet_transactions wt
      WHERE (v_orders AND (wt.order_id IS NOT NULL OR wt.dispute_id IS NOT NULL))
         OR (v_deposits AND wt.deposit_request_id IN (SELECT id FROM public.crypto_deposit_requests))
    ) END,
    'orders', CASE WHEN v_orders THEN (SELECT count(*) FROM public.orders) ELSE 0 END,
    'order_items', CASE WHEN v_orders THEN (SELECT count(*) FROM public.order_items) ELSE 0 END,
    'platform_child_orders', CASE WHEN v_orders THEN (SELECT count(*) FROM public.platform_child_orders) ELSE 0 END,
    'order_refunds', CASE
      WHEN v_orders THEN (SELECT count(*) FROM public.order_refunds)
      WHEN v_wallet THEN (SELECT count(*) FROM public.order_refunds WHERE wallet_transaction_id IS NOT NULL)
      WHEN v_deposits THEN (SELECT count(*) FROM public.order_refunds WHERE wallet_transaction_id IN (SELECT id FROM public.wallet_transactions WHERE deposit_request_id IN (SELECT id FROM public.crypto_deposit_requests)))
      ELSE 0 END,
    'disputes', CASE WHEN v_orders THEN (SELECT count(*) FROM public.disputes) ELSE 0 END,
    'order_item_allocations', CASE WHEN v_orders OR v_fulfillment OR v_products THEN (SELECT count(*) FROM public.order_item_allocations) ELSE 0 END,
    'delivery_row_reservations', CASE WHEN v_orders OR v_fulfillment THEN (SELECT count(*) FROM public.delivery_row_reservations) ELSE 0 END,
    'private_delivery_files', CASE WHEN v_orders OR v_fulfillment THEN (SELECT count(*) FROM public.private_delivery_files) ELSE 0 END,
    'fulfillment_jobs', CASE WHEN v_orders OR v_fulfillment THEN (SELECT count(*) FROM public.fulfillment_jobs) ELSE 0 END,
    'vault_items', CASE WHEN v_fulfillment OR v_products THEN (SELECT count(*) FROM public.vault_items) ELSE 0 END,
    'vault_item_secrets', CASE WHEN v_fulfillment OR v_products THEN (SELECT count(*) FROM public.vault_item_secrets) ELSE 0 END,
    'coupon_redemptions', CASE WHEN v_coupons OR v_orders THEN (SELECT count(*) FROM public.coupon_redemptions) ELSE 0 END,
    'coupons', CASE WHEN v_coupons THEN (SELECT count(*) FROM public.coupons) ELSE 0 END,
    'notifications', CASE WHEN v_notifications THEN (SELECT count(*) FROM public.notifications) WHEN v_buyer THEN (SELECT count(*) FROM public.notifications n WHERE n.user_id IN (SELECT id FROM public.profiles WHERE role <> 'owner'::public.user_role)) ELSE 0 END,
    'admin_notifications', CASE WHEN v_notifications THEN (SELECT count(*) FROM public.admin_notifications) ELSE 0 END,
    'support_tickets', CASE WHEN v_support THEN (SELECT count(*) FROM public.support_tickets) ELSE 0 END,
    'ticket_messages', CASE WHEN v_support THEN (SELECT count(*) FROM public.ticket_messages) ELSE 0 END,
    'ticket_events', CASE WHEN v_support THEN (SELECT count(*) FROM public.ticket_events) ELSE 0 END,
    'ticket_attachments', CASE WHEN v_support THEN (SELECT count(*) FROM public.ticket_attachments) ELSE 0 END,
    'deposit_cancellations', CASE WHEN v_deposits THEN (SELECT count(*) FROM public.deposit_cancellations) WHEN v_buyer THEN (SELECT count(*) FROM public.deposit_cancellations dc WHERE dc.user_id IN (SELECT id FROM public.profiles WHERE role <> 'owner'::public.user_role)) ELSE 0 END,
    'crypto_deposit_requests', CASE WHEN v_deposits THEN (SELECT count(*) FROM public.crypto_deposit_requests) ELSE 0 END,
    'deposit_quotes', CASE WHEN v_deposits THEN (SELECT count(*) FROM public.deposit_quotes) WHEN v_buyer THEN (SELECT count(*) FROM public.deposit_quotes q WHERE q.user_id IN (SELECT id FROM public.profiles WHERE role <> 'owner'::public.user_role)) ELSE 0 END,
    'products', CASE WHEN v_products THEN (SELECT count(*) FROM public.products) ELSE 0 END,
    'categories', CASE WHEN v_products THEN (SELECT count(*) FROM public.categories) ELSE 0 END,
    'product_images', CASE WHEN v_products THEN (SELECT count(*) FROM public.product_images) ELSE 0 END,
    'product_specs', CASE WHEN v_products THEN (SELECT count(*) FROM public.product_specs) ELSE 0 END,
    'product_internal_configs', CASE WHEN v_products THEN (SELECT count(*) FROM public.product_internal_configs) ELSE 0 END,
    'product_stock_adjustments', CASE WHEN v_products THEN (SELECT count(*) FROM public.product_stock_adjustments) ELSE 0 END,
    'audit_logs', (
      SELECT count(*) FROM public.audit_logs a
      WHERE (v_audit AND a.action NOT LIKE 'data_cleanup.%')
         OR (v_buyer AND a.action NOT LIKE 'data_cleanup.%'
             AND a.actor_user_id IN (SELECT id FROM public.profiles WHERE role <> 'owner'::public.user_role))
    ),
    'inventory_sync_sources_unlinked', v_unlinked
  );

  WITH raw_paths AS (
    SELECT 'product-images'::text AS bucket, storage_path AS path FROM public.product_images WHERE v_products AND storage_path IS NOT NULL
    UNION SELECT 'category-images', image_path FROM public.categories WHERE v_products AND image_path IS NOT NULL
    UNION SELECT coalesce(storage_bucket,'private-deliveries'), storage_path FROM public.private_delivery_files WHERE (v_orders OR v_fulfillment) AND storage_path IS NOT NULL
    UNION SELECT 'private-deliveries', storage_path FROM public.delivery_row_reservations WHERE (v_orders OR v_fulfillment) AND storage_path IS NOT NULL
    UNION SELECT 'private-deliveries', storage_object_path FROM public.fulfillment_jobs WHERE (v_orders OR v_fulfillment) AND storage_object_path IS NOT NULL
    UNION SELECT 'support-attachments', storage_path FROM public.ticket_attachments WHERE v_support AND storage_path IS NOT NULL
    UNION SELECT 'deposit-proofs', proof_storage_path FROM public.crypto_deposit_requests WHERE v_deposits AND proof_storage_path IS NOT NULL
  ), deduped AS (SELECT DISTINCT bucket, path FROM raw_paths WHERE path IS NOT NULL),
  with_sizes AS (
    SELECT d.bucket, d.path, coalesce((o.metadata->>'size')::bigint, 0)::bigint AS "sizeBytes"
    FROM deduped d LEFT JOIN storage.objects o ON o.bucket_id = d.bucket AND o.name = d.path
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('bucket', bucket, 'path', path, 'sizeBytes', "sizeBytes") ORDER BY bucket, path), '[]'::jsonb)
  INTO v_paths FROM with_sizes;

  SELECT coalesce(jsonb_agg(jsonb_build_object('bucket', bucket, 'files', files, 'bytes', bytes) ORDER BY bucket), '[]'::jsonb)
  INTO v_buckets FROM (
    SELECT p->>'bucket' AS bucket, count(*)::int AS files, coalesce(sum((p->>'sizeBytes')::bigint), 0) AS bytes
    FROM jsonb_array_elements(v_paths) p GROUP BY p->>'bucket'
  ) b;

  SELECT id INTO v_owner FROM public.profiles WHERE role = 'owner'::public.user_role LIMIT 1;
  IF v_owner IS NOT NULL THEN
    SELECT jsonb_build_object(
      'profileExists', true,
      'balanceUsdCents', coalesce((SELECT balance_usd_cents FROM public.wallets WHERE user_id = v_owner), 0),
      'transactionCount', (SELECT count(*) FROM public.wallet_transactions WHERE user_id = v_owner),
      'willReset', v_wallet
    ) INTO v_owner_wallet;
  ELSE
    v_owner_wallet := jsonb_build_object('profileExists', false, 'balanceUsdCents', 0, 'transactionCount', 0, 'willReset', false);
  END IF;

  RETURN jsonb_build_object(
    'categories', to_jsonb(v_cats),
    'counts', v_counts,
    'storage', jsonb_build_object(
      'files', (SELECT count(*) FROM jsonb_array_elements(v_paths)),
      'bytes', (SELECT coalesce(sum((p->>'sizeBytes')::bigint), 0) FROM jsonb_array_elements(v_paths) p),
      'buckets', v_buckets,
      'paths', v_paths
    ),
    'preserved', jsonb_build_object(
      'ownerProfiles', (SELECT count(*) FROM public.profiles WHERE role = 'owner'::public.user_role),
      'ownerWallet', v_owner_wallet,
      'platformSettings', (SELECT count(*) FROM public.platform_settings),
      'depositSettings', (SELECT count(*) FROM public.deposit_settings),
      'depositPaymentMethods', (SELECT count(*) FROM public.deposit_payment_methods),
      'marketRates', (SELECT count(*) FROM public.market_rates),
      'deliveryTypes', (SELECT count(*) FROM public.delivery_types),
      'inventorySyncSources', (SELECT count(*) FROM public.inventory_sync_sources),
      'depositQrAndLogoBuckets', jsonb_build_object('objects', (SELECT count(*) FROM storage.objects WHERE bucket_id IN ('deposit-qr','deposit-logos')))
    ),
    'unlinked', jsonb_build_object('inventory_sync_sources', v_unlinked),
    'warnings', (
      SELECT coalesce(jsonb_agg(w), '[]'::jsonb) FROM (
        SELECT 'Products cannot be permanently removed while historical order items exist. Include Orders & Commerce.'::text AS w
        WHERE v_products AND NOT v_orders AND EXISTS (SELECT 1 FROM public.order_items)
        UNION ALL
        SELECT 'Buyer accounts require their dependent orders, deposits, support, wallet, fulfillment and coupon records to be selected too, otherwise the delete is rejected and rolled back.'::text
        WHERE v_buyer AND NOT (v_orders AND v_deposits AND v_support AND v_wallet AND v_fulfillment AND v_coupons AND v_notifications)
      ) ww
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.data_cleanup_preview_internal(text[]) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.owner_data_cleanup_execute(
  p_actor_user_id uuid, p_mode text, p_categories text[], p_confirmation text,
  p_auth_user_ids uuid[] DEFAULT ARRAY[]::uuid[]
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_full text[] := ARRAY['buyer_accounts','products','orders','wallet','deposits','support','notifications','fulfillment','coupons','audit_logs'];
  v_cats text[]; v_buyer boolean; v_products boolean; v_orders boolean; v_wallet boolean; v_deposits boolean;
  v_support boolean; v_notifications boolean; v_fulfillment boolean; v_coupons boolean; v_audit boolean;
  v_preview jsonb; v_op_id uuid; v_pending_auth uuid[] := ARRAY[]::uuid[];
  v_err text; v_err_code text; v_result jsonb;
BEGIN
  IF p_actor_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = p_actor_user_id AND p.role = 'owner'::public.user_role AND p.standing = 'active'::public.customer_standing
  ) THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_authorized_owner_caller() THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;
  IF p_mode NOT IN ('selective','full_reset') THEN
    RAISE EXCEPTION 'Invalid cleanup mode.' USING ERRCODE = '22023';
  END IF;
  IF p_mode = 'full_reset' THEN
    IF p_confirmation IS DISTINCT FROM 'FULL TESTING RESET' THEN
      RAISE EXCEPTION 'Type FULL TESTING RESET to confirm the full testing reset.' USING ERRCODE = '22023';
    END IF;
    v_cats := v_full;
  ELSE
    IF p_confirmation IS DISTINCT FROM 'DELETE SELECTED DATA' THEN
      RAISE EXCEPTION 'Type DELETE SELECTED DATA to confirm selective cleanup.' USING ERRCODE = '22023';
    END IF;
    IF p_categories IS NULL OR cardinality(p_categories) = 0 THEN
      RAISE EXCEPTION 'Select at least one cleanup category.' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(p_categories) c WHERE c <> ALL(v_full)) THEN
      RAISE EXCEPTION 'Unknown cleanup category.' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(array_agg(DISTINCT c), ARRAY[]::text[]) INTO v_cats FROM unnest(p_categories) c;
  END IF;

  v_buyer := 'buyer_accounts' = ANY(v_cats);
  v_products := 'products' = ANY(v_cats);
  v_orders := 'orders' = ANY(v_cats);
  v_wallet := 'wallet' = ANY(v_cats);
  v_deposits := 'deposits' = ANY(v_cats);
  v_support := 'support' = ANY(v_cats);
  v_notifications := 'notifications' = ANY(v_cats);
  v_fulfillment := 'fulfillment' = ANY(v_cats);
  v_coupons := 'coupons' = ANY(v_cats);
  v_audit := 'audit_logs' = ANY(v_cats);

  IF v_buyer THEN
    SELECT coalesce(array_agg(u), ARRAY[]::uuid[]) INTO v_pending_auth
    FROM unnest(coalesce(p_auth_user_ids, ARRAY[]::uuid[])) u
    WHERE u IS NOT NULL AND u <> p_actor_user_id;
  END IF;

  v_preview := public.data_cleanup_preview_internal(v_cats);

  INSERT INTO public.data_cleanup_operations (mode, categories, status, initiated_by, preview, pending_auth_users)
  VALUES (p_mode, v_cats, 'running', p_actor_user_id, v_preview, v_pending_auth)
  RETURNING id INTO v_op_id;

  BEGIN
    PERFORM pg_catalog.set_config('app.data_cleanup_operation', v_op_id::text, true);

    IF v_products AND NOT v_orders AND EXISTS (SELECT 1 FROM public.order_items) THEN
      RAISE EXCEPTION 'Products cannot be permanently removed while historical order items reference them. Include Orders & Commerce in the cleanup.'
        USING ERRCODE = 'P0003';
    END IF;

    IF v_orders OR v_fulfillment OR v_products THEN
      DELETE FROM public.order_item_allocations;
    END IF;
    IF v_orders OR v_fulfillment THEN
      DELETE FROM public.delivery_row_reservations;
      DELETE FROM public.private_delivery_files;
      DELETE FROM public.fulfillment_jobs;
    END IF;
    IF v_orders THEN
      DELETE FROM public.order_refunds;
    ELSIF v_wallet THEN
      DELETE FROM public.order_refunds WHERE wallet_transaction_id IS NOT NULL;
    ELSIF v_deposits THEN
      DELETE FROM public.order_refunds WHERE wallet_transaction_id IN (
        SELECT id FROM public.wallet_transactions WHERE deposit_request_id IN (SELECT id FROM public.crypto_deposit_requests));
    END IF;
    IF v_wallet THEN
      DELETE FROM public.wallet_transactions;
      UPDATE public.wallets SET balance_usd_cents = 0 WHERE balance_usd_cents <> 0;
    ELSIF v_orders OR v_deposits THEN
      DELETE FROM public.wallet_transactions wt
      WHERE (v_orders AND (wt.order_id IS NOT NULL OR wt.dispute_id IS NOT NULL))
         OR (v_deposits AND wt.deposit_request_id IN (SELECT id FROM public.crypto_deposit_requests));
    END IF;
    IF v_orders THEN
      DELETE FROM public.disputes;
      DELETE FROM public.platform_child_orders;
      DELETE FROM public.orders;
    END IF;
    IF v_support THEN
      DELETE FROM public.ticket_attachments;
      DELETE FROM public.ticket_events;
      DELETE FROM public.ticket_messages;
      DELETE FROM public.support_tickets;
    END IF;
    IF v_deposits THEN
      DELETE FROM public.deposit_cancellations;
      DELETE FROM public.crypto_deposit_requests;
      DELETE FROM public.deposit_quotes;
    END IF;
    IF v_coupons THEN
      IF NOT v_orders THEN
        DELETE FROM public.coupon_redemptions;
      END IF;
      DELETE FROM public.coupons;
    END IF;
    IF v_fulfillment OR v_products THEN
      DELETE FROM public.vault_items;
    END IF;
    IF v_products THEN
      UPDATE public.inventory_sync_sources SET target_product_id = NULL WHERE target_product_id IS NOT NULL;
      DELETE FROM public.products;
      DELETE FROM public.categories;
    END IF;
    IF v_notifications THEN
      DELETE FROM public.admin_notifications;
      DELETE FROM public.notifications;
    ELSIF v_buyer THEN
      DELETE FROM public.notifications WHERE user_id IN (SELECT id FROM public.profiles WHERE role <> 'owner'::public.user_role);
    END IF;

    -- Immutable audit entries: remove non-cleanup logs as requested and any
    -- non-Owner actor logs before deleting buyer profiles (FK SET NULL would
    -- otherwise attempt an UPDATE blocked by the immutability trigger).
    IF v_audit OR v_buyer THEN
      DELETE FROM public.audit_logs
      WHERE action NOT LIKE 'data_cleanup.%'
        AND (
          v_audit
          OR actor_user_id IN (SELECT id FROM public.profiles WHERE role <> 'owner'::public.user_role)
        );
    END IF;

    IF v_buyer THEN
      IF NOT v_deposits THEN
        DELETE FROM public.deposit_cancellations WHERE user_id IN (SELECT id FROM public.profiles WHERE role <> 'owner'::public.user_role);
      END IF;
      DELETE FROM public.profiles WHERE role <> 'owner'::public.user_role AND id <> p_actor_user_id;
    END IF;

    PERFORM pg_catalog.set_config('app.data_cleanup_operation', '', true);

    UPDATE public.data_cleanup_operations
    SET status = 'db_completed',
        deleted_counts = coalesce(v_preview->'counts', '{}'::jsonb),
        pending_storage = coalesce(v_preview->'storage'->'paths', '[]'::jsonb),
        pending_auth_users = v_pending_auth,
        updated_at = now()
    WHERE id = v_op_id;

    INSERT INTO public.audit_logs (actor_user_id, category, action, target_entity, sensitivity, metadata)
    VALUES (p_actor_user_id, 'settings'::public.audit_event_category, 'data_cleanup.executed', 'data_cleanup:' || v_op_id,
      'critical'::public.audit_sensitivity,
      jsonb_build_object('mode', p_mode, 'categories', to_jsonb(v_cats),
        'counts', coalesce(v_preview->'counts', '{}'::jsonb),
        'storageFiles', coalesce((v_preview->'storage'->>'files')::int, 0)));
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT, v_err_code = RETURNED_SQLSTATE;
    PERFORM pg_catalog.set_config('app.data_cleanup_operation', '', true);
    UPDATE public.data_cleanup_operations
    SET status = 'failed', error_message = v_err, completed_at = now(), updated_at = now()
    WHERE id = v_op_id;
    INSERT INTO public.audit_logs (actor_user_id, category, action, target_entity, sensitivity, metadata)
    VALUES (p_actor_user_id, 'settings'::public.audit_event_category, 'data_cleanup.failed', 'data_cleanup:' || v_op_id,
      'critical'::public.audit_sensitivity,
      jsonb_build_object('mode', p_mode, 'categories', to_jsonb(v_cats), 'error', v_err, 'sqlstate', v_err_code));
  END;

  SELECT to_jsonb(o) INTO v_result FROM public.data_cleanup_operations o WHERE o.id = v_op_id;
  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.owner_data_cleanup_execute(uuid,text,text[],text,uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_data_cleanup_execute(uuid,text,text[],text,uuid[]) TO service_role;
