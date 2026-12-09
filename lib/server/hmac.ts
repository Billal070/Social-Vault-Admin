import crypto from 'node:crypto';

export const HMAC_MAX_SKEW_SECONDS = 300;
const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX_64_REGEX = /^[0-9a-f]{64}$/i;

export interface HmacHeaders {
  timestamp: string | null;
  nonce: string | null;
  signature: string | null;
}

export type HmacVerificationResult =
  | { ok: true; nonce: string; timestampSeconds: number }
  | {
      ok: false;
      status: 400 | 401 | 409 | 503;
      code:
        | 'SECRET_NOT_CONFIGURED'
        | 'MALFORMED_HEADERS'
        | 'TIMESTAMP_EXPIRED'
        | 'INVALID_SIGNATURE'
        | 'REPLAYED_NONCE';
      message: string;
    };

/**
 * Canonical signing input: `${timestamp}.${nonce}.${rawBody}`
 */
export function computeInternalHmacSignature(
  timestamp: string,
  nonce: string,
  rawBody: string,
  secret: string
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${nonce}.${rawBody}`, 'utf8')
    .digest('hex');
}

/**
 * Strictly ordered HMAC verification pipeline (Correction #1):
 *   1. Confirm secret is configured
 *   2. Validate X-SV-Timestamp, UUIDv4 X-SV-Nonce, and 64-hex X-SV-Signature formats
 *   3. Enforce |now - timestamp| <= 300s
 *   4. Verify exact raw-body HMAC-SHA256 using crypto.timingSafeEqual
 *   5. ONLY AFTER cryptographic verification succeeds, call consumeNonce(nonce)
 *      so unauthenticated or forged requests perform ZERO database writes.
 */
export async function verifyInternalHmacRequest(params: {
  rawBody: string;
  headers: HmacHeaders;
  secret: string | undefined;
  consumeNonce: (nonce: string) => Promise<boolean>;
  nowMs?: number;
}): Promise<HmacVerificationResult> {
  const secret = params.secret?.trim();
  if (!secret) {
    return {
      ok: false,
      status: 503,
      code: 'SECRET_NOT_CONFIGURED',
      message: 'Internal fulfillment HMAC secret is not configured.',
    };
  }

  const tsRaw = params.headers.timestamp?.trim() ?? '';
  const nonce = params.headers.nonce?.trim() ?? '';
  const sigRaw = params.headers.signature?.trim().toLowerCase() ?? '';

  if (!/^\d{10,13}$/.test(tsRaw) || !UUID_V4_REGEX.test(nonce) || !HEX_64_REGEX.test(sigRaw)) {
    return {
      ok: false,
      status: 400,
      code: 'MALFORMED_HEADERS',
      message: 'Missing or malformed HMAC authentication headers.',
    };
  }

  const timestampSeconds = Number(tsRaw);
  const nowSeconds = Math.floor((params.nowMs ?? Date.now()) / 1000);
  if (!Number.isFinite(timestampSeconds) || Math.abs(nowSeconds - timestampSeconds) > HMAC_MAX_SKEW_SECONDS) {
    return {
      ok: false,
      status: 401,
      code: 'TIMESTAMP_EXPIRED',
      message: 'Request timestamp is outside the 300-second validity window.',
    };
  }

  const expectedHex = computeInternalHmacSignature(tsRaw, nonce, params.rawBody, secret);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(sigRaw, 'hex');

  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_SIGNATURE',
      message: 'Invalid HMAC signature.',
    };
  }

  // Only valid, fresh signatures reach atomic nonce insertion
  const accepted = await params.consumeNonce(nonce);
  if (!accepted) {
    return {
      ok: false,
      status: 409,
      code: 'REPLAYED_NONCE',
      message: 'Request nonce has already been used.',
    };
  }

  return { ok: true, nonce, timestampSeconds };
}
