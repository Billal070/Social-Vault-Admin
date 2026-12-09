import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid order ID.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const service = createSupabaseServiceClient();
  const { data: fileRow, error: fileErr } = await service
    .from('private_delivery_files')
    .select('id, storage_bucket, storage_path, file_name, delivery_version, revoked_at')
    .eq('order_id', id)
    .is('revoked_at', null)
    .order('delivery_version', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (fileErr || !fileRow) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'No active private delivery file exists for this order.' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'orders',
    action: 'delivery_file.signed_url_issued',
    targetEntity: `order:${id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: {
      deliveryFileId: fileRow.id,
      deliveryVersion: fileRow.delivery_version,
    },
  });

  const { data: signed, error: signErr } = await service.storage
    .from(fileRow.storage_bucket as string)
    .createSignedUrl(fileRow.storage_path as string, 120, {
      download: fileRow.file_name as string,
    });

  if (signErr || !signed?.signedUrl) {
    return NextResponse.json(
      { error: 'STORAGE_ERROR', message: signErr?.message ?? 'Failed to sign delivery URL.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      data: {
        signedUrl: signed.signedUrl,
        fileName: fileRow.file_name,
        expiresInSeconds: 120,
      },
    },
    {
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    }
  );
}
