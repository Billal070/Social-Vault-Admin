import QRCode from 'qrcode';
import type { DepositPaymentMethod } from '@/lib/types/admin';
import type { createSupabaseServiceClient } from '@/lib/supabase/server';
import { buildQrPayload, validateDepositAddress } from '@/lib/format/deposit-address';

export const DEPOSIT_QR_BUCKET = 'deposit-qr';
export const DEPOSIT_LOGO_BUCKET = 'deposit-logos';
export const MAX_QR_BYTES = 2 * 1024 * 1024;
export const MAX_LOGO_BYTES = 1024 * 1024;
export const ALLOWED_QR_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const ALLOWED_LOGO_TYPES = ALLOWED_QR_TYPES;

/** Detects the real image type from magic bytes, ignoring a spoofed MIME type. */
export function detectDepositImageType(
  bytes: Uint8Array
): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (
    bytes.length > 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length > 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export const DEPOSIT_IMAGE_EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
} as const;

export interface DepositMethodRow {
  id: string;
  asset: string;
  network: string;
  network_display_name: string;
  method_type: string;
  wallet_address: string | null;
  pay_identifier: string | null;
  pay_email: string | null;
  qr_payload: string | null;
  memo: string | null;
  instructions: string;
  min_usd_cents: number | string;
  max_usd_cents: number | string;
  avg_processing_minutes: number | null;
  rate_source: string;
  manual_rate_usd: number | string;
  binance_symbol: string | null;
  live_rate_usd: number | string | null;
  live_rate_fetched_at: string | null;
  live_rate_error: string | null;
  fee_type: string;
  fee_fixed_usd_cents: number | string;
  fee_percent: number | string;
  fee_min_usd_cents: number | string;
  fee_max_usd_cents: number | string | null;
  proof_required: boolean;
  is_enabled: boolean;
  sort_order: number;
  updated_at: string;
  qr_mode?: string | null;
  qr_image_path?: string | null;
  qr_image_updated_at?: string | null;
  logo_image_path?: string | null;
  logo_updated_at?: string | null;
}

export async function toDepositMethodDto(
  row: DepositMethodRow,
  qrImageUrl?: string | null,
  logoPreviewUrl?: string | null
): Promise<DepositPaymentMethod> {
  const methodType = row.method_type === 'binance_pay' ? 'binance_pay' : 'crypto';
  const payload = buildQrPayload({
    qrPayload: row.qr_payload,
    walletAddress: row.wallet_address,
    methodType,
  });
  const qrMode = row.qr_mode === 'custom' && row.qr_image_path ? 'custom' : 'auto';

  // Custom images are served through short-lived signed URLs; otherwise a
  // genuine, scannable QR is generated from the configured payload/address.
  const qrDataUrl =
    qrMode === 'custom'
      ? (qrImageUrl ?? null)
      : payload
        ? await QRCode.toDataURL(payload, {
            width: 320,
            margin: 1,
            errorCorrectionLevel: 'M',
            color: { dark: '#0f172a', light: '#ffffff' },
          })
        : null;

  return {
    id: row.id,
    methodType,
    asset: row.asset,
    network: row.network,
    networkDisplayName: row.network_display_name,
    walletAddress: row.wallet_address,
    payIdentifier: row.pay_identifier,
    payEmail: row.pay_email,
    qrPayload: row.qr_payload,
    memo: row.memo,
    instructions: row.instructions,
    minUsdCents: Number(row.min_usd_cents),
    maxUsdCents: Number(row.max_usd_cents),
    avgProcessingMinutes:
      row.avg_processing_minutes === null || row.avg_processing_minutes === undefined
        ? null
        : Number(row.avg_processing_minutes),
    rateSource: row.rate_source === 'live' ? 'live' : 'manual',
    manualRateUsd: Number(row.manual_rate_usd ?? 1),
    binanceSymbol: row.binance_symbol ?? null,
    liveRateUsd:
      row.live_rate_usd === null || row.live_rate_usd === undefined
        ? null
        : Number(row.live_rate_usd),
    liveRateFetchedAt: row.live_rate_fetched_at ?? null,
    liveRateError: row.live_rate_error ?? null,
    feeType:
      row.fee_type === 'fixed' || row.fee_type === 'percent' ? row.fee_type : 'none',
    feeFixedUsdCents: Number(row.fee_fixed_usd_cents ?? 0),
    feePercent: Number(row.fee_percent ?? 0),
    feeMinUsdCents: Number(row.fee_min_usd_cents ?? 0),
    feeMaxUsdCents:
      row.fee_max_usd_cents === null || row.fee_max_usd_cents === undefined
        ? null
        : Number(row.fee_max_usd_cents),
    proofRequired: Boolean(row.proof_required),
    isEnabled: Boolean(row.is_enabled),
    sortOrder: Number(row.sort_order),
    updatedAt: row.updated_at,
    qrMode,
    qrImagePath: row.qr_image_path ?? null,
    qrImageUpdatedAt: row.qr_image_updated_at ?? null,
    qrDataUrl,
    logoImagePath: row.logo_image_path ?? null,
    logoUpdatedAt: row.logo_updated_at ?? null,
    logoPreviewUrl: logoPreviewUrl ?? null,
  };
}

/**
 * Ensures an enabled method has a real, usable destination. Disabled methods
 * may stay incomplete so the Owner can draft them.
 */
export function validateDepositMethodTarget(input: {
  methodType: 'crypto' | 'binance_pay';
  isEnabled: boolean;
  network?: string | null;
  walletAddress?: string | null;
  payIdentifier?: string | null;
  payEmail?: string | null;
}): string | null {
  if (!input.isEnabled) return null;

  if (input.methodType === 'binance_pay') {
    const hasId = Boolean(input.payIdentifier?.trim());
    const hasEmail = Boolean(input.payEmail?.trim());
    return hasId || hasEmail ? null : 'Add a Binance ID or email before enabling this method.';
  }

  return validateDepositAddress(input.network ?? '', input.walletAddress);
}

/**
 * Builds the Admin DTO, minting a short-lived signed URL for an uploaded QR
 * image so the private bucket is never exposed publicly.
 */
export async function toDepositMethodDtoWithQr(
  service: ReturnType<typeof createSupabaseServiceClient>,
  row: DepositMethodRow
): Promise<DepositPaymentMethod> {
  let qrImageUrl: string | null = null;
  if (row.qr_mode === 'custom' && row.qr_image_path) {
    const { data } = await service.storage
      .from(DEPOSIT_QR_BUCKET)
      .createSignedUrl(row.qr_image_path, 3600);
    qrImageUrl = data?.signedUrl ?? null;
  }

  let logoPreviewUrl: string | null = null;
  if (row.logo_image_path) {
    const { data } = await service.storage
      .from(DEPOSIT_LOGO_BUCKET)
      .createSignedUrl(row.logo_image_path, 3600);
    logoPreviewUrl = data?.signedUrl ?? null;
  }

  return toDepositMethodDto(row, qrImageUrl, logoPreviewUrl);
}
