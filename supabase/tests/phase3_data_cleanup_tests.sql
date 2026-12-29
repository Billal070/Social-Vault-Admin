-- ============================================================================
-- Phase 3 Clear Data / Data Management System — isolated DB tests
-- ============================================================================
-- Every scenario below runs inside BEGIN ... ROLLBACK so no Production change
-- persists. These tests were executed against the linked Production project
-- via rolled-back transactions during Phase 3 validation.
-- ============================================================================

-- 01. Anonymous caller cannot run Dry Run preview.
BEGIN;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
DO $t$ BEGIN
  BEGIN
    PERFORM public.owner_data_cleanup_preview(ARRAY['notifications']);
    RAISE EXCEPTION 'expected unauthorized rejection';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $t$;
ROLLBACK;

-- 02. Authenticated buyer cannot preview or execute.
BEGIN;
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','sub',(SELECT id::text FROM public.profiles WHERE role <> 'owner' LIMIT 1))::text, true);
DO $t$ DECLARE v_owner uuid; BEGIN
  SELECT id INTO v_owner FROM public.profiles WHERE role = 'owner' LIMIT 1;
  BEGIN
    PERFORM public.owner_data_cleanup_preview(ARRAY['notifications']);
    RAISE EXCEPTION 'expected buyer preview rejection';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.owner_data_cleanup_execute(v_owner,'selective',ARRAY['notifications'],'DELETE SELECTED DATA',ARRAY[]::uuid[]);
    RAISE EXCEPTION 'expected buyer execute rejection';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $t$;
ROLLBACK;

-- 03. Dry Run is read-only: no rows, operations or Storage objects change.
BEGIN;
DO $t$
DECLARE v_before jsonb; v_after jsonb; v_p jsonb;
BEGIN
  SELECT jsonb_build_object('ops',(SELECT count(*) FROM public.data_cleanup_operations),'orders',(SELECT count(*) FROM public.orders),'wt',(SELECT count(*) FROM public.wallet_transactions),'objects',(SELECT count(*) FROM storage.objects),'audit',(SELECT count(*) FROM public.audit_logs)) INTO v_before;
  v_p := public.owner_data_cleanup_preview(ARRAY['buyer_accounts','products','orders','wallet','deposits','support','notifications','fulfillment','coupons','audit_logs']);
  SELECT jsonb_build_object('ops',(SELECT count(*) FROM public.data_cleanup_operations),'orders',(SELECT count(*) FROM public.orders),'wt',(SELECT count(*) FROM public.wallet_transactions),'objects',(SELECT count(*) FROM storage.objects),'audit',(SELECT count(*) FROM public.audit_logs)) INTO v_after;
  IF v_before <> v_after THEN RAISE EXCEPTION 'Dry run mutated data: % vs %', v_before, v_after; END IF;
  IF NOT (v_p ? 'counts') OR NOT (v_p->'storage' ? 'files') THEN RAISE EXCEPTION 'Preview missing fields'; END IF;
END $t$;
ROLLBACK;

-- 04. Selective cleanup clears only selected categories.
BEGIN;
DO $t$
DECLARE v_owner uuid; v_op jsonb; v_before jsonb; v_after jsonb;
BEGIN
  SELECT id INTO v_owner FROM public.profiles WHERE role='owner' LIMIT 1;
  SELECT jsonb_build_object('orders',(SELECT count(*) FROM public.orders),'products',(SELECT count(*) FROM public.products),'wt',(SELECT count(*) FROM public.wallet_transactions),'deposits',(SELECT count(*) FROM public.crypto_deposit_requests)) INTO v_before;
  v_op := public.owner_data_cleanup_execute(v_owner,'selective',ARRAY['notifications','support'],'DELETE SELECTED DATA',ARRAY[]::uuid[]);
  IF v_op->>'status' <> 'db_completed' THEN RAISE EXCEPTION 'unexpected status %', v_op->>'status'; END IF;
  IF (SELECT count(*) FROM public.notifications) <> 0 OR (SELECT count(*) FROM public.admin_notifications) <> 0 OR (SELECT count(*) FROM public.support_tickets) <> 0 THEN RAISE EXCEPTION 'selected categories not cleared'; END IF;
  SELECT jsonb_build_object('orders',(SELECT count(*) FROM public.orders),'products',(SELECT count(*) FROM public.products),'wt',(SELECT count(*) FROM public.wallet_transactions),'deposits',(SELECT count(*) FROM public.crypto_deposit_requests)) INTO v_after;
  IF v_before <> v_after THEN RAISE EXCEPTION 'unselected categories changed'; END IF;
