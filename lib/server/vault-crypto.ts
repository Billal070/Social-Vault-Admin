import crypto from 'node:crypto';

export interface VaultCredentialPayload {
  username: string;
  password: string;
  email: string | null;
  emailPassword: string | null;
  twoFactorSecret: string | null;
  recoveryInfo: string | null;
}

export interface EncryptedVaultSecret {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}

export interface VaultKeyRing {
  activeKeyVersion: number;
  keys: Record<number, Buffer>;
}

const AES_ALGORITHM = 'aes-256-gcm';
const IV_BYTE_LENGTH = 12;
const KEY_BYTE_LENGTH = 32;

function decodeBase64Key(raw: string, label: string): Buffer {
  const buf = Buffer.from(raw.trim(), 'base64');
  if (buf.length !== KEY_BYTE_LENGTH) {
    throw new Error(`${label} must decode to exactly 32 bytes (256 bits) from base64.`);
  }
  return buf;
}

/**
 * Loads versioned AES-256-GCM keys from server environment variables.
 * Supports VAULT_ENCRYPTION_KEY_V1, VAULT_ENCRYPTION_KEY_V2, ... for zero-downtime rotation.
 */
export function loadVaultKeyRingFromEnv(env: NodeJS.ProcessEnv = process.env): VaultKeyRing {
  const keys: Record<number, Buffer> = {};
  for (const [envKey, value] of Object.entries(env)) {
    const match = /^VAULT_ENCRYPTION_KEY_V(\d+)$/.exec(envKey);
    if (match && value && value.trim()) {
      const version = Number(match[1]);
      if (Number.isInteger(version) && version >= 1) {
        keys[version] = decodeBase64Key(value, envKey);
      }
    }
  }

  const activeRaw = env.VAULT_ACTIVE_KEY_VERSION?.trim() || '1';
  const activeKeyVersion = Number(activeRaw);
  if (!Number.isInteger(activeKeyVersion) || activeKeyVersion < 1) {
    throw new Error('VAULT_ACTIVE_KEY_VERSION must be a positive integer.');
  }
  if (!keys[activeKeyVersion]) {
    throw new Error(
      `Missing active vault encryption key VAULT_ENCRYPTION_KEY_V${activeKeyVersion}.`
    );
  }

  return { activeKeyVersion, keys };
}

/**
 * Encrypts a credential payload using AES-256-GCM with a random 12-byte IV
 * and row-bound AAD = vaultItemId (preventing cross-row ciphertext swapping).
 */
export function encryptVaultPayload(
  vaultItemId: string,
  payload: VaultCredentialPayload,
  keyRing: VaultKeyRing = loadVaultKeyRingFromEnv(),
  keyVersionOverride?: number
): EncryptedVaultSecret {
  const version = keyVersionOverride ?? keyRing.activeKeyVersion;
  const key = keyRing.keys[version];
  if (!key) {
    throw new Error(`Vault encryption key version ${version} is not loaded.`);
  }

  const iv = crypto.randomBytes(IV_BYTE_LENGTH);
  const cipher = crypto.createCipheriv(AES_ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(vaultItemId, 'utf8'));

  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keyVersion: version,
  };
}

/**
 * Decrypts a vault secret strictly bound to vaultItemId AAD.
 * Throws if ciphertext, IV, authTag, or row ID has been tampered with.
 */
export function decryptVaultPayload(
  vaultItemId: string,
  secret: EncryptedVaultSecret,
  keyRing: VaultKeyRing = loadVaultKeyRingFromEnv()
): VaultCredentialPayload {
  const key = keyRing.keys[secret.keyVersion];
  if (!key) {
    throw new Error(`Vault decryption key version ${secret.keyVersion} is not loaded.`);
  }

  const iv = Buffer.from(secret.iv, 'base64');
  const authTag = Buffer.from(secret.authTag, 'base64');
  const ciphertext = Buffer.from(secret.ciphertext, 'base64');

  const decipher = crypto.createDecipheriv(AES_ALGORITHM, key, iv);
  decipher.setAAD(Buffer.from(vaultItemId, 'utf8'));
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  return JSON.parse(decrypted) as VaultCredentialPayload;
}

/**
 * Re-encrypts an existing secret under the active key version with a fresh IV.
 */
export function rotateVaultSecret(
  vaultItemId: string,
  secret: EncryptedVaultSecret,
  keyRing: VaultKeyRing = loadVaultKeyRingFromEnv()
): EncryptedVaultSecret {
  const plaintext = decryptVaultPayload(vaultItemId, secret, keyRing);
  return encryptVaultPayload(vaultItemId, plaintext, keyRing, keyRing.activeKeyVersion);
}

/**
 * Computes a deterministic server-keyed HMAC-SHA256 fingerprint for Google Sheets
 * row verification (binds stable sourceRecordId + primary credential identifier without
 * storing plaintext in vault_items).
 */
export function computeSourceRowFingerprint(
  sourceRecordId: string,
  primaryIdentifier: string,
  fingerprintKeyBase64?: string
): string {
  const rawKey = fingerprintKeyBase64 ?? process.env.VAULT_FINGERPRINT_KEY;
  if (!rawKey || !rawKey.trim()) {
    throw new Error('VAULT_FINGERPRINT_KEY is required for Google Sheets row fingerprinting.');
  }
  const key = decodeBase64Key(rawKey, 'VAULT_FINGERPRINT_KEY');
  const normalized = `${sourceRecordId.trim()}::${primaryIdentifier.trim().toLowerCase()}`;
  return crypto.createHmac('sha256', key).update(normalized, 'utf8').digest('hex');
}
