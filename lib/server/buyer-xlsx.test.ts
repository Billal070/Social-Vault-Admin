import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { buildBuyerDeliveryXlsx, normalizeHeader } from './buyer-xlsx';

async function makeTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const target = wb.addWorksheet('ID + BM');
  const other = wb.addWorksheet('Do Not Keep');

  target.columns = [
    { width: 6 },
    { width: 28 },
    { width: 24 },
    { width: 32 },
  ];
  target.views = [{ state: 'frozen', ySplit: 3 }];

  target.getRow(3).values = ['#', 'Account ID', 'Password', 'Email'];
  target.getRow(3).font = { bold: true };

  for (let row = 4; row <= 5; row++) {
    const r = target.getRow(row);
    r.getCell(1).value = row - 3;
    r.getCell(2).value = `sample-${row}`;
    r.getCell(3).value = 'sample-pass';
    r.getCell(4).value = `sample${row}@example.com`;
    r.getCell(2).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFD9EAD3' },
    };
    r.getCell(2).border = { bottom: { style: 'thin' } };
  }
  other.getRow(1).getCell(1).value = 'discard me';

  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('normalizeHeader trims, lowercases and collapses whitespace', () => {
  assert.equal(normalizeHeader('  Account   ID '), 'account id');
  assert.equal(normalizeHeader(null), '');
});

test('buildBuyerDeliveryXlsx keeps only the target sheet, writes row 4+ and preserves styles', async () => {
  const templateBuffer = await makeTemplate();

  const result = await buildBuyerDeliveryXlsx({
    templateBuffer,
    templateSheetTitle: 'ID + BM',
    rows: [
      { 'Source User': 'user-1', 'Source Pass': 'pass-1', Email: 'buyer1@example.com' },
      { 'Source User': 'user-2', 'Source Pass': 'pass-2', Email: 'buyer2@example.com' },
    ],
    columnMapping: { 'Account ID': 'Source User', Password: 'source pass' },
  });

  assert.equal(result.rowCount, 2);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(result.buffer as unknown as ExcelJS.Buffer);

  assert.equal(wb.worksheets.length, 1);
  const sheet = wb.getWorksheet('ID + BM');
  assert.ok(sheet);
  assert.equal(sheet.getRow(3).getCell(2).value, 'Account ID');
  assert.equal(sheet.getRow(4).getCell(1).value, 1);
  assert.equal(sheet.getRow(4).getCell(2).value, 'user-1');
  assert.equal(sheet.getRow(4).getCell(3).value, 'pass-1');
  assert.equal(sheet.getRow(4).getCell(4).value, 'buyer1@example.com');
  assert.equal(sheet.getRow(5).getCell(2).value, 'user-2');
  assert.equal(sheet.getRow(5).getCell(3).value, 'pass-2');

  // Template styling is cloned onto the written rows.
  const fill = sheet.getRow(4).getCell(2).fill as ExcelJS.FillPattern;
  assert.equal(fill.fgColor?.argb, 'FFD9EAD3');
  assert.equal(sheet.getRow(4).getCell(2).border?.bottom?.style, 'thin');
  // Frozen rows/widths from the template survive.
  assert.equal((sheet.views[0] as { ySplit?: number }).ySplit, 3);
});

test('buildBuyerDeliveryXlsx fails loudly when the template tab is missing', async () => {
  const templateBuffer = await makeTemplate();
  await assert.rejects(
    () =>
      buildBuyerDeliveryXlsx({
        templateBuffer,
        templateSheetTitle: 'Missing Tab',
        rows: [],
      }),
    /Missing Tab/
  );
});
