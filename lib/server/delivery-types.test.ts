import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isUniqueViolation,
  toDeliveryTypeDto,
  validateProductDeliveryConfig,
} from './delivery-types';

type ServiceArg = Parameters<typeof validateProductDeliveryConfig>[0];

function fakeService(result: { data: unknown; error?: unknown }): ServiceArg {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: result.data, error: result.error ?? null }),
  };
  return { from: () => chain } as unknown as ServiceArg;
}

test('toDeliveryTypeDto normalizes string gids and defaults', () => {
  const dto = toDeliveryTypeDto(
    {
      id: 'dt-1',
      platform: 'facebook',
      label: 'ID + BM',
      source_spreadsheet_id: 'src',
      source_sheet_gid: '1381960373',
      template_spreadsheet_id: 'tpl',
      template_sheet_gid: 1121570411,
      column_mapping: { 'Account ID': 'uid' },
      is_enabled: true,
    },
    4
  );

  assert.equal(dto.sourceSheetGid, 1381960373);
  assert.equal(dto.templateSheetGid, 1121570411);
  assert.equal(dto.sourceSheetTitle, null);
  assert.equal(dto.productCount, 4);
  assert.deepEqual(dto.columnMapping, { 'Account ID': 'uid' });
});

test('validateProductDeliveryConfig requires a type only when delivery is enabled', async () => {
  assert.deepEqual(
    await validateProductDeliveryConfig(fakeService({ data: null }), {
      deliveryEnabled: false,
      deliveryTypeId: null,
    }),
    { ok: true }
  );

  assert.deepEqual(
    await validateProductDeliveryConfig(fakeService({ data: null }), {
      deliveryEnabled: true,
      deliveryTypeId: null,
    }),
    { ok: false, message: 'Choose a Delivery Type or turn off automated delivery.' }
  );
});

test('validateProductDeliveryConfig rejects unknown and deactivated types for enabled delivery', async () => {
  assert.deepEqual(
    await validateProductDeliveryConfig(fakeService({ data: null }), {
      deliveryEnabled: true,
      deliveryTypeId: '11111111-1111-4111-8111-111111111111',
    }),
    { ok: false, message: 'Selected Delivery Type does not exist.' }
  );

  assert.deepEqual(
    await validateProductDeliveryConfig(fakeService({ data: { id: 'dt', is_enabled: false } }), {
      deliveryEnabled: true,
      deliveryTypeId: '11111111-1111-4111-8111-111111111111',
    }),
    {
      ok: false,
      message:
        'Selected Delivery Type is deactivated. Choose an active type or turn off automated delivery.',
    }
  );

  assert.deepEqual(
    await validateProductDeliveryConfig(fakeService({ data: { id: 'dt', is_enabled: true } }), {
      deliveryEnabled: true,
      deliveryTypeId: '11111111-1111-4111-8111-111111111111',
    }),
    { ok: true }
  );

  // Keeping a disabled type on a product whose delivery is off is allowed.
  assert.deepEqual(
    await validateProductDeliveryConfig(fakeService({ data: { id: 'dt', is_enabled: false } }), {
      deliveryEnabled: false,
      deliveryTypeId: '11111111-1111-4111-8111-111111111111',
    }),
    { ok: true }
  );
});

test('isUniqueViolation recognizes Postgres unique violations only', () => {
  assert.equal(isUniqueViolation({ code: '23505' }), true);
  assert.equal(isUniqueViolation({ code: '23503' }), false);
  assert.equal(isUniqueViolation(null), false);
});
