import assert from 'node:assert/strict';
import test from 'node:test';

import { parseBinanceTicker, toUsdRate } from './coin-rates.ts';

test('parses a matching Binance ticker', () => {
  assert.equal(parseBinanceTicker({ symbol: 'BTCUSDT', price: '65000.50' }, 'BTCUSDT'), 65000.5);
});

test('rejects a mismatched symbol and invalid price', () => {
  assert.throws(() => parseBinanceTicker({ symbol: 'ETHUSDT', price: '1' }, 'BTCUSDT'));
  assert.throws(() => parseBinanceTicker({ symbol: 'BTCUSDT', price: '0' }, 'BTCUSDT'));
  assert.throws(() => parseBinanceTicker(null, 'BTCUSDT'));
});

test('converts USDT and USD pairs to USD', () => {
  assert.equal(toUsdRate('BTCUSDT', 100, 1), 100);
  assert.equal(toUsdRate('BTCUSDT', 100, 0.99), 99);
  assert.equal(toUsdRate('BTCUSD', 100, 0.5), 100);
});

test('rejects unsupported pairs and bad USDT rate', () => {
  assert.throws(() => toUsdRate('BTCBUSD', 100, 1));
  assert.throws(() => toUsdRate('BTCUSDT', 100, 0));
});
