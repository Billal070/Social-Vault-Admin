import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp } from '@/lib/server/audit';
import { syncGoogleSheetSource } from '@/lib/server/google-sheets';

const triggerSyncSchema = z.object({
  syncSourceId: z.string().uuid('Provide a valid syncSourceId.'),
});

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('inventory_sync_sources')
    .select(
      'id, label, spreadsheet_id, sheet_tab_name, target_product_id, delivery_type_id, column_mapping, is_enabled, status, last_synced_at, last_error, products(title, categories(name)), delivery_types(label)'
    )
    .order('created_at', { ascending: false });

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const items = (data ?? []).map((row) => {
    const prod = Array.isArray(row.products) ? row.products[0] : row.products;
    const cat = prod
      ? Array.isArray((prod as { categories?: unknown }).categories)
        ? (prod as { categories: Array<{ name?: string }> }).categories[0]
        : (prod as { categories?: { name?: string } }).categories
      : null;
    const deliveryType = Array.isArray(row.delivery_types)
      ? row.delivery_types[0]
      : row.delivery_types;

    return {
      id: row.id as string,
      label: row.label as string,
      spreadsheetRef: row.spreadsheet_id as string,
      sheetTabName: row.sheet_tab_name as string,
      targetProductId: (row.target_product_id as string | null) ?? '',
      targetProductTitle:
        (deliveryType as { label?: string } | null)?.label ??
        (prod as { title?: string } | null)?.title ??
        'Product',
      targetCategoryName: row.delivery_type_id ? 'Delivery Type' : (cat?.name ?? 'Catalog'),
      deliveryTypeId: (row.delivery_type_id as string | null) ?? null,
      columnMapping: (row.column_mapping as Record<string, string> | null) ?? {},
      isEnabled: Boolean(row.is_enabled),
      lastSyncedAt: (row.last_synced_at as string | null) ?? null,
      lastError: (row.last_error as string | null) ?? null,
      status: row.status as 'unconfigured' | 'idle' | 'syncing' | 'error',
    };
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
  const parsed = triggerSyncSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid sync source request.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data: sourceCheck } = await service
    .from('inventory_sync_sources')
    .select('id, is_enabled')
    .eq('id', parsed.data.syncSourceId)
    .maybeSingle();

  if (!sourceCheck) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Google Sheets sync source not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  if (!sourceCheck.is_enabled) {
    return NextResponse.json(
      {
        error: 'SOURCE_DISABLED',
        message: 'Enable this sync source before triggering a Google Sheets sync.',
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const result = await syncGoogleSheetSource(
      parsed.data.syncSourceId,
      auth.owner.userId,
      extractRequestIp(req)
    );
    return NextResponse.json({ ok: true, data: result }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      {
        error: 'SHEETS_SYNC_FAILED',
        message: err instanceof Error ? err.message : 'Google Sheets sync failed.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
