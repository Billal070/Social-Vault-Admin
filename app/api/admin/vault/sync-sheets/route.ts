import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireOwnerSession } from '@/lib/server/auth';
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
      'id, label, spreadsheet_id, sheet_tab_name, status, last_synced_at, products!inner(title, categories!inner(name))'
    )
    .order('created_at', { ascending: false });

  if (error) {
    return NextResponse.json({ error: 'DB_ERROR', message: error.message }, { status: 500 });
  }

  const items = (data ?? []).map((row) => {
    const prod = Array.isArray(row.products) ? row.products[0] : row.products;
    const cat = prod
      ? Array.isArray((prod as { categories?: unknown }).categories)
        ? (prod as { categories: Array<{ name?: string }> }).categories[0]
        : (prod as { categories?: { name?: string } }).categories
      : null;

    return {
      id: row.id as string,
      label: row.label as string,
      spreadsheetRef: row.spreadsheet_id as string,
      sheetTabName: row.sheet_tab_name as string,
      targetCategoryName: cat?.name ?? 'Catalog',
      lastSyncedAt: (row.last_synced_at as string | null) ?? null,
      status: row.status as 'unconfigured' | 'idle' | 'syncing' | 'error',
    };
  });

  return NextResponse.json({
    items,
    totalCount: items.length,
    meta: { backendStatus: 'connected', fetchedAt: new Date().toISOString() },
  });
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
      { status: 400 }
    );
  }

  try {
    const result = await syncGoogleSheetSource(
      parsed.data.syncSourceId,
      auth.owner.userId,
      extractRequestIp(req)
    );
    return NextResponse.json({ ok: true, data: result });
  } catch (err) {
    return NextResponse.json(
      {
        error: 'SHEETS_SYNC_FAILED',
        message: err instanceof Error ? err.message : 'Google Sheets sync failed.',
      },
      { status: 500 }
    );
  }
}
