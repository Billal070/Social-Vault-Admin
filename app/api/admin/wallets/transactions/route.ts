import { NextRequest, NextResponse } from 'next/server';
import { walletAdjustmentSchema } from '@/lib/schemas/admin';
import { parseSignedUsdToCents } from '@/lib/format/currency';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const search = req.nextUrl.searchParams.get('search')?.trim().toLowerCase() ?? '';
  const type = req.nextUrl.searchParams.get('type')?.trim() ?? 'all';

  const service = createSupabaseServiceClient();
  let query = service
    .from('wallet_transactions')
    .select(
      'id, public_reference, type, amount_usd_cents, balance_after_usd_cents, reference, note, created_at, profiles!wallet_transactions_user_id_fkey(email)'
    )
    .order('created_at', { ascending: false })
    .limit(250);

  if (type && type !== 'all') {
    query = query.eq('type', type);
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
    return {
      id: row.id as string,
      publicReference: (row.public_reference as string | null) ?? undefined,
      buyerEmail: (prof as { email?: string } | null)?.email ?? 'unknown',
      type: row.type as
        | 'crypto_deposit'
        | 'order_purchase'
        | 'dispute_refund'
        | 'owner_adjustment',
      amountUsdCents: Number(row.amount_usd_cents),
      balanceAfterUsdCents: Number(row.balance_after_usd_cents),
      reference: row.reference as string,
      note: row.note as string,
      createdAt: row.created_at as string,
    };
  });

  if (search) {
    items = items.filter(
      (tx) =>
        tx.buyerEmail.toLowerCase().includes(search) ||
        tx.reference.toLowerCase().includes(search) ||
        (tx.publicReference ?? '').toLowerCase().includes(search) ||
        tx.note.toLowerCase().includes(search)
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

export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = walletAdjustmentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid wallet adjustment values.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const amountUsdCents = parseSignedUsdToCents(parsed.data.amountUsdDelta);
  if (!amountUsdCents || amountUsdCents === 0) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Adjustment amount must be non-zero USD.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data, error } = await service.rpc('apply_owner_wallet_adjustment', {
    p_buyer_email: parsed.data.buyerEmail,
    p_amount_usd_cents: amountUsdCents,
    p_reference: parsed.data.reference,
    p_audit_reason: parsed.data.auditReason,
    p_actor_user_id: auth.owner.userId,
  });

  if (error) {
    return NextResponse.json(
      { error: 'RPC_ERROR', message: error.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  return NextResponse.json(
    {
      ok: true,
      data: {
        id: row?.transaction_id ?? '',
        buyerEmail: row?.buyer_email ?? parsed.data.buyerEmail,
        type: 'owner_adjustment',
        amountUsdCents,
        balanceAfterUsdCents: Number(row?.balance_after_usd_cents ?? 0),
        reference: parsed.data.reference,
        note: parsed.data.auditReason,
        createdAt: row?.created_at ?? new Date().toISOString(),
      },
    },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
