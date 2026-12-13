import test from 'node:test';
import assert from 'node:assert/strict';
import {
  announcementUpdateSchema,
  couponStatusUpdateSchema,
  deliveryTypeFormSchema,
  inventorySyncSourceFormSchema,
  productFormSchema,
  supportTicketUpdateSchema,
} from './admin';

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

  const baseMapping = {
    label: 'Delivery Type inventory',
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
  };

  // A Delivery Type target does not need spreadsheet/tab fields: they come
  // from the Delivery Type's stored spreadsheet + numeric GID.
  assert.equal(
    inventorySyncSourceFormSchema.safeParse({
      ...baseMapping,
      deliveryTypeId: '11111111-1111-4111-8111-111111111111',
    }).success,
    true
  );

  // Exactly one target is allowed.
  assert.equal(
    inventorySyncSourceFormSchema.safeParse({
      ...baseMapping,
      deliveryTypeId: '11111111-1111-4111-8111-111111111111',
      targetProductId: '22222222-2222-4222-8222-222222222222',
    }).success,
    false
  );
  assert.equal(
    inventorySyncSourceFormSchema.safeParse({
      ...baseMapping,
      spreadsheetId: '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms',
      sheetTabName: 'Batch_A',
    }).success,
    false
  );
});

test('deliveryTypeFormSchema validates spreadsheet IDs, numeric GIDs and column mappings', () => {
  const base = {
    label: 'ID + BM',
    platform: 'facebook',
    sourceSpreadsheetId: '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U',
    sourceSheetGid: 1381960373,
    sourceSheetTitle: 'ID+BM',
    templateSpreadsheetId: '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig',
    templateSheetGid: 1121570411,
    templateSheetTitle: 'ID + BM',
    columnMapping: { 'Account ID': 'uid', Password: 'pass' },
    isEnabled: true,
  };

  assert.equal(deliveryTypeFormSchema.safeParse(base).success, true);
  // gid 0 is a valid tab id
  assert.equal(
    deliveryTypeFormSchema.safeParse({ ...base, sourceSheetGid: 0 }).success,
    true
  );
  assert.equal(
    deliveryTypeFormSchema.safeParse({ ...base, platform: 'tiktok' }).success,
    false
  );
  assert.equal(
    deliveryTypeFormSchema.safeParse({ ...base, sourceSheetGid: -1 }).success,
    false
  );
  assert.equal(
    deliveryTypeFormSchema.safeParse({ ...base, templateSpreadsheetId: 'https://docs.google.com/x' })
      .success,
    false
  );
  assert.equal(
    deliveryTypeFormSchema.safeParse({ ...base, columnMapping: { 'Account ID': '' } }).success,
    false
  );
  // Source and Buyer Template must be different tabs.
  assert.equal(
    deliveryTypeFormSchema.safeParse({
      ...base,
      templateSpreadsheetId: base.sourceSpreadsheetId,
      templateSheetGid: base.sourceSheetGid,
    }).success,
    false
  );
});

test('productFormSchema accepts optional automated delivery config and rejects malformed type IDs', () => {
  const base = {
    title: 'Facebook Aged Profile',
    slug: 'facebook-aged-profile',
    platformName: 'Facebook',
    categoryName: 'Facebook Aged Accounts',
    priceUsd: '24.50',
    fulfillmentMode: 'credential_vault',
    warrantyHours: 24,
    stockQuantity: 5,
    lowStockThreshold: 10,
    status: 'draft',
    buyerSummary: 'Verified email access with warranty coverage.',
    internalFulfillmentNote: '',
  };

  assert.equal(productFormSchema.safeParse(base).success, true);
  assert.equal(
    productFormSchema.safeParse({
      ...base,
      deliveryEnabled: true,
      deliveryTypeId: '11111111-1111-4111-8111-111111111111',
    }).success,
    true
  );
  assert.equal(
    productFormSchema.safeParse({ ...base, deliveryEnabled: false, deliveryTypeId: '' }).success,
    true
  );
  assert.equal(
    productFormSchema.safeParse({ ...base, deliveryTypeId: 'not-a-uuid' }).success,
    false
  );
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
