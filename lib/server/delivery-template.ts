import ExcelJS from 'exceljs';
import { getGoogleAccessToken, DRIVE_READONLY_SCOPE } from '@/lib/server/google-sheets';

/**
 * Buyer delivery XLSX generation from the Owner's real Google Sheets template.
 *
 * The template spreadsheet is read-only for the service account. We export it
 * as XLSX through Google Drive, keep exactly one worksheet (the purchased
 * product type) and fill account rows from row 4 downwards, cloning the
 * template's own cell styles so the Buyer design is preserved.
 */

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3/files';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Fixed tracking columns appended to the rightmost end of every Inventory tab. */
export const TRACKING_COLUMNS = [
  'DELIVERY STATUS',
  'ORDER ID',
  'BUYER EMAIL',
  'DELIVERED AT',
] as const;

export type TrackingColumn = (typeof TRACKING_COLUMNS)[number];

export interface SpreadsheetSheetInfo {
  sheetId: number;
  title: string;
  index: number;
}

export interface DeliveryAccountRow {
  [header: string]: string | null | undefined;
}

/**
 * Pure planner: given a tab's current header row, decides which tracking
 * columns are missing (never duplicates) and where each lives.
 */
export function planTrackingColumns(existingHeaders: string[]): {
  headers: string[];
  missing: TrackingColumn[];
  indexes: Partial<Record<TrackingColumn, number>>;
} {
  const normalized = existingHeaders.map((h) => String(h ?? '').trim().toUpperCase());
  const headers = [...existingHeaders];
  const missing: TrackingColumn[] = [];
  const indexes: Partial<Record<TrackingColumn, number>> = {};

  for (const column of TRACKING_COLUMNS) {
    let idx = normalized.indexOf(column);
    if (idx < 0) {
      headers.push(column);
      idx = headers.length - 1;
      missing.push(column);
      normalized.push(column);
    }
    indexes[column] = idx;
  }

  return { headers, missing, indexes };
}

export async function listSpreadsheetSheets(
  spreadsheetId: string
): Promise<SpreadsheetSheetInfo[]> {
  const token = await getGoogleAccessToken();
  const res = await fetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(sheetId,title,index)`,
    { headers: { Authorization: `Bearer ${token}` } }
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
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Google Drive export failed (${res.status}): ${body.slice(0, 200)}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

function cloneStyle(style: Partial<ExcelJS.Style> | undefined): Partial<ExcelJS.Style> {
  if (!style) return {};
  return JSON.parse(JSON.stringify(style)) as Partial<ExcelJS.Style>;
}

const HEADER_ROW = 3;
const FIRST_DATA_ROW = 4;

/**
 * Loads the exported template, keeps only the purchased product-type tab and
 * writes account rows from row 4 using the template's own cell styles.
 */
export async function buildBuyerDeliveryXlsx(input: {
  templateBuffer: Buffer;
  templateSheetTitle: string;
  rows: DeliveryAccountRow[];
  serialHeader?: string;
}): Promise<{ buffer: Buffer; sheetTitle: string; rowCount: number }> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(input.templateBuffer as unknown as ExcelJS.Buffer);

  const sheet = workbook.getWorksheet(input.templateSheetTitle);
  if (!sheet) {
    throw new Error(
      `Template worksheet "${input.templateSheetTitle}" was not found in the exported workbook.`
    );
  }

  for (const ws of [...workbook.worksheets]) {
    if (ws.id !== sheet.id) workbook.removeWorksheet(ws.id);
  }

  // Headers come from row 3; column A is the serial number column.
  const headerRow = sheet.getRow(HEADER_ROW);
  const maxColumn = Math.max(sheet.columnCount, headerRow.cellCount);
  const headers: string[] = [];
  for (let col = 1; col <= maxColumn; col++) {
    headers[col] = String(headerRow.getCell(col).value ?? '').trim();
  }

  // Capture the style of the first data row as the row template.
  const styleRow = sheet.getRow(FIRST_DATA_ROW);
  const rowStyles: Array<Partial<ExcelJS.Style>> = [];
  for (let col = 1; col <= maxColumn; col++) {
    rowStyles[col] = cloneStyle(styleRow.getCell(col).style);
  }

  // Clear any sample/placeholder values below the header while keeping styles.
  const templateRowCount = sheet.rowCount;
  for (let r = FIRST_DATA_ROW; r <= templateRowCount; r++) {
    const row = sheet.getRow(r);
    for (let col = 1; col <= maxColumn; col++) row.getCell(col).value = null;
  }

  input.rows.forEach((account, index) => {
    const row = sheet.getRow(FIRST_DATA_ROW + index);
    for (let col = 1; col <= maxColumn; col++) {
      row.getCell(col).style = cloneStyle(rowStyles[col]);
    }
    row.getCell(1).value = index + 1;
    for (let col = 2; col <= maxColumn; col++) {
      const header = headers[col];
      if (!header) continue;
      const value = account[header];
      if (value !== null && value !== undefined && value !== '') {
        row.getCell(col).value = value;
      }
    }
    row.commit();
  });

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return { buffer, sheetTitle: sheet.name, rowCount: input.rows.length };
}
