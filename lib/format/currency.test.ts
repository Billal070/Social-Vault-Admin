import test from 'node:test';
import assert from 'node:assert/strict';
import { formatUsdCents, parseUsdInputToCents, toSlug, truncateHash } from './currency';

test('formatUsdCents formats USD values and handles empty/null cleanly', () => {
  assert.equal(formatUsdCents(null), '—');
  assert.equal(formatUsdCents(undefined), '—');
  assert.equal(formatUsdCents(0), '$0.00');
  assert.equal(formatUsdCents(2499), '$24.99');
  assert.equal(formatUsdCents(125000), '$1,250.00');
});

test('parseUsdInputToCents parses valid USD strings and rejects malformed inputs', () => {
  assert.equal(parseUsdInputToCents('24.50'), 2450);
  assert.equal(parseUsdInputToCents('$1,200.05'), 120005);
  assert.equal(parseUsdInputToCents('-15.25'), -1525);
  assert.equal(parseUsdInputToCents('12.345'), null);
  assert.equal(parseUsdInputToCents('abc'), null);
});

test('truncateHash shortens long crypto transaction hashes cleanly', () => {
  const tx = '0x9f8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f';
  assert.equal(truncateHash(tx), '0x9f8b7c…8d7e6f');
  assert.equal(truncateHash('short_tx'), 'short_tx');
});

test('toSlug normalizes product and category titles into lowercase URL slugs', () => {
  assert.equal(toSlug('Facebook Aged Business Managers (2022)'), 'facebook-aged-business-managers-2022');
});
