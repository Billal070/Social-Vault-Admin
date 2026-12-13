import crypto from 'node:crypto';
import { JWT } from 'google-auth-library';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { writeAuditLog } from '@/lib/server/audit';
import type { DeliveryCredentialPayload } from '@/lib/server/delivery-xlsx';

export interface GoogleSheetColumnMapping {
  source_record_id_col: string;
  username_col: string;
  password_col: string;
  email_col?: string;
  email_password_col?: string;
  two_factor_secret_col?: string;
  recovery_info_col?: string;
  status_col: string;
  order_id_col: string;
  buyer_id_col: string;
}

export interface SyncSourceRecord {
  id: string;
  label: string;
  spreadsheet_id: string;
  sheet_tab_name: string;
  target_product_id: string | null;
  delivery_type_id: string | null;
  column_mapping: GoogleSheetColumnMapping;
  is_enabled: boolean;
}

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const SHEETS_SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];
export const DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';

/**
 * Masks an identifier for safe display metadata without exposing raw credentials.
 */
export function maskIdentifier(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return 'â€”';
  if (trimmed.length <= 3) return '***';
  if (trimmed.length <= 6) {
    return `${trimmed.slice(0, 1)}***${trimmed.slice(-1)}`;
  }
  return `${trimmed.slice(0, 2)}${'*'.repeat(Math.min(6, trimmed.length - 4))}${trimmed.slice(-2)}`;
}

/**
 * Computes a deterministic SHA-256 fingerprint of a Google Sheets row's stable
 * source_record_id + primary identifier to detect external row edits or corruption
 * before reading or writing back to the sheet.
 */
