/**
 * Refund amount preview. The database RPC recomputes and enforces the same
 * rules; this pure helper only drives the Owner confirmation UI.
 */
export function computeItemRefundUsdCents(input: {
  orderSubtotalUsdCents: number;
  orderDiscountUsdCents: number;
  orderTotalUsdCents: number;
  alreadyRefundedOrderUsdCents: number;
  itemUnitPriceUsdCents: number;
  itemQuantity: number;
  itemAlreadyRefundedUsdCents: number;
  otherUnrefundedItemCount: number;
}): number {
  const itemSubtotal = input.itemUnitPriceUsdCents * input.itemQuantity;
  const proratedDiscount =
    input.orderSubtotalUsdCents > 0
      ? Math.floor(
          (input.orderDiscountUsdCents * itemSubtotal) / input.orderSubtotalUsdCents
        )
      : 0;
  const itemPaid = itemSubtotal - proratedDiscount;
  const remainingOrder = input.orderTotalUsdCents - input.alreadyRefundedOrderUsdCents;

  if (remainingOrder <= 0) return 0;

  if (input.otherUnrefundedItemCount === 0) {
    return Math.max(0, remainingOrder);
  }

  return Math.max(
    0,
    Math.min(remainingOrder, itemPaid - input.itemAlreadyRefundedUsdCents)
  );
}
