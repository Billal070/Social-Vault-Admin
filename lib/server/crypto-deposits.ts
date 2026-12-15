import type { CryptoDepositRequest } from '@/lib/types/admin';

/**
 * Shared row shapes for the Owner deposit views. The list and the read-only
 * detail endpoint must render the exact same saved record, so both use these
 * select strings and mappers.
 */

// The profile join resolves through crypto_deposit_requests.user_id.
export const CRYPTO_DEPOSIT_REQUEST_SELECT =
  'id, crypto_asset, network, tx_hash, normalized_tx_id, destination_address, expected_usd_cents, approved_usd_cents, expected_usdt_amount, quoted_usd_cents, quoted_usdt_amount, fee_usd_cents, total_usd_cents, rate_usdt_usd_snapshot, rate_source_snapshot, rate_snapshot_at, quote_created_at, quote_expires_at, payment_address_snapshot, payment_instructions_snapshot, payment_method_snapshot, public_deposit_reference, proof_storage_path, status, submitted_at, reviewed_at, owner_review_note, profiles!crypto_deposit_requests_user_id_fkey(email)';

export const CRYPTO_DEPOSIT_CANCELLATION_SELECT =
  'id, user_id, public_reference, usd_cents, fee_usd_cents, total_usd_cents, coin_amount, rate_usdt_usd, asset, network, method_snapshot, cancelled_at';

type Nullable<T> = T | null | undefined;

function numberOrNull(value: Nullable<number | string>): number | null {
  return value === null || value === undefined ? null : Number(value);
}

export function mapDepositRequestRow(row: Record<string, unknown>): CryptoDepositRequest {
  const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
  return {
    id: row.id as string,
    buyerEmail: (profile as { email?: string } | null)?.email ?? 'unknown',
    cryptoAsset: row.crypto_asset as string,
    network: row.network as string,
    txHash: row.tx_hash as string,
    destinationAddress: row.destination_address as string,
    expectedUsdCents: Number(row.expected_usd_cents),
    approvedUsdCents: numberOrNull(row.approved_usd_cents as number | null),
    status: row.status as CryptoDepositRequest['status'],
    submittedAt: row.submitted_at as string,
    ownerReviewNote: (row.owner_review_note as string | null) ?? null,
    publicDepositReference: (row.public_deposit_reference as string | null) ?? null,
    expectedUsdtAmount: numberOrNull(row.expected_usdt_amount as number | null),
    quotedUsdCents: numberOrNull(row.quoted_usd_cents as number | null),
    quotedUsdtAmount: numberOrNull(row.quoted_usdt_amount as number | null),
    feeUsdCents: numberOrNull(row.fee_usd_cents as number | null),
    totalUsdCents: numberOrNull(row.total_usd_cents as number | null),
    rateUsdtUsd: numberOrNull(row.rate_usdt_usd_snapshot as number | null),
    rateSource: (row.rate_source_snapshot as string | null) ?? null,
    quoteCreatedAt: (row.quote_created_at as string | null) ?? null,
    quoteExpiresAt: (row.quote_expires_at as string | null) ?? null,
    paymentAddressSnapshot: (row.payment_address_snapshot as string | null) ?? null,
    paymentInstructionsSnapshot:
      (row.payment_instructions_snapshot as string | null) ?? null,
    paymentMethodSnapshot:
      (row.payment_method_snapshot as Record<string, unknown> | null) ?? null,
    normalizedTxId: (row.normalized_tx_id as string | null) ?? null,
    proofStoragePath: (row.proof_storage_path as string | null) ?? null,
    reviewedAt: (row.reviewed_at as string | null) ?? null,
    duplicateTxid: false,
    recordKind: 'request',
    cancelledAt: null,
    walletTransaction: null,
  };
}

/**
 * Cancelled unpaid quotes never reach crypto_deposit_requests, so they are
 * projected into the same shape to stay visible in the Owner history.
 */
export function mapDepositCancellationRow(
  row: Record<string, unknown>,
  buyerEmail: string
): CryptoDepositRequest {
  const cancelledAt = row.cancelled_at as string;
  return {
    id: row.id as string,
    buyerEmail,
    cryptoAsset: (row.asset as string) ?? 'USDT',
    network: (row.network as string) ?? '',
    txHash: '',
    destinationAddress: '',
    expectedUsdCents: Number(row.usd_cents),
    approvedUsdCents: null,
    status: 'cancelled',
    submittedAt: cancelledAt,
    ownerReviewNote: null,
    publicDepositReference: (row.public_reference as string | null) ?? null,
    expectedUsdtAmount: numberOrNull(row.coin_amount as number | null),
    quotedUsdCents: Number(row.usd_cents),
    quotedUsdtAmount: numberOrNull(row.coin_amount as number | null),
    feeUsdCents: numberOrNull(row.fee_usd_cents as number | null),
    totalUsdCents: numberOrNull(row.total_usd_cents as number | null),
    rateUsdtUsd: numberOrNull(row.rate_usdt_usd as number | null),
    rateSource: null,
    quoteCreatedAt: cancelledAt,
    quoteExpiresAt: null,
    paymentAddressSnapshot: null,
    paymentInstructionsSnapshot: null,
    paymentMethodSnapshot: (row.method_snapshot as Record<string, unknown> | null) ?? null,
    normalizedTxId: null,
    proofStoragePath: null,
    reviewedAt: cancelledAt,
    duplicateTxid: false,
    recordKind: 'cancellation',
    cancelledAt,
    walletTransaction: null,
  };
}
