import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import {
  canTransitionTicketStatus,
  isTerminalTicketStatus,
} from '@/lib/format/ticket-status';
import {
  prepareAttachments,
  removeUploadedAttachments,
  uploadAttachments,
} from '@/lib/support-attachment-server';

const replySchema = z.object({
  body: z.string().trim().min(2, 'Enter a reply message.').max(2000),
  requestId: z.string().uuid().optional(),
  nextStatus: z
    .enum([
      'open',
      'in_progress',
      'awaiting_buyer',
      'waiting_for_support',
      'resolved',
      'closed',
    ])
    .optional(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid ticket ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('ticket_messages')
    .select(
      'id, sender_role, body, created_at, profiles!ticket_messages_sender_user_id_fkey(email, display_name), ticket_attachments(id, original_filename, file_size_bytes, mime_type, created_at, deleted_at)'
    )
    .eq('ticket_id', id)
    .order('created_at', { ascending: true });

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const items = (data ?? []).map((row) => {
    const prof = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    const attachments = Array.isArray(row.ticket_attachments) ? row.ticket_attachments : [];
    return {
      id: row.id as string,
      senderRole: row.sender_role as 'buyer' | 'owner',
      senderEmail: (prof as { email?: string } | null)?.email ?? '',
      senderName: (prof as { display_name?: string } | null)?.display_name ?? '',
      body: row.body as string,
      createdAt: row.created_at as string,
      attachments: attachments.map((attachment) => ({
        id: (attachment as { id: string }).id,
        fileName: (attachment as { original_filename: string }).original_filename,
        sizeBytes: Number((attachment as { file_size_bytes: number }).file_size_bytes),
        mimeType: (attachment as { mime_type: string }).mime_type,
        createdAt: (attachment as { created_at: string }).created_at,
        deletedAt: (attachment as { deleted_at: string | null }).deleted_at ?? null,
      })),
    };
  });

  return NextResponse.json({ items }, { headers: NO_STORE_HEADERS });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid ticket ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const contentType = req.headers.get('content-type') ?? '';
  let rawBody: unknown;
  let files: File[] = [];

  if (contentType.includes('multipart/form-data')) {
    const form = await req.formData();
    rawBody = {
      body: form.get('body'),
      nextStatus: form.get('nextStatus') || undefined,
      requestId: form.get('requestId') || undefined,
    };
    files = form.getAll('files').filter((value): value is File => value instanceof File);
  } else {
    rawBody = await req.json().catch(() => null);
  }

  const parsed = replySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid message payload.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data: ticket, error: ticketErr } = await service
    .from('support_tickets')
    .select('id, status')
    .eq('id', id)
    .maybeSingle();

  if (ticketErr) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: ticketErr.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
  if (!ticket) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Support ticket not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  if (isTerminalTicketStatus(ticket.status as string)) {
    return NextResponse.json(
      {
        error: 'TICKET_READ_ONLY',
        message: 'This ticket is resolved or closed and cannot receive messages.',
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  const nextStatus =
    parsed.data.nextStatus ??
    (ticket.status === 'waiting_for_support' ? 'in_progress' : 'awaiting_buyer');

  if (!canTransitionTicketStatus(ticket.status as string, nextStatus)) {
    return NextResponse.json(
      { error: 'INVALID_TRANSITION', message: 'That status transition is not allowed.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const prepared = files.length > 0 ? await prepareAttachments(files) : null;
  if (prepared && !prepared.ok) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: prepared.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const upload =
    prepared && prepared.ok
      ? await uploadAttachments(service, auth.owner.userId, prepared.items)
      : { ok: true as const, uploaded: [] };

  if (!upload.ok) {
    return NextResponse.json(
      { error: 'UPLOAD_FAILED', message: upload.message },
      { status: 502, headers: NO_STORE_HEADERS }
    );
  }

  const { data: messageId, error: msgErr } = await service.rpc(
    'owner_send_support_message_with_attachments',
    {
      p_ticket_id: id,
      p_body: parsed.data.body,
      p_actor_user_id: auth.owner.userId,
      p_request_id: parsed.data.requestId ?? null,
      p_files: upload.uploaded,
      p_next_status: nextStatus,
    }
  );

  if (msgErr || !messageId) {
    await removeUploadedAttachments(
      service,
      upload.uploaded.map((file) => file.path)
    );
    return NextResponse.json(
      { error: 'DB_ERROR', message: msgErr?.message ?? 'Failed to send reply.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { data: msg } = await service
    .from('ticket_messages')
    .select('id, sender_role, body, created_at')
    .eq('id', messageId as string)
    .single();

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'orders',
    action: 'support.owner_replied',
    targetEntity: `support_ticket:${id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: {
      previousStatus: ticket.status,
      nextStatus,
      messageId: messageId as string,
    },
  });

  return NextResponse.json(
    { ok: true, data: msg ?? { id: messageId } },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