END $t$;
ROLLBACK;

-- 05. Wrong typed confirmation is rejected without creating an operation.
BEGIN;
DO $t$
DECLARE v_owner uuid; v_before integer; v_after integer;
BEGIN
  SELECT id INTO v_owner FROM public.profiles WHERE role='owner' LIMIT 1;
  SELECT count(*) INTO v_before FROM public.data_cleanup_operations;
  BEGIN
    PERFORM public.owner_data_cleanup_execute(v_owner,'selective',ARRAY['notifications'],'WRONG PHRASE',ARRAY[]::uuid[]);
    RAISE EXCEPTION 'expected confirmation rejection';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  SELECT count(*) INTO v_after FROM public.data_cleanup_operations;
  IF v_after <> v_before THEN RAISE EXCEPTION 'operation row created on rejected phrase'; END IF;
END $t$;
ROLLBACK;

-- 06. Product deletion is blocked atomically while order items exist.
BEGIN;
DO $t$
DECLARE v_owner uuid; v_op jsonb; v_before integer; v_after integer;
BEGIN
  SELECT id INTO v_owner FROM public.profiles WHERE role='owner' LIMIT 1;
  SELECT count(*) INTO v_before FROM public.products;
  v_op := public.owner_data_cleanup_execute(v_owner,'selective',ARRAY['products'],'DELETE SELECTED DATA',ARRAY[]::uuid[]);
  IF v_op->>'status' <> 'failed' THEN RAISE EXCEPTION 'expected failed product cleanup, got %', v_op->>'status'; END IF;
  IF v_op->>'error_message' NOT LIKE '%Products cannot be permanently removed%' THEN RAISE EXCEPTION 'unexpected error %', v_op->>'error_message'; END IF;
  SELECT count(*) INTO v_after FROM public.products;
  IF v_before <> v_after THEN RAISE EXCEPTION 'products were deleted despite failure'; END IF;
END $t$;
ROLLBACK;

