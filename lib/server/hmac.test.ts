import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { computeInternalHmacSignature, verifyInternalHmacRequest } from './hmac';

const SECRET = 'test-internal-fulfillment-secret-32-bytes';

test('Accepts valid timestamped HMAC signature and consumes nonce exactly once', async () => {
  const seen = new Set<string>();
  const consumeNonce = async (n: string) => {
    if (seen.has(n)) return false;
    seen.add(n);
    return true;
  };

  const nowMs = 1_750_000_000_000;
  const ts = String(Math.floor(nowMs / 1000));
  const nonce = crypto.randomUUID();
  const rawBody = JSON.stringify({ orderId: '11111111-1111-4111-8111-111111111111' });
  const signature = computeInternalHmacSignature(ts, nonce, rawBody, SECRET);

  const first = await verifyInternalHmacRequest({
    rawBody,
    headers: { timestamp: ts, nonce, signature },
    secret: SECRET,
    consumeNonce,
    nowMs,
  });
  assert.equal(first.ok, true);

  const replay = await verifyInternalHmacRequest({
    rawBody,
    headers: { timestamp: ts, nonce, signature },
    secret: SECRET,
    consumeNonce,
    nowMs,
  });
  assert.equal(replay.ok, false);
  if (!replay.ok) {
    assert.equal(replay.code, 'REPLAYED_NONCE');
    assert.equal(replay.status, 409);
  }
});

test('NEVER calls consumeNonce when signature is invalid or body is tampered', async () => {
  let nonceDbTouched = false;
  const consumeNonce = async () => {
    nonceDbTouched = true;
    return true;
  };

  const nowMs = 1_750_000_000_000;
  const ts = String(Math.floor(nowMs / 1000));
  const nonce = crypto.randomUUID();
  const signedBody = JSON.stringify({ orderId: '11111111-1111-4111-8111-111111111111' });
  const tamperedBody = JSON.stringify({ orderId: '22222222-2222-4222-8222-222222222222' });
  const signature = computeInternalHmacSignature(ts, nonce, signedBody, SECRET);

  const result = await verifyInternalHmacRequest({
    rawBody: tamperedBody,
    headers: { timestamp: ts, nonce, signature },
    secret: SECRET,
    consumeNonce,
    nowMs,
  });

  assert.equal(result.ok, false);
  assert.equal(nonceDbTouched, false);
  if (!result.ok) {
    assert.equal(result.code, 'INVALID_SIGNATURE');
  }
});

test('Rejects expired timestamps beyond 300s skew window before touching nonce storage', async () => {
  let nonceDbTouched = false;
  const nowMs = 1_750_000_000_000;
  const expiredTs = String(Math.floor(nowMs / 1000) - 301);
  const nonce = crypto.randomUUID();
  const rawBody = JSON.stringify({ orderId: '11111111-1111-4111-8111-111111111111' });
  const signature = computeInternalHmacSignature(expiredTs, nonce, rawBody, SECRET);

  const result = await verifyInternalHmacRequest({
    rawBody,
    headers: { timestamp: expiredTs, nonce, signature },
    secret: SECRET,
    consumeNonce: async () => {
      nonceDbTouched = true;
      return true;
    },
    nowMs,
  });

  assert.equal(result.ok, false);
  assert.equal(nonceDbTouched, false);
  if (!result.ok) {
    assert.equal(result.code, 'TIMESTAMP_EXPIRED');
  }
});

test('Rejects malformed header formats immediately', async () => {
  const result = await verifyInternalHmacRequest({
    rawBody: '{}',
    headers: { timestamp: 'not-a-timestamp', nonce: 'not-a-uuid', signature: 'short' },
    secret: SECRET,
    consumeNonce: async () => true,
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, 'MALFORMED_HEADERS');
    assert.equal(result.status, 400);
  }
});
