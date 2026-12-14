import test from 'node:test';
import assert from 'node:assert/strict';
import { computeItemRefundUsdCents } from './refund';

const base = {
  orderSubtotalUsdCents: 10000,
  orderDiscountUsdCents: 1000,
  orderTotalUsdCents: 9000,
  alreadyRefundedOrderUsdCents: 0,
  itemUnitPriceUsdCents: 2500,
  itemQuantity: 2,
  itemAlreadyRefundedUsdCents: 0,
  otherUnrefundedItemCount: 1,
};

test('prorates the order discount across items', () => {
  // 5000 item subtotal - 500 prorated discount = 4500.
  assert.equal(computeItemRefundUsdCents(base), 4500);
});

test('the last refundable item reconciles the exact remaining paid amount', () => {
  assert.equal(
    computeItemRefundUsdCents({ ...base, otherUnrefundedItemCount: 0 }),
    9000
  );
  assert.equal(
    computeItemRefundUsdCents({
      ...base,
      otherUnrefundedItemCount: 0,
      alreadyRefundedOrderUsdCents: 4500,
    }),
    4500
  );
});

test('never refunds above the remaining order amount or below zero', () => {
  assert.equal(
    computeItemRefundUsdCents({ ...base, alreadyRefundedOrderUsdCents: 9000 }),
    0
  );
  assert.equal(
    computeItemRefundUsdCents({ ...base, itemAlreadyRefundedUsdCents: 4500 }),
    0
  );
});