-- 07. Full Testing Reset clears scope, keeps Owner identity and all preserved config.
BEGIN;
DO $t$
DECLARE v_owner uuid; v_op jsonb; v_before jsonb; v_after jsonb; v_auth_before int;
BEGIN
  SELECT id INTO v_owner FROM public.profiles WHERE role='owner' LIMIT 1;
  SELECT jsonb_build_object(
    'platform',(SELECT jsonb_agg(to_jsonb(x)-'updated_by'-'updated_at'-'created_by'-'created_at') FROM public.platform_settings x),
    'deposit_settings',(SELECT jsonb_agg(to_jsonb(x)-'updated_by'-'updated_at'-'created_by'-'created_at') FROM public.deposit_settings x),
    'methods',(SELECT jsonb_agg(to_jsonb(x)-'updated_by'-'updated_at'-'created_by'-'created_at' ORDER BY id) FROM public.deposit_payment_methods x),
    'rates',(SELECT jsonb_agg(to_jsonb(x)-'updated_by'-'updated_at'-'created_by'-'created_at') FROM public.market_rates x),
    'delivery_types',(SELECT jsonb_agg(to_jsonb(x)-'updated_by'-'updated_at'-'created_by'-'created_at' ORDER BY id) FROM public.delivery_types x),
    'sync_sources',(SELECT jsonb_agg(to_jsonb(x)-'updated_by'-'updated_at'-'created_by'-'created_at' ORDER BY id) FROM public.inventory_sync_sources x)
  ) INTO v_before;
  SELECT count(*) INTO v_auth_before FROM auth.users;
  v_op := public.owner_data_cleanup_execute(v_owner,'full_reset',ARRAY[]::text[],'FULL TESTING RESET',ARRAY(SELECT id FROM auth.users WHERE id <> v_owner));
  IF v_op->>'status' <> 'db_completed' THEN RAISE EXCEPTION 'full reset status %: %', v_op->>'status', v_op->>'error_message'; END IF;
  IF (SELECT count(*) FROM public.profiles WHERE role <> 'owner') <> 0 THEN RAISE EXCEPTION 'buyer profiles remain'; END IF;
  IF (SELECT count(*) FROM public.profiles WHERE id=v_owner AND role='owner' AND standing='active') <> 1 THEN RAISE EXCEPTION 'owner profile damaged'; END IF;
  IF (SELECT count(*) FROM auth.users) <> v_auth_before OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id=v_owner) THEN RAISE EXCEPTION 'owner auth missing'; END IF;
  IF (SELECT count(*) FROM public.wallets) <> 1 OR (SELECT balance_usd_cents FROM public.wallets WHERE user_id=v_owner) <> 0 THEN RAISE EXCEPTION 'owner wallet not reset cleanly'; END IF;
  IF (SELECT count(*) FROM public.orders)+(SELECT count(*) FROM public.products)+(SELECT count(*) FROM public.wallet_transactions)+(SELECT count(*) FROM public.notifications)+(SELECT count(*) FROM public.support_tickets)+(SELECT count(*) FROM public.crypto_deposit_requests)+(SELECT count(*) FROM public.coupons) <> 0 THEN RAISE EXCEPTION 'cleanup tables not empty'; END IF;
  SELECT jsonb_build_object(
    'platform',(SELECT jsonb_agg(to_jsonb(x)-'updated_by'-'updated_at'-'created_by'-'created_at') FROM public.platform_settings x),
    'deposit_settings',(SELECT jsonb_agg(to_jsonb(x)-'updated_by'-'updated_at'-'created_by'-'created_at') FROM public.deposit_settings x),
    'methods',(SELECT jsonb_agg(to_jsonb(x)-'updated_by'-'updated_at'-'created_by'-'created_at' ORDER BY id) FROM public.deposit_payment_methods x),
    'rates',(SELECT jsonb_agg(to_jsonb(x)-'updated_by'-'updated_at'-'created_by'-'created_at') FROM public.market_rates x),
    'delivery_types',(SELECT jsonb_agg(to_jsonb(x)-'updated_by'-'updated_at'-'created_by'-'created_at' ORDER BY id) FROM public.delivery_types x),
    'sync_sources',(SELECT jsonb_agg(to_jsonb(x)-'updated_by'-'updated_at'-'created_by'-'created_at' ORDER BY id) FROM public.inventory_sync_sources x)
  ) INTO v_after;
  IF v_before <> v_after THEN RAISE EXCEPTION 'preserved configuration changed'; END IF;
  IF v_op->'pending_auth_users' ? v_owner::text THEN RAISE EXCEPTION 'owner included in pending auth manifest'; END IF;
  IF jsonb_array_length(v_op->'pending_auth_users') <> (SELECT count(*) FROM auth.users WHERE id <> v_owner) THEN RAISE EXCEPTION 'non-owner auth manifest mismatch'; END IF;
  IF v_op->>'initiated_by' <> v_owner::text THEN RAISE EXCEPTION 'owner actor not recorded'; END IF;
END $t$;
ROLLBACK;

