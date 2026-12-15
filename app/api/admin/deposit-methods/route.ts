import { NextRequest, NextResponse } from 'next/server';
import { depositPaymentMethodCreateSchema } from '@/lib/schemas/admin';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import {
  toDepositMethodDto,
  validateDepositMethodTarget,
  type DepositMethodRow,
} from '@/lib/server/deposit-methods';

/** Owner-only list of configured deposit methods with real QR data URLs. */
export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('deposit_payment_methods')
    .select('*')
    .order('sort_order', { ascending: true });

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const items = await Promise.all(
    ((data ?? []) as DepositMethodRow[]).map((row) => toDepositMethodDto(row))
  );

  return NextResponse.json(
    { items, totalCount: items.length },
    { headers: NO_STORE_HEADERS }
  );
}

/** Owner-only creation of a new token/network or Binance Pay method. */
export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = depositPaymentMethodCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid payment method values.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const v = parsed.data;
  const network = v.methodType === 'binance_pay' ? 'BINANCE_PAY' : v.network;
  const rateSource = v.methodType === 'binance_pay' ? 'manual' : v.rateSource;
  const binanceSymbol =
    v.methodType === 'binance_pay' ? null : v.binanceSymbol || null;

  if (v.methodType === 'crypto' && rateSource === 'live' && !binanceSymbol) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Enter a Binance trading pair for live rates.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const targetError = validateDepositMethodTarget({
    methodType: v.methodType,
    isEnabled: v.isEnabled,
    network,
    walletAddress: v.walletAddress,
    payIdentifier: v.payIdentifier,
    payEmail: v.payEmail,
  });
  if (targetError) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: targetError },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('deposit_payment_methods')
    .insert({
      method_type: v.methodType,
      asset: v.asset,
      network,
      network_display_name: v.networkDisplayName,
      wallet_address: v.walletAddress || null,
      pay_identifier: v.payIdentifier || null,
      pay_email: v.payEmail || null,
      qr_payload: v.qrPayload || null,
      memo: v.memo || null,
      instructions: v.instructions,
      min_usd_cents: v.minUsdCents,
      max_usd_cents: v.maxUsdCents,
      avg_processing_minutes: v.avgProcessingMinutes ?? null,
      rate_source: rateSource,
      manual_rate_usd: v.manualRateUsd,
      binance_symbol: binanceSymbol,
      fee_type: v.feeType,
      fee_fixed_usd_cents: v.feeFixedUsdCents,
      fee_percent: v.feePercent,
      fee_min_usd_cents: v.feeMinUsdCents,
      fee_max_usd_cents: v.feeMaxUsdCents,
      proof_required: v.proofRequired,
      is_enabled: v.isEnabled,
      sort_order: v.sortOrder,
    })
    .select('*')
    .single();

  if (error || !data) {
    const duplicate = error?.code === '23505';
    return NextResponse.json(
      {
        error: duplicate ? 'CONFLICT' : 'DB_ERROR',
        message: duplicate
          ? 'A payment method for this token and network already exists.'
          : (error?.message ?? 'Failed to create payment method.'),
      },
      { status: duplicate ? 409 : 400, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'crypto_finance',
    action: 'deposit_method.created',
    targetEntity: `deposit_payment_method:${data.id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: { methodType: v.methodType, asset: v.asset, network, isEnabled: v.isEnabled },  });

  return NextResponse.json(
    { ok: true, data: await toDepositMethodDto(data as DepositMethodRow) },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
