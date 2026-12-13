import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { writeAuditLog } from '@/lib/server/audit';
import {
  buildOrderDeliveryWorkbook,
  type DeliveryCredentialRow,
} from '@/lib/server/delivery-xlsx';
import {
  fetchSheetCredentialsForItems,
  writeBackDeliveredSheetRows,
  type DeliveredSheetItemRef,
} from '@/lib/server/google-sheets';
import {
  processPlatformDelivery,
  retryPlatformTracking,
} from '@/lib/server/platform-delivery';

export interface ClaimedFulfillmentJob {
  id: string;
  order_id: string;
  dispute_id: string | null;
  job_type: 'initial_order' | 'dispute_replacement' | 'sheet_writeback_retry';
  delivery_version: number;
  idempotency_key: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  attempts: number;
  max_attempts: number;
  lease_token: string;
  storage_object_path: string | null;
}

export interface ProcessJobOutcome {
  jobId: string;
  orderId: string;
  status: 'completed' | 'failed' | 'lease_lost';
  storagePath: string | null;
  sheetWritebackSynced: number;
  sheetWritebackFailed: number;
  error?: string;
}

/**
 * Processes a single lease-claimed outbox job deterministically and idempotently:
 *   1. Independently loads order, buyer email, and committed order_item_allocations from Postgres
 *   2. For initial_order / dispute_replacement:
 *        - Fetches assigned delivery rows directly from the configured Google Sheets source
 *        - Builds deterministic v{delivery_version}-delivery.xlsx in memory
 *        - Uploads to private-deliveries bucket with upsert: true (crash-safe)
 *        - Calls finalize_order_fulfillment() verifying lease_token
 *   3. Executes safe targeted Google Sheets write-back for delivered items
 *      (enqueuing a separate sheet_writeback_retry job on transient API errors without
 *       affecting the buyer's delivered XLSX)
 */