-- 08. Wallet category resets Owner test balance/ledger without deleting Owner identity.
BEGIN;
DO $t$
DECLARE v_owner uuid; v_op jsonb; v_settings jsonb; v_settings_after jsonb;
BEGIN
  SELECT id INTO v_owner FROM public.profiles WHERE role='owner' LIMIT 1;
  UPDATE public.wallets SET balance_usd_cents = 12345 WHERE user_id = v_owner;
  SELECT to_jsonb(x)-'updated_by'-'updated_at' INTO v_settings FROM public.platform_settings x WHERE id=1;
  v_op := public.owner_data_cleanup_execute(v_owner,'selective',ARRAY['wallet'],'DELETE SELECTED DATA',ARRAY[]::uuid[]);
  IF v_op->>'status' <> 'db_completed' THEN RAISE EXCEPTION 'wallet cleanup status %', v_op->>'status'; END IF;
  IF (SELECT balance_usd_cents FROM public.wallets WHERE user_id=v_owner) <> 0 THEN RAISE EXCEPTION 'owner wallet balance not reset'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=v_owner AND role='owner') THEN RAISE EXCEPTION 'owner profile removed'; END IF;
  IF (SELECT count(*) FROM public.wallet_transactions) <> 0 THEN RAISE EXCEPTION 'wallet ledger not cleared'; END IF;
  SELECT to_jsonb(x)-'updated_by'-'updated_at' INTO v_settings_after FROM public.platform_settings x WHERE id=1;
  IF v_settings <> v_settings_after THEN RAISE EXCEPTION 'platform settings changed'; END IF;
END $t$;
ROLLBACK;

-- 09. Storage manifest contains only linked paths in allowed buckets.
BEGIN;
DO $t$
DECLARE v_p jsonb; v_expected int; v_bad int; v_qr int;
BEGIN
  v_p := public.owner_data_cleanup_preview(ARRAY['buyer_accounts','products','orders','wallet','deposits','support','notifications','fulfillment','coupons','audit_logs']);
  SELECT count(*) INTO v_bad FROM jsonb_array_elements(v_p->'storage'->'buckets') b WHERE b->>'bucket' NOT IN ('product-images','category-images','private-deliveries','support-attachments','deposit-proofs');
  IF v_bad <> 0 THEN RAISE EXCEPTION 'unexpected bucket in manifest'; END IF;
  SELECT count(*) INTO v_bad FROM jsonb_array_elements(v_p->'storage'->'paths') p WHERE coalesce(p->>'path','') = '' OR p->>'bucket' IN ('deposit-logos','deposit-qr');
  IF v_bad <> 0 THEN RAISE EXCEPTION 'invalid or preserved bucket path in manifest'; END IF;
  SELECT count(*) INTO v_qr FROM storage.objects WHERE bucket_id IN ('deposit-logos','deposit-qr');
  IF (v_p->'preserved'->'depositQrAndLogoBuckets'->>'objects')::int <> v_qr THEN RAISE EXCEPTION 'preserved asset count mismatch'; END IF;
  WITH raw AS (
    SELECT 'product-images'::text b, storage_path p FROM public.product_images WHERE storage_path IS NOT NULL
    UNION SELECT 'category-images', image_path FROM public.categories WHERE image_path IS NOT NULL
    UNION SELECT coalesce(storage_bucket,'private-deliveries'), storage_path FROM public.private_delivery_files WHERE storage_path IS NOT NULL
    UNION SELECT 'private-deliveries', storage_path FROM public.delivery_row_reservations WHERE storage_path IS NOT NULL
    UNION SELECT 'private-deliveries', storage_object_path FROM public.fulfillment_jobs WHERE storage_object_path IS NOT NULL
    UNION SELECT 'support-attachments', storage_path FROM public.ticket_attachments WHERE storage_path IS NOT NULL
    UNION SELECT 'deposit-proofs', proof_storage_path FROM public.crypto_deposit_requests WHERE proof_storage_path IS NOT NULL
  ) SELECT count(DISTINCT (b,p)) INTO v_expected FROM raw;
  IF (v_p->'storage'->>'files')::int <> v_expected THEN RAISE EXCEPTION 'manifest file count % <> expected %', v_p->'storage'->>'files', v_expected; END IF;
END $t$;
ROLLBACK;

