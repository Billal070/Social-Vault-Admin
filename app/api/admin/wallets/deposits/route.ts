import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const search = req.nextUrl.searchParams.get('search')?.trim().toLowerCase() ?? '';
  const status = req.nextUrl.searchParams.get('status')?.trim() ?? 'all';

  const service = createSupabaseServiceClient();
  let query = service
    .from('crypto_deposit_requests')
    .select(
      'id, crypto_asset, network, tx_hash, destination_address, expected_usd_cents, status, submitted_at, owner_review_note, profiles!crypto_deposit_requests_user_id_fkey(email)'
    )
    .order('submitted_at', { ascending: false })
    .limit(200);

  if (status && status !== 'all') {
    query = query.eq('status', status);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: 'DB_ERROR', message: error.message }, { status: 500 });
  }

  let items = (data ?? []).map((row) => {
    const prof = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    return {
      id: row.id as string,
      buyerEmail: (prof as { email?: string } | null)?.email ?? 'unknown',
      cryptoAsset: row.crypto_asset as string,
      network: row.network as string,
      txHash: row.tx_hash as string,
      destinationAddress: row.destination_address as string,
      expectedUsdCents: Number(row.expected_usd_cents),
      status: row.status as 'pending_review' | 'approved' | 'rejected' | 'flagged',
      submittedAt: row.submitted_at as string,
      ownerReviewNote: (row.owner_review_note as string | null) ?? null,
    };
  });

  if (search) {
    items = items.filter(
      (d) =>
        d.buyerEmail.toLowerCase().includes(search) ||
        d.txHash.toLowerCase().includes(search) ||
        d.cryptoAsset.toLowerCase().includes(search) ||
        d.network.toLowerCase().includes(search)
    );
  }

  return NextResponse.json({
    items,
    totalCount: items.length,
    meta: { backendStatus: 'connected', fetchedAt: new Date().toISOString() },
  });
}