export async function processClaimedFulfillmentJob(
  job: ClaimedFulfillmentJob
): Promise<ProcessJobOutcome> {
  const service = createSupabaseServiceClient();

  try {
    // 1. Independently validate order + buyer from PostgreSQL
    const { data: order, error: orderErr } = await service
      .from('orders')
      .select('id, reference, user_id, fulfillment_status, total_usd_cents')
      .eq('id', job.order_id)
      .single();

    if (orderErr || !order) {
      throw new Error(`Order ${job.order_id} not found.`);
    }

    const { data: buyerProfile } = await service
      .from('profiles')
      .select('email')
      .eq('id', order.user_id)
      .maybeSingle();

    const buyerEmail = (buyerProfile?.email as string) || 'buyer@socialvault';

    // Platform child-order path. Orders without child orders fall through to
    // the original single-file pipeline unchanged.
    const { count: childCount } = await service
      .from('platform_child_orders')
      .select('id', { count: 'exact', head: true })
      .eq('parent_order_id', job.order_id);

    if (job.job_type === 'sheet_writeback_retry' && (childCount ?? 0) > 0) {
      await retryPlatformTracking(service, job.order_id);
      await service.rpc('finalize_order_fulfillment', {
        p_job_id: job.id,
        p_lease_token: job.lease_token,
        p_storage_path: job.storage_object_path,
        p_file_name: null,
        p_size_bytes: null,
        p_sha256_checksum: null,
        p_retention_days: 30,
      });
      return {
        jobId: job.id,
        orderId: job.order_id,
        status: 'completed',
        storagePath: job.storage_object_path,
        sheetWritebackSynced: 1,
        sheetWritebackFailed: 0,
      };
    }

    if (job.job_type === 'initial_order' && (childCount ?? 0) > 0) {
      const platformResult = await processPlatformDelivery(service, job);
      if (platformResult.handled) {
        return platformResult.outcome;
      }
    }

    // Load committed allocations + sheet item metadata + product titles
    const { data: allocations, error: allocErr } = await service
      .from('order_item_allocations')
      .select(
        'vault_item_id, allocation_kind, order_items!inner(product_title_snapshot), vault_items!inner(id, source_type, sync_source_id, source_record_id, source_row_fingerprint, sheet_writeback_status)'
      )
      .eq('order_id', job.order_id)
      .order('allocated_at', { ascending: true });

    if (allocErr || !allocations || allocations.length === 0) {
      throw new Error(`No committed inventory allocations exist for order ${job.order_id}.`);
    }

    let storagePath: string | null = job.storage_object_path;

    if (job.job_type === 'initial_order' || job.job_type === 'dispute_replacement') {
      const sheetFetchRefs: DeliveredSheetItemRef[] = allocations.map((alloc) => {
        const vi = (Array.isArray(alloc.vault_items) ? alloc.vault_items[0] : alloc.vault_items) as {
          id?: string;
          source_type?: string;
          sync_source_id?: string | null;
          source_record_id?: string | null;
          source_row_fingerprint?: string | null;
        } | null;

        if (
          !vi ||
          vi.source_type !== 'google_sheets' ||
          !vi.sync_source_id ||
          !vi.source_record_id ||
          !vi.source_row_fingerprint
        ) {
          throw new Error(
            `Allocated inventory item ${alloc.vault_item_id as string} is not linked to a Google Sheets source.`
          );
        }

        return {
          vaultItemId: alloc.vault_item_id as string,
          syncSourceId: vi.sync_source_id,
          sourceRecordId: vi.source_record_id,
          sourceRowFingerprint: vi.source_row_fingerprint,
        };
      });

      const sheetPayloadMap = await fetchSheetCredentialsForItems(sheetFetchRefs);

      const rows: DeliveryCredentialRow[] = allocations.map((alloc) => {
        const itemId = alloc.vault_item_id as string;
        const credentials = sheetPayloadMap.get(itemId);
        if (!credentials) {
          throw new Error(`Google Sheets delivery payload missing for allocated item ${itemId}.`);
        }
        const orderItemObj = Array.isArray(alloc.order_items)
          ? alloc.order_items[0]
          : alloc.order_items;
        return {
          productTitle: String(
            (orderItemObj as { product_title_snapshot?: string } | null)?.product_title_snapshot ??
              'Digital Credential'
          ),
          allocationKind: alloc.allocation_kind as 'initial' | 'replacement',
          credentials,
        };
      });

      const deliveredAtIso = new Date().toISOString();
      const built = await buildOrderDeliveryWorkbook({
        orderId: order.id as string,
        orderReference: order.reference as string,
        deliveryVersion: job.delivery_version,
        buyerEmail,
        deliveredAtIso,
        rows,
      });

      // Crash-safe deterministic upsert into private-deliveries Storage bucket
      const { error: uploadErr } = await service.storage
        .from('private-deliveries')
        .upload(built.storagePath, built.buffer, {
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          upsert: true,
        });

      if (uploadErr) {
        throw new Error(`Private Storage upload failed: ${uploadErr.message}`);
      }

      const { data: settingsRow } = await service
        .from('platform_settings')
        .select('private_file_retention_days')
        .eq('id', 1)
        .maybeSingle();

      const retentionDays = Number(settingsRow?.private_file_retention_days ?? 30);

      // Finalize database state strictly verifying our active lease_token
      const { data: finalized, error: finalizeErr } = await service.rpc(
        'finalize_order_fulfillment',
        {
          p_job_id: job.id,
          p_lease_token: job.lease_token,
          p_storage_path: built.storagePath,
          p_file_name: built.fileName,
          p_size_bytes: built.sizeBytes,
          p_sha256_checksum: built.sha256Checksum,
          p_retention_days: retentionDays,
        }
      );

      if (finalizeErr) {
        throw new Error(`Database finalization RPC failed: ${finalizeErr.message}`);
      }

      if (!finalized) {
        return {
          jobId: job.id,
          orderId: job.order_id,
          status: 'lease_lost',
          storagePath: built.storagePath,
          sheetWritebackSynced: 0,
          sheetWritebackFailed: 0,
        };
      }

      storagePath = built.storagePath;
    }

    // 3. Safe two-way Google Sheets write-back for any linked google_sheets items
    const sheetRefs: DeliveredSheetItemRef[] = [];
    for (const alloc of allocations) {
      const vi = (Array.isArray(alloc.vault_items) ? alloc.vault_items[0] : alloc.vault_items) as {
        id?: string;
        source_type?: string;
        sync_source_id?: string | null;
        source_record_id?: string | null;
        source_row_fingerprint?: string | null;
        sheet_writeback_status?: string;
      } | null;

      if (
        vi &&
        vi.source_type === 'google_sheets' &&
        vi.sheet_writeback_status !== 'synced' &&
        vi.sync_source_id &&
        vi.source_record_id &&
        vi.source_row_fingerprint
      ) {
        sheetRefs.push({
          vaultItemId: vi.id as string,
          syncSourceId: vi.sync_source_id,
          sourceRecordId: vi.source_record_id,
          sourceRowFingerprint: vi.source_row_fingerprint,
        });
      }
    }

    let sheetWritebackSynced = 0;
    let sheetWritebackFailed = 0;

    if (sheetRefs.length > 0) {
      const wbResult = await writeBackDeliveredSheetRows({
        orderId: order.id as string,
        orderReference: order.reference as string,
        buyerUserId: order.user_id as string,
        items: sheetRefs,
      });
      sheetWritebackSynced = wbResult.syncedCount;
      sheetWritebackFailed = wbResult.failedCount;

      if (job.job_type === 'sheet_writeback_retry') {
        if (wbResult.transientError) {
          throw new Error(wbResult.transientError);
        }
        await service.rpc('finalize_order_fulfillment', {
          p_job_id: job.id,
          p_lease_token: job.lease_token,
          p_storage_path: storagePath,
          p_file_name: null,
          p_size_bytes: null,
          p_sha256_checksum: null,
          p_retention_days: 30,
        });
      } else if (wbResult.transientError) {
        // Enqueue a dedicated idempotent sheet_writeback_retry job without failing the buyer's XLSX delivery
        await service
          .from('fulfillment_jobs')
          .insert({
            order_id: order.id,
            job_type: 'sheet_writeback_retry',
            delivery_version: job.delivery_version,
            idempotency_key: `sheet-writeback:${order.id}:v${job.delivery_version}`,
            status: 'pending',
            next_retry_at: new Date(Date.now() + 60_000).toISOString(),
          })
          .select('id');
      }
    } else if (job.job_type === 'sheet_writeback_retry') {
      await service.rpc('finalize_order_fulfillment', {
        p_job_id: job.id,
        p_lease_token: job.lease_token,
        p_storage_path: storagePath,
        p_file_name: null,
        p_size_bytes: null,
        p_sha256_checksum: null,
        p_retention_days: 30,
      });
    }

    await writeAuditLog({
      actorUserId: null,
      category: 'orders',
      action: 'fulfillment.completed',
      targetEntity: `order:${order.id}`,
      sensitivity: 'standard',
      metadata: {
        jobId: job.id,
        jobType: job.job_type,
        deliveryVersion: job.delivery_version,
        sheetWritebackSynced,
        sheetWritebackFailed,
      },
    });

    return {
      jobId: job.id,
      orderId: job.order_id,
      status: 'completed',
      storagePath,
      sheetWritebackSynced,
      sheetWritebackFailed,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Fulfillment processing error.';
    await service.rpc('fail_fulfillment_job', {
      p_job_id: job.id,
      p_lease_token: job.lease_token,
      p_error_message: message,
    });

    return {
      jobId: job.id,
      orderId: job.order_id,
      status: 'failed',
      storagePath: null,
      sheetWritebackSynced: 0,
      sheetWritebackFailed: 0,
      error: message,
    };
  }
}

/**
 * Bounded batch fulfillment sweep (Correction #5):
 * Claims jobs 1-by-1 up to bounded maxBatch (default 5, hard cap 10) while respecting
 * a strict wall-clock budget (capped cleanly for serverless and future worker compatibility).
 * Leaves any remaining due jobs pending for Owner manual sweeps or a future background worker.
 */
export async function runBoundedFulfillmentSweep(options?: {
  workerId?: string;
  maxBatch?: number;
  timeBudgetMs?: number;
}): Promise<{
  claimed: number;
  completed: number;
  failed: number;
  prunedNonces: number;
  stoppedByBudget: boolean;
  outcomes: ProcessJobOutcome[];
}> {
  const service = createSupabaseServiceClient();
  const envBatch = Number(process.env.FULFILLMENT_BATCH_SIZE ?? '5');
  const requestedBatch = options?.maxBatch ?? (Number.isFinite(envBatch) ? envBatch : 5);
  const maxBatch = Math.max(1, Math.min(Math.floor(requestedBatch), 10));
  const timeBudgetMs = Math.max(2_000, Math.min(options?.timeBudgetMs ?? 8_000, 40_000));
  const workerId = options?.workerId ?? 'fulfillment-worker';

  const startedAt = Date.now();
  const outcomes: ProcessJobOutcome[] = [];
  let stoppedByBudget = false;

  for (let i = 0; i < maxBatch; i++) {
    if (Date.now() - startedAt >= timeBudgetMs) {
      stoppedByBudget = true;
      break;
    }

    const { data: claimedRows, error: claimErr } = await service.rpc('claim_fulfillment_jobs', {
      p_limit: 1,
      p_worker_id: workerId,
      p_lease_seconds: 90,
    });

    if (claimErr || !Array.isArray(claimedRows) || claimedRows.length === 0) {
      break;
    }

    const job = claimedRows[0] as ClaimedFulfillmentJob;
    const outcome = await processClaimedFulfillmentJob(job);
    outcomes.push(outcome);
  }

  let prunedNonces = 0;
  try {
    const { data: pruned } = await service.rpc('prune_expired_nonces');
    prunedNonces = typeof pruned === 'number' ? pruned : 0;
  } catch {
    // Non-fatal maintenance cleanup
  }

  return {
    claimed: outcomes.length,
    completed: outcomes.filter((o) => o.status === 'completed').length,
    failed: outcomes.filter((o) => o.status === 'failed').length,
    prunedNonces,
    stoppedByBudget,
    outcomes,
  };
}