-- 10. Audit-log cleanup preserves cleanup audit trail and history cannot be deleted.
BEGIN;
DO $t$
DECLARE v_owner uuid; v_op jsonb; v_id uuid; v_before integer; v_after integer;
BEGIN
  SELECT id INTO v_owner FROM public.profiles WHERE role='owner' LIMIT 1;
  SELECT count(*) INTO v_before FROM public.data_cleanup_operations;
  v_op := public.owner_data_cleanup_execute(v_owner,'full_reset',ARRAY[]::text[],'FULL TESTING RESET',ARRAY(SELECT id FROM auth.users WHERE id <> v_owner));
  v_id := (v_op->>'id')::uuid;
  IF v_op->>'status' <> 'db_completed' THEN RAISE EXCEPTION 'full reset status %', v_op->>'status'; END IF;
  IF EXISTS (SELECT 1 FROM public.audit_logs WHERE action NOT LIKE 'data_cleanup.%') THEN RAISE EXCEPTION 'non-cleanup audit logs remain'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE action='data_cleanup.executed') THEN RAISE EXCEPTION 'cleanup audit log missing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.data_cleanup_operations WHERE id = v_id) THEN RAISE EXCEPTION 'operation history missing'; END IF;
  BEGIN
    DELETE FROM public.data_cleanup_operations;
    RAISE EXCEPTION 'expected protected history deletion rejection';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  SELECT count(*) INTO v_after FROM public.data_cleanup_operations;
  IF v_after <> v_before + 1 THEN RAISE EXCEPTION 'operation history deleted or changed'; END IF;
END $t$;
ROLLBACK;

-- 11. Ledger and audit immutability stay enforced outside an active cleanup op.
BEGIN;
DO $t$
BEGIN
  BEGIN DELETE FROM public.wallet_transactions; RAISE EXCEPTION 'wallet tx delete should fail'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.wallet_transactions SET note='x'; RAISE EXCEPTION 'wallet tx update should fail'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM public.audit_logs; RAISE EXCEPTION 'audit delete should fail'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.audit_logs SET action='x'; RAISE EXCEPTION 'audit update should fail'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('app.data_cleanup_operation','00000000-0000-0000-0000-000000000000', true);
  BEGIN DELETE FROM public.wallet_transactions; RAISE EXCEPTION 'fake op bypass should fail'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $t$;
ROLLBACK;

-- 12. Repeating Full Testing Reset is idempotent.
BEGIN;
DO $t$
DECLARE v_owner uuid; v1 jsonb; v2 jsonb; v_p jsonb; v_before integer; v_after integer;
BEGIN
  SELECT id INTO v_owner FROM public.profiles WHERE role='owner' LIMIT 1;
  SELECT count(*) INTO v_before FROM public.data_cleanup_operations;
  v1 := public.owner_data_cleanup_execute(v_owner,'full_reset',ARRAY[]::text[],'FULL TESTING RESET',ARRAY(SELECT id FROM auth.users WHERE id <> v_owner));
  v2 := public.owner_data_cleanup_execute(v_owner,'full_reset',ARRAY[]::text[],'FULL TESTING RESET',ARRAY[]::uuid[]);
  IF v1->>'status' <> 'db_completed' OR v2->>'status' <> 'db_completed' THEN RAISE EXCEPTION 'repeat statuses %, %', v1->>'status', v2->>'status'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each_text(v2->'deleted_counts') WHERE value <> '0') THEN RAISE EXCEPTION 'second reset deleted non-zero counts: %', v2->'deleted_counts'; END IF;
  IF jsonb_array_length(v2->'pending_storage') <> 0 THEN RAISE EXCEPTION 'second reset has pending storage'; END IF;
  SELECT count(*) INTO v_after FROM public.data_cleanup_operations;
  IF v_after <> v_before + 2 THEN RAISE EXCEPTION 'operation history count wrong'; END IF;
  v_p := public.owner_data_cleanup_preview(ARRAY['buyer_accounts','products','orders','wallet','deposits','support','notifications','fulfillment','coupons','audit_logs']);
  IF EXISTS (SELECT 1 FROM jsonb_each_text(v_p->'counts') WHERE value <> '0') THEN RAISE EXCEPTION 'preview after reset not zero: %', v_p->'counts'; END IF;
END $t$;
ROLLBACK;

