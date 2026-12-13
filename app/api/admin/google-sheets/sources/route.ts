import { NextRequest, NextResponse } from 'next/server';
import { inventorySyncSourceFormSchema } from '@/lib/schemas/admin';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { resolveSheetTitleByGid } from '@/lib/server/delivery-template';

/**
 * Owner-only route to register a Google Sheets synchronization mapping.
 *
 * A mapping targets EXACTLY ONE of:
 *   * a product (legacy product-scoped vault items), or
 *   * a Delivery Type (shared inventory pool consumed by every product using
 *     that type). The spreadsheet and tab always come from the Delivery Type's
 *     configured numeric GID - never from a client-supplied tab name.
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

  let targetProductId: string | null = null;
  let deliveryTypeId: string | null = null;
  let spreadsheetId: string;
  let sheetTabName: string;
  let targetTitle = '';
  let targetCategory = 'Catalog';

  if (v.deliveryTypeId) {
    deliveryTypeId = v.deliveryTypeId;
    const { data: deliveryType } = await service
      .from('delivery_types')
      .select('id, label, source_spreadsheet_id, source_sheet_gid, is_enabled')
      .eq('id', deliveryTypeId)
      .maybeSingle();

    if (!deliveryType) {
      return NextResponse.json(
        { error: 'NOT_FOUND', message: 'Selected Delivery Type was not found.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    spreadsheetId = deliveryType.source_spreadsheet_id as string;
    targetTitle = deliveryType.label as string;
    targetCategory = 'Delivery Type';

    try {
      sheetTabName = await resolveSheetTitleByGid(
        spreadsheetId,
        Number(deliveryType.source_sheet_gid)
      );
    } catch (err) {
      return NextResponse.json(
        {
          error: 'SHEETS_METADATA_FAILED',
          message: err instanceof Error ? err.message : 'Unable to resolve the source tab.',
        },
        { status: 502, headers: NO_STORE_HEADERS }
      );
    }
  } else {
    targetProductId = v.targetProductId as string;
    spreadsheetId = v.spreadsheetId as string;
    sheetTabName = v.sheetTabName as string;

    const { data: product, error: prodErr } = await service
      .from('products')
      .select('id, title, categories!inner(name)')
      .eq('id', targetProductId)
      .maybeSingle();

    if (prodErr || !product) {
      return NextResponse.json(
        { error: 'NOT_FOUND', message: 'Selected target product was not found.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const cat = Array.isArray(product.categories) ? product.categories[0] : product.categories;
    targetTitle = product.title as string;
    targetCategory = (cat as { name?: string } | null)?.name ?? 'Catalog';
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
      spreadsheet_id: spreadsheetId,
      sheet_tab_name: sheetTabName,
      target_product_id: targetProductId,
      delivery_type_id: deliveryTypeId,
      column_mapping: columnMapping,
      is_enabled: v.isEnabled,
      status: 'idle',
    })
    .select('*')
    .single();

  if (insertErr || !created) {
    const conflict = insertErr?.code === '23505';
    return NextResponse.json(
      {
        error: conflict ? 'SYNC_SOURCE_CONFLICT' : 'DB_ERROR',
        message: conflict
          ? 'This Delivery Type already has an inventory sync source.'
          : (insertErr?.message ?? 'Failed to create sync source.'),
      },
      { status: conflict ? 409 : 400, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'google_sheets.source_created',
    targetEntity: `sync_source:${created.id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: {
      label: created.label,
      sheetTabName,
      targetProductId,
      deliveryTypeId,
    },
  });

  return NextResponse.json(
    {
      ok: true,
      data: {
        id: created.id as string,
        label: created.label as string,
        spreadsheetRef: spreadsheetId,
        sheetTabName,
        targetProductId: targetProductId ?? '',
        targetProductTitle: targetTitle,
        targetCategoryName: targetCategory,
        deliveryTypeId: deliveryTypeId ?? '',
        isEnabled: Boolean(created.is_enabled),
        lastSyncedAt: (created.last_synced_at as string | null) ?? null,
        lastError: (created.last_error as string | null) ?? null,
        status: created.status as 'unconfigured' | 'idle' | 'syncing' | 'error',
      },
    },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
