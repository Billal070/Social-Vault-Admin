import type { createSupabaseServiceClient } from '@/lib/supabase/server';

const BINANCE_TICKER = 'https://data-api.binance.vision/api/v3/ticker/price';

/** Quote assets that look like USD on Binance but are not the US dollar. */
const NON_USD_STABLE_QUOTES = ['BUSD', 'TUSD', 'FDUSD', 'USDP', 'USDD'];

const PAIR_PATTERN = /^[A-Z0-9]{5,24}$/;

export interface BinanceCoinRate {
  ok: boolean;
  symbol: string;
  /** USD value of one coin, already converted from the pair quote asset. */
  rateUsd: number | null;
  error: string | null;
  /** True when the pair itself is unusable, so retrying will not help. */
  invalidPair: boolean;
}

export function normalizeBinanceSymbol(value: string | null | undefined): string {
  return (value ?? '').trim().toUpperCase();
}

/**
 * Validates a Binance spot pair without calling the network. Only pairs quoted
 * in USDT or USD are supported, and stablecoins are configured manually.
 */
export function binancePairError(value: string): string | null {
  const symbol = normalizeBinanceSymbol(value);
  if (!symbol) return 'Enter a Binance trading pair for live rates.';
  if (!PAIR_PATTERN.test(symbol)) return 'Enter a valid Binance pair, e.g. TRXUSDT.';
  if (symbol.startsWith('USDT') || symbol.startsWith('USDC')) {
    return 'USDT and USDC are configured with a manual rate. Enter a pair such as TRXUSDT.';
  }
  if (NON_USD_STABLE_QUOTES.some((quote) => symbol.endsWith(quote))) {
    return 'This pair is quoted in a stablecoin, not USD. Use a USDT or USD pair.';
  }
  if (!symbol.endsWith('USDT') && !symbol.endsWith('USD')) {
    return 'Use a Binance pair quoted in USDT or USD, e.g. TRXUSDT.';
  }
  return null;
}

/** Converts a Binance pair price into the USD value of one coin. */
export function pairPriceToUsd(
  symbol: string,
  price: number,
  usdtUsd: number
): number | null {
  if (!Number.isFinite(price) || price <= 0) return null;
  if (symbol.endsWith('USDT')) {
    return Number.isFinite(usdtUsd) && usdtUsd > 0 ? price * usdtUsd : null;
  }
  if (
    symbol.endsWith('USD') &&
    !NON_USD_STABLE_QUOTES.some((quote) => symbol.endsWith(quote))
  ) {
    return price;
  }
  return null;
}

/** Reads the effective USDT/USD rate from a get_effective_usdt_usd_rate response. */
export function effectiveUsdtUsdFromRpc(data: unknown): number {
  const row = Array.isArray(data) ? data[0] : data;
  const value = Number(
    row && typeof row === 'object'
      ? (row as { effective_rate?: unknown }).effective_rate
      : NaN
  );
  return Number.isFinite(value) && value > 0 ? value : 1;
}

/**
 * Fetches one Binance pair and returns its USD value. Network failures are
 * reported as recoverable; a definitively unknown pair is marked invalid.
 */
export async function fetchBinanceCoinRate(
  value: string,
  usdtUsd: number
): Promise<BinanceCoinRate> {
  const symbol = normalizeBinanceSymbol(value);
  const configError = binancePairError(symbol);
  if (configError) {
    return { ok: false, symbol, rateUsd: null, error: configError, invalidPair: true };
  }

  try {
    const response = await fetch(
      `${BINANCE_TICKER}?symbol=${encodeURIComponent(symbol)}`,
      {
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
        headers: { Accept: 'application/json' },
      }
    );

    if (response.status === 400) {
      return {
        ok: false,
        symbol,
        rateUsd: null,
        error: `Binance does not list ${symbol}.`,
        invalidPair: true,
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        symbol,
        rateUsd: null,
        error: `Binance returned HTTP ${response.status}.`,
        invalidPair: false,
      };
    }

    const payload = (await response.json()) as { symbol?: string; price?: string };
    if (payload.symbol !== symbol) {
      return {
        ok: false,
        symbol,
        rateUsd: null,
        error: 'Binance returned a different trading pair.',
        invalidPair: false,
      };
    }

    const rateUsd = pairPriceToUsd(symbol, Number(payload.price), usdtUsd);
    if (rateUsd === null) {
      return {
        ok: false,
        symbol,
        rateUsd: null,
        error: 'Unsupported pair. Use a pair quoted in USDT or USD.',
        invalidPair: true,
      };
    }

    return { ok: true, symbol, rateUsd, error: null, invalidPair: false };
  } catch {
    return {
      ok: false,
      symbol,
      rateUsd: null,
      error: 'Binance is unreachable right now.',
      invalidPair: false,
    };
  }
}

/** Persists a fetched rate (or its error) on the payment method. */
export async function recordCoinLiveRate(
  service: ReturnType<typeof createSupabaseServiceClient>,
  methodId: string,
  result: BinanceCoinRate
): Promise<void> {
  if (result.ok && result.rateUsd !== null) {
    await service.rpc('record_coin_live_rate', {
      p_method_id: methodId,
      p_rate: result.rateUsd,
      p_fetched_at: new Date().toISOString(),
    });
    return;
  }

  await service.rpc('record_coin_live_rate', {
    p_method_id: methodId,
    p_rate: null,
    p_fetched_at: null,
    p_error: result.error ?? 'coin_rate_failed',
  });
}