export function computeSourceRowFingerprint(
  sourceRecordId: string,
  primaryIdentifier: string
): string {
  const normalized = `${sourceRecordId.trim()}::${primaryIdentifier.trim().toLowerCase()}`;
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function getGoogleServiceAccountAuth(scopes: string[] = SHEETS_SCOPES): JWT {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
  const rawKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.trim();

  if (!email || !rawKey) {
    throw new Error(
      'Google Service Account credentials (GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY) are not configured.'
    );
  }

  const privateKey = rawKey.replace(/\\n/g, '\n');
  return new JWT({
    email,
    key: privateKey,
    scopes,
  });
}

export async function getGoogleAccessToken(scopes: string[] = SHEETS_SCOPES): Promise<string> {
  const jwtClient = getGoogleServiceAccountAuth(scopes);
  const { token } = await jwtClient.getAccessToken();
  if (!token) {
    throw new Error('Unable to acquire Google OAuth access token.');
  }
  return token;
}

/**
 * Converts a 0-based column index into an A1 column letter (0 -> A, 25 -> Z, 26 -> AA).
 */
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

export interface SheetTableData {
  headers: string[];
  rows: Array<{ rowNumber: number; values: string[] }>;
}

/**
 * Reads an entire Google Sheet tab using Google Sheets REST API v4.
 */
export async function readGoogleSheetTab(
  spreadsheetId: string,
  sheetTabName: string
): Promise<SheetTableData> {
  const token = await getGoogleAccessToken();
  const range = encodeURIComponent(`${escapeSheetTab(sheetTabName)}!A:ZZ`);
  const url = `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${range}?majorDimension=ROWS`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Google Sheets read failed (${response.status}): ${body.slice(0, 300)}`);
  }

  const json = (await response.json()) as { values?: string[][] };
  const rawRows = json.values ?? [];
  if (rawRows.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = (rawRows[0] ?? []).map((h) => String(h ?? '').trim());
  const rows = rawRows.slice(1).map((vals, idx) => ({
    rowNumber: idx + 2, // 1-indexed header is row 1
    values: vals.map((v) => String(v ?? '').trim()),
  }));

  return { headers, rows };
}

function findHeaderIndex(headers: string[], columnName: string | undefined): number {
  if (!columnName) return -1;
  const target = columnName.trim().toLowerCase();
  return headers.findIndex((h) => h.trim().toLowerCase() === target);
}

/**
 * Syncs available row references from a configured Google Sheet into inventory tracking
 * without storing encrypted credential copies in the database.
 * Enforces mandatory non-empty stable source_record_id and computes SHA-256 source_row_fingerprint.
 */
export async function syncGoogleSheetSource(
  syncSourceId: string,
  actorUserId: string,
  ipAddress: string | null
): Promise<{
  runId: string;
  scanned: number;
  imported: number;
  skipped: number;
  failed: number;
}> {
  const service = createSupabaseServiceClient();
  const { data: source, error: sourceError } = await service
    .from('inventory_sync_sources')
    .select(
      'id, label, spreadsheet_id, sheet_tab_name, target_product_id, delivery_type_id, column_mapping, is_enabled'
    )
    .eq('id', syncSourceId)
    .single();

  if (sourceError || !source) {
    throw new Error('Inventory sync source not found.');
  }

  const typedSource = source as unknown as SyncSourceRecord;
  const mapping = typedSource.column_mapping;

  const { data: runRow, error: runError } = await service
    .from('inventory_sync_runs')
    .insert({
      sync_source_id: typedSource.id,
      direction: 'import',
      status: 'running',
      triggered_by: actorUserId,
    })
    .select('id')
    .single();

  if (runError || !runRow?.id) {
    throw new Error('Unable to create inventory sync run log.');
  }
  const runId = runRow.id as string;

  await service
    .from('inventory_sync_sources')
    .update({ status: 'syncing', last_error: null })
    .eq('id', typedSource.id);

  let scanned = 0;
  let imported = 0;
  let skipped = 0;
  let failed = 0;

  try {
    const sheetData = await readGoogleSheetTab(
      typedSource.spreadsheet_id,
      typedSource.sheet_tab_name
    );

    const idIdx = findHeaderIndex(sheetData.headers, mapping.source_record_id_col);
    const userIdx = findHeaderIndex(sheetData.headers, mapping.username_col);
    const passIdx = findHeaderIndex(sheetData.headers, mapping.password_col);
    const statusIdx = findHeaderIndex(sheetData.headers, mapping.status_col);

    if (idIdx < 0 || userIdx < 0 || passIdx < 0 || statusIdx < 0) {
      throw new Error(
        'Required columns (source_record_id, username, password, status) were not found in Sheet headers.'
      );
    }

    const { data: existingRows } = await service
      .from('vault_items')
      .select('source_record_id')
      .eq('sync_source_id', typedSource.id)
      .not('source_record_id', 'is', null);

    const existingRecordIds = new Set(
      (existingRows ?? [])
        .map((r) => String(r.source_record_id ?? '').trim())
        .filter(Boolean)
    );
    const seenInSheet = new Set<string>();
    const batchCode = `GS-${new Date().toISOString().slice(0, 10)}-${runId.slice(0, 6).toUpperCase()}`;

    for (const row of sheetData.rows) {
      const recordId = row.values[idIdx] ?? '';
      const username = row.values[userIdx] ?? '';
      const password = row.values[passIdx] ?? '';
      const rowStatus = (row.values[statusIdx] ?? '').toLowerCase();

      if (!recordId && !username && !password) {
        continue; // Skip blank rows
      }
      scanned += 1;

      if (rowStatus && rowStatus !== 'available' && rowStatus !== 'ready' && rowStatus !== 'new') {
        skipped += 1;
        continue;
      }

      if (!recordId || !username || !password) {
        failed += 1;
        continue;
      }

      if (existingRecordIds.has(recordId) || seenInSheet.has(recordId)) {
        skipped += 1;
        continue;
      }
      seenInSheet.add(recordId);

      const itemId = crypto.randomUUID();
      const fingerprint = computeSourceRowFingerprint(recordId, username);

      const { error: itemErr } = await service.from('vault_items').insert({
        id: itemId,
        // Delivery Type inventory is shared by every product using that type;
        // legacy sources stay product-scoped.
        product_id: typedSource.delivery_type_id ? null : typedSource.target_product_id,
        delivery_type_id: typedSource.delivery_type_id,
        batch_code: batchCode,
        source_type: 'google_sheets',
        sync_source_id: typedSource.id,
        source_record_id: recordId,
        source_row_fingerprint: fingerprint,
        masked_identifier: maskIdentifier(username),
        status: 'available',
        sheet_writeback_status: 'pending',
        created_by: actorUserId,
      });

      if (itemErr) {
        failed += 1;
        continue;
      }

      imported += 1;
      existingRecordIds.add(recordId);
    }

    const nowIso = new Date().toISOString();
    await service
      .from('inventory_sync_runs')
      .update({
        status: 'completed',
        rows_scanned: scanned,
        rows_imported: imported,
        rows_skipped: skipped,
        rows_failed: failed,
        finished_at: nowIso,
      })
      .eq('id', runId);

    await service
      .from('inventory_sync_sources')
      .update({
        status: 'idle',
        last_synced_at: nowIso,
        last_error: null,
      })
      .eq('id', typedSource.id);

    await writeAuditLog({
      actorUserId,
      category: 'catalog',
      action: 'google_sheets.import_completed',
      targetEntity: `sync_source:${typedSource.id}`,
      sensitivity: 'elevated',
      ipAddress,
      metadata: { runId, scanned, imported, skipped, failed },
    });

    return { runId, scanned, imported, skipped, failed };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Google Sheets import failed.';
    await service
      .from('inventory_sync_runs')
      .update({
        status: 'failed',
        rows_scanned: scanned,
        rows_imported: imported,
        rows_skipped: skipped,
        rows_failed: failed,
        error_summary: message.slice(0, 500),
        finished_at: new Date().toISOString(),
      })
      .eq('id', runId);

    await service
      .from('inventory_sync_sources')
      .update({
        status: 'error',
        last_error: message.slice(0, 500),
      })
      .eq('id', typedSource.id);

    throw err;
  }
}

export interface DeliveredSheetItemRef {
  vaultItemId: string;
  syncSourceId: string;
  sourceRecordId: string;
  sourceRowFingerprint: string;
}

/**
 * Fetches delivery payloads directly from the configured Google Sheets tabs
 * for allocated inventory rows, verifying exact source_record_id uniqueness
 * and source_row_fingerprint integrity.
 */
export async function fetchSheetCredentialsForItems(
  items: DeliveredSheetItemRef[]
): Promise<Map<string, DeliveryCredentialPayload>> {
  const service = createSupabaseServiceClient();
  const result = new Map<string, DeliveryCredentialPayload>();
  if (items.length === 0) {
    return result;
  }

  const bySource = new Map<string, DeliveredSheetItemRef[]>();
  for (const item of items) {
    const list = bySource.get(item.syncSourceId) ?? [];
    list.push(item);
    bySource.set(item.syncSourceId, list);
  }

  for (const [syncSourceId, sourceItems] of bySource.entries()) {
    const { data: source, error: sourceErr } = await service
      .from('inventory_sync_sources')
      .select('id, spreadsheet_id, sheet_tab_name, column_mapping')
      .eq('id', syncSourceId)
      .maybeSingle();

    if (sourceErr || !source) {
      throw new Error(`Google Sheets sync source ${syncSourceId} not found for order fulfillment.`);
    }

    const mapping = source.column_mapping as unknown as GoogleSheetColumnMapping;
    const sheetData = await readGoogleSheetTab(
      source.spreadsheet_id as string,
      source.sheet_tab_name as string
    );

    const idIdx = findHeaderIndex(sheetData.headers, mapping.source_record_id_col);
    const userIdx = findHeaderIndex(sheetData.headers, mapping.username_col);
    const passIdx = findHeaderIndex(sheetData.headers, mapping.password_col);
    const emailIdx = findHeaderIndex(sheetData.headers, mapping.email_col);
    const emailPassIdx = findHeaderIndex(sheetData.headers, mapping.email_password_col);
    const twoFaIdx = findHeaderIndex(sheetData.headers, mapping.two_factor_secret_col);
    const recIdx = findHeaderIndex(sheetData.headers, mapping.recovery_info_col);

    if (idIdx < 0 || userIdx < 0 || passIdx < 0) {
      throw new Error(
        'Required delivery columns (source_record_id, username, password) missing in Google Sheet header row.'
      );
    }

    for (const item of sourceItems) {
      const matches = sheetData.rows.filter(
        (r) => (r.values[idIdx] ?? '').trim() === item.sourceRecordId.trim()
      );

      if (matches.length !== 1) {
        throw new Error(
          matches.length === 0
            ? `Google Sheets row "${item.sourceRecordId}" not found for order fulfillment.`
            : `Duplicate Google Sheets row "${item.sourceRecordId}" detected during order fulfillment.`
        );
      }

      const row = matches[0];
      const username = row.values[userIdx] ?? '';
      const password = row.values[passIdx] ?? '';
      if (!username || !password) {
        throw new Error(
          `Google Sheets row "${item.sourceRecordId}" is missing required delivery values.`
        );
      }

      const computedFp = computeSourceRowFingerprint(item.sourceRecordId, username);
      if (item.sourceRowFingerprint && computedFp !== item.sourceRowFingerprint) {
        throw new Error(
          `Google Sheets row "${item.sourceRecordId}" failed fingerprint integrity verification.`
        );
      }

      result.set(item.vaultItemId, {
        username,
        password,
        email: emailIdx >= 0 ? row.values[emailIdx] || null : null,
        emailPassword: emailPassIdx >= 0 ? row.values[emailPassIdx] || null : null,
        twoFactorSecret: twoFaIdx >= 0 ? row.values[twoFaIdx] || null : null,
        recoveryInfo: recIdx >= 0 ? row.values[recIdx] || null : null,
      });
    }
  }

  return result;
}

/**
 * Safe two-way write-back for delivered Google Sheets inventory rows:
 *   - Dynamically scans the Sheet tab for source_record_id (NEVER relies on stale row numbers)
 *   - Confirms exactly ONE row matches source_record_id
 *   - Recomputes and verifies SHA-256 source_row_fingerprint against the Sheet's primary identifier
 *   - Confirms the row is not already Sold to a DIFFERENT Order ID
 *   - Updates ONLY Status ('Sold'), Order ID, and Buyer ID via values.batchUpdate
 *   - Aborts conflicting rows cleanly without mutating any Sheet cell and logs an elevated alert
 */
export async function writeBackDeliveredSheetRows(params: {
  orderId: string;
  orderReference: string;
  buyerUserId: string;
  items: DeliveredSheetItemRef[];
}): Promise<{ syncedCount: number; failedCount: number; transientError: string | null }> {
  const service = createSupabaseServiceClient();
  if (params.items.length === 0) {
    return { syncedCount: 0, failedCount: 0, transientError: null };
  }

  // Group items by sync_source_id
  const bySource = new Map<string, DeliveredSheetItemRef[]>();
  for (const item of params.items) {
    const list = bySource.get(item.syncSourceId) ?? [];
    list.push(item);
    bySource.set(item.syncSourceId, list);
  }

  let syncedCount = 0;
  let failedCount = 0;
  let transientError: string | null = null;

  for (const [syncSourceId, sourceItems] of bySource.entries()) {
    const { data: source } = await service
      .from('inventory_sync_sources')
      .select('id, spreadsheet_id, sheet_tab_name, column_mapping')
      .eq('id', syncSourceId)
      .maybeSingle();

    if (!source) {
      for (const item of sourceItems) {
        failedCount += 1;
        await service
          .from('vault_items')
          .update({
            sheet_writeback_status: 'failed',
            sheet_writeback_error: 'Sync source configuration missing.',
          })
          .eq('id', item.vaultItemId);
      }
      continue;
    }

    const mapping = source.column_mapping as unknown as GoogleSheetColumnMapping;

    try {
      const sheetData = await readGoogleSheetTab(
        source.spreadsheet_id as string,
        source.sheet_tab_name as string
      );

      const idIdx = findHeaderIndex(sheetData.headers, mapping.source_record_id_col);
      const userIdx = findHeaderIndex(sheetData.headers, mapping.username_col);
      const statusIdx = findHeaderIndex(sheetData.headers, mapping.status_col);
      const orderColIdx = findHeaderIndex(sheetData.headers, mapping.order_id_col);
      const buyerColIdx = findHeaderIndex(sheetData.headers, mapping.buyer_id_col);

      if (idIdx < 0 || userIdx < 0 || statusIdx < 0 || orderColIdx < 0 || buyerColIdx < 0) {
        throw new Error('Required write-back columns missing in Google Sheet header row.');
      }

      const tabEscaped = escapeSheetTab(source.sheet_tab_name as string);
      const statusColLetter = columnIndexToA1(statusIdx);
      const orderColLetter = columnIndexToA1(orderColIdx);
      const buyerColLetter = columnIndexToA1(buyerColIdx);

      const batchData: Array<{ range: string; values: string[][] }> = [];
      const approvedItemIds: string[] = [];

      for (const item of sourceItems) {
        const matches = sheetData.rows.filter(
          (r) => (r.values[idIdx] ?? '').trim() === item.sourceRecordId.trim()
        );

        let conflictReason: string | null = null;
        if (matches.length === 0) {
          conflictReason = `Stable source_record_id "${item.sourceRecordId}" not found in Sheet.`;
        } else if (matches.length > 1) {
          conflictReason = `Duplicate source_record_id "${item.sourceRecordId}" (${matches.length} rows) detected in Sheet.`;
        } else {
          const matchedRow = matches[0];
          const sheetUsername = matchedRow.values[userIdx] ?? '';
          const computedFp = computeSourceRowFingerprint(item.sourceRecordId, sheetUsername);
          if (computedFp !== item.sourceRowFingerprint) {
            conflictReason = `Row fingerprint mismatch for "${item.sourceRecordId}" (row edited or corrupted externally).`;
          } else {
            const existingStatus = (matchedRow.values[statusIdx] ?? '').toLowerCase();
            const existingOrderRef = (matchedRow.values[orderColIdx] ?? '').trim();
            if (
              existingStatus === 'sold' &&
              existingOrderRef &&
              existingOrderRef !== params.orderReference &&
              existingOrderRef !== params.orderId
            ) {
              conflictReason = `Row "${item.sourceRecordId}" is already marked Sold for another order (${existingOrderRef}).`;
            } else {
              // Safe targeted cell updates ONLY for Status, Order ID, and Buyer ID
              batchData.push(
                { range: `${tabEscaped}!${statusColLetter}${matchedRow.rowNumber}`, values: [['Sold']] },
                {
                  range: `${tabEscaped}!${orderColLetter}${matchedRow.rowNumber}`,
                  values: [[params.orderReference]],
                },
                {
                  range: `${tabEscaped}!${buyerColLetter}${matchedRow.rowNumber}`,
                  values: [[params.buyerUserId]],
                }
              );
              approvedItemIds.push(item.vaultItemId);
            }
          }
        }

        if (conflictReason) {
          failedCount += 1;
          await service
            .from('vault_items')
            .update({
              sheet_writeback_status: 'failed',
              sheet_writeback_error: conflictReason,
            })
            .eq('id', item.vaultItemId);

          await writeAuditLog({
            actorUserId: null,
            category: 'catalog',
            action: 'google_sheets.writeback_conflict_aborted',
            targetEntity: `inventory_item:${item.vaultItemId}`,
            sensitivity: 'elevated',
            metadata: {
              orderId: params.orderId,
              syncSourceId,
              sourceRecordId: item.sourceRecordId,
              reason: conflictReason,
            },
          });
        }
      }

      if (batchData.length > 0) {
        const token = await getGoogleAccessToken();
        const url = `${SHEETS_API_BASE}/${encodeURIComponent(source.spreadsheet_id as string)}/values:batchUpdate`;

        const response = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            valueInputOption: 'RAW',
            data: batchData,
          }),
        });

        if (!response.ok) {
          const body = await response.text().catch(() => '');
          throw new Error(`Google Sheets batchUpdate failed (${response.status}): ${body.slice(0, 300)}`);
        }

        const nowIso = new Date().toISOString();
        await service
          .from('vault_items')
          .update({
            sheet_writeback_status: 'synced',
            sheet_writeback_error: null,
            sheet_written_back_at: nowIso,
          })
          .in('id', approvedItemIds);

        syncedCount += approvedItemIds.length;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Transient Google Sheets write-back error.';
      transientError = msg;
      failedCount += sourceItems.length;
      for (const item of sourceItems) {
        await service
          .from('vault_items')
          .update({
            sheet_writeback_status: 'failed',
            sheet_writeback_error: msg.slice(0, 500),
          })
          .eq('id', item.vaultItemId);
      }
    }
  }

  return { syncedCount, failedCount, transientError };
}

