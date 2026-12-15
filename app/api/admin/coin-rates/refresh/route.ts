import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

const BINANCE_TICKER = 'https://data-api.binance.vision/api/v3/ticker/price';

const NON_USD_STABLE_QUOTES = ['BUSD', 'TUSD', 'FDUSD', 'USDP', 'USDD'];

/** Binance quotes are usually in USDT; convert to USD with the effective USDT rate. */
function quoteToUsd(symbol: string, price: number, usdtUsd: number): number | null {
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

interface MethodRow {
  id: string;
  binance_symbol: string | null;
}

export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const service = createSupabaseServiceClient();
  const { data: methods, error } = await service
    .from('deposit_payment_methods')
    .select('id, binance_symbol')
    .eq('method_type', 'crypto')
    .eq('rate_source', 'live')
    .not('binance_symbol', 'is', null);

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const { data: rateRows } = await service.rpc('get_effective_usdt_usd_rate');
  const rateRow = (Array.isArray(rateRows) ? rateRows[0] : rateRows) as
    | { effective_rate: number | string | null }
    | null
    | undefined;
  const usdtUsd = Number(rateRow?.effective_rate ?? 1) || 1;

  const results: {
    id: string;
    symbol: string;
    ok: boolean;
    rateUsd?: number;
    error?: string;
  }[] = [];

  for (const method of (methods ?? []) as MethodRow[]) {
    const symbol = String(method.binance_symbol ?? '').trim().toUpperCase();
    try {
      if (!symbol) throw new Error('No Binance pair configured.');

      const response = await fetch(
        `${BINANCE_TICKER}?symbol=${encodeURIComponent(symbol)}`,
        {
          cache: 'no-store',
          signal: AbortSignal.timeout(5000),
          headers: { Accept: 'application/json' },
        }
      );
      if (!response.ok) throw new Error(`Binance returned HTTP ${response.status}.`);

      const payload = (await response.json()) as { symbol?: string; price?: string };
      if (payload.symbol !== symbol) {
        throw new Error('Binance returned a different trading pair.');
      }

      const usd = quoteToUsd(symbol, Number(payload.price), usdtUsd);
      if (usd === null) {
        throw new Error('Unsupported pair. Use a pair quoted in USDT or USD.');
      }

      const { error: recordError } = await service.rpc('record_coin_live_rate', {
        p_method_id: method.id,
        p_rate: usd,
        p_fetched_at: new Date().toISOString(),
      });
      if (recordError) throw new Error(recordError.message);

      results.push({ id: method.id, symbol, ok: true, rateUsd: usd });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Live rate refresh failed.';
      await service.rpc('record_coin_live_rate', {
        p_method_id: method.id,
        p_rate: null,
        p_fetched_at: null,
        p_error: message,
      });
      results.push({ id: method.id, symbol, ok: false, error: message });
    }
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'crypto_finance',
    action: 'deposit_method.rates_refreshed',
    targetEntity: 'deposit_payment_methods',
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: {
      usdtUsd,
      updated: results.filter((item) => item.ok).length,
      failed: results.filter((item) => !item.ok).length,
    },
  });

  return NextResponse.json(
    { ok: true, usdtUsd, results },
    { headers: NO_STORE_HEADERS }
  );
}
