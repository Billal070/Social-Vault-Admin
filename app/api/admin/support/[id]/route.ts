import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { supportTicketUpdateSchema } from '@/lib/schemas/admin';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { canTransitionTicketStatus } from '@/lib/format/ticket-status';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid support ticket ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = supportTicketUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid support ticket update.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const updates: Record<string, string> = {};
  if (parsed.data.status !== undefined) updates.status = parsed.data.status;
  if (parsed.data.priority !== undefined) updates.priority = parsed.data.priority;

  if (Object.keys(updates).length === 0) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Provide a status or priority update.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();

  if (parsed.data.status !== undefined) {
    const { data: current } = await service
      .from('support_tickets')
      .select('status')
      .eq('id', id)
      .maybeSingle();

    if (!current) {
      return NextResponse.json(
        { error: 'NOT_FOUND', message: 'Support ticket not found.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    if (!canTransitionTicketStatus(current.status as string, parsed.data.status)) {
      return NextResponse.json(
        {
          error: 'INVALID_TRANSITION',
          message: 'Resolved and closed tickets cannot be reopened.',
        },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }
  }

  const { data, error } = await service
    .from('support_tickets')
    .update(updates)
    .eq('id', id)
    .select('id, status, priority, updated_at')
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
  if (!data) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Support ticket not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'orders',
    action: 'support.ticket_updated',
    targetEntity: `support_ticket:${id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: updates,
  });

  return NextResponse.json(
    {
      ok: true,
      data: {
        id: data.id as string,
        status: data.status as string,
        priority: data.priority as 'low' | 'normal' | 'high' | 'urgent',
        updatedAt: data.updated_at as string,
      },
    },
    { headers: NO_STORE_HEADERS }
  );
}
