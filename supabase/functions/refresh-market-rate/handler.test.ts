import assert from 'node:assert/strict';
import test from 'node:test';

import { handleRateRefresh, type RateRefreshDeps } from './handler.ts';

const SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
const NOW = 1700000000;
const NONCE = 'f'.repeat(32);
const CONFIG = { active: 'v1', keys: { v1: SECRET } };

async function sign(timestamp: string, nonce: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${timestamp}.${nonce}.${body}`),
  );
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function makeRequest(overrides: {
  timestamp?: string;
  nonce?: string;
  signature?: string;
  body?: string;
  method?: string;
} = {}): Promise<Request> {
  const timestamp = overrides.timestamp ?? String(NOW);
  const nonce = overrides.nonce ?? NONCE;
  const body = overrides.body ?? '{}';
  const signature = overrides.signature ?? (await sign(timestamp, nonce, body));

  return new Request('https://example.test/functions/v1/refresh-market-rate', {
    method: overrides.method ?? 'POST',
    headers: {
      'content-type': 'application/json',
      'x-timestamp': timestamp,
      'x-nonce': nonce,
      'x-signature': signature,
    },
    body: overrides.method === 'GET' ? undefined : body,
  });
}

function makeDeps(overrides: Partial<RateRefreshDeps> = {}) {
  const calls = { consumeNonce: 0, fetch: 0, record: 0 };
  const deps: RateRefreshDeps = {
    getHmacConfig: async () => CONFIG,
    consumeNonce: async () => {
      calls.consumeNonce += 1;
      return true;
    },
    fetchBinanceRate: async () => {
      calls.fetch += 1;
      return { rate: 0.99968, fetchedAt: '2026-12-13T00:00:00.000Z' };
    },
    recordRate: async () => {
      calls.record += 1;
      return true;
    },
    nowSeconds: () => NOW,
    ...overrides,
  };
  return { deps, calls };
}

test('valid signed request refreshes and records the rate', async () => {
  const { deps, calls } = makeDeps();
  const response = await handleRateRefresh(await makeRequest(), deps);

  assert.equal(response.status, 200);
  assert.deepEqual(calls, { consumeNonce: 1, fetch: 1, record: 1 });
  assert.equal((await response.json()).rate, 0.99968);
});

test('missing authentication headers are rejected before any work', async () => {
  const { deps, calls } = makeDeps();
  const request = new Request('https://example.test/fn', { method: 'POST', body: '{}' });
  const response = await handleRateRefresh(request, deps);

  assert.equal(response.status, 401);
  assert.deepEqual(calls, { consumeNonce: 0, fetch: 0, record: 0 });
});

test('wrong signature is rejected', async () => {
  const { deps, calls } = makeDeps();
  const response = await handleRateRefresh(
    await makeRequest({ signature: '0'.repeat(64) }),
    deps,
  );

  assert.equal(response.status, 401);
  assert.deepEqual(calls, { consumeNonce: 0, fetch: 0, record: 0 });
});

test('expired timestamp is rejected', async () => {
  const { deps, calls } = makeDeps({ nowSeconds: () => NOW + 301 });
  const response = await handleRateRefresh(await makeRequest(), deps);

  assert.equal(response.status, 401);
  assert.deepEqual(calls, { consumeNonce: 0, fetch: 0, record: 0 });
});

test('replayed nonce is rejected before market_rates write', async () => {
  const { deps, calls } = makeDeps();
  deps.consumeNonce = async () => {
    calls.consumeNonce += 1;
    return false;
  };
  const response = await handleRateRefresh(await makeRequest(), deps);

  assert.equal(response.status, 401);
  assert.deepEqual(calls, { consumeNonce: 1, fetch: 0, record: 0 });
});

test('malformed body is rejected', async () => {
  const { deps, calls } = makeDeps();
  const response = await handleRateRefresh(await makeRequest({ body: '{"a":1}' }), deps);

  assert.equal(response.status, 401);
  assert.deepEqual(calls, { consumeNonce: 0, fetch: 0, record: 0 });
});

test('Binance failure returns 502 after the nonce is consumed', async () => {
  const { deps, calls } = makeDeps({
    fetchBinanceRate: async () => {
      throw new Error('binance_down');
    },
  });
  const response = await handleRateRefresh(await makeRequest(), deps);

  assert.equal(response.status, 502);
  assert.deepEqual(calls, { consumeNonce: 1, fetch: 0, record: 0 });
});

test('non-POST methods are rejected', async () => {
  const { deps } = makeDeps();
  const response = await handleRateRefresh(
    new Request('https://example.test/fn', { method: 'GET' }),
    deps,
  );
  assert.equal(response.status, 405);
});
