import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { depositPaymentMethodUpdateSchema } from '@/lib/schemas/admin';
import { validateDepositAddress } from '@/lib/format/deposit-address';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { toDepositMethodDto, type DepositMethodRow } from '@/lib/server/deposit-methods';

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
  const nextAddress =
    parsed.data.walletAddress !== undefined
      ? parsed.data.walletAddress
      : current.wallet_address;
  const nextEnabled =
    parsed.data.isEnabled !== undefined ? parsed.data.isEnabled : current.is_enabled;

  if (nextEnabled) {
    const addressError = validateDepositAddress(
      current.network as 'TRC20' | 'BEP20',
      nextAddress
    );
    if (addressError) {
      return NextResponse.json(
        {
          error: 'VALIDATION_ERROR',
          message: `Cannot enable ${current.network}: ${addressError}`,
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
  }

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (parsed.data.walletAddress !== undefined) update.wallet_address = parsed.data.walletAddress || null;
  if (parsed.data.qrPayload !== undefined) update.qr_payload = parsed.data.qrPayload || null;
  if (parsed.data.memo !== undefined) update.memo = parsed.data.memo || null;
  if (parsed.data.instructions !== undefined) update.instructions = parsed.data.instructions;
  if (parsed.data.minUsdCents !== undefined) update.min_usd_cents = parsed.data.minUsdCents;
  if (parsed.data.maxUsdCents !== undefined) update.max_usd_cents = parsed.data.maxUsdCents;
  if (parsed.data.proofRequired !== undefined) update.proof_required = parsed.data.proofRequired;
  if (parsed.data.isEnabled !== undefined) update.is_enabled = parsed.data.isEnabled;
  if (parsed.data.sortOrder !== undefined) update.sort_order = parsed.data.sortOrder;

  const { data, error } = await service
    .from('deposit_payment_methods')
    .update(update)
    .eq('id', id)
    .select('*')
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error?.message ?? 'Failed to update payment method.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'crypto_finance',
    action: 'deposit_method.updated',
    targetEntity: `deposit_payment_method:${id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: {
      network: current.network,
      isEnabled: Boolean((data as DepositMethodRow).is_enabled),
      fields: Object.keys(update).filter((key) => key !== 'updated_at'),
    },
  });

  return NextResponse.json(
    { ok: true, data: await toDepositMethodDto(data as DepositMethodRow) },
    { headers: NO_STORE_HEADERS }
  );
}
