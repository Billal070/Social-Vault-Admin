import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import {
  CRYPTO_DEPOSIT_CANCELLATION_SELECT,
  CRYPTO_DEPOSIT_REQUEST_SELECT,
  mapDepositCancellationRow,
  mapDepositRequestRow,
} from '@/lib/server/crypto-deposits';
import type { CryptoDepositRequest } from '@/lib/types/admin';

/**
 * Owner-only read of one saved deposit record. Used by the permanent View
 * action, so it must work for historical rows and for cancelled quotes.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid deposit record ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();

  const { data: requestRow } = await service
    .from('crypto_deposit_requests')
    .select(CRYPTO_DEPOSIT_REQUEST_SELECT)
    .eq('id', id)
    .maybeSingle();

  if (requestRow) {
    const deposit = mapDepositRequestRow(requestRow as Record<string, unknown>);
    const { data: ledgerRow } = await service
      .from('wallet_transactions')
      .select('id, public_reference, reference, amount_usd_cents, balance_after_usd_cents, created_at')
      .eq('deposit_request_id', id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (ledgerRow) {
      deposit.walletTransaction = {
        id: ledgerRow.id as string,
        publicReference: (ledgerRow.public_reference as string | null) ?? null,
        reference: ledgerRow.reference as string,
        amountUsdCents: Number(ledgerRow.amount_usd_cents),
        balanceAfterUsdCents: Number(ledgerRow.balance_after_usd_cents),
        createdAt: ledgerRow.created_at as string,
      };
    }

    return NextResponse.json(
      { ok: true, data: deposit satisfies CryptoDepositRequest },
      { headers: NO_STORE_HEADERS }
    );
  }

  const { data: cancelRow } = await service
    .from('deposit_cancellations')
    .select(CRYPTO_DEPOSIT_CANCELLATION_SELECT)
    .eq('id', id)
    .maybeSingle();

  if (cancelRow) {
    const { data: profile } = await service
      .from('profiles')
      .select('email')
      .eq('id', cancelRow.user_id)
      .maybeSingle();
    return NextResponse.json(
      {
        ok: true,
        data: mapDepositCancellationRow(
          cancelRow as Record<string, unknown>,
          (profile?.email as string) ?? 'unknown'
        ) satisfies CryptoDepositRequest,
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    { error: 'NOT_FOUND', message: 'Deposit record not found.' },
    { status: 404, headers: NO_STORE_HEADERS }
  );
}
