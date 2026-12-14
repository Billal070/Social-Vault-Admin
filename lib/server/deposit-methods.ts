import QRCode from 'qrcode';
import type { DepositPaymentMethod } from '@/lib/types/admin';
import { buildQrPayload } from '@/lib/format/deposit-address';

export interface DepositMethodRow {
  id: string;
  asset: string;
  network: string;
  network_display_name: string;
  wallet_address: string | null;
  qr_payload: string | null;
  memo: string | null;
  instructions: string;
  min_usd_cents: number | string;
  max_usd_cents: number | string;
  proof_required: boolean;
  is_enabled: boolean;
  sort_order: number;
  updated_at: string;
}

export async function toDepositMethodDto(
  row: DepositMethodRow
): Promise<DepositPaymentMethod> {
  const payload = buildQrPayload({
    qrPayload: row.qr_payload,
    walletAddress: row.wallet_address,
  });

  // A genuine, scannable QR generated from the configured payload/address.
  const qrDataUrl = payload
    ? await QRCode.toDataURL(payload, {
        width: 320,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#0f172a', light: '#ffffff' },
      })
    : null;

  return {
    id: row.id,
    asset: 'USDT',
    network: row.network as 'TRC20' | 'BEP20',
    networkDisplayName: row.network_display_name,
    walletAddress: row.wallet_address,
    qrPayload: row.qr_payload,
    memo: row.memo,
    instructions: row.instructions,
    minUsdCents: Number(row.min_usd_cents),
    maxUsdCents: Number(row.max_usd_cents),
    proofRequired: Boolean(row.proof_required),
    isEnabled: Boolean(row.is_enabled),
    sortOrder: Number(row.sort_order),
    updatedAt: row.updated_at,
    qrDataUrl,
  };
}
