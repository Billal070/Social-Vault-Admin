import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  computeSourceRowFingerprint,
  decryptVaultPayload,
  encryptVaultPayload,
  rotateVaultSecret,
  type VaultCredentialPayload,
  type VaultKeyRing,
} from './vault-crypto';

function makeKeyRing(): VaultKeyRing {
  return {
    activeKeyVersion: 1,
    keys: {
      1: crypto.randomBytes(32),
      2: crypto.randomBytes(32),
    },
  };
}

const SAMPLE_PAYLOAD: VaultCredentialPayload = {
  username: 'fb.aged.10008492',
  password: 'Str0ng!VaultPassword',
  email: 'recovery@example.net',
  emailPassword: 'MailPass!99',
  twoFactorSecret: 'JBSWY3DPEHPK3PXP',
  recoveryInfo: 'Backup codes stored offline',
};

test('AES-256-GCM encrypts and decrypts credential payloads with random IVs', () => {
  const ring = makeKeyRing();
  const id = '11111111-1111-4111-8111-111111111111';

  const encA = encryptVaultPayload(id, SAMPLE_PAYLOAD, ring);
  const encB = encryptVaultPayload(id, SAMPLE_PAYLOAD, ring);

  assert.notEqual(encA.iv, encB.iv);
  assert.notEqual(encA.ciphertext, encB.ciphertext);
  assert.equal(encA.keyVersion, 1);

  const decrypted = decryptVaultPayload(id, encA, ring);
  assert.deepEqual(decrypted, SAMPLE_PAYLOAD);
});

test('Rejects decryption if ciphertext is swapped onto a different vaultItemId (row-bound AAD)', () => {
  const ring = makeKeyRing();
  const idA = '11111111-1111-4111-8111-111111111111';
  const idB = '22222222-2222-4222-8222-222222222222';

  const encrypted = encryptVaultPayload(idA, SAMPLE_PAYLOAD, ring);
  assert.throws(() => decryptVaultPayload(idB, encrypted, ring));
});

test('Rejects tampered ciphertext or authentication tag', () => {
  const ring = makeKeyRing();
  const id = '33333333-3333-4333-8333-333333333333';
  const encrypted = encryptVaultPayload(id, SAMPLE_PAYLOAD, ring);

  const tamperedBuf = Buffer.from(encrypted.ciphertext, 'base64');
  tamperedBuf[0] ^= 0xff;
  assert.throws(() =>
    decryptVaultPayload(id, { ...encrypted, ciphertext: tamperedBuf.toString('base64') }, ring)
  );
});

test('Supports zero-downtime key rotation from V1 to V2', () => {
  const ring = makeKeyRing();
  const id = '44444444-4444-4444-8444-444444444444';

  const v1Secret = encryptVaultPayload(id, SAMPLE_PAYLOAD, ring, 1);
  assert.equal(v1Secret.keyVersion, 1);

  const rotatedRing: VaultKeyRing = { ...ring, activeKeyVersion: 2 };
  const v2Secret = rotateVaultSecret(id, v1Secret, rotatedRing);
  assert.equal(v2Secret.keyVersion, 2);
  assert.notEqual(v2Secret.iv, v1Secret.iv);

  const decrypted = decryptVaultPayload(id, v2Secret, rotatedRing);
  assert.deepEqual(decrypted, SAMPLE_PAYLOAD);
});

test('Source row fingerprint is deterministic and detects username changes', () => {
  const key = crypto.randomBytes(32).toString('base64');
  const fp1 = computeSourceRowFingerprint('SV-ROW-001', 'FBUser_99', key);
  const fp2 = computeSourceRowFingerprint('SV-ROW-001', 'fbuser_99 ', key);
  const fpChanged = computeSourceRowFingerprint('SV-ROW-001', 'FBUser_100', key);

  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fpChanged);
});
