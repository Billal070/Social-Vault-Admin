import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

const uuidSchema = z.string().uuid();

/** Owner-only short-lived signed URL for a ticket attachment. */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string; attachmentId: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id, attachmentId } = await context.params;
  if (!uuidSchema.safeParse(id).success || !uuidSchema.safeParse(attachmentId).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid ticket or attachment ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data: attachment } = await service
    .from('ticket_attachments')
    .select('id, ticket_id, storage_path, original_filename, mime_type')
    .eq('id', attachmentId)
    .eq('ticket_id', id)
    .is('deleted_at', null)
    .maybeSingle();

  if (!attachment) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Attachment not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const { data: signed, error } = await service.storage
    .from('support-attachments')
    .createSignedUrl(attachment.storage_path as string, 60, {
      download: attachment.original_filename as string,
    });

  if (error || !signed?.signedUrl) {
    return NextResponse.json(
      { error: 'STORAGE_ERROR', message: 'Unable to prepare the download.' },
      { status: 502, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'orders',
    action: 'support.attachment_signed_url_issued',
    targetEntity: `support_ticket:${id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: { attachmentId },
  });

  return NextResponse.json(
    {
      ok: true,
      data: {
        signedUrl: signed.signedUrl,
        fileName: attachment.original_filename,
        mimeType: attachment.mime_type,
        expiresInSeconds: 60,
      },
    },
    { headers: NO_STORE_HEADERS }
  );
}
