export interface BinanceRate {
  rate: number;
  fetchedAt: string;
}

export const USDT_USD_SYMBOL = 'USDTUSD';
export const MIN_SANE_USDT_USD = 0.5;
export const MAX_SANE_USDT_USD = 2;

/**
 * Parses a Binance /api/v3/ticker/price response for USDTUSD.
 * Rejects wrong symbols and implausible values instead of writing them.
 */
export function parseBinanceUsdtUsdPrice(
  payload: unknown,
  now: () => Date = () => new Date(),
): BinanceRate {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('binance_payload_invalid');
  }

  const record = payload as Record<string, unknown>;
  if (record.symbol !== USDT_USD_SYMBOL) {
    throw new Error('binance_symbol_mismatch');
  }

  const rate = typeof record.price === 'string' ? Number(record.price) : Number.NaN;
  if (!Number.isFinite(rate) || rate < MIN_SANE_USDT_USD || rate > MAX_SANE_USDT_USD) {
    throw new Error('binance_rate_out_of_range');
  }

  return { rate, fetchedAt: now().toISOString() };
}
