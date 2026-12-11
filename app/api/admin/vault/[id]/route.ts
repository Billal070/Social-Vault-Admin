import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { vaultItemStatusUpdateSchema } from '@/lib/schemas/admin';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

const uuidSchema = z.string().uuid();

/**
 * Quarantine or restore unallocated Credential Vault items.
 * Strictly forbids mutating 'reserved' or 'delivered' items to preserve allocation integrity.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid vault item ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = vaultItemStatusUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid status update.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data: existing, error: fetchErr } = await service
    .from('vault_items')
    .select('id, status, product_id')
    .eq('id', id)
    .maybeSingle();

  if (fetchErr) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: fetchErr.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  if (!existing) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Vault item not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  if (existing.status !== 'available' && existing.status !== 'quarantined') {
    return NextResponse.json(
      {
        error: 'CONFLICT',
        message: `Cannot change status of a ${existing.status} vault item. Only available or quarantined stock can be toggled.`,
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  const { data: updated, error: updErr } = await service
    .from('vault_items')
    .update({ status: parsed.data.status })
    .eq('id', id)
    .in('status', ['available', 'quarantined'])
    .select('id, status')
    .maybeSingle();

  if (updErr) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: updErr.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  if (!updated) {
    return NextResponse.json(
      {
        error: 'CONFLICT',
        message: 'Vault item status changed concurrently (e.g., allocated to an order).',
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'vault_access',
    action: 'vault.status_updated',
    targetEntity: `vault_item:${id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: {
      previousStatus: existing.status,
      newStatus: updated.status,
      reason: parsed.data.reason ?? null,
    },
  });

  return NextResponse.json(
    {
      ok: true,
      data: { id: updated.id, status: updated.status },
    },
    { headers: NO_STORE_HEADERS }
  );
}
