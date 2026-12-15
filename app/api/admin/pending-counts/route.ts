import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';

/**
 * Actionable pending counts for the Admin sidebar. Only records that need an
 * Owner action are counted, using head-only aggregate queries (no row data).
 */
export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const service = createSupabaseServiceClient();

  const [orders, deposits, support] = await Promise.all([
    // Orders not yet delivered or explicitly flagged for review.
    service
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .in('fulfillment_status', ['pending_delivery', 'flagged']),
    // Deposits waiting for manual verification, including flagged ones.
    service
      .from('crypto_deposit_requests')
      .select('id', { count: 'exact', head: true })
      .in('status', ['pending_review', 'flagged']),
    // Tickets that need a Support response (never ones waiting for the Buyer).
    service
      .from('support_tickets')
      .select('id', { count: 'exact', head: true })
      .in('status', ['open', 'in_progress', 'waiting_for_support']),
  ]);

  if (orders.error || deposits.error || support.error) {
    return NextResponse.json(
      {
        error: 'DB_ERROR',
        message:
          orders.error?.message ?? deposits.error?.message ?? support.error?.message ?? 'Failed.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    {
      orders: orders.count ?? 0,
      deposits: deposits.count ?? 0,
      support: support.count ?? 0,
    },
    { headers: NO_STORE_HEADERS }
  );
}
