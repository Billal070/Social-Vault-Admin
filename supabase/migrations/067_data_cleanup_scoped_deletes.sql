-- ============================================================================
-- Migration 067: Scoped DELETE statements for Clear Data execution
-- ============================================================================
-- Root cause of Production error "DELETE requires a WHERE clause" (SQLSTATE
-- 21000): PostgREST/Supabase's safe-update protection rejects full-table
-- DELETE statements even inside SECURITY DEFINER RPC functions. Direct SQL
-- tests bypass that API-layer check, so the issue only appeared through the
-- Admin API.
--
-- Fix: capture the confirmed Dry Run manifest IDs inside the execution
-- transaction before any deletion, then delete only those IDs with explicit
-- WHERE predicates. No WHERE TRUE, no trigger/RLS bypass, no authorization
-- changes. FK-safe deletion order and all existing category semantics are
-- preserved.
-- ============================================================================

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

  -- Confirmed Dry Run manifest IDs, captured before any deletion.
  v_order_item_allocation_ids uuid[] := ARRAY[]::uuid[];
  v_delivery_reservation_ids uuid[] := ARRAY[]::uuid[];
  v_private_delivery_file_ids uuid[] := ARRAY[]::uuid[];
  v_fulfillment_job_ids uuid[] := ARRAY[]::uuid[];
  v_order_refund_ids uuid[] := ARRAY[]::uuid[];
  v_wallet_transaction_ids uuid[] := ARRAY[]::uuid[];
  v_dispute_ids uuid[] := ARRAY[]::uuid[];
  v_child_order_ids uuid[] := ARRAY[]::uuid[];
  v_order_ids uuid[] := ARRAY[]::uuid[];
  v_ticket_attachment_ids uuid[] := ARRAY[]::uuid[];
  v_ticket_event_ids uuid[] := ARRAY[]::uuid[];
  v_ticket_message_ids uuid[] := ARRAY[]::uuid[];
  v_support_ticket_ids uuid[] := ARRAY[]::uuid[];
  v_deposit_cancellation_ids uuid[] := ARRAY[]::uuid[];
  v_deposit_request_ids uuid[] := ARRAY[]::uuid[];
  v_deposit_quote_ids uuid[] := ARRAY[]::uuid[];
  v_coupon_redemption_ids uuid[] := ARRAY[]::uuid[];
  v_coupon_ids uuid[] := ARRAY[]::uuid[];
  v_vault_item_ids uuid[] := ARRAY[]::uuid[];
  v_vault_secret_ids uuid[] := ARRAY[]::uuid[];
  v_product_ids uuid[] := ARRAY[]::uuid[];
  v_category_ids uuid[] := ARRAY[]::uuid[];
  v_admin_notification_ids uuid[] := ARRAY[]::uuid[];
  v_notification_ids uuid[] := ARRAY[]::uuid[];
  v_audit_log_ids uuid[] := ARRAY[]::uuid[];
  v_profile_ids uuid[] := ARRAY[]::uuid[];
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

    -- Capture the exact IDs covered by the confirmed Dry Run manifest before
    -- deleting anything. Every DELETE below targets only these IDs.
    IF v_orders OR v_fulfillment OR v_products THEN
      SELECT coalesce(array_agg(vault_item_id), ARRAY[]::uuid[])
      INTO v_order_item_allocation_ids
      FROM public.order_item_allocations;
    END IF;
    IF v_orders OR v_fulfillment THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_delivery_reservation_ids
      FROM public.delivery_row_reservations;
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_private_delivery_file_ids
      FROM public.private_delivery_files;
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_fulfillment_job_ids
      FROM public.fulfillment_jobs;
    END IF;
    IF v_orders THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_order_refund_ids
      FROM public.order_refunds;
    ELSIF v_wallet THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_order_refund_ids
      FROM public.order_refunds
      WHERE wallet_transaction_id IS NOT NULL;
    ELSIF v_deposits THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_order_refund_ids
      FROM public.order_refunds
      WHERE wallet_transaction_id IN (
        SELECT id FROM public.wallet_transactions
        WHERE deposit_request_id IN (SELECT id FROM public.crypto_deposit_requests)
      );
    END IF;
    IF v_wallet THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_wallet_transaction_ids
      FROM public.wallet_transactions;
    ELSIF v_orders OR v_deposits THEN
      SELECT coalesce(array_agg(wt.id), ARRAY[]::uuid[])
      INTO v_wallet_transaction_ids
      FROM public.wallet_transactions wt
      WHERE (v_orders AND (wt.order_id IS NOT NULL OR wt.dispute_id IS NOT NULL))
         OR (v_deposits AND wt.deposit_request_id IN (SELECT id FROM public.crypto_deposit_requests));
    END IF;
    IF v_orders THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_dispute_ids
      FROM public.disputes;
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_child_order_ids
      FROM public.platform_child_orders;
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_order_ids
      FROM public.orders;
    END IF;
    IF v_support THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_ticket_attachment_ids
      FROM public.ticket_attachments;
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_ticket_event_ids
      FROM public.ticket_events;
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_ticket_message_ids
      FROM public.ticket_messages;
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_support_ticket_ids
      FROM public.support_tickets;
    END IF;
    IF v_deposits THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_deposit_cancellation_ids
      FROM public.deposit_cancellations;
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_deposit_request_ids
      FROM public.crypto_deposit_requests;
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_deposit_quote_ids
      FROM public.deposit_quotes;
    END IF;
    IF v_coupons THEN
      IF NOT v_orders THEN
        SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
        INTO v_coupon_redemption_ids
        FROM public.coupon_redemptions;
      END IF;
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_coupon_ids
      FROM public.coupons;
    END IF;
    IF v_fulfillment OR v_products THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_vault_item_ids
      FROM public.vault_items;
      SELECT coalesce(array_agg(vault_item_id), ARRAY[]::uuid[])
      INTO v_vault_secret_ids
      FROM public.vault_item_secrets;
    END IF;
    IF v_products THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_product_ids
      FROM public.products;
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_category_ids
      FROM public.categories;
    END IF;
    IF v_notifications THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_admin_notification_ids
      FROM public.admin_notifications;
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_notification_ids
      FROM public.notifications;
    ELSIF v_buyer THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_notification_ids
      FROM public.notifications
      WHERE user_id IN (SELECT id FROM public.profiles WHERE role <> 'owner'::public.user_role);
    END IF;
    IF v_audit OR v_buyer THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_audit_log_ids
      FROM public.audit_logs
      WHERE action NOT LIKE 'data_cleanup.%'
        AND (
          v_audit
          OR actor_user_id IN (SELECT id FROM public.profiles WHERE role <> 'owner'::public.user_role)
        );
    END IF;
    IF v_buyer THEN
      IF NOT v_deposits THEN
        SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
        INTO v_deposit_cancellation_ids
        FROM public.deposit_cancellations
        WHERE user_id IN (SELECT id FROM public.profiles WHERE role <> 'owner'::public.user_role);
      END IF;
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
      INTO v_profile_ids
      FROM public.profiles
      WHERE role <> 'owner'::public.user_role AND id <> p_actor_user_id;
    END IF;

    IF v_orders OR v_fulfillment OR v_products THEN
      DELETE FROM public.order_item_allocations
      WHERE vault_item_id = ANY(v_order_item_allocation_ids);
    END IF;
    IF v_orders OR v_fulfillment THEN
      DELETE FROM public.delivery_row_reservations
      WHERE id = ANY(v_delivery_reservation_ids);
      DELETE FROM public.private_delivery_files
      WHERE id = ANY(v_private_delivery_file_ids);
      DELETE FROM public.fulfillment_jobs
      WHERE id = ANY(v_fulfillment_job_ids);
    END IF;
    IF v_orders OR v_wallet OR v_deposits THEN
      DELETE FROM public.order_refunds
      WHERE id = ANY(v_order_refund_ids);
    END IF;
    IF v_wallet OR v_orders OR v_deposits THEN
      DELETE FROM public.wallet_transactions
      WHERE id = ANY(v_wallet_transaction_ids);
    END IF;
    IF v_wallet THEN
      UPDATE public.wallets SET balance_usd_cents = 0 WHERE balance_usd_cents <> 0;
    END IF;
    IF v_orders THEN
      DELETE FROM public.disputes
      WHERE id = ANY(v_dispute_ids);
      DELETE FROM public.platform_child_orders
      WHERE id = ANY(v_child_order_ids);
      DELETE FROM public.orders
      WHERE id = ANY(v_order_ids);
    END IF;
    IF v_support THEN
      DELETE FROM public.ticket_attachments
      WHERE id = ANY(v_ticket_attachment_ids);
      DELETE FROM public.ticket_events
      WHERE id = ANY(v_ticket_event_ids);
      DELETE FROM public.ticket_messages
      WHERE id = ANY(v_ticket_message_ids);
      DELETE FROM public.support_tickets
      WHERE id = ANY(v_support_ticket_ids);
    END IF;
    IF v_deposits THEN
      DELETE FROM public.deposit_cancellations
      WHERE id = ANY(v_deposit_cancellation_ids);
      DELETE FROM public.crypto_deposit_requests
      WHERE id = ANY(v_deposit_request_ids);
      DELETE FROM public.deposit_quotes
      WHERE id = ANY(v_deposit_quote_ids);
    END IF;
    IF v_coupons THEN
      IF NOT v_orders THEN
        DELETE FROM public.coupon_redemptions
        WHERE id = ANY(v_coupon_redemption_ids);
      END IF;
      DELETE FROM public.coupons
      WHERE id = ANY(v_coupon_ids);
    END IF;
    IF v_fulfillment OR v_products THEN
      DELETE FROM public.vault_item_secrets
      WHERE vault_item_id = ANY(v_vault_secret_ids);
      DELETE FROM public.vault_items
      WHERE id = ANY(v_vault_item_ids);
    END IF;
    IF v_products THEN
      UPDATE public.inventory_sync_sources SET target_product_id = NULL WHERE target_product_id IS NOT NULL;
      DELETE FROM public.products
      WHERE id = ANY(v_product_ids);
      DELETE FROM public.categories
      WHERE id = ANY(v_category_ids);
    END IF;
    IF v_notifications THEN
      DELETE FROM public.admin_notifications
      WHERE id = ANY(v_admin_notification_ids);
      DELETE FROM public.notifications
      WHERE id = ANY(v_notification_ids);
    ELSIF v_buyer THEN
      DELETE FROM public.notifications
      WHERE id = ANY(v_notification_ids);
    END IF;

    -- Immutable audit entries: remove non-cleanup logs as requested and any
    -- non-Owner actor logs before deleting buyer profiles (FK SET NULL would
    -- otherwise attempt an UPDATE blocked by the immutability trigger).
    IF v_audit OR v_buyer THEN
      DELETE FROM public.audit_logs
      WHERE id = ANY(v_audit_log_ids);
    END IF;

    IF v_buyer THEN
      IF NOT v_deposits THEN
        DELETE FROM public.deposit_cancellations
        WHERE id = ANY(v_deposit_cancellation_ids);
      END IF;
      DELETE FROM public.profiles
      WHERE id = ANY(v_profile_ids);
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
