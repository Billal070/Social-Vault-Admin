import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { buildRawAccountXlsx } from './raw-xlsx';

function rowValues(row: ExcelJS.Row): ExcelJS.CellValue[] {
  return Array.from(row.values as ExcelJS.CellValue[]).slice(1);
}

test('raw XLSX copies source headers in order and only the purchased rows', async () => {
  const buffer = await buildRawAccountXlsx({
    headers: ['UID', 'PASSWORD', '2FA', 'MAIL'],
    rows: [
      ['user-1', 'pass-1', 'SECRET1', 'one@example.test'],
      ['user-2', 'pass-2', '', 'two@example.test'],
    ],
  });

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  const sheet = wb.getWorksheet('Accounts');
  assert.ok(sheet);

  assert.deepEqual(rowValues(sheet.getRow(1)), ['UID', 'PASSWORD', '2FA', 'MAIL']);
  assert.deepEqual(rowValues(sheet.getRow(2)), [
    'user-1',
    'pass-1',
    'SECRET1',
    'one@example.test',
  ]);
  assert.deepEqual(rowValues(sheet.getRow(3)), [
    'user-2',
    'pass-2',
    '',
    'two@example.test',
  ]);
  assert.equal(sheet.rowCount, 3);
  assert.equal(sheet.columnCount, 4);
});

test('raw XLSX never invents tracking columns', async () => {
  const buffer = await buildRawAccountXlsx({
    headers: ['UID', 'PASSWORD'],
    rows: [['user-1', 'pass-1']],
  });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  const sheet = wb.getWorksheet('Accounts');
  assert.ok(sheet);
  assert.deepEqual(rowValues(sheet.getRow(1)), ['UID', 'PASSWORD']);
});

test('raw XLSX refuses empty headers', async () => {
  await assert.rejects(() => buildRawAccountXlsx({ headers: [], rows: [] }), /source headers/);
});
