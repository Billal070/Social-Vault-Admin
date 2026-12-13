import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { deliveryTypeFormSchema } from '@/lib/schemas/admin';
import { columnMappingToEntries, entriesToColumnMapping } from '@/lib/format/delivery';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import {
  DELIVERY_TYPE_CONFLICT_MESSAGE,
  isUniqueViolation,
  toDeliveryTypeDto,
  type DeliveryTypeRow,
} from '@/lib/server/delivery-types';

const uuidSchema = z.string().uuid();
const toggleSchema = z.object({ isEnabled: z.boolean() });

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid Delivery Type ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const service = createSupabaseServiceClient();

  // Activation/deactivation is a dedicated one-field operation.
  const isToggleOnly =
    body !== null &&
    typeof body === 'object' &&
    Object.keys(body as Record<string, unknown>).length === 1 &&
    'isEnabled' in (body as Record<string, unknown>);

  if (isToggleOnly) {
    const parsedToggle = toggleSchema.safeParse(body);
    if (!parsedToggle.success) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', message: 'Provide a valid isEnabled boolean.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const { data, error } = await service
      .from('delivery_types')
      .update({ is_enabled: parsedToggle.data.isEnabled, updated_at: new Date().toISOString() })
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
        { error: 'NOT_FOUND', message: 'Delivery Type not found.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    await writeAuditLog({
      actorUserId: auth.owner.userId,
      category: 'catalog',
      action: 'delivery_type.toggled',
      targetEntity: `delivery_type:${data.id}`,
      sensitivity: 'elevated',
      ipAddress: extractRequestIp(req),
      metadata: { label: data.label, isEnabled: Boolean(data.is_enabled) },
    });

    return NextResponse.json(
      { ok: true, data: { id: data.id, isEnabled: Boolean(data.is_enabled) } },
      { headers: NO_STORE_HEADERS }
    );
  }

  const parsed = deliveryTypeFormSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid Delivery Type data.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const v = parsed.data;
  const columnMapping = entriesToColumnMapping(columnMappingToEntries(v.columnMapping));

  const { data, error } = await service
    .from('delivery_types')
    .update({
      platform: v.platform,
      label: v.label,
      source_spreadsheet_id: v.sourceSpreadsheetId,
      source_sheet_gid: v.sourceSheetGid,
      source_sheet_title: v.sourceSheetTitle?.trim() || null,
      template_spreadsheet_id: v.templateSpreadsheetId,
      template_sheet_gid: v.templateSheetGid,
      template_sheet_title: v.templateSheetTitle?.trim() || null,
      column_mapping: columnMapping,
      is_enabled: v.isEnabled,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('*')
    .maybeSingle();

  if (error) {
    const conflict = isUniqueViolation(error);
    return NextResponse.json(
      {
        error: conflict ? 'DELIVERY_TYPE_CONFLICT' : 'DB_ERROR',
        message: conflict ? DELIVERY_TYPE_CONFLICT_MESSAGE : error.message,
      },
      { status: conflict ? 409 : 500, headers: NO_STORE_HEADERS }
    );
  }
  if (!data) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Delivery Type not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'delivery_type.updated',
    targetEntity: `delivery_type:${data.id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: {
      label: data.label,
      platform: data.platform,
      sourceSheetGid: Number(data.source_sheet_gid),
      templateSheetGid: Number(data.template_sheet_gid),
      isEnabled: Boolean(data.is_enabled),
    },
  });

  return NextResponse.json(
    { ok: true, data: toDeliveryTypeDto(data as DeliveryTypeRow) },
    { headers: NO_STORE_HEADERS }
  );
}

/**
 * Deletes an Account Type only when nothing references it. Products and
 * historical artifacts block deletion; the Owner is offered deactivation.
 */
export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid Delivery Type ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data: existing } = await service
    .from('delivery_types')
    .select('id, label')
    .eq('id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Delivery Type not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const counts = await Promise.all(
    (
      [
        ['products', 'delivery_type_id'],
        ['order_items', 'delivery_type_id'],
        ['private_delivery_files', 'delivery_type_id'],
        ['delivery_row_reservations', 'delivery_type_id'],
        ['inventory_sync_sources', 'delivery_type_id'],
      ] as const
    ).map(async ([table, column]) => {
      const { count } = await service
        .from(table)
        .select('id', { count: 'exact', head: true })
        .eq(column, id);
      return { table, count: count ?? 0 };
    })
  );

  const blocking = counts.filter((entry) => entry.count > 0);
  if (blocking.length > 0) {
    return NextResponse.json(
      {
        error: 'DELIVERY_TYPE_IN_USE',
        message: `This Account Type is referenced by ${blocking
          .map((entry) => `${entry.count} ${entry.table}`)
          .join(', ')}. Deactivate it instead of deleting.`,
        data: { blocking },
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  const { error } = await service.from('delivery_types').delete().eq('id', id);
  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'delivery_type.deleted',
    targetEntity: `delivery_type:${id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: { label: existing.label },
  });

  return NextResponse.json(
    { ok: true, data: { id } },
    { headers: NO_STORE_HEADERS }
  );
}
