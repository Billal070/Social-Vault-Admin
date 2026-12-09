export function formatUsdCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || Number.isNaN(cents)) {
    return '—';
  }
  const dollars = cents / 100;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(dollars);
}

export function parseUsdInputToCents(raw: string): number | null {
  const cleaned = raw.replace(/[$,\s]/g, '');
  if (!cleaned || !/^-?\d+(\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return Math.round(parsed * 100);
}

export function parseUsdToCents(raw: string): number | null {
  const cents = parseUsdInputToCents(raw);
  if (cents === null || cents < 0) {
    return null;
  }
  return cents;
}

export function parseSignedUsdToCents(raw: string): number | null {
  return parseUsdInputToCents(raw);
}

export function truncateHash(hash: string, prefixLen = 8, suffixLen = 6): string {
  const trimmed = hash.trim();
  if (trimmed.length <= prefixLen + suffixLen + 3) {
    return trimmed;
  }
  return `${trimmed.slice(0, prefixLen)}…${trimmed.slice(-suffixLen)}`;
}

export function toSlug(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
