import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { toDepositMethodDto, type DepositMethodRow } from '@/lib/server/deposit-methods';

/** Owner-only list of USDT TRC20/BEP20 payment methods with real QR data URLs. */
export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('deposit_payment_methods')
    .select('*')
    .order('sort_order', { ascending: true });

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const items = await Promise.all(
    ((data ?? []) as DepositMethodRow[]).map((row) => toDepositMethodDto(row))
  );

  return NextResponse.json(
    { items, totalCount: items.length },
    { headers: NO_STORE_HEADERS }
  );
}
