import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';

const replySchema = z.object({
  body: z.string().trim().min(2, 'Enter a reply message.').max(2000),
  nextStatus: z.enum(['open', 'awaiting_buyer', 'resolved']).optional(),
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
      { status: 400 }
    );
  }

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('ticket_messages')
    .select('id, sender_role, body, created_at, profiles!ticket_messages_sender_user_id_fkey(email, display_name)')
    .eq('ticket_id', id)
    .order('created_at', { ascending: true });

  if (error) {
    return NextResponse.json({ error: 'DB_ERROR', message: error.message }, { status: 500 });
  }

  const items = (data ?? []).map((row) => {
    const prof = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    return {
      id: row.id as string,
      senderRole: row.sender_role as 'buyer' | 'owner',
      senderEmail: (prof as { email?: string } | null)?.email ?? '',
      senderName: (prof as { display_name?: string } | null)?.display_name ?? '',
      body: row.body as string,
      createdAt: row.created_at as string,
    };
  });

  return NextResponse.json({ items });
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
      { status: 400 }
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
      { status: 400 }
    );
  }

  const service = createSupabaseServiceClient();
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
      { status: 400 }
    );
  }

  const nextStatus = parsed.data.nextStatus ?? 'awaiting_buyer';
  await service
    .from('support_tickets')
    .update({ status: nextStatus })
    .eq('id', id);

  return NextResponse.json({ ok: true, data: msg }, { status: 201 });
}
