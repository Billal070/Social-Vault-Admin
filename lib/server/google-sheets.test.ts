import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSourceRowFingerprint, maskIdentifier } from './google-sheets';

test('computeSourceRowFingerprint is deterministic and requires zero VAULT_* env vars', () => {
  const prevV1 = process.env.VAULT_ENCRYPTION_KEY_V1;
  const prevFp = process.env.VAULT_FINGERPRINT_KEY;
  delete process.env.VAULT_ENCRYPTION_KEY_V1;
  delete process.env.VAULT_FINGERPRINT_KEY;

  try {
    const a = computeSourceRowFingerprint('ROW-001', 'FB_Account_Alpha');
    const b = computeSourceRowFingerprint(' ROW-001 ', 'fb_account_alpha ');
    const c = computeSourceRowFingerprint('ROW-001', 'fb_account_beta');

    assert.equal(a.length, 64);
    assert.equal(a, b);
    assert.notEqual(a, c);
  } finally {
    if (prevV1 !== undefined) process.env.VAULT_ENCRYPTION_KEY_V1 = prevV1;
    if (prevFp !== undefined) process.env.VAULT_FINGERPRINT_KEY = prevFp;
  }
});

test('maskIdentifier redacts primary identifiers safely', () => {
  assert.equal(maskIdentifier(''), '—');
  assert.equal(maskIdentifier('abc'), '***');
  assert.equal(maskIdentifier('user12'), 'u***2');
  assert.equal(maskIdentifier('facebook_user_01'), 'fa******01');
});
