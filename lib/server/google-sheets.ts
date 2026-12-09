import crypto from 'node:crypto';
import { JWT } from 'google-auth-library';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { writeAuditLog } from '@/lib/server/audit';
import {
  computeSourceRowFingerprint,
  encryptVaultPayload,
  loadVaultKeyRingFromEnv,
  type VaultCredentialPayload,
} from '@/lib/server/vault-crypto';
import { maskIdentifier } from '@/lib/vault/parser';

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
  target_product_id: string;
  column_mapping: GoogleSheetColumnMapping;
  is_enabled: boolean;
}

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const SHEETS_SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

function getGoogleServiceAccountAuth(): JWT {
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
    scopes: SHEETS_SCOPES,
  });
}

async function getAccessToken(): Promise<string> {
  const jwtClient = getGoogleServiceAccountAuth();
  const { token } = await jwtClient.getAccessToken();
  if (!token) {
    throw new Error('Unable to acquire Google Sheets OAuth access token.');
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
  const token = await getAccessToken();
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
 * Imports available rows from a configured Google Sheet into encrypted vault_items + vault_item_secrets.
 * Enforces mandatory non-empty stable source_record_id and computes HMAC source_row_fingerprint.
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
    .select('id, label, spreadsheet_id, sheet_tab_name, target_product_id, column_mapping, is_enabled')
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
    const keyRing = loadVaultKeyRingFromEnv();
    const sheetData = await readGoogleSheetTab(
      typedSource.spreadsheet_id,
      typedSource.sheet_tab_name
    );

    const idIdx = findHeaderIndex(sheetData.headers, mapping.source_record_id_col);
    const userIdx = findHeaderIndex(sheetData.headers, mapping.username_col);
    const passIdx = findHeaderIndex(sheetData.headers, mapping.password_col);
    const statusIdx = findHeaderIndex(sheetData.headers, mapping.status_col);
    const emailIdx = findHeaderIndex(sheetData.headers, mapping.email_col);
    const emailPassIdx = findHeaderIndex(sheetData.headers, mapping.email_password_col);
    const twoFaIdx = findHeaderIndex(sheetData.headers, mapping.two_factor_secret_col);
    const recIdx = findHeaderIndex(sheetData.headers, mapping.recovery_info_col);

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

      const vaultItemId = crypto.randomUUID();
      const fingerprint = computeSourceRowFingerprint(recordId, username);
      const payload: VaultCredentialPayload = {
        username,
        password,
        email: emailIdx >= 0 ? row.values[emailIdx] || null : null,
        emailPassword: emailPassIdx >= 0 ? row.values[emailPassIdx] || null : null,
        twoFactorSecret: twoFaIdx >= 0 ? row.values[twoFaIdx] || null : null,
        recoveryInfo: recIdx >= 0 ? row.values[recIdx] || null : null,
      };
      const encrypted = encryptVaultPayload(vaultItemId, payload, keyRing);

      const { error: itemErr } = await service.from('vault_items').insert({
        id: vaultItemId,
        product_id: typedSource.target_product_id,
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

      const { error: secretErr } = await service.from('vault_item_secrets').insert({
        vault_item_id: vaultItemId,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        auth_tag: encrypted.authTag,
        key_version: encrypted.keyVersion,
      });

      if (secretErr) {
        await service.from('vault_items').delete().eq('id', vaultItemId);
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
      category: 'vault_access',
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
 * Safe two-way write-back for delivered Google Sheets vault rows:
 *   - Dynamically scans the Sheet tab for source_record_id (NEVER relies on stale row numbers)
 *   - Confirms exactly ONE row matches source_record_id
 *   - Recomputes and verifies HMAC source_row_fingerprint against the Sheet's primary identifier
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
      const approvedVaultIds: string[] = [];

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
              approvedVaultIds.push(item.vaultItemId);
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
            category: 'vault_access',
            action: 'google_sheets.writeback_conflict_aborted',
            targetEntity: `vault_item:${item.vaultItemId}`,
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
        const token = await getAccessToken();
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
          .in('id', approvedVaultIds);

        syncedCount += approvedVaultIds.length;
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