-- 13. Partial failure records pending Storage/Auth steps and retry completes.
BEGIN;
DO $t$
DECLARE v_owner uuid; v_op jsonb; v_fin jsonb; v_id uuid; v_pending jsonb; v_uuid uuid := gen_random_uuid();
BEGIN
  SELECT id INTO v_owner FROM public.profiles WHERE role='owner' LIMIT 1;
  v_op := public.owner_data_cleanup_execute(v_owner,'selective',ARRAY['notifications'],'DELETE SELECTED DATA',ARRAY[]::uuid[]);
  v_id := (v_op->>'id')::uuid;
  v_pending := jsonb_build_array(jsonb_build_object('bucket','product-images','path','fake/path.png','sizeBytes',100));
  v_fin := public.owner_data_cleanup_finish(v_owner, v_id, '[]'::jsonb, v_pending, ARRAY[]::uuid[], ARRAY[v_uuid], jsonb_build_array(jsonb_build_object('step','storage','message','simulated failure')), 'simulated failure');
  IF v_fin->>'status' <> 'partial_failure' THEN RAISE EXCEPTION 'expected partial_failure, got %', v_fin->>'status'; END IF;
  IF (v_fin->'pending_storage'->0->>'path') <> 'fake/path.png' THEN RAISE EXCEPTION 'pending storage manifest lost'; END IF;
  v_fin := public.owner_data_cleanup_finish(v_owner, v_id, v_pending, '[]'::jsonb, ARRAY[v_uuid], ARRAY[]::uuid[], '[]'::jsonb, NULL);
  IF v_fin->>'status' <> 'completed' THEN RAISE EXCEPTION 'expected completed after retry, got %', v_fin->>'status'; END IF;
  IF (v_fin->>'storage_removed_files')::int <> 1 OR (v_fin->>'storage_removed_bytes')::bigint <> 100 OR (v_fin->>'auth_users_removed')::int <> 1 THEN RAISE EXCEPTION 'removal counters wrong: %', v_fin; END IF;
  IF jsonb_typeof(public.owner_data_cleanup_list(25)) <> 'array' THEN RAISE EXCEPTION 'history list failed'; END IF;
  IF (public.owner_data_cleanup_get(v_id)->>'status') <> 'completed' THEN RAISE EXCEPTION 'get failed'; END IF;
END $t$;
ROLLBACK;

-- 14. Buyer cannot list, get or finish cleanup operations.
BEGIN;
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','sub',(SELECT id::text FROM public.profiles WHERE role <> 'owner' LIMIT 1))::text, true);
DO $t$
DECLARE v_owner uuid; v_id uuid := gen_random_uuid();
BEGIN
  SELECT id INTO v_owner FROM public.profiles WHERE role='owner' LIMIT 1;
  BEGIN PERFORM public.owner_data_cleanup_list(25); RAISE EXCEPTION 'buyer list should fail'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.owner_data_cleanup_get(v_id); RAISE EXCEPTION 'buyer get should fail'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.owner_data_cleanup_finish(v_owner, v_id); RAISE EXCEPTION 'buyer finish should fail'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $t$;
ROLLBACK;

-- 15. No full-table DELETE/UPDATE remains in cleanup functions (PostgREST
-- safe-update compatibility). This is the exact static check that catches the
-- Production "DELETE requires a WHERE clause" error.
BEGIN;
DO $t$
DECLARE v_bad integer;
BEGIN
  SELECT count(*) INTO v_bad
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_language l ON l.oid = p.prolang AND l.lanname IN ('plpgsql', 'sql')
  CROSS JOIN regexp_split_to_table(
    regexp_replace(p.prosrc, '''(?:[^'']|'''')*''|--[^\n]*|/\*[^*]*\*+(?:[^/*][^*]*\*+)*/', ' ', 'g'),
    ';|\m(?:loop|returning)\M', 'i') AS part
  CROSS JOIN regexp_match(part, '((?:\mupdate\s+(?:only\s+)?(?:"[^"]+"|[\w.])+\s+(?:as\s+)?(?:(?:\w+|"[^"]+")\s+)?set|\mdelete\s+from)\M(?!.*\mwhere\M).*)', 'i') AS m
  WHERE m IS NOT NULL
    AND n.nspname = 'public'
    AND p.proname LIKE 'owner_data_cleanup%';
  IF v_bad <> 0 THEN
    RAISE EXCEPTION 'found % unscoped DELETE/UPDATE statement(s) in cleanup functions', v_bad;
  END IF;
END $t$;
ROLLBACK;
