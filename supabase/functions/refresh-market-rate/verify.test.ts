import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildCanonicalMessage,
  parseHmacKeyConfig,
  verifyRateRefreshSignature,
} from './verify.ts';

const SECRET_V1 = 'v1-secret-0123456789abcdef0123456789abcdef';
const SECRET_V2 = 'v2-secret-fedcba9876543210fedcba9876543210';

async function sign(message: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(message),
  );
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

test('canonical message is timestamp.nonce.rawBody', () => {
  assert.equal(buildCanonicalMessage('1700000000', 'a'.repeat(32), '{}'), `1700000000.${'a'.repeat(32)}.{}`);
});

test('parseHmacKeyConfig validates the active key and key strength', () => {
  assert.equal(parseHmacKeyConfig(null), null);
  assert.equal(parseHmacKeyConfig({ active: 'v1', keys: {} }), null);
  assert.equal(parseHmacKeyConfig({ active: 'v1', keys: { v1: 'short' } }), null);

  const parsed = parseHmacKeyConfig({
    active: 'v2',
    keys: { v1: SECRET_V1, v2: SECRET_V2 },
  });
  assert.deepEqual(parsed, {
    active: 'v2',
    keys: { v1: SECRET_V1, v2: SECRET_V2 },
  });
});

test('verifies the active key', async () => {
  const timestamp = '1700000000';
  const nonce = 'b'.repeat(32);
  const message = buildCanonicalMessage(timestamp, nonce, '{}');
  const signature = await sign(message, SECRET_V1);

  const result = await verifyRateRefreshSignature({
    timestamp,
    nonce,
    rawBody: '{}',
    signature,
    config: { active: 'v1', keys: { v1: SECRET_V1 } },
    nowSeconds: 1700000000,
  });

  assert.deepEqual(result, { ok: true, keyVersion: 'v1' });
});

test('accepts the previous key during rotation overlap', async () => {
  const timestamp = '1700000000';
  const nonce = 'c'.repeat(32);
  const message = buildCanonicalMessage(timestamp, nonce, '{}');
  const signature = await sign(message, SECRET_V1);

  const result = await verifyRateRefreshSignature({
    timestamp,
    nonce,
    rawBody: '{}',
    signature,
    config: { active: 'v2', keys: { v1: SECRET_V1, v2: SECRET_V2 } },
    nowSeconds: 1700000000,
  });

  assert.deepEqual(result, { ok: true, keyVersion: 'v1' });
});

test('rejects expired and future timestamps', async () => {
  const timestamp = '1700000000';
  const nonce = 'd'.repeat(32);
  const signature = await sign(buildCanonicalMessage(timestamp, nonce, '{}'), SECRET_V1);
  const base = {
    timestamp,
    nonce,
    rawBody: '{}',
    signature,
    config: { active: 'v1', keys: { v1: SECRET_V1 } },
  };

  assert.deepEqual(await verifyRateRefreshSignature({ ...base, nowSeconds: 1700000301 }), {
    ok: false,
    reason: 'timestamp_expired',
  });
  assert.deepEqual(await verifyRateRefreshSignature({ ...base, nowSeconds: 1699999699 }), {
    ok: false,
    reason: 'timestamp_expired',
  });
});

test('rejects malformed nonce, signature and wrong secret', async () => {
  const timestamp = '1700000000';
  const nonce = 'e'.repeat(32);
  const signature = await sign(buildCanonicalMessage(timestamp, nonce, '{}'), SECRET_V1);
  const config = { active: 'v1', keys: { v1: SECRET_V1 } };

  assert.deepEqual(
    await verifyRateRefreshSignature({
      timestamp, nonce: 'XYZ', rawBody: '{}', signature, config, nowSeconds: 1700000000,
    }),
    { ok: false, reason: 'nonce_format' },
  );

  assert.deepEqual(
    await verifyRateRefreshSignature({
      timestamp, nonce, rawBody: '{}', signature: 'abc', config, nowSeconds: 1700000000,
    }),
    { ok: false, reason: 'signature_format' },
  );

  assert.deepEqual(
    await verifyRateRefreshSignature({
      timestamp,
      nonce,
      rawBody: '{}',
      signature,
      config: { active: 'v2', keys: { v2: SECRET_V2 } },
      nowSeconds: 1700000000,
    }),
    { ok: false, reason: 'signature_mismatch' },
  );
});
