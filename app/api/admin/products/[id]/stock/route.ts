import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { stockAdjustmentSchema } from '@/lib/schemas/admin';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

const uuidSchema = z.string().uuid();

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, context: RouteContext) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid product ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('product_stock_adjustments')
    .select(
      'id, product_id, delta, quantity_before, quantity_after, reason, source, order_id, created_at'
    )
    .eq('product_id', id)
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const items = (data ?? []).map((row) => ({
    id: row.id as string,
    productId: row.product_id as string,
    delta: Number(row.delta),
    quantityBefore: Number(row.quantity_before),
    quantityAfter: Number(row.quantity_after),
    reason: row.reason as string,
    source: row.source as 'initial' | 'manual' | 'checkout' | 'refund' | 'restore',
    orderId: (row.order_id as string | null) ?? null,
    createdAt: row.created_at as string,
  }));

  return NextResponse.json({ items }, { headers: NO_STORE_HEADERS });
}

export async function POST(req: NextRequest, context: RouteContext) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid product ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = stockAdjustmentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid stock adjustment values.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data, error } = await service.rpc('adjust_product_stock', {
    p_product_id: id,
    p_delta: parsed.data.delta,
    p_reason: parsed.data.reason,
    p_source: 'manual',
  });

  if (error) {
    return NextResponse.json(
      { error: 'RPC_ERROR', message: error.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const row = Array.isArray(data) ? data[0] : data;

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'product.stock_adjusted',
    targetEntity: `product:${id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: {
      delta: parsed.data.delta,
      reason: parsed.data.reason,
      stockQuantityAfter: Number(row?.stock_quantity ?? 0),
    },
  });

  return NextResponse.json(
    {
      ok: true,
      data: {
        stockQuantity: Number(row?.stock_quantity ?? 0),
        status: (row?.status ?? 'draft') as string,
      },
    },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
