import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import {
  processClaimedFulfillmentJob,
  runBoundedFulfillmentSweep,
  type ClaimedFulfillmentJob,
} from '@/lib/server/fulfillment-engine';

const sweepSchema = z.object({
  orderId: z.string().uuid().optional(),
});

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const search = req.nextUrl.searchParams.get('search')?.trim().toLowerCase() ?? '';
  const status = req.nextUrl.searchParams.get('status')?.trim() ?? 'all';

  const service = createSupabaseServiceClient();
  let query = service
    .from('orders')
    .select(
      'id, reference, total_usd_cents, fulfillment_status, created_at, profiles!orders_user_id_fkey(email), order_items(product_id, product_title_snapshot, quantity), private_delivery_files(id, revoked_at), platform_child_orders(reference, platform)'
    )
    .order('created_at', { ascending: false })
    .limit(200);

  if (status && status !== 'all') {
    const dbStatus = status === 'pending' ? 'pending_delivery' : status;
    query = query.eq('fulfillment_status', dbStatus);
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
    const orderItems = Array.isArray(row.order_items) ? row.order_items : [];
    const firstItem = orderItems[0] as { product_title_snapshot?: string } | undefined;
    const totalQty = orderItems.reduce(
      (sum, it) => sum + Number((it as { quantity?: number }).quantity ?? 0),
      0
    );
    const files = Array.isArray(row.private_delivery_files) ? row.private_delivery_files : [];
    const hasActiveFile = files.some((f) => !(f as { revoked_at?: string | null }).revoked_at);
    const rawStatus = String(row.fulfillment_status);

    const children = (Array.isArray(row.platform_child_orders)
      ? row.platform_child_orders
      : []) as Array<{ reference?: string; platform?: string }>;
    const platformReferences = children
      .map((child) => child.reference)
      .filter((reference): reference is string => Boolean(reference))
      .sort();
    const distinctProducts = new Set(
      orderItems.map((item) => (item as { product_id?: string }).product_id)
    ).size;
    const isMultiProduct = distinctProducts > 1;
    const publicOrderReference =
      !isMultiProduct && platformReferences[0]
        ? platformReferences[0]
        : (row.reference as string);

    return {
      id: row.id as string,
      reference: row.reference as string,
      publicOrderReference,
      isMultiProduct,
      platformReferences,
      buyerEmail: (prof as { email?: string } | null)?.email ?? 'unknown',
      productTitle:
        orderItems.length > 1
          ? `${firstItem?.product_title_snapshot ?? 'Order'} (+${orderItems.length - 1})`
          : (firstItem?.product_title_snapshot ?? 'Digital Order'),
      quantity: totalQty,
      totalUsdCents: Number(row.total_usd_cents),
      fulfillmentStatus: (rawStatus === 'pending_delivery' ? 'pending' : rawStatus) as
        | 'pending'
        | 'delivered'
        | 'replaced'
        | 'refunded'
        | 'flagged',
      hasPrivateDeliveryFile: hasActiveFile,
      createdAt: row.created_at as string,
    };
  });

  if (search) {
    items = items.filter(
      (o) =>
        o.reference.toLowerCase().includes(search) ||
        o.publicOrderReference.toLowerCase().includes(search) ||
        o.buyerEmail.toLowerCase().includes(search) ||
        o.productTitle.toLowerCase().includes(search)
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

/**
 * Owner Manual Fulfillment Sweep or Single-Order Fulfillment Retry.
 * Bounded to 8 seconds for Vercel Hobby serverless execution limits.
 */
export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const parsed = sweepSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid sweep request.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();

  if (parsed.data.orderId) {
    const { data: claimedRows, error: claimErr } = await service.rpc(
      'claim_single_fulfillment_job',
      {
        p_order_id: parsed.data.orderId,
        p_worker_id: `owner:${auth.owner.userId}`,
        p_lease_seconds: 90,
      }
    );

    if (claimErr) {
      return NextResponse.json(
        { error: 'DB_ERROR', message: claimErr.message },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    if (!Array.isArray(claimedRows) || claimedRows.length === 0) {
      return NextResponse.json(
        {
          ok: true,
          data: {
            claimed: 0,
            completed: 0,
            failed: 0,
            message: 'No pending outbox job for this order.',
          },
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    const outcome = await processClaimedFulfillmentJob(claimedRows[0] as ClaimedFulfillmentJob);
    await writeAuditLog({
      actorUserId: auth.owner.userId,
      category: 'orders',
      action: 'fulfillment.owner_retry',
      targetEntity: `order:${parsed.data.orderId}`,
      sensitivity: 'standard',
      ipAddress: extractRequestIp(req),
      metadata: { status: outcome.status },
    });

    return NextResponse.json(
      {
        ok: true,
        data: {
          claimed: 1,
          completed: outcome.status === 'completed' ? 1 : 0,
          failed: outcome.status === 'failed' ? 1 : 0,
          outcome,
        },
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const summary = await runBoundedFulfillmentSweep({
    workerId: `owner:${auth.owner.userId}`,
    timeBudgetMs: 8_000,
  });

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'orders',
    action: 'fulfillment.owner_sweep',
    targetEntity: 'fulfillment_jobs:sweep',
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: {
      claimed: summary.claimed,
      completed: summary.completed,
      failed: summary.failed,
    },
  });

  return NextResponse.json({ ok: true, data: summary }, { headers: NO_STORE_HEADERS });
}
