import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { computeItemRefundUsdCents } from '@/lib/format/refund';
import type { OrderRefundOptions, OrderRefundOption } from '@/lib/types/admin';

const uuidSchema = z.string().uuid();

const refundRequestSchema = z.object({
  orderItemId: z.string().uuid('Select a valid order item.'),
  reason: z
    .string()
    .trim()
    .min(8, 'Provide a refund reason (min 8 characters).')
    .max(300, 'Reason must be 300 characters or fewer.'),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
});

/** Owner-only refund preview. Amounts are computed server-side. */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid order ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();

  const { data: order, error: orderError } = await service
    .from('orders')
    .select(
      'id, reference, total_usd_cents, subtotal_usd_cents, discount_usd_cents, user_id, fulfillment_status, profiles!orders_user_id_fkey(email), order_items(id, product_id, product_title_snapshot, quantity, unit_price_usd_cents, refunded_quantity, refunded_usd_cents, child_order_id, delivery_type_id)'
    )
    .eq('id', id)
    .maybeSingle();

  if (orderError) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: orderError.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
  if (!order) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Order not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const [{ data: children }, { data: files }, { data: refunds }] = await Promise.all([
    service
      .from('platform_child_orders')
      .select('id, reference, delivery_status')
      .eq('parent_order_id', id)
      .order('reference', { ascending: true }),
    service
      .from('private_delivery_files')
      .select('delivery_type_id, child_order_id, revoked_at')
      .eq('order_id', id),
    service
      .from('order_refunds')
      .select('amount_usd_cents, status')
      .eq('order_id', id)
      .eq('status', 'completed'),
  ]);

  const childRows = (children ?? []) as Array<{
    id: string;
    reference: string;
    delivery_status: string;
  }>;
  const fileRows = (files ?? []) as Array<{
    delivery_type_id: string | null;
    child_order_id: string | null;
    revoked_at: string | null;
  }>;
  const orderItems = (Array.isArray(order.order_items) ? order.order_items : []) as Array<{
    id: string;
    product_id: string;
    product_title_snapshot: string;
    quantity: number;
    unit_price_usd_cents: number;
    refunded_quantity: number;
    refunded_usd_cents: number;
    child_order_id: string | null;
    delivery_type_id: string | null;
  }>;

  const alreadyRefundedOrderUsdCents = (refunds ?? []).reduce(
    (sum, row) => sum + Number((row as { amount_usd_cents?: number }).amount_usd_cents ?? 0),
    0
  );

  const prof = Array.isArray(order.profiles) ? order.profiles[0] : order.profiles;
  const distinctProducts = new Set(orderItems.map((item) => item.product_id)).size;
  const publicOrderReference =
    distinctProducts <= 1 && childRows[0]?.reference
      ? childRows[0].reference
      : (order.reference as string);

  const items: OrderRefundOption[] = orderItems.map((item) => {
    const child = item.child_order_id
      ? childRows.find((row) => row.id === item.child_order_id)
      : undefined;

    const delivered =
      child?.delivery_status === 'delivered' ||
      child?.delivery_status === 'replaced' ||
      fileRows.some(
        (file) =>
          !file.revoked_at &&
          ((item.delivery_type_id !== null &&
            file.delivery_type_id === item.delivery_type_id) ||
            (item.delivery_type_id === null &&
              file.child_order_id === item.child_order_id))
      );

    const fullyRefunded = Number(item.refunded_quantity) >= Number(item.quantity);
    const otherUnrefundedItemCount = orderItems.filter(
      (other) => other.id !== item.id && Number(other.refunded_quantity) < Number(other.quantity)
    ).length;

    const itemSubtotal = Number(item.unit_price_usd_cents) * Number(item.quantity);
    const proratedDiscount =
      Number(order.subtotal_usd_cents) > 0
        ? Math.floor(
            (Number(order.discount_usd_cents) * itemSubtotal) / Number(order.subtotal_usd_cents)
          )
        : 0;

    const refundableUsdCents = computeItemRefundUsdCents({
      orderSubtotalUsdCents: Number(order.subtotal_usd_cents),
      orderDiscountUsdCents: Number(order.discount_usd_cents),
      orderTotalUsdCents: Number(order.total_usd_cents),
      alreadyRefundedOrderUsdCents,
      itemUnitPriceUsdCents: Number(item.unit_price_usd_cents),
      itemQuantity: Number(item.quantity),
      itemAlreadyRefundedUsdCents: Number(item.refunded_usd_cents),
      otherUnrefundedItemCount,
    });

    const ineligibleReason = delivered
      ? 'Already delivered'
      : fullyRefunded
        ? 'Already refunded'
        : refundableUsdCents <= 0
          ? 'No refundable amount remains'
          : null;

    return {
      orderItemId: item.id,
      productTitle: item.product_title_snapshot,
      quantity: Number(item.quantity),
      unitPriceUsdCents: Number(item.unit_price_usd_cents),
      paidUsdCents: itemSubtotal - proratedDiscount,
      alreadyRefundedUsdCents: Number(item.refunded_usd_cents),
      refundableUsdCents,
      eligible: ineligibleReason === null,
      ineligibleReason,
      childOrderId: item.child_order_id,
      childReference: child?.reference ?? null,
    };
  });

  const payload: OrderRefundOptions = {
    orderId: order.id as string,
    orderReference: order.reference as string,
    publicOrderReference,
    buyerEmail: (prof as { email?: string } | null)?.email ?? 'unknown',
    totalUsdCents: Number(order.total_usd_cents),
    alreadyRefundedUsdCents: alreadyRefundedOrderUsdCents,
    items,
  };

  return NextResponse.json(payload, { headers: NO_STORE_HEADERS });
}

/** Owner-only refund execution. The browser never supplies an amount. */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid order ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = refundRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid refund request.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();

  const { data: item } = await service
    .from('order_items')
    .select('id, order_id')
    .eq('id', parsed.data.orderItemId)
    .eq('order_id', id)
    .maybeSingle();

  if (!item) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Order item does not belong to this order.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const { data, error } = await service.rpc('owner_refund_order_item', {
    p_order_item_id: parsed.data.orderItemId,
    p_reason: parsed.data.reason,
    p_actor_user_id: auth.owner.userId,
    p_idempotency_key: parsed.data.idempotencyKey ?? null,
  });

  if (error) {
    return NextResponse.json(
      { error: 'REFUND_REJECTED', message: error.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        refund_id: string;
        amount_usd_cents: number;
        wallet_transaction_id: string;
        already_refunded: boolean;
      }
    | null;

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'crypto_finance',
    action: 'order.refunded',
    targetEntity: `order:${id}`,
    sensitivity: 'critical',
    ipAddress: extractRequestIp(req),
    metadata: {
      orderItemId: parsed.data.orderItemId,
      amountUsdCents: Number(row?.amount_usd_cents ?? 0),
      alreadyRefunded: Boolean(row?.already_refunded),
      reason: parsed.data.reason,
    },
  });

  return NextResponse.json(
    {
      ok: true,
      data: {
        refundId: row?.refund_id ?? '',
        amountUsdCents: Number(row?.amount_usd_cents ?? 0),
        walletTransactionId: row?.wallet_transaction_id ?? '',
        alreadyRefunded: Boolean(row?.already_refunded),
      },
    },
    { headers: NO_STORE_HEADERS }
  );
}
