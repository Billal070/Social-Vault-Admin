import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const search = req.nextUrl.searchParams.get('search')?.trim().toLowerCase() ?? '';
  const status = req.nextUrl.searchParams.get('status')?.trim() ?? 'all';
  const priority = req.nextUrl.searchParams.get('priority')?.trim() ?? 'all';

  const service = createSupabaseServiceClient();
  let query = service
    .from('support_tickets')
    .select(
      'id, subject, status, priority, updated_at, orders(reference), profiles!support_tickets_buyer_user_id_fkey(email), ticket_messages(id)'
    )
    .order('updated_at', { ascending: false })
    .limit(200);

  if (status && status !== 'all') {
    query = query.eq('status', status);
  }
  if (priority && priority !== 'all') {
    query = query.eq('priority', priority);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  let items = (data ?? []).map((row) => {
    const prof = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    const ord = Array.isArray(row.orders) ? row.orders[0] : row.orders;
    const msgs = Array.isArray(row.ticket_messages) ? row.ticket_messages : [];
    return {
      id: row.id as string,
      subject: row.subject as string,
      buyerEmail: (prof as { email?: string } | null)?.email ?? 'unknown',
      orderReference: (ord as { reference?: string } | null)?.reference ?? null,
      status: row.status as 'open' | 'awaiting_buyer' | 'resolved',
      priority: row.priority as 'low' | 'normal' | 'high' | 'urgent',
      messageCount: msgs.length,
      updatedAt: row.updated_at as string,
    };
  });

  if (search) {
    items = items.filter(
      (t) =>
        t.subject.toLowerCase().includes(search) ||
        t.buyerEmail.toLowerCase().includes(search) ||
        (t.orderReference ?? '').toLowerCase().includes(search)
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
