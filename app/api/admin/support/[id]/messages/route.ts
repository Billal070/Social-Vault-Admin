import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import {
  canTransitionTicketStatus,
  isTerminalTicketStatus,
} from '@/lib/format/ticket-status';

const replySchema = z.object({
  body: z.string().trim().min(2, 'Enter a reply message.').max(2000),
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
      'id, sender_role, body, created_at, profiles!ticket_messages_sender_user_id_fkey(email, display_name), ticket_attachments(id, original_filename, file_size_bytes, mime_type, created_at)'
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

  const body = await req.json().catch(() => null);
  const parsed = replySchema.safeParse(body);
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

  const { data: msg, error: msgErr } = await service
    .from('ticket_messages')
    .insert({
      ticket_id: id,
      sender_user_id: auth.owner.userId,
      sender_role: 'owner',
      body: parsed.data.body,
    })
    .select('id, sender_role, body, created_at')
    .single();

  if (msgErr || !msg) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: msgErr?.message ?? 'Failed to send reply.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { error: statusErr } = await service
    .from('support_tickets')
    .update({ status: nextStatus })
    .eq('id', id);

  if (statusErr) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: statusErr.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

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
      messageId: msg.id,
    },
  });

  return NextResponse.json(
    { ok: true, data: msg },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
