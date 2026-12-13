import ExcelJS from 'exceljs';

/**
 * Buyer delivery XLSX generation from the Owner's real Google Sheets template.
 *
 * Pure ExcelJS work only: no Google, Supabase or credential access, so it can
 * be unit tested with synthetic template buffers.
 */

export interface DeliveryAccountRow {
  [header: string]: string | null | undefined;
}

export interface BuyerDeliveryRow {
  productTitle?: string;
  [header: string]: string | null | undefined;
}

const HEADER_ROW = 3;
const FIRST_DATA_ROW = 4;

/** Normalized header matching: trimmed, lowercased, whitespace collapsed. */
export function normalizeHeader(value: string | null | undefined): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function cloneStyle(style: Partial<ExcelJS.Style> | undefined): Partial<ExcelJS.Style> {
  if (!style) return {};
  return JSON.parse(JSON.stringify(style)) as Partial<ExcelJS.Style>;
}

/**
 * Loads the exported template workbook, keeps ONLY the purchased product-type
 * worksheet and writes account rows from row 4 using the template's own cell
 * styles (fonts, widths, borders, frozen rows are preserved by ExcelJS).
 *
 * `columnMapping` maps a template header (row 3) to the Inventory source
 * header. Unmapped headers fall back to the identical header name.
 */
export async function buildBuyerDeliveryXlsx(input: {
  templateBuffer: Buffer;
  templateSheetTitle: string;
  rows: DeliveryAccountRow[];
  columnMapping?: Record<string, string>;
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

  const headerRow = sheet.getRow(HEADER_ROW);
  const maxColumn = Math.max(sheet.columnCount, headerRow.cellCount);
  const headers: string[] = [];
  for (let col = 1; col <= maxColumn; col++) {
    headers[col] = String(headerRow.getCell(col).value ?? '').trim();
  }

  const styleRow = sheet.getRow(FIRST_DATA_ROW);
  const rowStyles: Array<Partial<ExcelJS.Style>> = [];
  for (let col = 1; col <= maxColumn; col++) {
    rowStyles[col] = cloneStyle(styleRow.getCell(col).style);
  }

  // Clear template sample values below the header, keeping styles.
  const templateRowCount = sheet.rowCount;
  for (let r = FIRST_DATA_ROW; r <= templateRowCount; r++) {
    const row = sheet.getRow(r);
    for (let col = 1; col <= maxColumn; col++) row.getCell(col).value = null;
  }

  const mapping = input.columnMapping ?? {};

  input.rows.forEach((account, index) => {
    const normalizedAccount = new Map<string, string | null | undefined>();
    for (const [key, value] of Object.entries(account)) {
      normalizedAccount.set(normalizeHeader(key), value);
    }

    const row = sheet.getRow(FIRST_DATA_ROW + index);
    for (let col = 1; col <= maxColumn; col++) {
      row.getCell(col).style = cloneStyle(rowStyles[col]);
    }
    // Column A is the serial number column.
    row.getCell(1).value = index + 1;

    for (let col = 2; col <= maxColumn; col++) {
      const header = headers[col];
      if (!header) continue;
      const sourceHeader = mapping[header] ?? mapping[normalizeHeader(header)] ?? header;
      const value = normalizedAccount.get(normalizeHeader(sourceHeader));
      if (value !== null && value !== undefined && value !== '') {
        row.getCell(col).value = value;
      }
    }
    row.commit();
  });

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return { buffer, sheetTitle: sheet.name, rowCount: input.rows.length };
}
