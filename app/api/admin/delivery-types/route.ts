import { NextRequest, NextResponse } from 'next/server';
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

/**
 * Owner-only Delivery Type management.
 * Delivery Types are shared: many products may reference one type.
 */
export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const service = createSupabaseServiceClient();
  const [typesRes, productsRes, syncRes] = await Promise.all([
    service.from('delivery_types').select('*').order('platform').order('label'),
    service.from('products').select('delivery_type_id').not('delivery_type_id', 'is', null),
    service
      .from('inventory_sync_sources')
      .select('id, delivery_type_id, is_enabled, status, last_synced_at, last_error')
      .not('delivery_type_id', 'is', null),
  ]);

  if (typesRes.error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: typesRes.error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const productCounts = new Map<string, number>();
  for (const row of productsRes.data ?? []) {
    const id = row.delivery_type_id as string | null;
    if (id) productCounts.set(id, (productCounts.get(id) ?? 0) + 1);
  }

  const syncByType = new Map(
    (syncRes.data ?? [])
      .filter((source) => source.delivery_type_id)
      .map((source) => [source.delivery_type_id as string, source])
  );

  const availableCounts = new Map<string, number>();
  await Promise.all(
    (typesRes.data ?? []).map(async (row) => {
      const { count } = await service
        .from('vault_items')
        .select('id', { count: 'exact', head: true })
        .eq('delivery_type_id', row.id as string)
        .eq('status', 'available');
      availableCounts.set(row.id as string, count ?? 0);
    })
  );

  const items = (typesRes.data ?? []).map((row) => {
    const dto = toDeliveryTypeDto(
      row as DeliveryTypeRow,
      productCounts.get(row.id as string) ?? 0
    );
    const sync = syncByType.get(row.id as string);
    dto.ingestion = {
      syncSourceId: (sync?.id as string | undefined) ?? null,
      isEnabled: Boolean(sync?.is_enabled),
      status: (sync?.status as string | undefined) ?? 'unconfigured',
      lastSyncedAt: (sync?.last_synced_at as string | null | undefined) ?? null,
      lastError: (sync?.last_error as string | null | undefined) ?? null,
      availableCount: availableCounts.get(row.id as string) ?? 0,
    };
    return dto;
  });

  return NextResponse.json(
    {
      items,
      totalCount: items.length,
      meta: { backendStatus: 'connected', fetchedAt: new Date().toISOString() },
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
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

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('delivery_types')
    .insert({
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
    })
    .select('*')
    .single();

  if (error || !data) {
    const conflict = isUniqueViolation(error);
    return NextResponse.json(
      {
        error: conflict ? 'DELIVERY_TYPE_CONFLICT' : 'DB_ERROR',
        message: conflict
          ? DELIVERY_TYPE_CONFLICT_MESSAGE
          : (error?.message ?? 'Failed to create Delivery Type.'),
      },
      { status: conflict ? 409 : 400, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'delivery_type.created',
    targetEntity: `delivery_type:${data.id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: {
      label: data.label,
      platform: data.platform,
      sourceSheetGid: Number(data.source_sheet_gid),
      templateSheetGid: Number(data.template_sheet_gid),
    },
  });

  return NextResponse.json(
    { ok: true, data: toDeliveryTypeDto(data as DeliveryTypeRow) },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
