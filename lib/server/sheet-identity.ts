import crypto from 'node:crypto';
import { accountHeadersAndValues } from '@/lib/format/platform-delivery';

/**
 * Deterministic source-row fingerprint.
 *
 * Excludes the four mutable tracking columns, ignores row position, and binds
 * the row to its spreadsheet + numeric GID. Sorting or inserting rows does not
 * change it; editing account data does (which must fail safely and alert).
 */
export function computeRowFingerprint(input: {
  spreadsheetId: string;
  sheetGid: number;
  headers: string[];
  values: string[];
}): string {
  const account = accountHeadersAndValues(input.headers, input.values);
  const pairs = account.headers.map((header, index) => [
    String(header ?? '').trim().toLowerCase(),
    String(account.values[index] ?? '').trim(),
  ]);

  const payload = JSON.stringify({
    spreadsheetId: input.spreadsheetId,
    sheetGid: Number(input.sheetGid),
    cells: pairs,
  });

  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}
