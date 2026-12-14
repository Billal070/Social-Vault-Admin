import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { parseUsdToCents } from '@/lib/format/currency';

const reviewSchema = z.object({
  action: z.enum(['approve', 'reject', 'flag']),
  approvedUsd: z.string().trim().optional(),
  ownerNote: z.string().trim().min(3, 'Enter a short verification note.').max(300),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid deposit request ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = reviewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid review input.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();

  if (parsed.data.action === 'approve') {
    const approvedCents = parseUsdToCents(parsed.data.approvedUsd ?? '');
    if (!approvedCents || approvedCents <= 0) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', message: 'Enter a valid positive USD amount to credit.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const { data: deposit } = await service
      .from('crypto_deposit_requests')
      .select('expected_usd_cents, status')
      .eq('id', id)
      .maybeSingle();

    if (!deposit) {
      return NextResponse.json(
        { error: 'NOT_FOUND', message: 'Deposit request not found.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    if (approvedCents > Number(deposit.expected_usd_cents)) {
      return NextResponse.json(
        {
          error: 'VALIDATION_ERROR',
          message:
            'Approved amount cannot exceed the quoted amount without a separately authorized override.',
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const { data, error } = await service.rpc('approve_crypto_deposit', {
      p_deposit_id: id,
      p_approved_usd_cents: approvedCents,
      p_owner_note: parsed.data.ownerNote,
    });

    if (error) {
      return NextResponse.json(
        { error: 'RPC_ERROR', message: error.message },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(
      { ok: true, data: { transactionId: data } },
      { headers: NO_STORE_HEADERS }
    );
  }

  const rpcName =
    parsed.data.action === 'reject' ? 'reject_crypto_deposit' : 'flag_crypto_deposit';
  const { error } = await service.rpc(rpcName, {
    p_deposit_id: id,
    p_owner_note: parsed.data.ownerNote,
  });

  if (error) {
    return NextResponse.json(
      { error: 'RPC_ERROR', message: error.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    { ok: true, data: { status: parsed.data.action } },
    { headers: NO_STORE_HEADERS }
  );
}
