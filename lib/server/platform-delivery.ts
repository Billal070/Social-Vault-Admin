import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getGoogleAccessToken,
  readGoogleSheetTab,
} from '@/lib/server/google-sheets';
import { resolveSheetTitleByGid } from '@/lib/server/delivery-template';
import { buildRawAccountXlsx } from '@/lib/server/raw-xlsx';
import { computeRowFingerprint } from '@/lib/server/sheet-identity';
import {
  accountHeadersAndValues,
  buildPlatformDeliveryPath,
  claimFifoRows,
  planDeliveryWrites,
  planHighlightFills,
  planReleaseWrites,
  planReservationWrites,
  selectFifoRows,
  type FingerprintedRow,
  type TrackingValueUpdate,
} from '@/lib/format/platform-delivery';

/**
 * Direct Google Sheets FIFO delivery.
 *
 * Google Sheets is the ONLY account inventory. Supabase stores parent/child
 * orders, private delivery file metadata and reservation fingerprints - never
 * account values or credentials. Wallet debit and product stock deduction stay
 * parent-level in checkout.
 */

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const FILL = {
  delivered: { red: 0.851, green: 0.918, blue: 0.827 },
  latest: { red: 0.576, green: 0.769, blue: 0.49 },
} as const;

export interface PlatformDeliveryJob {
  id: string;
  order_id: string;
  job_type: string;
  delivery_version: number;
  lease_token: string;
  storage_object_path: string | null;
}

export interface PlatformDeliveryOutcome {
  jobId: string;
  orderId: string;
  status: 'completed' | 'failed' | 'lease_lost';
  storagePath: string | null;
  sheetWritebackSynced: number;
  sheetWritebackFailed: number;
  error?: string;
}

export type PlatformDeliveryResult =
  | { handled: false }
  | { handled: true; outcome: PlatformDeliveryOutcome };

interface DeliveryTypeRecord {
  id: string;
  platform: string;
  label: string;
  source_spreadsheet_id: string;
  source_sheet_gid: number | string;
  is_enabled: boolean;
}

interface ChildRecord {
  id: string;
  reference: string;
  platform: string;
  delivery_status: string;
  delivered_at: string | null;
}

interface OrderItemRecord {
  id: string;
  product_id: string;
  productTitle: string;
  quantity: number;
  refundedQuantity: number;
  childOrderId: string | null;
  deliveryTypeId: string | null;
}

interface ReservationRecord {
  id: string;
  row_fingerprint: string;
  status: string;
  tracking_status: string;
  delivered_at: string | null;
}

interface LoadedDelivery {
  orderId: string;
  buyerUserId: string;
  buyerEmail: string;
  children: ChildRecord[];
  items: OrderItemRecord[];
  deliveryTypes: Map<string, DeliveryTypeRecord>;
}

interface SourceTab {
  tabTitle: string;
  headers: string[];
  rows: FingerprintedRow[];
}

