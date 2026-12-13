import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildBuyerDeliveryXlsx } from '@/lib/server/buyer-xlsx';
import {
  exportSpreadsheetAsXlsx,
  resolveSheetTitleByGid,
} from '@/lib/server/delivery-template';
import {
  computeSourceRowFingerprint,
  getGoogleAccessToken,
  readGoogleSheetTab,
} from '@/lib/server/google-sheets';
import {
  buildPlatformDeliveryPath,
  groupAllocationsByChildAndType,
  planTrackingWrites,
  type AllocationFixture,
  type TrackingDelivery,
} from '@/lib/format/platform-delivery';

/**
 * Platform child-order fulfillment.
 *
 * Reuses the existing outbox job, durable allocations, Google Sheets readers,
 * template exporter and private-deliveries bucket. Wallet/stock are untouched.
 */

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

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
  template_spreadsheet_id: string;
  template_sheet_gid: number | string;
  column_mapping: Record<string, string> | null;
  is_enabled: boolean;
}

interface ChildRecord {
  id: string;
  reference: string;
  platform: string;
  delivery_status: string;
  delivered_at: string | null;
}

function first<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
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

const FILL = {
  delivered: { red: 0.851, green: 0.918, blue: 0.827 },
  latest: { red: 0.576, green: 0.769, blue: 0.49 },
} as const;

/**
 * Writes tracking columns and FIFO highlighting for one Delivery Type source
 * tab. Fails closed (throws) when a record cannot be matched uniquely, so the
 * caller can keep the writeback pending and retry without re-allocating.
 */
async function writeTrackingForTab(input: {
  spreadsheetId: string;
  sheetGid: number;
  deliveries: TrackingDelivery[];
  recordIdColumn: string | null;
}): Promise<number> {
  if (input.deliveries.length === 0) return 0;

  if (!input.recordIdColumn) {
    throw new Error(
      'No stable record-ID column is configured for this Delivery Type. Configure its inventory sync source before tracking can be written.'
    );
  }

  const tabTitle = await resolveSheetTitleByGid(input.spreadsheetId, input.sheetGid);
  const sheet = await readGoogleSheetTab(input.spreadsheetId, tabTitle);
  const plan = planTrackingWrites({
    headers: sheet.headers,
    rows: sheet.rows,
    deliveries: input.deliveries,
    recordIdColumn: input.recordIdColumn,
  });

  if (plan.unresolved.length > 0) {
    const detail = plan.unresolved
      .slice(0, 3)
      .map((item) => `${item.sourceRecordId}: ${item.reason}`)
      .join(' | ');
    throw new Error(`Tracking could not be applied safely. ${detail}`);
  }

  const token = await getGoogleAccessToken();
  const tab = escapeSheetTab(tabTitle);
  const valueData: Array<{ range: string; values: string[][] }> = [];

  for (const header of plan.missingHeaders) {
    valueData.push({
      range: `${tab}!${columnIndexToA1(header.columnIndex)}1`,
      values: [[header.header]],
    });
  }

  for (const cell of plan.values) {
    valueData.push({
      range: `${tab}!${columnIndexToA1(cell.columnIndex)}${cell.rowNumber}`,
      values: [[cell.value]],
    });
  }

  if (valueData.length > 0) {
    const res = await fetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(input.spreadsheetId)}/values:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ valueInputOption: 'RAW', data: valueData }),
      }
    );
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Google Sheets tracking values failed (${res.status}): ${body.slice(0, 200)}`);
    }
  }

  if (plan.fills.length > 0) {
    const requests = plan.fills.map((fill) => ({
      repeatCell: {
        range: {
          sheetId: input.sheetGid,
          startRowIndex: fill.rowNumber - 1,
          endRowIndex: fill.rowNumber,
          startColumnIndex: 0,
          endColumnIndex: Math.max(sheet.headers.length, 1),
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: FILL[fill.tone],
          },
        },
        fields: 'userEnteredFormat.backgroundColor',
      },
    }));

    const res = await fetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(input.spreadsheetId)}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ requests }),
      }
    );
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Google Sheets highlighting failed (${res.status}): ${body.slice(0, 200)}`);
    }
  }

  return input.deliveries.length;
}

