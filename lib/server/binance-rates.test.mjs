import assert from 'node:assert/strict';
import test from 'node:test';

import {
  binancePairError,
  effectiveUsdtUsdFromRpc,
  normalizeBinanceSymbol,
  pairPriceToUsd,
} from './binance-rates.ts';

test('accepts USDT and USD quoted pairs', () => {
  assert.equal(binancePairError('TRXUSDT'), null);
  assert.equal(binancePairError('BTCUSD'), null);
  assert.equal(binancePairError('btc usdt'), 'Enter a valid Binance pair, e.g. TRXUSDT.');
});

test('rejects stablecoin bases, stablecoin quotes and non-USD quotes', () => {
  assert.notEqual(binancePairError('USDTUSDT'), null);
  assert.notEqual(binancePairError('BTCBUSD'), null);
  assert.notEqual(binancePairError('ETHBTC'), null);
  assert.notEqual(binancePairError(''), null);
});

test('converts pair prices into the USD value of one coin', () => {
  assert.equal(pairPriceToUsd('BTCUSDT', 100, 1), 100);
  assert.equal(pairPriceToUsd('BTCUSDT', 100, 0.99), 99);
  assert.equal(pairPriceToUsd('BTCUSD', 100, 0.5), 100);
  assert.equal(pairPriceToUsd('BTCBUSD', 100, 1), null);
  assert.equal(pairPriceToUsd('BTCUSDT', 0, 1), null);
});

test('normalises symbols and reads the effective USDT rate safely', () => {
  assert.equal(normalizeBinanceSymbol(' trxusdt '), 'TRXUSDT');
  assert.equal(effectiveUsdtUsdFromRpc([{ effective_rate: '0.998' }]), 0.998);
  assert.equal(effectiveUsdtUsdFromRpc(null), 1);
  assert.equal(effectiveUsdtUsdFromRpc([{ effective_rate: '0' }]), 1);
});
