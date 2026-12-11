import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

const uuidSchema = z.string().uuid();
const toggleSchema = z.object({
  isEnabled: z.boolean(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid sync source ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = toggleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Provide a valid isEnabled boolean.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('inventory_sync_sources')
    .update({ is_enabled: parsed.data.isEnabled })
    .eq('id', id)
    .select('id, label, is_enabled')
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  if (!data) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Sync source not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'vault_access',
    action: 'google_sheets.source_updated',
    targetEntity: `sync_source:${data.id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: { label: data.label, isEnabled: Boolean(data.is_enabled) },
  });

  return NextResponse.json(
    { ok: true, data: { id: data.id, isEnabled: Boolean(data.is_enabled) } },
    { headers: NO_STORE_HEADERS }
  );
}
