import type { NextRequest } from 'next/server';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Pure CSRF origin verification helper shared by /api/admin/* and /api/auth/*.
 * Validates Origin header against X-Forwarded-Host / Host or configured APP_URL.
 */
export function isOriginAllowedForRequest(
  method: string,
  originHeader: string | null,
  hostHeader: string | null,
  configuredAppUrl?: string | null
): boolean {
  if (!MUTATING_METHODS.has(method.toUpperCase())) {
    return true;
  }

  if (!originHeader) {
    // Non-browser or same-origin requests without Origin header remain protected by SameSite cookies
    return true;
  }

  try {
    const parsedOrigin = new URL(originHeader);
    if (hostHeader && parsedOrigin.host === hostHeader) {
      return true;
    }
    const trimmedAppUrl = configuredAppUrl?.trim();
    if (trimmedAppUrl) {
      const parsedConfigured = new URL(trimmedAppUrl);
      if (parsedOrigin.origin === parsedConfigured.origin) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function isOriginAllowed(req: NextRequest): boolean {
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  return isOriginAllowedForRequest(
    req.method,
    req.headers.get('origin'),
    host,
    process.env.APP_URL
  );
}

/**
 * Validates post-login redirect paths to prevent open redirects.
 * Accepts only same-origin root-relative paths (e.g., '/orders', '/vault?tab=pool').
 */
export function sanitizeRedirectPath(rawPath: string | null | undefined): string {
  if (!rawPath) return '/';
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '/';
  }
  if (/[\r\n]/.test(trimmed)) {
    return '/';
  }
  if (trimmed === '/login' || trimmed.startsWith('/login?')) {
    return '/';
  }
  return trimmed;
}

/**
 * Standard no-store headers for all authenticated Admin API responses.
 */
export const NO_STORE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
};
