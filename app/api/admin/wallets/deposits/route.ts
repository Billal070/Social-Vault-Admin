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
    .from('crypto_deposit_requests')
    .select(
      'id, crypto_asset, network, tx_hash, destination_address, expected_usd_cents, approved_usd_cents, status, submitted_at, owner_review_note, profiles!crypto_deposit_requests_user_id_fkey(email)'
    )
    .order('submitted_at', { ascending: false })
    .limit(200);

  if (status && status !== 'all') {
    query = query.eq('status', status);
  }

  const [listRes, summaryRes] = await Promise.all([
    query,
    service
      .from('crypto_deposit_requests')
      .select('status, expected_usd_cents, approved_usd_cents')
      .in('status', ['pending_review', 'flagged', 'approved']),
  ]);

  if (listRes.error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: listRes.error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  if (summaryRes.error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: summaryRes.error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  let pendingCount = 0;
  let pendingVolumeUsdCents = 0;
  let approvedCount = 0;
  let approvedVolumeUsdCents = 0;

  for (const row of summaryRes.data ?? []) {
    if (row.status === 'pending_review' || row.status === 'flagged') {
      pendingCount += 1;
      pendingVolumeUsdCents += Number(row.expected_usd_cents ?? 0);
    } else if (row.status === 'approved') {
      approvedCount += 1;
      approvedVolumeUsdCents += Number(row.approved_usd_cents ?? row.expected_usd_cents ?? 0);
    }
  }

  let items = (listRes.data ?? []).map((row) => {
    const prof = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    return {
      id: row.id as string,
      buyerEmail: (prof as { email?: string } | null)?.email ?? 'unknown',
      cryptoAsset: row.crypto_asset as string,
      network: row.network as string,
      txHash: row.tx_hash as string,
      destinationAddress: row.destination_address as string,
      expectedUsdCents: Number(row.expected_usd_cents),
      approvedUsdCents:
        row.approved_usd_cents === null || row.approved_usd_cents === undefined
          ? null
          : Number(row.approved_usd_cents),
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

  return NextResponse.json(
    {
      items,
      totalCount: items.length,
      summary: {
        pendingCount,
        pendingVolumeUsdCents,
        approvedCount,
        approvedVolumeUsdCents,
      },
      meta: { backendStatus: 'connected', fetchedAt: new Date().toISOString() },
    },
    { headers: NO_STORE_HEADERS }
  );
}
