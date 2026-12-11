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

export interface OwnerProfileRecord {
  id: string;
  email?: string | null;
  display_name?: string | null;
  role: string | null;
  standing: string | null;
}

export type OwnerDenialReason =
  | 'profile_not_found'
  | 'role_not_owner'
  | 'standing_not_active'
  | 'owner_id_mismatch';

export type OwnerAuthorizationDecision =
  | { authorized: true }
  | { authorized: false; reason: OwnerDenialReason };

/**
 * Pure, Edge-safe single-Owner authorization evaluator shared across
 * POST /api/auth/login, GET /api/auth/me, requireOwnerSession, and middleware.
 */
export function evaluateOwnerAuthorization(input: {
  userId: string;
  profile: OwnerProfileRecord | null;
  pinnedOwnerId: string | null;
}): OwnerAuthorizationDecision {
  const { userId, profile, pinnedOwnerId } = input;
  const normalizedPinned = pinnedOwnerId?.trim().toLowerCase() || null;
  const normalizedUserId = userId.trim().toLowerCase();

  if (normalizedPinned && normalizedUserId !== normalizedPinned) {
    return { authorized: false, reason: 'owner_id_mismatch' };
  }

  if (!profile) {
    return { authorized: false, reason: 'profile_not_found' };
  }

  const normalizedProfileId = profile.id.trim().toLowerCase();
  if (normalizedPinned && normalizedProfileId !== normalizedPinned) {
    return { authorized: false, reason: 'owner_id_mismatch' };
  }

  if (profile.role !== 'owner') {
    return { authorized: false, reason: 'role_not_owner' };
  }

  if (profile.standing !== 'active') {
    return { authorized: false, reason: 'standing_not_active' };
  }

  return { authorized: true };
}
