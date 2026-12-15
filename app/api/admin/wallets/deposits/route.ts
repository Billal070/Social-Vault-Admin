import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import {
  CRYPTO_DEPOSIT_CANCELLATION_SELECT,
  CRYPTO_DEPOSIT_REQUEST_SELECT,
  mapDepositCancellationRow,
  mapDepositRequestRow,
} from '@/lib/server/crypto-deposits';
import type { CryptoDepositRequest } from '@/lib/types/admin';

const REQUEST_STATUSES = ['pending_review', 'approved', 'rejected', 'flagged'];

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const search = req.nextUrl.searchParams.get('search')?.trim().toLowerCase() ?? '';
  const statusParam = req.nextUrl.searchParams.get('status')?.trim() ?? 'all';
  const status =
    statusParam === 'cancelled' || REQUEST_STATUSES.includes(statusParam)
      ? statusParam
      : 'all';
  const includeRequests = status !== 'cancelled';
  const includeCancellations = status === 'all' || status === 'cancelled';

  const service = createSupabaseServiceClient();

  let requestQuery = service
    .from('crypto_deposit_requests')
    .select(CRYPTO_DEPOSIT_REQUEST_SELECT)
    .order('submitted_at', { ascending: false })
    .limit(200);
  if (includeRequests && status !== 'all') {
    requestQuery = requestQuery.eq('status', status);
  }

  const [listRes, summaryRes, cancelRes] = await Promise.all([
    includeRequests
      ? requestQuery
      : Promise.resolve({ data: [], error: null }),
    service
      .from('crypto_deposit_requests')
      .select('status, expected_usd_cents, approved_usd_cents')
      .in('status', ['pending_review', 'flagged', 'approved']),
    includeCancellations
      ? service
          .from('deposit_cancellations')
          .select(CRYPTO_DEPOSIT_CANCELLATION_SELECT)
          .order('cancelled_at', { ascending: false })
          .limit(200)
      : Promise.resolve({ data: [], error: null }),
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

  if (cancelRes.error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: cancelRes.error.message },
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

  // deposit_cancellations has no profile FK, so buyer emails are resolved separately.
  const cancellationRows = (cancelRes.data ?? []) as Record<string, unknown>[];
  const cancellationUserIds = [...new Set(cancellationRows.map((row) => row.user_id as string))];
  const buyerEmails = new Map<string, string>();
  if (cancellationUserIds.length > 0) {
    const { data: profileRows } = await service
      .from('profiles')
      .select('id, email')
      .in('id', cancellationUserIds);
    for (const profile of profileRows ?? []) {
      buyerEmails.set(profile.id as string, (profile.email as string) ?? 'unknown');
    }
  }

  let items: CryptoDepositRequest[] = [
    ...(listRes.data ?? []).map((row) =>
      mapDepositRequestRow(row as Record<string, unknown>)
    ),
    ...cancellationRows.map((row) =>
      mapDepositCancellationRow(row, buyerEmails.get(row.user_id as string) ?? 'unknown')
    ),
  ];

  const txCounts = new Map<string, number>();
  for (const item of items) {
    if (item.recordKind === 'cancellation') continue;
    const key = item.normalizedTxId ?? item.txHash;
    txCounts.set(key, (txCounts.get(key) ?? 0) + 1);
  }
  items = items.map((item) =>
    item.recordKind === 'cancellation'
      ? item
      : {
          ...item,
          duplicateTxid: (txCounts.get(item.normalizedTxId ?? item.txHash) ?? 0) > 1,
        }
  );

  if (search) {
    items = items.filter(
      (d) =>
        d.buyerEmail.toLowerCase().includes(search) ||
        d.txHash.toLowerCase().includes(search) ||
        d.cryptoAsset.toLowerCase().includes(search) ||
        d.network.toLowerCase().includes(search) ||
        (d.publicDepositReference ?? '').toLowerCase().includes(search)
    );
  }

  items.sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));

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
