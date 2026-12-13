import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { inventorySyncSourceMappingSchema } from '@/lib/schemas/admin';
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
  const service = createSupabaseServiceClient();

  // Full column-mapping update (Owner realigns an existing ingestion source).
  if (body && typeof body === 'object' && 'sourceRecordIdCol' in body) {
    const parsed = inventorySyncSourceMappingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid column mapping.',
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const v = parsed.data;
    const columnMapping: Record<string, string> = {
      source_record_id_col: v.sourceRecordIdCol,
      username_col: v.usernameCol,
      password_col: v.passwordCol,
      status_col: v.statusCol,
      order_id_col: v.orderIdCol,
      buyer_id_col: v.buyerIdCol,
    };
    if (v.emailCol) columnMapping.email_col = v.emailCol;
    if (v.emailPasswordCol) columnMapping.email_password_col = v.emailPasswordCol;
    if (v.twoFactorSecretCol) columnMapping.two_factor_secret_col = v.twoFactorSecretCol;
    if (v.recoveryInfoCol) columnMapping.recovery_info_col = v.recoveryInfoCol;

    const update: Record<string, unknown> = { column_mapping: columnMapping };
    if (v.isEnabled !== undefined) update.is_enabled = v.isEnabled;

    const { data, error } = await service
      .from('inventory_sync_sources')
      .update(update)
      .eq('id', id)
      .select('id, label, is_enabled, column_mapping')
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
      category: 'catalog',
      action: 'google_sheets.source_mapping_updated',
      targetEntity: `sync_source:${data.id}`,
      sensitivity: 'elevated',
      ipAddress: extractRequestIp(req),
      metadata: { label: data.label, isEnabled: Boolean(data.is_enabled) },
    });

    return NextResponse.json(
      {
        ok: true,
        data: {
          id: data.id,
          isEnabled: Boolean(data.is_enabled),
          columnMapping: data.column_mapping,
        },
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const parsed = toggleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Provide a valid isEnabled boolean.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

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
    category: 'catalog',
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
