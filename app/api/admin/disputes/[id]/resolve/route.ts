import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { parseUsdToCents } from '@/lib/format/currency';
import { runBoundedFulfillmentSweep } from '@/lib/server/fulfillment-engine';

const resolveSchema = z.object({
  action: z.enum(['under_review', 'replace', 'refund', 'close']),
  resolutionNote: z.string().trim().min(4, 'Provide a clear resolution note.').max(400),
  refundUsd: z.string().trim().optional(),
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
      { error: 'VALIDATION_ERROR', message: 'Invalid dispute ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = resolveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid resolution payload.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();

  if (parsed.data.action === 'under_review') {
    const { data: updated, error } = await service
      .from('disputes')
      .update({
        status: 'under_review',
        resolution_note: parsed.data.resolutionNote,
      })
      .eq('id', id)
      .eq('status', 'open')
      .select('id')
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: 'DB_ERROR', message: error.message },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (!updated) {
      return NextResponse.json(
        {
          error: 'CONFLICT',
          message: 'Dispute is not in open status or does not exist.',
        },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    await writeAuditLog({
      actorUserId: auth.owner.userId,
      category: 'orders',
      action: 'dispute.marked_under_review',
      targetEntity: `dispute:${id}`,
      sensitivity: 'standard',
      ipAddress: extractRequestIp(req),
      metadata: { note: parsed.data.resolutionNote },
    });

    return NextResponse.json(
      { ok: true, data: { status: 'under_review' } },
      { headers: NO_STORE_HEADERS }
    );
  }

  if (parsed.data.action === 'replace') {
    const { data, error } = await service.rpc('resolve_dispute_with_replacement', {
      p_dispute_id: id,
      p_resolution_note: parsed.data.resolutionNote,
      p_actor_user_id: auth.owner.userId,
    });

    if (error) {
      return NextResponse.json(
        { error: 'RPC_ERROR', message: error.message },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // Best-effort immediate fulfillment of the newly enqueued replacement outbox job
    try {
      await runBoundedFulfillmentSweep({
        workerId: `owner-dispute:${auth.owner.userId}`,
        maxBatch: 1,
        timeBudgetMs: 8_000,
      });
    } catch {
      // Outbox job remains safely pending for manual sweep in Orders
    }

    return NextResponse.json({ ok: true, data }, { headers: NO_STORE_HEADERS });
  }

  if (parsed.data.action === 'refund') {
    const refundCents = parseUsdToCents(parsed.data.refundUsd ?? '');
    if (!refundCents || refundCents <= 0) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', message: 'Enter a valid positive USD refund amount.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const { data, error } = await service.rpc('resolve_dispute_with_refund', {
      p_dispute_id: id,
      p_refund_usd_cents: refundCents,
      p_resolution_note: parsed.data.resolutionNote,
      p_actor_user_id: auth.owner.userId,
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

  const { data: closedRow, error } = await service
    .from('disputes')
    .update({
      status: 'closed',
      resolution_note: parsed.data.resolutionNote,
      resolved_by: auth.owner.userId,
      resolved_at: new Date().toISOString(),
    })
    .eq('id', id)
    .in('status', ['open', 'under_review'])
    .select('id')
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!closedRow) {
    return NextResponse.json(
      {
        error: 'CONFLICT',
        message: 'Dispute is already resolved/closed or does not exist.',
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'orders',
    action: 'dispute.closed',
    targetEntity: `dispute:${id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: { note: parsed.data.resolutionNote },
  });

  return NextResponse.json({ ok: true, data: { status: 'closed' } }, { headers: NO_STORE_HEADERS });
}
