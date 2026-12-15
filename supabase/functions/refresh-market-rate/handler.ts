import { parseHmacKeyConfig, verifyRateRefreshSignature } from './verify.ts';

const MAX_BODY_BYTES = 1024;
const NONCE_TTL_SECONDS = 600;

export interface RateRefreshDeps {
  getHmacConfig: () => Promise<unknown>;
  consumeNonce: (nonce: string, expiresAt: string) => Promise<boolean>;
  fetchBinanceRate: () => Promise<{ rate: number; fetchedAt: string }>;
  recordRate: (rate: number, fetchedAt: string) => Promise<boolean>;
  refreshCoinRates?: (usdtUsdRate: number) => Promise<unknown>;
  nowSeconds?: () => number;
}

function json(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

function unauthorized(): Response {
  return json({ error: 'unauthorized' }, 401);
}

/**
 * Authenticates the request before ANY privileged operation:
 * header format -> timestamp window -> HMAC -> atomic nonce consumption.
 */
export async function handleRateRefresh(
  req: Request,
  deps: RateRefreshDeps,
): Promise<Response> {
  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const timestamp = req.headers.get('x-timestamp') ?? '';
  const nonce = req.headers.get('x-nonce') ?? '';
  const signature = req.headers.get('x-signature') ?? '';

  if (!timestamp || !nonce || !signature) {
    return unauthorized();
  }

  const rawBody = await req.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
    return unauthorized();
  }

  // The canonical body is exactly "{}" so jsonb reserialization cannot change it.
  if (rawBody !== '{}') {
    return unauthorized();
  }

  try {
    JSON.parse(rawBody);
  } catch {
    return unauthorized();
  }

  let configValue: unknown;
  try {
    configValue = await deps.getHmacConfig();
  } catch {
    return json({ error: 'auth_unavailable' }, 503);
  }

  const config = parseHmacKeyConfig(configValue);
  if (!config) {
    return json({ error: 'auth_unavailable' }, 503);
  }

  const now = deps.nowSeconds?.() ?? Math.floor(Date.now() / 1000);
  const verification = await verifyRateRefreshSignature({
    timestamp,
    nonce,
    rawBody,
    signature,
    config,
    nowSeconds: now,
  });

  if (!verification.ok) {
    return unauthorized();
  }

  const expiresAt = new Date((now + NONCE_TTL_SECONDS) * 1000).toISOString();

  let consumed: boolean;
  try {
    consumed = await deps.consumeNonce(nonce, expiresAt);
  } catch {
    return json({ error: 'auth_unavailable' }, 503);
  }

  if (!consumed) {
    // Replay or concurrent duplicate: reject before touching market_rates.
    return unauthorized();
  }

  try {
    const { rate, fetchedAt } = await deps.fetchBinanceRate();
    const recorded = await deps.recordRate(rate, fetchedAt);

    // Coin-rate refresh is best-effort: the USDT rate has already been stored.
    let coinRates: unknown = null;
    if (deps.refreshCoinRates) {
      try {
        coinRates = await deps.refreshCoinRates(rate);
      } catch {
        coinRates = { error: 'coin_rate_refresh_failed' };
      }
    }

    return json({ ok: true, rate, fetchedAt, recorded, coinRates });
  } catch {
    return json({ error: 'rate_refresh_failed' }, 502);
  }
}
