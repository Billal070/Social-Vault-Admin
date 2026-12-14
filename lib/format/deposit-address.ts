/**
 * Safe, format-level validation only. A malformed address is rejected; a
 * well-formed one is NOT proof that the Owner controls the wallet.
 */
export function validateDepositAddress(
  network: 'TRC20' | 'BEP20',
  rawAddress: string | null | undefined
): string | null {
  const address = String(rawAddress ?? '').trim();
  if (!address) return 'Enter the real wallet address before enabling this method.';

  if (network === 'TRC20') {
    return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)
      ? null
      : 'A TRC20 address must start with T and contain 34 Base58 characters.';
  }

  return /^0x[0-9a-fA-F]{40}$/.test(address)
    ? null
    : 'A BEP20 address must start with 0x followed by 40 hexadecimal characters.';
}

export function buildQrPayload(input: {
  qrPayload?: string | null;
  walletAddress?: string | null;
}): string | null {
  const custom = input.qrPayload?.trim();
  if (custom) return custom;
  const address = input.walletAddress?.trim();
  return address || null;
}
