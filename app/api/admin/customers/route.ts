import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const search = req.nextUrl.searchParams.get('search')?.trim().toLowerCase() ?? '';
  const standing = req.nextUrl.searchParams.get('standing')?.trim() ?? 'all';

  const service = createSupabaseServiceClient();
  let query = service
    .from('profiles')
    .select(
      'id, email, display_name, standing, created_at, wallets(balance_usd_cents), orders(id, total_usd_cents, fulfillment_status)'
    )
    .eq('role', 'buyer')
    .order('created_at', { ascending: false })
    .limit(200);

  if (standing && standing !== 'all') {
    query = query.eq('standing', standing);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  let items = (data ?? []).map((row) => {
    const wallet = Array.isArray(row.wallets) ? row.wallets[0] : row.wallets;
    const orders = Array.isArray(row.orders) ? row.orders : [];
    const lifetimeSpend = orders.reduce((sum, ord) => {
      const o = ord as { total_usd_cents?: number; fulfillment_status?: string };
      if (o.fulfillment_status === 'refunded') return sum;
      return sum + Number(o.total_usd_cents ?? 0);
    }, 0);

    return {
      id: row.id as string,
      email: row.email as string,
      displayName: (row.display_name as string) || 'Buyer',
      standing: row.standing as 'active' | 'restricted' | 'suspended',
      walletBalanceUsdCents: Number(
        (wallet as { balance_usd_cents?: number } | null)?.balance_usd_cents ?? 0
      ),
      orderCount: orders.length,
      lifetimeSpendUsdCents: lifetimeSpend,
      createdAt: row.created_at as string,
    };
  });

  if (search) {
    items = items.filter(
      (c) =>
        c.email.toLowerCase().includes(search) ||
        c.displayName.toLowerCase().includes(search)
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
