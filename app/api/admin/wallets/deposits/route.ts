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
      'id, crypto_asset, network, tx_hash, normalized_tx_id, destination_address, expected_usd_cents, approved_usd_cents, expected_usdt_amount, quoted_usd_cents, quoted_usdt_amount, fee_usd_cents, total_usd_cents, rate_usdt_usd_snapshot, rate_source_snapshot, rate_snapshot_at, quote_created_at, quote_expires_at, payment_address_snapshot, payment_instructions_snapshot, payment_method_snapshot, public_deposit_reference, proof_storage_path, status, submitted_at, reviewed_at, owner_review_note, profiles!crypto_deposit_requests_user_id_fkey(email)'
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
      publicDepositReference: (row.public_deposit_reference as string | null) ?? null,
      expectedUsdtAmount:
        row.expected_usdt_amount === null || row.expected_usdt_amount === undefined
          ? null
          : Number(row.expected_usdt_amount),
      quotedUsdCents:
        row.quoted_usd_cents === null || row.quoted_usd_cents === undefined
          ? null
          : Number(row.quoted_usd_cents),
      quotedUsdtAmount:
        row.quoted_usdt_amount === null || row.quoted_usdt_amount === undefined
          ? null
          : Number(row.quoted_usdt_amount),
      feeUsdCents:
        row.fee_usd_cents === null || row.fee_usd_cents === undefined
          ? null
          : Number(row.fee_usd_cents),
      totalUsdCents:
        row.total_usd_cents === null || row.total_usd_cents === undefined
          ? null
          : Number(row.total_usd_cents),
      rateUsdtUsd:
        row.rate_usdt_usd_snapshot === null || row.rate_usdt_usd_snapshot === undefined
          ? null
          : Number(row.rate_usdt_usd_snapshot),
      rateSource: (row.rate_source_snapshot as string | null) ?? null,
      quoteCreatedAt: (row.quote_created_at as string | null) ?? null,
      quoteExpiresAt: (row.quote_expires_at as string | null) ?? null,
      paymentAddressSnapshot: (row.payment_address_snapshot as string | null) ?? null,
      paymentInstructionsSnapshot:
        (row.payment_instructions_snapshot as string | null) ?? null,
      paymentMethodSnapshot:
        (row.payment_method_snapshot as Record<string, unknown> | null) ?? null,
      normalizedTxId: (row.normalized_tx_id as string | null) ?? null,
      proofStoragePath: (row.proof_storage_path as string | null) ?? null,
      reviewedAt: (row.reviewed_at as string | null) ?? null,
      duplicateTxid: false,
    };
  });

  const txCounts = new Map<string, number>();
  for (const item of items) {
    const key = item.normalizedTxId ?? item.txHash;
    txCounts.set(key, (txCounts.get(key) ?? 0) + 1);
  }
  items = items.map((item) => ({
    ...item,
    duplicateTxid: (txCounts.get(item.normalizedTxId ?? item.txHash) ?? 0) > 1,
  }));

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
