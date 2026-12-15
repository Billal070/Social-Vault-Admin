import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import {
  effectiveUsdtUsdFromRpc,
  fetchBinanceCoinRate,
  normalizeBinanceSymbol,
  recordCoinLiveRate,
} from '@/lib/server/binance-rates';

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
  const usdtUsd = effectiveUsdtUsdFromRpc(rateRows);

  const results: {
    id: string;
    symbol: string;
    ok: boolean;
    rateUsd?: number;
    error?: string;
  }[] = [];

  for (const method of (methods ?? []) as MethodRow[]) {
    const symbol = normalizeBinanceSymbol(method.binance_symbol);
    const fetched = await fetchBinanceCoinRate(symbol, usdtUsd);
    await recordCoinLiveRate(service, method.id, fetched);

    results.push({
      id: method.id,
      symbol: fetched.symbol,
      ok: fetched.ok,
      rateUsd: fetched.rateUsd ?? undefined,
      error: fetched.error ?? undefined,
    });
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
