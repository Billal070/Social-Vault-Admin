/**
 * Safe, format-level validation only. A malformed address is rejected; a
 * well-formed one is NOT proof that the Owner controls the wallet.
 *
 * Known networks get strict checks. Dynamic token/network pairs added by the
 * Owner fall back to conservative length checks until a validator exists.
 */
export function validateDepositAddress(
  network: string,
  rawAddress: string | null | undefined
): string | null {
  const address = String(rawAddress ?? '').trim();
  if (!address) return 'Enter the real wallet address before enabling this method.';

  if (network === 'TRC20') {
    return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)
      ? null
      : 'A TRC20 address must start with T and contain 34 Base58 characters.';
  }

  if (network === 'BEP20') {
    return /^0x[0-9a-fA-F]{40}$/.test(address)
      ? null
      : 'A BEP20 address must start with 0x followed by 40 hexadecimal characters.';
  }

  if (address.length < 8) return 'Enter a valid wallet address (at least 8 characters).';
  if (address.length > 200) return 'The wallet address is too long (max 200 characters).';
  if (/\s/.test(address)) return 'The wallet address cannot contain spaces.';
  return null;
}

export function buildQrPayload(input: {
  qrPayload?: string | null;
  walletAddress?: string | null;
  methodType?: 'crypto' | 'binance_pay';
}): string | null {
  const custom = input.qrPayload?.trim();
  if (custom) return custom;
  if (input.methodType === 'binance_pay') return null;
  const address = input.walletAddress?.trim();
  return address || null;
}
