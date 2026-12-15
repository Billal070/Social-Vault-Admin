import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { depositPaymentMethodUpdateSchema } from '@/lib/schemas/admin';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import {
  binancePairError,
  effectiveUsdtUsdFromRpc,
  fetchBinanceCoinRate,
  normalizeBinanceSymbol,
  recordCoinLiveRate,
  type BinanceCoinRate,
} from '@/lib/server/binance-rates';
import {
  toDepositMethodDtoWithQr,
  validateDepositMethodTarget,
  type DepositMethodRow,
} from '@/lib/server/deposit-methods';

const uuidSchema = z.string().uuid();

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid payment method ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = depositPaymentMethodUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid payment method values.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data: existing } = await service
    .from('deposit_payment_methods')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Payment method not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const current = existing as DepositMethodRow;
  const v = parsed.data;

  const nextMethodType =
    v.methodType ?? (current.method_type === 'binance_pay' ? 'binance_pay' : 'crypto');
  const nextNetwork =
    nextMethodType === 'binance_pay' ? 'BINANCE_PAY' : (v.network ?? current.network);
  const nextWallet = v.walletAddress !== undefined ? v.walletAddress : current.wallet_address;
  const nextPayId =
    v.payIdentifier !== undefined ? v.payIdentifier : current.pay_identifier;
  const nextPayEmail = v.payEmail !== undefined ? v.payEmail : current.pay_email;
  const nextEnabled = v.isEnabled !== undefined ? v.isEnabled : current.is_enabled;
  const nextMin = v.minUsdCents ?? Number(current.min_usd_cents);
  const nextMax = v.maxUsdCents ?? Number(current.max_usd_cents);
  const nextRateSource =
    nextMethodType === 'binance_pay'
      ? 'manual'
      : (v.rateSource ?? (current.rate_source === 'live' ? 'live' : 'manual'));
  const nextManualRate = v.manualRateUsd ?? Number(current.manual_rate_usd ?? 1);
  const nextBinanceSymbol =
    nextMethodType === 'binance_pay'
      ? null
      : v.binanceSymbol !== undefined
        ? normalizeBinanceSymbol(v.binanceSymbol) || null
        : normalizeBinanceSymbol(current.binance_symbol) || null;

  if (!(nextManualRate > 0)) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Rate must be greater than zero.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  let liveRate: BinanceCoinRate | null = null;
  if (nextMethodType === 'crypto' && nextRateSource === 'live') {
    const pairError = binancePairError(nextBinanceSymbol ?? '');
    if (pairError) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', message: pairError },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const { data: rateRows } = await service.rpc('get_effective_usdt_usd_rate');
    liveRate = await fetchBinanceCoinRate(
      nextBinanceSymbol ?? '',
      effectiveUsdtUsdFromRpc(rateRows)
    );
    if (!liveRate.ok && liveRate.invalidPair) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', message: liveRate.error },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
  }

  if (nextMax <= nextMin) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Maximum must be greater than the minimum.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const targetError = validateDepositMethodTarget({
    methodType: nextMethodType,
    isEnabled: nextEnabled,
    network: nextNetwork,
    walletAddress: nextWallet,
    payIdentifier: nextPayId,
    payEmail: nextPayEmail,
  });
  if (targetError) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: targetError },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const update: Record<string, unknown> = {};
  if (v.methodType !== undefined) update.method_type = v.methodType;
  if (v.asset !== undefined) update.asset = v.asset;
  if (v.network !== undefined || v.methodType !== undefined) update.network = nextNetwork;
  if (v.networkDisplayName !== undefined) update.network_display_name = v.networkDisplayName;
  if (v.walletAddress !== undefined) update.wallet_address = v.walletAddress || null;
  if (v.payIdentifier !== undefined) update.pay_identifier = v.payIdentifier || null;
  if (v.payEmail !== undefined) update.pay_email = v.payEmail || null;
  if (v.qrPayload !== undefined) update.qr_payload = v.qrPayload || null;
  if (v.memo !== undefined) update.memo = v.memo || null;
  if (v.instructions !== undefined) update.instructions = v.instructions;
  if (v.minUsdCents !== undefined) update.min_usd_cents = v.minUsdCents;
  if (v.maxUsdCents !== undefined) update.max_usd_cents = v.maxUsdCents;
  if (v.rateSource !== undefined || v.methodType !== undefined) {
    update.rate_source = nextRateSource;
  }
  if (v.manualRateUsd !== undefined) update.manual_rate_usd = v.manualRateUsd;
  if (v.binanceSymbol !== undefined || v.methodType !== undefined) {
    update.binance_symbol = nextBinanceSymbol;
    // A different pair must never inherit the previous coin's cached price.
    if (nextBinanceSymbol !== (current.binance_symbol ?? null)) {
      update.live_rate_usd = null;
      update.live_rate_fetched_at = null;
      update.live_rate_error = null;
    }
  }
  if (v.avgProcessingMinutes !== undefined) {
    update.avg_processing_minutes = v.avgProcessingMinutes;
  }
  if (v.feeType !== undefined) update.fee_type = v.feeType;
  if (v.feeFixedUsdCents !== undefined) update.fee_fixed_usd_cents = v.feeFixedUsdCents;
  if (v.feePercent !== undefined) update.fee_percent = v.feePercent;
  if (v.feeMinUsdCents !== undefined) update.fee_min_usd_cents = v.feeMinUsdCents;
  if (v.feeMaxUsdCents !== undefined) update.fee_max_usd_cents = v.feeMaxUsdCents;
  if (v.proofRequired !== undefined) update.proof_required = v.proofRequired;
  if (v.isEnabled !== undefined) update.is_enabled = v.isEnabled;
  if (v.sortOrder !== undefined) update.sort_order = v.sortOrder;
  update.updated_at = new Date().toISOString();

  const { data, error } = await service
    .from('deposit_payment_methods')
    .update(update)
    .eq('id', id)
    .select('*')
    .single();

  if (error || !data) {
    const duplicate = error?.code === '23505';
    return NextResponse.json(
      {
        error: duplicate ? 'CONFLICT' : 'DB_ERROR',
        message: duplicate
          ? 'A payment method for this token and network already exists.'
          : (error?.message ?? 'Failed to update payment method.'),
      },
      { status: duplicate ? 409 : 400, headers: NO_STORE_HEADERS }
    );
  }

  // Enabling Live Rate must take effect immediately, not at the next cron run.
  if (liveRate) {
    await recordCoinLiveRate(service, id, liveRate);
  }

  let saved = data as DepositMethodRow;
  if (liveRate) {
    const { data: refreshed } = await service
      .from('deposit_payment_methods')
      .select('*')
      .eq('id', id)
      .single();
    if (refreshed) saved = refreshed as DepositMethodRow;
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'crypto_finance',
    action: 'deposit_method.updated',
    targetEntity: `deposit_payment_method:${id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: {
      methodType: nextMethodType,
      network: nextNetwork,
      isEnabled: Boolean(saved.is_enabled),
      liveRateSource: nextRateSource,
      liveRateUpdated: Boolean(liveRate?.ok),
      fields: Object.keys(update).filter((key) => key !== 'updated_at'),
    },
  });

  return NextResponse.json(
    { ok: true, data: await toDepositMethodDtoWithQr(service, saved) },
    { headers: NO_STORE_HEADERS }
  );
}
