import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { parseUsdToCents } from '@/lib/format/currency';
import { runBoundedFulfillmentSweep } from '@/lib/server/fulfillment-engine';

const resolveSchema = z.object({
  action: z.enum(['replace', 'refund', 'close']),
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
      { status: 400 }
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
      { status: 400 }
    );
  }

  const service = createSupabaseServiceClient();

  if (parsed.data.action === 'replace') {
    const { data, error } = await service.rpc('resolve_dispute_with_replacement', {
      p_dispute_id: id,
      p_resolution_note: parsed.data.resolutionNote,
      p_actor_user_id: auth.owner.userId,
    });

    if (error) {
      return NextResponse.json({ error: 'RPC_ERROR', message: error.message }, { status: 400 });
    }

    // Best-effort immediate fulfillment of the newly enqueued replacement outbox job
    try {
      await runBoundedFulfillmentSweep({
        workerId: `owner-dispute:${auth.owner.userId}`,
        maxBatch: 1,
        timeBudgetMs: 8_000,
      });
    } catch {
      // Outbox job remains safely pending for Cron or manual sweep
    }

    return NextResponse.json({ ok: true, data });
  }

  if (parsed.data.action === 'refund') {
    const refundCents = parseUsdToCents(parsed.data.refundUsd ?? '');
    if (!refundCents || refundCents <= 0) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', message: 'Enter a valid positive USD refund amount.' },
        { status: 400 }
      );
    }

    const { data, error } = await service.rpc('resolve_dispute_with_refund', {
      p_dispute_id: id,
      p_refund_usd_cents: refundCents,
      p_resolution_note: parsed.data.resolutionNote,
      p_actor_user_id: auth.owner.userId,
    });

    if (error) {
      return NextResponse.json({ error: 'RPC_ERROR', message: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, data: { transactionId: data } });
  }

  const { error } = await service
    .from('disputes')
    .update({
      status: 'closed',
      resolution_note: parsed.data.resolutionNote,
      resolved_by: auth.owner.userId,
      resolved_at: new Date().toISOString(),
    })
    .eq('id', id)
    .in('status', ['open', 'under_review']);

  if (error) {
    return NextResponse.json({ error: 'DB_ERROR', message: error.message }, { status: 400 });
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'orders',
    action: 'dispute.closed',
    targetEntity: `dispute:${id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
  });

  return NextResponse.json({ ok: true, data: { status: 'closed' } });
}
