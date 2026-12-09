import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { buildDeterministicDeliveryPath, buildOrderDeliveryWorkbook } from './delivery-xlsx';

test('Generates deterministic private Storage path and filename', () => {
  const pathA = buildDeterministicDeliveryPath('order-uuid-1', 'SV-ABC123', 1);
  const pathB = buildDeterministicDeliveryPath('order-uuid-1', 'SV-ABC123', 2);

  assert.equal(pathA.storagePath, 'orders/order-uuid-1/v1-delivery.xlsx');
  assert.equal(pathA.fileName, 'SV-ABC123-v1-delivery.xlsx');
  assert.equal(pathB.storagePath, 'orders/order-uuid-1/v2-delivery.xlsx');
});

test('Builds a valid XLSX buffer with summary and literal credential rows', async () => {
  const result = await buildOrderDeliveryWorkbook({
    orderId: 'order-uuid-99',
    orderReference: 'SV-TEST99',
    deliveryVersion: 1,
    buyerEmail: 'buyer@example.com',
    deliveredAtIso: '2026-01-01T00:00:00.000Z',
    rows: [
      {
        productTitle: 'Facebook Aged Profile',
        allocationKind: 'initial',
        credentials: {
          username: 'fb_user_01',
          password: '=FORMULA_SAFE_PASS',
          email: 'fb_user_01@mail.example',
          emailPassword: 'mail_password_1',
          twoFactorSecret: 'JBSWY3DPEHPK3PXP',
          recoveryInfo: 'Recovery note',
        },
      },
    ],
  });

  assert.ok(result.sizeBytes > 100);
  assert.equal(result.sha256Checksum.length, 64);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(result.buffer as unknown as ArrayBuffer);
  const sheet = wb.getWorksheet('Delivered Credentials');
  assert.ok(sheet);
  assert.equal(sheet.getRow(2).getCell(4).value, 'fb_user_01');
  assert.equal(sheet.getRow(2).getCell(5).value, "'=FORMULA_SAFE_PASS");
});