function columnIndexToA1(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function escapeSheetTab(tabName: string): string {
  return `'${tabName.replace(/'/g, "''")}'`;
}

async function loadDelivery(
  service: SupabaseClient,
  orderId: string
): Promise<LoadedDelivery | null> {
  const { data: children } = await service
    .from('platform_child_orders')
    .select('id, reference, platform, delivery_status, delivered_at')
    .eq('parent_order_id', orderId)
    .order('reference', { ascending: true });

  if (!children || children.length === 0) return null;

  const { data: order } = await service
    .from('orders')
    .select('id, user_id')
    .eq('id', orderId)
    .single();
  if (!order) throw new Error(`Order ${orderId} not found.`);

  const { data: buyer } = await service
    .from('profiles')
    .select('email')
    .eq('id', order.user_id)
    .maybeSingle();

  const { data: itemRows } = await service
    .from('order_items')
    .select(
      'id, product_id, product_title_snapshot, quantity, refunded_quantity, child_order_id, delivery_type_id'
    )
    .eq('order_id', orderId);

  const productIds = [...new Set((itemRows ?? []).map((item) => item.product_id as string))];
  const { data: products } = productIds.length
    ? await service.from('products').select('id, delivery_type_id').in('id', productIds)
    : { data: [] as Array<{ id: string; delivery_type_id: string | null }> };

  const productType = new Map(
    (products ?? []).map((product) => [
      product.id as string,
      (product.delivery_type_id as string | null) ?? null,
    ])
  );

  const items: OrderItemRecord[] = (itemRows ?? []).map((item) => ({
    id: item.id as string,
    product_id: item.product_id as string,
    productTitle: item.product_title_snapshot as string,
    quantity: Number(item.quantity),
    refundedQuantity: Number(item.refunded_quantity ?? 0),
    childOrderId: (item.child_order_id as string | null) ?? null,
    deliveryTypeId:
      (item.delivery_type_id as string | null) ?? productType.get(item.product_id as string) ?? null,
  }));

  const typeIds = [...new Set(items.map((item) => item.deliveryTypeId).filter(Boolean))] as string[];
  const { data: typeRows } = typeIds.length
    ? await service
        .from('delivery_types')
        .select(
          'id, platform, label, source_spreadsheet_id, source_sheet_gid, is_enabled'
        )
        .in('id', typeIds)
    : { data: [] as DeliveryTypeRecord[] };

  const deliveryTypes = new Map<string, DeliveryTypeRecord>();
  for (const row of typeRows ?? []) {
    deliveryTypes.set(row.id as string, row as unknown as DeliveryTypeRecord);
  }

  return {
    orderId,
    buyerUserId: order.user_id as string,
    buyerEmail: (buyer?.email as string) || 'buyer@socialvault',
    children: children as ChildRecord[],
    items,
    deliveryTypes,
  };
}

async function readSourceTab(
  spreadsheetId: string,
  sheetGid: number
): Promise<SourceTab> {
  const tabTitle = await resolveSheetTitleByGid(spreadsheetId, sheetGid);
  const sheet = await readGoogleSheetTab(spreadsheetId, tabTitle);
  const rows: FingerprintedRow[] = sheet.rows.map((row) => ({
    rowNumber: row.rowNumber,
    values: row.values,
    fingerprint: computeRowFingerprint({
      spreadsheetId,
      sheetGid,
      headers: sheet.headers,
      values: row.values,
    }),
  }));
  return { tabTitle, headers: sheet.headers, rows };
}

async function writeValues(
  spreadsheetId: string,
  tabTitle: string,
  values: TrackingValueUpdate[]
): Promise<void> {
  if (values.length === 0) return;
  const token = await getGoogleAccessToken();
  const tab = escapeSheetTab(tabTitle);
  const data = values.map((cell) => ({
    range: `${tab}!${columnIndexToA1(cell.columnIndex)}${cell.rowNumber}`,
    values: [[cell.value]],
  }));

  const res = await fetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ valueInputOption: 'RAW', data }),
    }
  );
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Google Sheets tracking values failed (${res.status}): ${body.slice(0, 200)}`);
  }
}

async function writeHeadersIfMissing(
  spreadsheetId: string,
  tabTitle: string,
  missing: Array<{ columnIndex: number; header: string }>
): Promise<void> {
  if (missing.length === 0) return;
  const token = await getGoogleAccessToken();
  const tab = escapeSheetTab(tabTitle);
  const data = missing.map((header) => ({
    range: `${tab}!${columnIndexToA1(header.columnIndex)}1`,
    values: [[header.header]],
  }));

  const res = await fetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ valueInputOption: 'RAW', data }),
    }
  );
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Google Sheets tracking headers failed (${res.status}): ${body.slice(0, 200)}`);
  }
}