async function markVaultItems(
  service: SupabaseClient,
  vaultItemIds: string[],
  status: 'synced' | 'failed',
  errorMessage: string | null
): Promise<void> {
  if (vaultItemIds.length === 0) return;
  const update: Record<string, unknown> = {
    sheet_writeback_status: status,
    sheet_writeback_error: errorMessage,
  };
  // Never erase an earlier successful timestamp on a later failure.
  if (status === 'synced') update.sheet_written_back_at = new Date().toISOString();

  await service.from('vault_items').update(update).in('id', vaultItemIds);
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

  // Re-arm only terminal retries; never duplicate a pending/processing job.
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

interface LoadedDelivery {
  children: ChildRecord[];
  deliveryTypes: Map<string, DeliveryTypeRecord>;
  allocations: AllocationFixture[];
  buyerEmail: string;
  buyerUserId: string;
  orderId: string;
  recordIdColumnByType: Map<string, string>;
}

async function loadDelivery(
  service: SupabaseClient,
  orderId: string
): Promise<LoadedDelivery | null> {
  const { data: children } = await service
    .from('platform_child_orders')
    .select('id, reference, platform, delivery_status, delivered_at')
    .eq('parent_order_id', orderId);

  if (!children || children.length === 0) return null;

  const { data: order } = await service
    .from('orders')
    .select('id, user_id, reference')
    .eq('id', orderId)
    .single();
  if (!order) throw new Error(`Order ${orderId} not found.`);

  const { data: buyer } = await service
    .from('profiles')
    .select('email')
    .eq('id', order.user_id)
    .maybeSingle();

  const { data: items } = await service
    .from('order_items')
    .select('id, product_id, product_title_snapshot, child_order_id')
    .eq('order_id', orderId);

  const productIds = [...new Set((items ?? []).map((item) => item.product_id as string))];
  const { data: products } = productIds.length
    ? await service
        .from('products')
        .select(
          'id, delivery_type_id, delivery_types(id, platform, label, source_spreadsheet_id, source_sheet_gid, template_spreadsheet_id, template_sheet_gid, column_mapping, is_enabled)'
        )
        .in('id', productIds)
    : { data: [] as Array<Record<string, unknown>> };

  const deliveryTypes = new Map<string, DeliveryTypeRecord>();
  const productDeliveryType = new Map<string, string>();
  for (const product of products ?? []) {
    const dt = first(product.delivery_types as DeliveryTypeRecord | DeliveryTypeRecord[] | null);
    if (dt) {
      deliveryTypes.set(dt.id, dt);
      productDeliveryType.set(product.id as string, dt.id);
    }
  }

  const { data: allocationRows } = await service
    .from('order_item_allocations')
    .select(
      'vault_item_id, order_item_id, allocated_at, vault_items!inner(id, source_record_id, source_row_fingerprint)'
    )
    .eq('order_id', orderId)
    .order('allocated_at', { ascending: true });

  const itemById = new Map((items ?? []).map((item) => [item.id as string, item]));
  const childById = new Map(children.map((child) => [child.id as string, child]));

  const allocations: AllocationFixture[] = [];
  for (const allocation of allocationRows ?? []) {
    const item = itemById.get(allocation.order_item_id as string);
    const vault = first(
      allocation.vault_items as
        | { id?: string; source_record_id?: string | null; source_row_fingerprint?: string | null }
        | Array<{ id?: string; source_record_id?: string | null; source_row_fingerprint?: string | null }>
        | null
    );
    if (!item || !vault?.source_record_id) continue;

    const child = item.child_order_id ? childById.get(item.child_order_id as string) : null;
    const deliveryTypeId = productDeliveryType.get(item.product_id as string) ?? null;

    allocations.push({
      vaultItemId: vault.id as string,
      sourceRecordId: vault.source_record_id,
      sourceRowFingerprint: vault.source_row_fingerprint ?? '',
      productTitle: item.product_title_snapshot as string,
      childOrderId: child?.id ?? null,
      childReference: child?.reference ?? null,
      childPlatform: (child?.platform as AllocationFixture['childPlatform']) ?? null,
      deliveryTypeId,
      deliveryTypeLabel: deliveryTypeId
        ? deliveryTypes.get(deliveryTypeId)?.label ?? null
        : null,
    });
  }

  const { data: syncSources } = await service
    .from('inventory_sync_sources')
    .select('delivery_type_id, column_mapping')
    .not('delivery_type_id', 'is', null);

  const recordIdColumnByType = new Map<string, string>();
  for (const source of syncSources ?? []) {
    const mapping = (source.column_mapping ?? {}) as Record<string, string>;
    const column = String(mapping.source_record_id_col ?? '').trim();
    if (source.delivery_type_id && column) {
      recordIdColumnByType.set(source.delivery_type_id as string, column);
    }
  }

  return {
    children: children as ChildRecord[],
    deliveryTypes,
    allocations,
    buyerEmail: (buyer?.email as string) || 'buyer@socialvault',
    buyerUserId: order.user_id as string,
    orderId,
    recordIdColumnByType,
  };
}

/**
 * Handles an initial_order / dispute_replacement job when the order has
 * platform child orders. Returns { handled: false } for legacy orders so the
 * original pipeline runs unchanged.
 */
export async function processPlatformDelivery(
  service: SupabaseClient,
  job: PlatformDeliveryJob
): Promise<PlatformDeliveryResult> {
  // Dispute replacements keep the original single-file version path.
  if (job.job_type !== 'initial_order') {
    return { handled: false };
  }

  const loaded = await loadDelivery(service, job.order_id);
  if (!loaded) return { handled: false };

  const grouped = groupAllocationsByChildAndType(loaded.allocations);
  const groupedByChild = new Map(grouped.map((group) => [group.childOrderId, group]));

  const { data: settings } = await service
    .from('platform_settings')
    .select('private_file_retention_days')
    .eq('id', 1)
    .maybeSingle();
  const retentionDays = Number(settings?.private_file_retention_days ?? 30);

  let synced = 0;
  let failed = 0;
  const trackingRetries: Array<{
    childOrderId: string;
    deliveryTypeId: string;
  }> = [];
  const deliveredAtBase = Date.now();
  let deliveryTick = 0;

  // Multiple product types often share a spreadsheet; read/export it once.
  const sourceCache = new Map<
    string,
    Awaited<ReturnType<typeof readGoogleSheetTab>>
  >();
  const templateCache = new Map<string, Buffer>();
  const sourceTitleCache = new Map<string, string>();

  for (const child of loaded.children) {
    if (child.delivery_status === 'delivered') continue;

    const group = groupedByChild.get(child.id);
    if (!group) {
      throw new Error(
        `No committed inventory allocations exist for platform child ${child.reference}.`
      );
    }

    for (const type of group.deliveryTypes) {
      const deliveryType = loaded.deliveryTypes.get(type.deliveryTypeId);
      if (!deliveryType) {
        throw new Error(`Delivery Type ${type.deliveryTypeId} is no longer configured.`);
      }
      if (!deliveryType.is_enabled) {
        throw new Error(
          `Delivery Type "${deliveryType.label}" is deactivated. Activate it or remap the product.`
        );
      }

      const sourceKey = `${deliveryType.source_spreadsheet_id}:${deliveryType.source_sheet_gid}`;
      let source = sourceCache.get(sourceKey);
      const sourceTitle =
        sourceTitleCache.get(sourceKey) ??
        (await resolveSheetTitleByGid(
          deliveryType.source_spreadsheet_id,
          Number(deliveryType.source_sheet_gid)
        ));
      sourceTitleCache.set(sourceKey, sourceTitle);
      if (!source) {
        source = await readGoogleSheetTab(
          deliveryType.source_spreadsheet_id,
          sourceTitle
        );
        sourceCache.set(sourceKey, source);
      }

      const accountRows = type.allocations.map((allocation) => {
        const matches = source.rows.filter((row) =>
          row.values.some((cell) => cell.trim() === allocation.sourceRecordId.trim())
        );
        if (matches.length !== 1) {
          throw new Error(
            `Source account ${allocation.sourceRecordId} matched ${matches.length} rows in "${sourceTitle}".`
          );
        }

        // Integrity check without a configured username column: exactly one
        // cell must reproduce the durable allocation fingerprint.
        if (allocation.sourceRowFingerprint) {
          const fingerprintMatches = matches[0].values.filter(
            (cell) =>
              cell &&
              computeSourceRowFingerprint(allocation.sourceRecordId, cell) ===
                allocation.sourceRowFingerprint
          );
          if (fingerprintMatches.length !== 1) {
            throw new Error(
              `Source account ${allocation.sourceRecordId} failed fingerprint integrity verification.`
            );
          }
        }

        const account: Record<string, string> = {};
        source.headers.forEach((header, index) => {
          account[header] = matches[0].values[index] ?? '';
        });
        return account;
      });

      const templateTitle = await resolveSheetTitleByGid(
        deliveryType.template_spreadsheet_id,
        Number(deliveryType.template_sheet_gid)
      );
      let templateBuffer = templateCache.get(deliveryType.template_spreadsheet_id);
      if (!templateBuffer) {
        templateBuffer = await exportSpreadsheetAsXlsx(
          deliveryType.template_spreadsheet_id
        );
        templateCache.set(deliveryType.template_spreadsheet_id, templateBuffer);
      }

      const built = await buildBuyerDeliveryXlsx({
        templateBuffer,
        templateSheetTitle: templateTitle,
        rows: accountRows,
        columnMapping: deliveryType.column_mapping ?? {},
      });

      const { storagePath, fileName } = buildPlatformDeliveryPath({
        orderId: loaded.orderId,
        deliveryVersion: job.delivery_version,
        childReference: child.reference,
        deliveryTypeId: deliveryType.id,
        label: deliveryType.label,
      });

      const { error: uploadError } = await service.storage
        .from('private-deliveries')
        .upload(storagePath, built.buffer, { contentType: XLSX_MIME, upsert: true });
      if (uploadError) {
        throw new Error(`Private Storage upload failed: ${uploadError.message}`);
      }

      const sha256 = crypto.createHash('sha256').update(built.buffer).digest('hex');
      const { error: metadataError } = await service.from('private_delivery_files').upsert(
        {
          order_id: loaded.orderId,
          buyer_user_id: loaded.buyerUserId,
          delivery_version: job.delivery_version,
          storage_bucket: 'private-deliveries',
          storage_path: storagePath,
          file_name: fileName,
          size_bytes: built.buffer.length,
          sha256_checksum: sha256,
          child_order_id: child.id,
          delivery_type_id: deliveryType.id,
          revoked_at: null,
          expires_at: new Date(
            Date.now() + Math.max(1, retentionDays) * 24 * 60 * 60 * 1000
          ).toISOString(),
        },
        { onConflict: 'storage_path' }
      );
      if (metadataError) {
        throw new Error(`Delivery metadata failed: ${metadataError.message}`);
      }

      // Unique, increasing timestamps preserve FIFO "latest row" ordering when
      // several rows are delivered in one batch.
      const deliveries: TrackingDelivery[] = type.allocations.map((allocation) => ({
        sourceRecordId: allocation.sourceRecordId,
        childReference: child.reference,
        buyerEmail: loaded.buyerEmail,
        deliveredAt: new Date(deliveredAtBase + deliveryTick++).toISOString(),
      }));

      try {
        synced += await writeTrackingForTab({
          spreadsheetId: deliveryType.source_spreadsheet_id,
          sheetGid: Number(deliveryType.source_sheet_gid),
          deliveries,
          recordIdColumn: loaded.recordIdColumnByType.get(deliveryType.id) ?? null,
        });
        await markVaultItems(
          service,
          type.allocations.map((allocation) => allocation.vaultItemId),
          'synced',
          null
        );
      } catch (trackingError) {
        failed += deliveries.length;
        const message =
          trackingError instanceof Error ? trackingError.message : 'Tracking writeback failed.';
        await markVaultItems(
          service,
          type.allocations.map((allocation) => allocation.vaultItemId),
          'failed',
          message.slice(0, 500)
        );
        trackingRetries.push({ childOrderId: child.id, deliveryTypeId: deliveryType.id });
      }
    }

    const { error: childError } = await service
      .from('platform_child_orders')
      .update({
        delivery_status: 'delivered',
        delivered_at: new Date().toISOString(),
        last_error: null,
      })
      .eq('id', child.id);
    if (childError) {
      throw new Error(`Failed to mark child order delivered: ${childError.message}`);
    }

    // Enqueue only after the durable child delivery state is committed, so a
    // concurrent retry worker can see it.
    for (const retry of trackingRetries) {
      await enqueueTrackingRetry(service, {
        orderId: loaded.orderId,
        deliveryVersion: job.delivery_version,
        childOrderId: retry.childOrderId,
        deliveryTypeId: retry.deliveryTypeId,
      });
    }
    trackingRetries.length = 0;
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

  if (finalized === false) {
    return {
      handled: true,
      outcome: {
        jobId: job.id,
        orderId: job.order_id,
        status: 'lease_lost',
        storagePath: null,
        sheetWritebackSynced: synced,
        sheetWritebackFailed: failed,
      },
    };
  }

  return {
    handled: true,
    outcome: {
      jobId: job.id,
      orderId: job.order_id,
      status: 'completed',
      storagePath: null,
      sheetWritebackSynced: synced,
      sheetWritebackFailed: failed,
    },
  };
}

/**
 * Durable tracking-only retry: re-reads the original allocations and child
 * deliveries. It never allocates accounts, rebuilds buyer files or debits.
 */
export async function retryPlatformTracking(
  service: SupabaseClient,
  orderId: string
): Promise<boolean> {
  const loaded = await loadDelivery(service, orderId);
  if (!loaded) return false;

  const grouped = groupAllocationsByChildAndType(loaded.allocations);
  const childById = new Map(loaded.children.map((child) => [child.id, child]));
  let touched = 0;

  for (const group of grouped) {
    const child = childById.get(group.childOrderId);
    if (!child || child.delivery_status !== 'delivered') continue;

    for (const type of group.deliveryTypes) {
      const deliveryType = loaded.deliveryTypes.get(type.deliveryTypeId);
      if (!deliveryType) continue;

      const deliveries: TrackingDelivery[] = type.allocations.map((allocation) => ({
        sourceRecordId: allocation.sourceRecordId,
        childReference: child.reference,
        buyerEmail: loaded.buyerEmail,
        deliveredAt: child.delivered_at ?? new Date().toISOString(),
      }));

      try {
        touched += await writeTrackingForTab({
          spreadsheetId: deliveryType.source_spreadsheet_id,
          sheetGid: Number(deliveryType.source_sheet_gid),
          deliveries,
          recordIdColumn: loaded.recordIdColumnByType.get(deliveryType.id) ?? null,
        });
        await markVaultItems(
          service,
          type.allocations.map((allocation) => allocation.vaultItemId),
          'synced',
          null
        );
      } catch (trackingError) {
        const message =
          trackingError instanceof Error ? trackingError.message : 'Tracking writeback failed.';
        await markVaultItems(
          service,
          type.allocations.map((allocation) => allocation.vaultItemId),
          'failed',
          message.slice(0, 500)
        );
        throw trackingError;
      }
    }
  }

  return touched > 0;
}
