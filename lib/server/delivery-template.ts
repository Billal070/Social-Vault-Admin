import { getGoogleAccessToken, DRIVE_READONLY_SCOPE } from '@/lib/server/google-sheets';

/**
 * Google Sheets metadata + template export for Delivery Type routing.
 *
 * Routing always uses the numeric sheetId (gid). Tab titles are display labels
 * resolved live and never used as identifiers.
 *
 * The pure XLSX builder lives in `lib/server/buyer-xlsx.ts` so it can be unit
 * tested without any Google or Supabase dependency.
 */

export { buildBuyerDeliveryXlsx } from '@/lib/server/buyer-xlsx';
export type { BuyerDeliveryRow, DeliveryAccountRow } from '@/lib/server/buyer-xlsx';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3/files';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface SpreadsheetSheetInfo {
  sheetId: number;
  title: string;
  index: number;
}

export async function listSpreadsheetSheets(
  spreadsheetId: string
): Promise<SpreadsheetSheetInfo[]> {
  const token = await getGoogleAccessToken();
  const res = await fetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(sheetId,title,index)`,
    { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Google Sheets metadata failed (${res.status}): ${body.slice(0, 200)}`);
  }
  const json = (await res.json()) as {
    sheets?: Array<{ properties?: { sheetId?: number; title?: string; index?: number } }>;
  };
  return (json.sheets ?? []).map((s) => ({
    sheetId: Number(s.properties?.sheetId ?? 0),
    title: String(s.properties?.title ?? ''),
    index: Number(s.properties?.index ?? 0),
  }));
}

/**
 * Resolves the current tab title for a numeric gid. Titles are display labels;
 * routing always uses the gid stored in the database.
 */
export async function resolveSheetTitleByGid(
  spreadsheetId: string,
  sheetGid: number
): Promise<string> {
  const sheets = await listSpreadsheetSheets(spreadsheetId);
  const match = sheets.find((s) => s.sheetId === sheetGid);
  if (!match) {
    throw new Error(
      `Sheet gid ${sheetGid} no longer exists in spreadsheet ${spreadsheetId}. Remap the delivery type.`
    );
  }
  return match.title;
}

export async function exportSpreadsheetAsXlsx(spreadsheetId: string): Promise<Buffer> {
  const token = await getGoogleAccessToken([
    'https://www.googleapis.com/auth/spreadsheets',
    DRIVE_READONLY_SCOPE,
  ]);
  const res = await fetch(
    `${DRIVE_API_BASE}/${encodeURIComponent(spreadsheetId)}/export?mimeType=${encodeURIComponent(XLSX_MIME)}`,
    { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Google Drive export failed (${res.status}): ${body.slice(0, 200)}`);
  }
  return Buffer.from(await res.arrayBuffer());
}
