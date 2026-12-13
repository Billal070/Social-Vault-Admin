import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const searchParams = req.nextUrl.searchParams;
  const to = searchParams.get('to') ?? new Date().toISOString();
  const from =
    searchParams.get('from') ?? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const timezone = searchParams.get('tz')?.trim() || 'UTC';

  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  const rangeValid =
    Number.isFinite(fromMs) &&
    Number.isFinite(toMs) &&
    toMs > fromMs &&
    toMs - fromMs <= 366 * 24 * 60 * 60 * 1000;
  if (!rangeValid) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Provide a valid date range of 366 days or fewer.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Unknown timezone.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();

  const [
    metricsRes,
    depositsRes,
    disputesRes,
    productsRes,
    stockRes,
    auditRes,
    pendingJobsRes,
    analyticsRes,
  ] = await Promise.all([
    service.rpc('get_owner_dashboard_metrics'),
    service
      .from('crypto_deposit_requests')
      .select(
        'id, crypto_asset, network, tx_hash, destination_address, expected_usd_cents, approved_usd_cents, status, submitted_at, owner_review_note, profiles!crypto_deposit_requests_user_id_fkey(email)'
      )
      .in('status', ['pending_review', 'flagged'])
      .order('submitted_at', { ascending: false })
      .limit(5),
    service
      .from('disputes')
      .select(
        'id, reason, amount_usd_cents, status, opened_at, orders!inner(reference), profiles!disputes_buyer_user_id_fkey(email)'
      )
      .in('status', ['open', 'under_review'])
      .order('opened_at', { ascending: false })
      .limit(5),
    service
      .from('products')
      .select(
        'id, title, slug, category_id, platform_name, price_usd_cents, fulfillment_mode, warranty_hours, status, buyer_summary, low_stock_threshold, updated_at, categories!inner(name)'
      )
      .in('status', ['active', 'out_of_stock'])
      .limit(50),
    service.rpc('get_public_product_stock_counts'),
    service
      .from('audit_logs')
      .select('id, category, action, target_entity, sensitivity, ip_address, created_at')
      .order('created_at', { ascending: false })
      .limit(8),
    service
      .from('fulfillment_jobs')
      .select('id', { count: 'exact', head: true })
      .in('status', ['pending', 'failed']),
    service.rpc('get_owner_analytics', {
      p_from: from,
      p_to: to,
      p_timezone: timezone,
    }),
  ]);

  if (metricsRes.error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: metricsRes.error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  if (analyticsRes.error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: analyticsRes.error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const metricsRow = Array.isArray(metricsRes.data) ? metricsRes.data[0] : metricsRes.data;
  const stockMap = new Map<string, number>(
    (Array.isArray(stockRes.data) ? stockRes.data : []).map((row) => [
      String(row.product_id),
      Number(row.available_count ?? 0),
    ])
  );

  const pendingDeposits = (depositsRes.data ?? []).map((row) => {
    const prof = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    return {
      id: row.id,
      buyerEmail: (prof as { email?: string } | null)?.email ?? 'unknown',
      cryptoAsset: row.crypto_asset,
      network: row.network,
      txHash: row.tx_hash,
      destinationAddress: row.destination_address,
      expectedUsdCents: Number(row.expected_usd_cents),
      approvedUsdCents:
        row.approved_usd_cents === null || row.approved_usd_cents === undefined
          ? null
          : Number(row.approved_usd_cents),
      status: row.status,
      submittedAt: row.submitted_at,
      ownerReviewNote: row.owner_review_note,
    };
  });

  const openDisputes = (disputesRes.data ?? []).map((row) => {
    const ord = Array.isArray(row.orders) ? row.orders[0] : row.orders;
    const prof = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    return {
      id: row.id,
      orderReference: (ord as { reference?: string } | null)?.reference ?? '—',
      buyerEmail: (prof as { email?: string } | null)?.email ?? 'unknown',
      reason: row.reason,
      amountUsdCents: Number(row.amount_usd_cents),
      status: row.status,
      openedAt: row.opened_at,
    };
  });

  const lowStockProducts = (productsRes.data ?? [])
    .map((row) => {
      const cat = Array.isArray(row.categories) ? row.categories[0] : row.categories;
      const availableStockCount = stockMap.get(String(row.id)) ?? 0;
      return {
        id: row.id,
        title: row.title,
        slug: row.slug,
        categoryId: row.category_id,
        categoryName: (cat as { name?: string } | null)?.name ?? 'Uncategorized',
        platformName: row.platform_name,
        priceUsdCents: Number(row.price_usd_cents),
        fulfillmentMode: row.fulfillment_mode,
        warrantyHours: Number(row.warranty_hours),
        availableStockCount,
        stockQuantity: availableStockCount,
        status: row.status,
        buyerSummary: row.buyer_summary,
        internalFulfillmentNote: '',
        updatedAt: row.updated_at,
        lowStockThreshold: Number(row.low_stock_threshold ?? 10),
      };
    })
    .filter((p) => p.availableStockCount <= p.lowStockThreshold)
    .slice(0, 6);

  const recentAuditLogs = (auditRes.data ?? []).map((row) => ({
    id: row.id,
    category: row.category,
    action: row.action,
    targetEntity: row.target_entity,
    sensitivity: row.sensitivity,
    ipAddress: row.ip_address,
    createdAt: row.created_at,
  }));

  return NextResponse.json(
    {
      grossRevenueUsdCents: Number(metricsRow?.gross_revenue_usd_cents ?? 0),
      pendingCryptoDepositsCount: Number(metricsRow?.pending_crypto_deposits_count ?? 0),
      availableVaultUnitsCount: Number(metricsRow?.available_vault_units_count ?? 0),
      openDisputesAndTicketsCount: Number(metricsRow?.open_disputes_and_tickets_count ?? 0),
      pendingFulfillmentJobsCount: pendingJobsRes.count ?? 0,
      pendingDeposits,
      openDisputes,
      lowStockProducts,
      recentAuditLogs,
      analytics: analyticsRes.data ?? null,
      meta: {
        backendStatus: 'connected',
        fetchedAt: new Date().toISOString(),
      },
    },
    { headers: NO_STORE_HEADERS }
  );
}
