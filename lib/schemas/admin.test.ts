import test from 'node:test';
import assert from 'node:assert/strict';
import {
  announcementUpdateSchema,
  couponStatusUpdateSchema,
  inventorySyncSourceFormSchema,
  supportTicketUpdateSchema,
  vaultItemStatusUpdateSchema,
} from './admin';

test('vaultItemStatusUpdateSchema accepts available/quarantined and rejects delivered/reserved', () => {
  assert.equal(vaultItemStatusUpdateSchema.safeParse({ status: 'quarantined' }).success, true);
  assert.equal(vaultItemStatusUpdateSchema.safeParse({ status: 'available' }).success, true);
  assert.equal(vaultItemStatusUpdateSchema.safeParse({ status: 'delivered' }).success, false);
  assert.equal(vaultItemStatusUpdateSchema.safeParse({ status: 'reserved' }).success, false);
});

test('inventorySyncSourceFormSchema validates required Migration 003 column mappings and spreadsheet ID', () => {
  const valid = inventorySyncSourceFormSchema.safeParse({
    label: 'Facebook BM Master Sheet',
    spreadsheetId: '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms',
    sheetTabName: 'Batch_A',
    targetProductId: '11111111-1111-4111-8111-111111111111',
    sourceRecordIdCol: 'record_id',
    usernameCol: 'username',
    passwordCol: 'password',
    statusCol: 'status',
    orderIdCol: 'order_id',
    buyerIdCol: 'buyer_id',
    emailCol: 'email',
    emailPasswordCol: '',
    twoFactorSecretCol: '2fa',
    recoveryInfoCol: '',
    isEnabled: true,
  });
  assert.equal(valid.success, true);

  const badSpreadsheetId = inventorySyncSourceFormSchema.safeParse({
    label: 'Bad Sheet',
    spreadsheetId: 'https://docs.google.com/spreadsheets/d/abc',
    sheetTabName: 'Batch_A',
    targetProductId: '11111111-1111-4111-8111-111111111111',
    sourceRecordIdCol: 'record_id',
    usernameCol: 'username',
    passwordCol: 'password',
    statusCol: 'status',
    orderIdCol: 'order_id',
    buyerIdCol: 'buyer_id',
    emailCol: '',
    emailPasswordCol: '',
    twoFactorSecretCol: '',
    recoveryInfoCol: '',
    isEnabled: true,
  });
  assert.equal(badSpreadsheetId.success, false);
});

test('supportTicketUpdateSchema requires at least status or priority', () => {
  assert.equal(supportTicketUpdateSchema.safeParse({}).success, false);
  assert.equal(supportTicketUpdateSchema.safeParse({ status: 'resolved' }).success, true);
  assert.equal(supportTicketUpdateSchema.safeParse({ priority: 'urgent' }).success, true);
  assert.equal(
    supportTicketUpdateSchema.safeParse({ status: 'awaiting_buyer', priority: 'high' }).success,
    true
  );
});

test('couponStatusUpdateSchema and announcementUpdateSchema validate allowed values', () => {
  assert.equal(couponStatusUpdateSchema.safeParse({ status: 'disabled' }).success, true);
  assert.equal(couponStatusUpdateSchema.safeParse({ status: 'deleted' }).success, false);
  assert.equal(announcementUpdateSchema.safeParse({ isPublished: true }).success, true);
  assert.equal(announcementUpdateSchema.safeParse({ isPublished: 'yes' }).success, false);
});
