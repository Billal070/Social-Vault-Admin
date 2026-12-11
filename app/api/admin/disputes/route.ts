import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const search = req.nextUrl.searchParams.get('search')?.trim().toLowerCase() ?? '';
  const status = req.nextUrl.searchParams.get('status')?.trim() ?? 'all';

  const service = createSupabaseServiceClient();
  let query = service
    .from('disputes')
    .select(
      'id, reason, amount_usd_cents, status, opened_at, orders!inner(reference), profiles!disputes_buyer_user_id_fkey(email)'
    )
    .order('opened_at', { ascending: false })
    .limit(200);

  if (status && status !== 'all') {
    query = query.eq('status', status);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  let items = (data ?? []).map((row) => {
    const ord = Array.isArray(row.orders) ? row.orders[0] : row.orders;
    const prof = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    return {
      id: row.id as string,
      orderReference: (ord as { reference?: string } | null)?.reference ?? '—',
      buyerEmail: (prof as { email?: string } | null)?.email ?? 'unknown',
      reason: row.reason as string,
      amountUsdCents: Number(row.amount_usd_cents),
      status: row.status as
        | 'open'
        | 'under_review'
        | 'resolved_replaced'
        | 'resolved_refunded'
        | 'closed',
      openedAt: row.opened_at as string,
    };
  });

  if (search) {
    items = items.filter(
      (d) =>
        d.orderReference.toLowerCase().includes(search) ||
        d.buyerEmail.toLowerCase().includes(search) ||
        d.reason.toLowerCase().includes(search)
    );
  }

  return NextResponse.json(
    {
      items,
      totalCount: items.length,
      meta: { backendStatus: 'connected', fetchedAt: new Date().toISOString() },
    },
    { headers: NO_STORE_HEADERS }
  );
}
