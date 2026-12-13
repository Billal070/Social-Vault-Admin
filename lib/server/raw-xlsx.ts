import ExcelJS from 'exceljs';

/**
 * Raw Buyer XLSX: the actual source headers in their original order plus only
 * the purchased account rows. No template, no tracking columns, no invented
 * columns.
 */
export async function buildRawAccountXlsx(input: {
  headers: string[];
  rows: string[][];
  sheetName?: string;
}): Promise<Buffer> {
  if (input.headers.length === 0) {
    throw new Error('Cannot build a delivery file without source headers.');
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Social Vault Fulfillment';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(input.sheetName?.slice(0, 31) || 'Accounts');

  const headerRow = sheet.addRow(input.headers);
  headerRow.font = { bold: true };

  for (const row of input.rows) {
    // Normalize to the exact header width: never invent extra columns.
    const normalized = input.headers.map((_, index) => row[index] ?? '');
    sheet.addRow(normalized);
  }

  input.headers.forEach((header, index) => {
    const longest = Math.max(
      String(header ?? '').length,
      ...input.rows.map((row) => String(row[index] ?? '').length)
    );
    sheet.getColumn(index + 1).width = Math.min(60, Math.max(10, longest + 2));
  });

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
