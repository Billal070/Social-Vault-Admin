export interface CoinRateResult {
  id: string;
  symbol: string;
  ok: boolean;
  rateUsd?: number;
  error?: string;
}

/** Parses a Binance /api/v3/ticker/price payload for the requested symbol. */
export function parseBinanceTicker(payload: unknown, symbol: string): number {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('binance_payload_invalid');
  }
  const record = payload as Record<string, unknown>;
  if (record.symbol !== symbol) {
    throw new Error('binance_symbol_mismatch');
  }
  const price = typeof record.price === 'string' ? Number(record.price) : Number.NaN;
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error('binance_price_invalid');
  }
  return price;
}

/**
 * Converts a Binance pair price into the USD value of one coin.
 * USDT-quoted pairs are converted with the effective USDT/USD rate.
 * Other stablecoin quotes (BUSD/TUSD/FDUSD/...) are not USD.
 */
const NON_USD_STABLE_QUOTES = ['BUSD', 'TUSD', 'FDUSD', 'USDP', 'USDD'];

export function toUsdRate(symbol: string, price: number, usdtUsd: number): number {
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error('binance_price_invalid');
  }
  if (symbol.endsWith('USDT')) {
    if (!Number.isFinite(usdtUsd) || usdtUsd <= 0) {
      throw new Error('usdt_rate_invalid');
    }
    return price * usdtUsd;
  }
  if (
    symbol.endsWith('USD') &&
    !NON_USD_STABLE_QUOTES.some((quote) => symbol.endsWith(quote))
  ) {
    return price;
  }
  throw new Error('unsupported_pair');
}
