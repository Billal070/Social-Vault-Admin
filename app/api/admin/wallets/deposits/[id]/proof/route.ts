import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

/** Owner-only short-lived signed URL for a deposit proof file. */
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

  const service = createSupabaseServiceClient();
  const { data: deposit } = await service
    .from('crypto_deposit_requests')
    .select('id, proof_storage_path, public_deposit_reference')
    .eq('id', id)
    .maybeSingle();

  if (!deposit?.proof_storage_path) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'No payment proof was uploaded for this deposit.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const { data: signed, error } = await service.storage
    .from('deposit-proofs')
    .createSignedUrl(deposit.proof_storage_path as string, 60);

  if (error || !signed?.signedUrl) {
    return NextResponse.json(
      { error: 'STORAGE_ERROR', message: 'Unable to prepare the proof preview.' },
      { status: 502, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'crypto_finance',
    action: 'crypto_deposit.proof_signed_url_issued',
    targetEntity: `crypto_deposit_request:${id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: { publicDepositReference: deposit.public_deposit_reference },
  });

  return NextResponse.json(
    { ok: true, data: { signedUrl: signed.signedUrl, expiresInSeconds: 60 } },
    { headers: NO_STORE_HEADERS }
  );
}
