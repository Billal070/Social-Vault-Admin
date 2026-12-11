/**
 * Pure browser-safe and server-safe Supabase configuration detection.
 * Next.js statically inlines NEXT_PUBLIC_* variables in client bundles.
 */

/**
 * Trims surrounding whitespace and accidental matching quotes (e.g. `"..."` or `'...'`
 * copied from `.env.example` into Vercel environment variables).
 */
export function normalizeEnvValue(raw: string | undefined | null): string {
  if (!raw) return '';
  let value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

/**
 * Returns the normalized (trimmed, quote-stripped, lowercased) OWNER_USER_ID pin,
 * or null if unset / empty.
 */
export function getPinnedOwnerUserId(): string | null {
  const normalized = normalizeEnvValue(process.env.OWNER_USER_ID);
  return normalized ? normalized.toLowerCase() : null;
}

export function isSupabasePublicConfigured(): boolean {
  const url = normalizeEnvValue(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const anonKey = normalizeEnvValue(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  return Boolean(url && anonKey);
}

export function isSupabaseAdminConfigured(): boolean {
  const serviceKey = normalizeEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);
  return isSupabasePublicConfigured() && Boolean(serviceKey);
}

export function getPublicSupabaseEnv(): { url: string; anonKey: string } {
  const url = normalizeEnvValue(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const anonKey = normalizeEnvValue(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  if (!url || !anonKey) {
    throw new Error(
      'Supabase public environment variables (NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY) are not configured.'
    );
  }
  return { url, anonKey };
}

export function getAdminSupabaseEnv(): { url: string; serviceRoleKey: string } {
  const url = normalizeEnvValue(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const serviceRoleKey = normalizeEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!url || !serviceRoleKey) {
    throw new Error(
      'Supabase server credentials (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) are not configured.'
    );
  }
  return { url, serviceRoleKey };
}
