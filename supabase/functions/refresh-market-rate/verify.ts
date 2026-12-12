export interface HmacKeyConfig {
  active: string;
  keys: Record<string, string>;
}

export type VerifyResult =
  | { ok: true; keyVersion: string }
  | { ok: false; reason: string };

const TIMESTAMP_RE = /^\d{10}$/;
const NONCE_RE = /^[0-9a-f]{32}$/;
const SIGNATURE_RE = /^[0-9a-f]{64}$/;

export const MAX_CLOCK_SKEW_SECONDS = 300;

export function parseHmacKeyConfig(value: unknown): HmacKeyConfig | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const active = record.active;
  const keys = record.keys;

  if (typeof active !== 'string' || active.length === 0) return null;
  if (!keys || typeof keys !== 'object' || Array.isArray(keys)) return null;

  const parsedKeys: Record<string, string> = {};
  for (const [version, secret] of Object.entries(keys as Record<string, unknown>)) {
    if (typeof secret !== 'string' || secret.length < 32) return null;
    parsedKeys[version] = secret;
  }

  if (!parsedKeys[active]) return null;
  return { active, keys: parsedKeys };
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Canonical message: timestamp + "." + nonce + "." + rawBody
 * Timestamp must be the exact header string that was signed.
 */
export function buildCanonicalMessage(
  timestamp: string,
  nonce: string,
  rawBody: string,
): string {
  return `${timestamp}.${nonce}.${rawBody}`;
}

export async function verifyRateRefreshSignature(input: {
  timestamp: string;
  nonce: string;
  rawBody: string;
  signature: string;
  config: HmacKeyConfig;
  nowSeconds?: number;
}): Promise<VerifyResult> {
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);

  if (!TIMESTAMP_RE.test(input.timestamp)) {
    return { ok: false, reason: 'timestamp_format' };
  }

  const timestamp = Number(input.timestamp);
  if (!Number.isSafeInteger(timestamp)) {
    return { ok: false, reason: 'timestamp_format' };
  }

  if (Math.abs(now - timestamp) > MAX_CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: 'timestamp_expired' };
  }

  if (!NONCE_RE.test(input.nonce)) {
    return { ok: false, reason: 'nonce_format' };
  }

  if (!SIGNATURE_RE.test(input.signature)) {
    return { ok: false, reason: 'signature_format' };
  }

  const message = new TextEncoder().encode(
    buildCanonicalMessage(input.timestamp, input.nonce, input.rawBody),
  );
  const signature = hexToBytes(input.signature);

  const orderedVersions = [
    input.config.active,
    ...Object.keys(input.config.keys).filter((version) => version !== input.config.active),
  ];

  for (const version of orderedVersions) {
    const secret = input.config.keys[version];
    if (!secret) continue;

    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );

    const valid = await crypto.subtle.verify('HMAC', key, signature, message);
    if (valid) return { ok: true, keyVersion: version };
  }

  return { ok: false, reason: 'signature_mismatch' };
}
