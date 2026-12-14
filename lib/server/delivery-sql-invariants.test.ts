import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Static SQL invariants. These are NOT database integration tests: they guard
 * the financial rules and the seeded Delivery Types against accidental edits
 * in code review.
 */

function migration(name: string): string {
  return readFileSync(path.join(process.cwd(), 'supabase', 'migrations', name), 'utf8');
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

test('the verified Delivery Type seed keeps 16 rows and assigns WhatsApp Page BM to Facebook', () => {
  const seed = migration('027_seed_delivery_types.sql');
  const valuesBlock = seed.slice(seed.indexOf('VALUES'), seed.indexOf('ON CONFLICT'));
  const rows = valuesBlock.split('\n').filter((line) => line.trim().startsWith('('));
  assert.equal(rows.length, 16);
  assert.match(
    seed,
    /\('facebook',\s+'WhatsApp Page BM'/
  );
});

test('checkout debits the wallet, deducts stock and enqueues one job exactly once', () => {
  const checkout = migration('030_checkout_platform_child_order_link.sql');
  assert.equal(occurrences(checkout, 'UPDATE public.wallets'), 1);
  assert.equal(occurrences(checkout, 'UPDATE public.products'), 1);
  assert.equal(occurrences(checkout, 'INSERT INTO public.fulfillment_jobs'), 1);
  assert.equal(occurrences(checkout, 'INSERT INTO public.wallet_transactions'), 1);
  assert.equal(occurrences(checkout, 'INSERT INTO public.product_stock_adjustments'), 1);
});

test('checkout creates child orders through the idempotent allocator only', () => {
  const checkout = migration('030_checkout_platform_child_order_link.sql');
  assert.equal(occurrences(checkout, 'public.ensure_platform_child_order('), 1);
  assert.equal(occurrences(checkout, 'INSERT INTO public.platform_child_orders'), 0);
  assert.match(checkout, /IF COALESCE\(v_product\.delivery_enabled, false\)\s+AND v_product\.delivery_type_id IS NOT NULL THEN/);
  // Children are linked to their order items, not to the wallet/stock updates.
  assert.equal(occurrences(checkout, 'SET child_order_id = v_child_id'), 1);
});

test('the child-order allocator is idempotent, collision-safe and cannot move money', () => {
  const helper = migration('029_checkout_platform_child_orders_helper.sql');
  assert.equal(occurrences(helper, 'INSERT INTO public.platform_child_orders'), 1);
  assert.match(helper, /ON CONFLICT \(parent_order_id, platform\) DO NOTHING/);
  assert.match(helper, /EXCEPTION WHEN unique_violation/);
  assert.equal(occurrences(helper, 'wallets'), 0);
  assert.equal(occurrences(helper, 'stock_quantity'), 0);
  assert.equal(occurrences(helper, 'wallet_transactions'), 0);
});

test('Delivery Type ingestion extends the existing vault/sync tables without a second inventory', () => {
  const sql = migration('034_delivery_type_inventory_ingestion.sql');
  assert.equal(occurrences(sql, 'CREATE TABLE'), 0);
  assert.match(sql, /idx_vault_items_delivery_type_record_unique/);
  assert.match(sql, /v_item_delivery_type_id <> v_vault_delivery_type_id/);
  assert.match(sql, /inventory_sync_sources[\s\S]*delivery_type_id uuid/);
  assert.match(sql, /chk_vault_item_single_scope/);
});

test('the checkout Delivery Type pool keeps exactly one wallet debit and one stock deduction', () => {
  const sql = migration('035_checkout_delivery_type_pool.sql');
  assert.equal(occurrences(sql, 'UPDATE public.wallets'), 1);
  assert.equal(occurrences(sql, 'UPDATE public.products'), 1);
  assert.equal(occurrences(sql, 'INSERT INTO public.wallet_transactions'), 1);
  assert.equal(occurrences(sql, 'INSERT INTO public.product_stock_adjustments'), 1);
  assert.match(sql, /vi\.delivery_type_id = v_product\.delivery_type_id/);
  assert.match(sql, /vi\.delivery_type_id IS NULL AND vi\.product_id = v_product\.id/);
});

test('tracking retry never rebuilds or re-uploads a Buyer delivery', () => {
  const source = readFileSync(
    path.join(process.cwd(), 'lib', 'server', 'platform-delivery.ts'),
    'utf8'
  );
  const retryBody = source.slice(source.indexOf('export async function retryPlatformTracking'));

  assert.ok(retryBody.length > 0);
  assert.doesNotMatch(retryBody, /\.upload\(/);
  assert.doesNotMatch(retryBody, /buildBuyerDeliveryXlsx\(/);
  assert.doesNotMatch(retryBody, /private_delivery_files/);
  assert.match(retryBody, /writeTracking\(/);
});

test('direct sheet delivery stores reservation fingerprints, not account credentials', () => {
  const sql = migration('036_direct_sheet_fifo_reservations.sql');
  assert.match(sql, /uq_delivery_row_reservation_active/);
  assert.match(sql, /row_fingerprint text NOT NULL/);
  assert.match(sql, /status <> 'released'/);
  assert.doesNotMatch(sql, /\bpassword\s+text\b/i);
  assert.doesNotMatch(sql, /\busername\s+text\b/i);
  assert.doesNotMatch(sql, /vault_items/);
});

test('checkout snapshots the Account Type and reserves no vault rows', () => {
  const sql = migration('037_checkout_account_type_snapshot.sql');
  assert.equal(occurrences(sql, 'UPDATE public.wallets'), 1);
  assert.equal(occurrences(sql, 'UPDATE public.products'), 1);
  assert.equal(occurrences(sql, 'INSERT INTO public.wallet_transactions'), 1);
  assert.equal(occurrences(sql, 'INSERT INTO public.product_stock_adjustments'), 1);
  assert.equal(occurrences(sql, 'FROM public.vault_items'), 0);
  assert.match(sql, /delivery_type_id/);
});

test('wallet public references are generated, unique and never mutate the append-only ledger', () => {
  const sql = migration('038_public_wallet_references.sql');
  assert.match(sql, /GENERATED ALWAYS AS/);
  assert.match(sql, /'TXN-'/);
  assert.match(sql, /idx_wallet_transactions_public_reference/);
  assert.doesNotMatch(sql, /UPDATE public\.wallet_transactions/);
  assert.match(sql, /oi\.product_title_snapshot/);
  assert.match(sql, /o\.reference/);
  assert.match(sql, /BEFORE INSERT ON public\.wallet_transactions/);
});

test('the scheduled fulfillment sweep is cron/HMAC protected and reuses the bounded sweep', () => {
  const vercel = readFileSync(path.join(process.cwd(), 'vercel.json'), 'utf8');
  assert.match(vercel, /\/api\/internal\/fulfillment-sweep/);

  const route = readFileSync(
    path.join(process.cwd(), 'app', 'api', 'internal', 'fulfillment-sweep', 'route.ts'),
    'utf8'
  );
  assert.match(route, /CRON_SECRET/);
  assert.match(route, /verifyInternalHmacRequest/);
  assert.match(route, /runBoundedFulfillmentSweep/);
  assert.match(route, /export async function GET/);
  assert.match(route, /export async function POST/);
});

test('single-product public references are decided at commit and never rewrite history', () => {
  const sql = migration('040_single_product_parent_reference.sql');
  assert.match(sql, /CREATE CONSTRAINT TRIGGER/);
  assert.match(sql, /DEFERRABLE INITIALLY DEFERRED/);
  assert.match(sql, /count\(DISTINCT oi\.product_id\)/);
  assert.match(sql, /v_parent_reference LIKE 'SV-%'/);
  assert.match(sql, /NEW\.reference := v_public_order_id/);
});

test('refunds are locked, idempotent and mutate money/stock exactly once', () => {
  const schema = migration('042_owner_order_refunds_guards.sql');
  assert.match(schema, /CONSTRAINT uq_order_refunds_order_item UNIQUE \(order_item_id\)/);
  assert.match(schema, /trg_guard_refunded_delivery_file/);
  assert.match(schema, /trg_guard_child_delivery_after_refund/);
  assert.equal(occurrences(schema, 'UPDATE public.wallets'), 0);

  const rpc = migration('043_owner_order_refund_rpc.sql');
  assert.match(rpc, /p_actor_user_id[\s\S]*role = 'owner'[\s\S]*standing = 'active'/);
  assert.match(rpc, /FROM public\.order_items oi[\s\S]*FOR UPDATE/);
  assert.match(rpc, /FOR UPDATE OF oi|FOR UPDATE;/);
  assert.equal(occurrences(rpc, 'UPDATE public.wallets'), 1);
  assert.equal(occurrences(rpc, 'INSERT INTO public.wallet_transactions'), 1);
  assert.equal(occurrences(rpc, 'INSERT INTO public.product_stock_adjustments'), 1);
  assert.equal(occurrences(rpc, 'INSERT INTO public.order_refunds'), 1);
  assert.match(rpc, /refunded_quantity >= v_item\.quantity/);
  assert.match(rpc, /stock_restored_quantity = 0/);

  const refine = migration('044_refine_child_refund_guard.sql');
  assert.match(refine, /refunded_quantity < oi\.quantity/);
});

test('artifact/finalization migrations never debit wallets or deduct stock', () => {
  for (const name of ['031_platform_delivery_artifacts.sql', '032_finalize_initial_orders_only.sql']) {
    const sql = migration(name);
    assert.equal(occurrences(sql, 'UPDATE public.wallets'), 0, name);
    assert.equal(occurrences(sql, 'stock_quantity = stock_quantity -'), 0, name);
    assert.equal(occurrences(sql, 'INSERT INTO public.wallet_transactions'), 0, name);
  }
});
