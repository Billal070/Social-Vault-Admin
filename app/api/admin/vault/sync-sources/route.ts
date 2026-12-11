import { NextRequest, NextResponse } from 'next/server';
import { inventorySyncSourceFormSchema } from '@/lib/schemas/admin';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

/**
 * Owner-only route to register a new Google Sheets two-way sync source mapping.
 */
export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = inventorySyncSourceFormSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid Google Sheets sync source data.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const v = parsed.data;
  const service = createSupabaseServiceClient();

  const { data: product, error: prodErr } = await service
    .from('products')
    .select('id, title, categories!inner(name)')
    .eq('id', v.targetProductId)
    .maybeSingle();

  if (prodErr || !product) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Selected target product was not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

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

  const { data: created, error: insertErr } = await service
    .from('inventory_sync_sources')
    .insert({
      label: v.label,
      spreadsheet_id: v.spreadsheetId,
      sheet_tab_name: v.sheetTabName,
      target_product_id: v.targetProductId,
      column_mapping: columnMapping,
      is_enabled: v.isEnabled,
      status: 'idle',
    })
    .select('*')
    .single();

  if (insertErr || !created) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: insertErr?.message ?? 'Failed to create sync source.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const cat = Array.isArray(product.categories) ? product.categories[0] : product.categories;

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'vault_access',
    action: 'google_sheets.source_created',
    targetEntity: `sync_source:${created.id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: {
      label: created.label,
      sheetTabName: created.sheet_tab_name,
      targetProductId: created.target_product_id,
    },
  });

  return NextResponse.json(
    {
      ok: true,
      data: {
        id: created.id as string,
        label: created.label as string,
        spreadsheetRef: created.spreadsheet_id as string,
        sheetTabName: created.sheet_tab_name as string,
        targetProductId: created.target_product_id as string,
        targetProductTitle: product.title as string,
        targetCategoryName: (cat as { name?: string } | null)?.name ?? 'Catalog',
        isEnabled: Boolean(created.is_enabled),
        lastSyncedAt: (created.last_synced_at as string | null) ?? null,
        lastError: (created.last_error as string | null) ?? null,
        status: created.status as 'unconfigured' | 'idle' | 'syncing' | 'error',
      },
    },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
