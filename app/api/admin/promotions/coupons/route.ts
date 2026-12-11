import { NextRequest, NextResponse } from 'next/server';
import { couponFormSchema } from '@/lib/schemas/admin';
import { parseUsdToCents } from '@/lib/format/currency';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('coupons')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const items = (data ?? []).map((row) => ({
    id: row.id as string,
    code: row.code as string,
    discountType: row.discount_type as 'percentage' | 'fixed_usd',
    discountValue: Number(row.discount_value),
    minSpendUsdCents: Number(row.min_spend_usd_cents),
    redemptionCount: Number(row.redemption_count),
    maxRedemptions: row.max_redemptions === null ? null : Number(row.max_redemptions),
    status: row.status as 'active' | 'scheduled' | 'expired' | 'disabled',
    expiresAt: (row.expires_at as string | null) ?? null,
  }));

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
  const parsed = couponFormSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid coupon values.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const v = parsed.data;
  const minSpendCents = parseUsdToCents(v.minSpendUsd) ?? 0;
  const discountValue =
    v.discountType === 'fixed_usd' ? Math.round(v.discountValue * 100) : Math.round(v.discountValue);

  if (v.discountType === 'percentage' && discountValue > 100) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Percentage discount cannot exceed 100%.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const maxRedemptions = v.maxRedemptions ? Number(v.maxRedemptions) : null;
  if (maxRedemptions !== null && (!Number.isInteger(maxRedemptions) || maxRedemptions <= 0)) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Max redemptions must be a positive whole number.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  let expiresAtIso: string | null = null;
  if (v.expiresAt && v.expiresAt.trim().length > 0) {
    const parsedDate = new Date(v.expiresAt.trim());
    if (Number.isNaN(parsedDate.getTime())) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', message: 'Expiry date must be a valid calendar date.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    expiresAtIso = parsedDate.toISOString();
  }

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('coupons')
    .insert({
      code: v.code.toUpperCase(),
      discount_type: v.discountType,
      discount_value: discountValue,
      min_spend_usd_cents: minSpendCents,
      max_redemptions: maxRedemptions,
      expires_at: expiresAtIso,
      status: 'active',
    })
    .select('*')
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error?.message ?? 'Failed to create coupon.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'coupon.created',
    targetEntity: `coupon:${data.id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: { code: data.code, discountType: data.discount_type },
  });

  return NextResponse.json(
    {
      ok: true,
      data: {
        id: data.id,
        code: data.code,
        discountType: data.discount_type,
        discountValue: Number(data.discount_value),
        minSpendUsdCents: Number(data.min_spend_usd_cents),
        redemptionCount: Number(data.redemption_count),
        maxRedemptions: data.max_redemptions === null ? null : Number(data.max_redemptions),
        status: data.status,
        expiresAt: data.expires_at,
      },
    },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