async function applyHighlights(
  service: SupabaseClient,
  spreadsheetId: string,
  sheetGid: number,
  deliveryTypeId: string,
  tab: SourceTab,
  columnCount: number
): Promise<void> {
  const { data: delivered } = await service
    .from('delivery_row_reservations')
    .select('row_fingerprint, delivered_at')
    .eq('delivery_type_id', deliveryTypeId)
    .eq('status', 'delivered')
    .order('delivered_at', { ascending: false });

  const deliveredFingerprints = (delivered ?? []).map((row) => row.row_fingerprint as string);
  const latestFingerprint = (delivered?.[0]?.row_fingerprint as string | undefined) ?? null;

  const fills = planHighlightFills({
    rows: tab.rows,
    deliveredFingerprints,
    latestFingerprint,
  });
  if (fills.length === 0) return;

  const token = await getGoogleAccessToken();
  const requests = fills.map((fill) => ({
    repeatCell: {
      range: {
        sheetId: sheetGid,
        startRowIndex: fill.rowNumber - 1,
        endRowIndex: fill.rowNumber,
        startColumnIndex: 0,
        endColumnIndex: Math.max(columnCount, 1),
      },
      cell: { userEnteredFormat: { backgroundColor: FILL[fill.tone] } },
      fields: 'userEnteredFormat.backgroundColor',
    },
  }));

  const res = await fetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests }),
    }
  );
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Google Sheets highlighting failed (${res.status}): ${body.slice(0, 200)}`);
  }
}

async function writeTracking(input: {
  service: SupabaseClient;
  deliveryTypeId: string;
  spreadsheetId: string;
  sheetGid: number;
  mode: 'reserve' | 'deliver';
  reservations: Array<{
    fingerprint: string;
    childReference: string;
    buyerEmail: string;
    deliveredAt?: string | null;
  }>;
}): Promise<void> {
  const tab = await readSourceTab(input.spreadsheetId, input.sheetGid);

  if (input.mode === 'reserve') {
    const plan = planReservationWrites({
      headers: tab.headers,
      rows: tab.rows,
      reservations: input.reservations.map((row) => ({
        fingerprint: row.fingerprint,
        childReference: row.childReference,
        buyerEmail: row.buyerEmail,
      })),
    });
    if (plan.unresolved.length > 0) {
      throw new Error(
        `Tracking reservation could not be applied safely: ${plan.unresolved[0].reason}`
      );
    }
    await writeHeadersIfMissing(input.spreadsheetId, tab.tabTitle, plan.missingHeaders);
    await writeValues(input.spreadsheetId, tab.tabTitle, plan.values);
    return;
  }

  const plan = planDeliveryWrites({
    headers: tab.headers,
    rows: tab.rows,
    deliveries: input.reservations.map((row) => ({
      fingerprint: row.fingerprint,
      deliveredAt: row.deliveredAt ?? new Date().toISOString(),
    })),
  });
  if (plan.unresolved.length > 0) {
    throw new Error(
      `Delivery tracking could not be applied safely: ${plan.unresolved[0].reason}`
    );
  }
  await writeHeadersIfMissing(input.spreadsheetId, tab.tabTitle, plan.missingHeaders);
  await writeValues(input.spreadsheetId, tab.tabTitle, plan.values);
  await applyHighlights(
    input.service,
    input.spreadsheetId,
    input.sheetGid,
    input.deliveryTypeId,
    tab,
    tab.headers.length
  );
}

async function insertReservation(
  service: SupabaseClient,
  input: {
    deliveryTypeId: string;
    orderId: string;
    orderItemId: string;
    childOrderId: string;
    buyerUserId: string;
    spreadsheetId: string;
    sheetGid: number;
    fingerprint: string;
  }
): Promise<string | null> {
  const { data, error } = await service
    .from('delivery_row_reservations')
    .insert({
      delivery_type_id: input.deliveryTypeId,
      order_id: input.orderId,
      order_item_id: input.orderItemId,
      child_order_id: input.childOrderId,
      buyer_user_id: input.buyerUserId,
      source_spreadsheet_id: input.spreadsheetId,
      source_sheet_gid: input.sheetGid,
      row_fingerprint: input.fingerprint,
      status: 'reserved',
      tracking_status: 'pending',
    })
    .select('id')
    .single();

  if (error?.code === '23505') return null;
  if (error) throw new Error(`Reservation failed: ${error.message}`);
  return data.id as string;
}

async function releaseReservations(
  service: SupabaseClient,
  input: {
    spreadsheetId: string;
    sheetGid: number;
    reservations: Array<{ id: string; fingerprint: string }>;
  }
): Promise<void> {
  if (input.reservations.length === 0) return;
  const tab = await readSourceTab(input.spreadsheetId, input.sheetGid);
  const plan = planReleaseWrites({
    headers: tab.headers,
    rows: tab.rows,
    fingerprints: input.reservations.map((row) => row.fingerprint),
  });
  if (plan.unresolved.length > 0) {
    throw new Error(`Cannot release reservation safely: ${plan.unresolved[0].reason}`);
  }
  await writeValues(input.spreadsheetId, tab.tabTitle, plan.values);
  await service
    .from('delivery_row_reservations')
    .update({ status: 'released' })
    .in(
      'id',
      input.reservations.map((row) => row.id)
    );
}

async function enqueueTrackingRetry(
  service: SupabaseClient,
  input: {
    orderId: string;
    deliveryVersion: number;
    childOrderId: string;
    deliveryTypeId: string;
  }
): Promise<void> {
  const idempotencyKey = `tracking:${input.orderId}:v${input.deliveryVersion}:${input.childOrderId}:${input.deliveryTypeId}`;
  const { data: existing } = await service
    .from('fulfillment_jobs')
    .select('id, status')
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();

  const nextRetryAt = new Date(Date.now() + 60_000).toISOString();

  if (!existing) {
    await service.from('fulfillment_jobs').insert({
      order_id: input.orderId,
      job_type: 'sheet_writeback_retry',
      delivery_version: input.deliveryVersion,
      idempotency_key: idempotencyKey,
      status: 'pending',
      next_retry_at: nextRetryAt,
    });
    return;
  }

  if (existing.status === 'failed' || existing.status === 'completed') {
    await service
      .from('fulfillment_jobs')
      .update({
        status: 'pending',
        attempts: 0,
        next_retry_at: nextRetryAt,
        lease_token: null,
        lease_expires_at: null,
        completed_at: null,
        last_error: null,
      })
      .eq('id', existing.id);
  }
}

async function deliverAccountType(input: {
  service: SupabaseClient;
  loaded: LoadedDelivery;
  deliveryType: DeliveryTypeRecord;
  child: ChildRecord;
  items: OrderItemRecord[];
  deliveryVersion: number;
  retentionDays: number;
}): Promise<'delivered' | 'skipped'> {
  const { service, loaded, deliveryType, child, items } = input;

  // Refunded order items are never delivered again.
  const activeItems = items.filter((item) => item.refundedQuantity < item.quantity);
  if (activeItems.length === 0) return 'skipped';

  const required = activeItems.reduce((sum, item) => sum + item.quantity, 0);
  if (required <= 0) return 'skipped';

  const { data: existingRows } = await service
    .from('delivery_row_reservations')
    .select('id, row_fingerprint, status, tracking_status, delivered_at')
    .eq('order_id', loaded.orderId)
    .eq('delivery_type_id', deliveryType.id)
    .in('status', ['reserved', 'delivered']);

  const existing = (existingRows ?? []) as ReservationRecord[];
  const deliveredExisting = existing.filter((row) => row.status === 'delivered');
  if (deliveredExisting.length >= required) return 'skipped';

  // A delivery file already exists: reconcile reservation metadata instead of
  // re-delivering the same accounts.
  const { data: existingFile } = await service
    .from('private_delivery_files')
    .select('id, created_at')
    .eq('order_id', loaded.orderId)
    .eq('child_order_id', child.id)
    .eq('delivery_type_id', deliveryType.id)
    .is('revoked_at', null)
    .maybeSingle();

  if (existingFile) {
    const pending = existing.filter((row) => row.status === 'reserved');
    if (pending.length > 0) {
      await service
        .from('delivery_row_reservations')
        .update({
          status: 'delivered',
          delivered_at: existingFile.created_at,
          tracking_status: 'pending',
        })
        .in(
          'id',
          pending.map((row) => row.id)
        );
      await enqueueTrackingRetry(service, {
        orderId: loaded.orderId,
        deliveryVersion: input.deliveryVersion,
        childOrderId: child.id,
        deliveryTypeId: deliveryType.id,
      });
    }
    return 'skipped';
  }

  const spreadsheetId = deliveryType.source_spreadsheet_id;
  const sheetGid = Number(deliveryType.source_sheet_gid);

  const reserved = existing.filter((row) => row.status === 'reserved');
  if (reserved.length > required) {
    throw new Error(
      `More reserved rows (${reserved.length}) than the purchased quantity (${required}) for ${deliveryType.label}. Owner review required.`
    );
  }
  const reservedFingerprints = new Set(reserved.map((row) => row.row_fingerprint));

  const tab = await readSourceTab(spreadsheetId, sheetGid);

  // Every reused reservation must still resolve to exactly one source row.
  for (const fingerprint of reservedFingerprints) {
    const matches = tab.rows.filter((row) => row.fingerprint === fingerprint);
    if (matches.length !== 1) {
      throw new Error(
        `Reserved source row ${fingerprint.slice(0, 12)}… ${matches.length === 0 ? 'was not found' : 'is ambiguous'} in tab "${tab.tabTitle}". Owner review required.`
      );
    }
  }

  const needed = required - reserved.length;
  const newlyClaimed: Array<{ id: string; fingerprint: string }> = [];

  if (needed > 0) {
    const selection = selectFifoRows({
      headers: tab.headers,
      rows: tab.rows.filter((row) => !reservedFingerprints.has(row.fingerprint)),
      quantity: needed,
    });

    if (selection.insufficient) {
      throw new Error(
        `INSUFFICIENT_INVENTORY: ${selection.available} available row(s) in "${tab.tabTitle}", ${required} required for ${deliveryType.label}. Delivery stays pending.`
      );
    }

    const idByFingerprint = new Map<string, string>();
    let claimResult: Awaited<ReturnType<typeof claimFifoRows>>;
    try {
      claimResult = await claimFifoRows({
        candidates: selection.selected,
        quantity: needed,
        claim: async (row) => {
          const id = await insertReservation(service, {
            deliveryTypeId: deliveryType.id,
            orderId: loaded.orderId,
            orderItemId: activeItems[0].id,
            childOrderId: child.id,
            buyerUserId: loaded.buyerUserId,
            spreadsheetId,
            sheetGid,
            fingerprint: row.fingerprint,
          });
          if (!id) return false;
          idByFingerprint.set(row.fingerprint, id);
          return true;
        },
      });
    } catch (error) {
      await releaseReservations(service, {
        spreadsheetId,
        sheetGid,
        reservations: newlyClaimed,
      });
      throw error;
    }

    for (const row of claimResult.claimed) {
      newlyClaimed.push({ id: idByFingerprint.get(row.fingerprint) as string, fingerprint: row.fingerprint });
    }

    if (claimResult.insufficient) {
      await releaseReservations(service, {
        spreadsheetId,
        sheetGid,
        reservations: newlyClaimed,
      });
      throw new Error(
        `INSUFFICIENT_INVENTORY: concurrent reservations left too few rows for ${deliveryType.label}. Delivery stays pending.`
      );
    }
  }

  const claimed = [
    ...reserved.map((row) => ({ id: row.id, fingerprint: row.row_fingerprint })),
    ...newlyClaimed,
  ];

  // Reserve visibly before generating anything.
  try {
    await writeTracking({
      service,
      deliveryTypeId: deliveryType.id,
      spreadsheetId,
      sheetGid,
      mode: 'reserve',
      reservations: claimed.map((row) => ({
        fingerprint: row.fingerprint,
        childReference: child.reference,
        buyerEmail: loaded.buyerEmail,
      })),
    });
  } catch (error) {
    await releaseReservations(service, { spreadsheetId, sheetGid, reservations: claimed });
    throw error;
  }

  // Re-read after writing: the rows may have moved. Fingerprints re-find them.
  const fresh = await readSourceTab(spreadsheetId, sheetGid);
  const matched: FingerprintedRow[] = claimed.map((row) => {
    const matches = fresh.rows.filter((candidate) => candidate.fingerprint === row.fingerprint);
    if (matches.length !== 1) {
      throw new Error(
        `Reserved source row ${row.fingerprint.slice(0, 12)}… ${matches.length === 0 ? 'was not found' : 'is ambiguous'} after reservation. Owner review required.`
      );
    }
    return matches[0];
  });

  matched.sort((a, b) => a.rowNumber - b.rowNumber);
  const { headers: accountHeaders } = accountHeadersAndValues(fresh.headers, []);
  const accountRows = matched.map(
    (row) => accountHeadersAndValues(fresh.headers, row.values).values
  );

  let buffer: Buffer;
  try {
    buffer = await buildRawAccountXlsx({
      headers: accountHeaders,
      rows: accountRows,
      sheetName: deliveryType.label,
    });
  } catch (error) {
    // Nothing was uploaded yet: release the reservation safely.
    await releaseReservations(service, { spreadsheetId, sheetGid, reservations: claimed });
    throw error;
  }

  const { storagePath, fileName } = buildPlatformDeliveryPath({
    orderId: loaded.orderId,
    deliveryVersion: input.deliveryVersion,
    childReference: child.reference,
    deliveryTypeId: deliveryType.id,
    label: deliveryType.label,
  });

  const { error: uploadError } = await service.storage
    .from('private-deliveries')
    .upload(storagePath, buffer, { contentType: XLSX_MIME, upsert: true });
  if (uploadError) {
    throw new Error(`Private Storage upload failed: ${uploadError.message}`);
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const { error: metadataError } = await service.from('private_delivery_files').upsert(
    {
      order_id: loaded.orderId,
      buyer_user_id: loaded.buyerUserId,
      delivery_version: input.deliveryVersion,
      storage_bucket: 'private-deliveries',
      storage_path: storagePath,
      file_name: fileName,
      size_bytes: buffer.length,
      sha256_checksum: sha256,
      child_order_id: child.id,
      delivery_type_id: deliveryType.id,
      revoked_at: null,
      expires_at: new Date(
        Date.now() + Math.max(1, input.retentionDays) * 24 * 60 * 60 * 1000
      ).toISOString(),
    },
    { onConflict: 'storage_path' }
  );
  if (metadataError) {
    // No metadata means the Buyer can never see it: remove the orphan object.
    await service.storage.from('private-deliveries').remove([storagePath]);
    throw new Error(`Delivery metadata failed: ${metadataError.message}`);
  }

  const deliveredAt = new Date().toISOString();
  let trackingOk = true;
  let trackingError: string | null = null;

  try {
    await writeTracking({
      service,
      deliveryTypeId: deliveryType.id,
      spreadsheetId,
      sheetGid,
      mode: 'deliver',
      reservations: claimed.map((row) => ({
        fingerprint: row.fingerprint,
        childReference: child.reference,
        buyerEmail: loaded.buyerEmail,
        deliveredAt,
      })),
    });
  } catch (error) {
    trackingOk = false;
    trackingError = error instanceof Error ? error.message : 'Tracking writeback failed.';
  }

  await service
    .from('delivery_row_reservations')
    .update({
      status: 'delivered',
      delivered_at: deliveredAt,
      tracking_status: trackingOk ? 'synced' : 'failed',
      tracking_error: trackingError,
      storage_path: storagePath,
    })
    .in(
      'id',
      claimed.map((row) => row.id)
    );

  if (!trackingOk) {
    await enqueueTrackingRetry(service, {
      orderId: loaded.orderId,
      deliveryVersion: input.deliveryVersion,
      childOrderId: child.id,
      deliveryTypeId: deliveryType.id,
    });
  }

  return 'delivered';
}

export async function processPlatformDelivery(
  service: SupabaseClient,
  job: PlatformDeliveryJob
): Promise<PlatformDeliveryResult> {
  if (job.job_type !== 'initial_order') return { handled: false };

  const loaded = await loadDelivery(service, job.order_id);
  if (!loaded) return { handled: false };

  const { data: settings } = await service
    .from('platform_settings')
    .select('private_file_retention_days')
    .eq('id', 1)
    .maybeSingle();
  const retentionDays = Number(settings?.private_file_retention_days ?? 30);

  let deliveredTypes = 0;
  let failedTypes = 0;
  const childErrors: string[] = [];

  for (const child of loaded.children) {
    if (child.delivery_status === 'delivered' || child.delivery_status === 'refunded') continue;

    const childItems = loaded.items.filter((item) => item.childOrderId === child.id);
    const byType = new Map<string, OrderItemRecord[]>();
    for (const item of childItems) {
      if (!item.deliveryTypeId) continue;
      const list = byType.get(item.deliveryTypeId) ?? [];
      list.push(item);
      byType.set(item.deliveryTypeId, list);
    }

    const errors: string[] = [];

    for (const [typeId, items] of byType.entries()) {
      const deliveryType = loaded.deliveryTypes.get(typeId);
      if (!deliveryType) {
        errors.push(`Account Type ${typeId} is no longer configured.`);
        continue;
      }
      if (!deliveryType.is_enabled) {
        errors.push(`Account Type "${deliveryType.label}" is deactivated.`);
        continue;
      }

      try {
        const result = await deliverAccountType({
          service,
          loaded,
          deliveryType,
          child,
          items,
          deliveryVersion: job.delivery_version,
          retentionDays,
        });
        if (result === 'delivered') deliveredTypes += 1;
      } catch (error) {
        failedTypes += 1;
        errors.push(
          `${deliveryType.label}: ${error instanceof Error ? error.message : 'delivery failed'}`
        );
      }
    }

    if (errors.length > 0) {
      await service
        .from('platform_child_orders')
        .update({ last_error: errors.join(' | ').slice(0, 1000) })
        .eq('id', child.id);
      // Keep processing other platforms: one failure must not hide another
      // platform's ready delivery.
      childErrors.push(`${child.reference}: ${errors.join(' | ')}`);
      continue;
    }

    // Conditional update: a refund that won the race sets 'refunded' and this
    // update then affects zero rows (the DB trigger also rejects it).
    const { data: marked, error: childUpdateError } = await service
      .from('platform_child_orders')
      .update({
        delivery_status: 'delivered',
        delivered_at: new Date().toISOString(),
        last_error: null,
      })
      .eq('id', child.id)
      .neq('delivery_status', 'refunded')
      .select('id');

    if (childUpdateError) {
      throw new Error(`Failed to mark child order delivered: ${childUpdateError.message}`);
    }
    if (!marked || marked.length === 0) {
      throw new Error(
        `Platform ${child.reference} was refunded while delivery was running. Delivery aborted.`
      );
    }
  }

  if (childErrors.length > 0) {
    throw new Error(`Platform delivery incomplete: ${childErrors.join(' | ')}`);
  }

  const { data: finalized, error: finalizeError } = await service.rpc(
    'finalize_order_fulfillment',
    {
      p_job_id: job.id,
      p_lease_token: job.lease_token,
      p_storage_path: null,
      p_file_name: null,
      p_size_bytes: null,
      p_sha256_checksum: null,
      p_retention_days: retentionDays,
    }
  );

  if (finalizeError) {
    throw new Error(`Database finalization RPC failed: ${finalizeError.message}`);
  }

  return {
    handled: true,
    outcome: {
      jobId: job.id,
      orderId: job.order_id,
      status: finalized === false ? 'lease_lost' : 'completed',
      storagePath: null,
      sheetWritebackSynced: deliveredTypes,
      sheetWritebackFailed: failedTypes,
    },
  };
}

/**
 * Tracking-only retry. Never re-allocates, rebuilds or re-uploads a Buyer file.
 */
export async function retryPlatformTracking(
  service: SupabaseClient,
  orderId: string
): Promise<boolean> {
  const loaded = await loadDelivery(service, orderId);
  if (!loaded) return false;

  const { data: pendingRows } = await service
    .from('delivery_row_reservations')
    .select('id, delivery_type_id, child_order_id, row_fingerprint, delivered_at, tracking_status')
    .eq('order_id', orderId)
    .eq('status', 'delivered')
    .neq('tracking_status', 'synced');

  const pending = pendingRows ?? [];
  if (pending.length === 0) return false;

  const childById = new Map(loaded.children.map((child) => [child.id, child]));
  const byType = new Map<string, typeof pending>();
  for (const row of pending) {
    const list = byType.get(row.delivery_type_id as string) ?? [];
    list.push(row);
    byType.set(row.delivery_type_id as string, list);
  }

  for (const [typeId, rows] of byType.entries()) {
    const deliveryType = loaded.deliveryTypes.get(typeId);
    if (!deliveryType) continue;
    const child = childById.get(rows[0].child_order_id as string);

    try {
      await writeTracking({
        service,
        deliveryTypeId: typeId,
        spreadsheetId: deliveryType.source_spreadsheet_id,
        sheetGid: Number(deliveryType.source_sheet_gid),
        mode: 'deliver',
        reservations: rows.map((row) => ({
          fingerprint: row.row_fingerprint as string,
          childReference: child?.reference ?? '',
          buyerEmail: loaded.buyerEmail,
          deliveredAt: (row.delivered_at as string | null) ?? new Date().toISOString(),
        })),
      });

      await service
        .from('delivery_row_reservations')
        .update({ tracking_status: 'synced', tracking_error: null })
        .in(
          'id',
          rows.map((row) => row.id)
        );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Tracking retry failed.';
      await service
        .from('delivery_row_reservations')
        .update({ tracking_status: 'failed', tracking_error: message.slice(0, 500) })
        .in(
          'id',
          rows.map((row) => row.id)
        );
      throw error;
    }
  }

  return true;
}
