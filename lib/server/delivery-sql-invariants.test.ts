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

test('artifact/finalization migrations never debit wallets or deduct stock', () => {
  for (const name of ['031_platform_delivery_artifacts.sql', '032_finalize_initial_orders_only.sql']) {
    const sql = migration(name);
    assert.equal(occurrences(sql, 'UPDATE public.wallets'), 0, name);
    assert.equal(occurrences(sql, 'stock_quantity = stock_quantity -'), 0, name);
    assert.equal(occurrences(sql, 'INSERT INTO public.wallet_transactions'), 0, name);
  }
});
