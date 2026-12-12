import assert from 'node:assert/strict';
import test from 'node:test';

import { parseBinanceUsdtUsdPrice } from './binance.ts';

const FIXED_NOW = () => new Date('2026-12-13T00:00:00.000Z');

test('parses a valid USDTUSD ticker', () => {
  assert.deepEqual(
    parseBinanceUsdtUsdPrice({ symbol: 'USDTUSD', price: '0.99968000' }, FIXED_NOW),
    { rate: 0.99968, fetchedAt: '2026-12-13T00:00:00.000Z' },
  );
});

test('rejects wrong symbol', () => {
  assert.throws(
    () => parseBinanceUsdtUsdPrice({ symbol: 'BTCUSDT', price: '100000' }, FIXED_NOW),
    /binance_symbol_mismatch/,
  );
});

test('rejects non-numeric and implausible prices', () => {
  assert.throws(
    () => parseBinanceUsdtUsdPrice({ symbol: 'USDTUSD', price: 'abc' }, FIXED_NOW),
    /binance_rate_out_of_range/,
  );
  assert.throws(
    () => parseBinanceUsdtUsdPrice({ symbol: 'USDTUSD', price: '0.01' }, FIXED_NOW),
    /binance_rate_out_of_range/,
  );
  assert.throws(
    () => parseBinanceUsdtUsdPrice({ symbol: 'USDTUSD', price: '5' }, FIXED_NOW),
    /binance_rate_out_of_range/,
  );
  assert.throws(() => parseBinanceUsdtUsdPrice(null, FIXED_NOW), /binance_payload_invalid/);
});
