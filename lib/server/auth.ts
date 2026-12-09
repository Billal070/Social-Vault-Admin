import { NextResponse, type NextRequest } from 'next/server';
import { isSupabaseAdminConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient, createSupabaseServiceClient } from '@/lib/supabase/server';

export interface VerifiedOwnerSession {
  userId: string;
  email: string;
  displayName: string;
}

export type OwnerAuthResult =
  | { ok: true; owner: VerifiedOwnerSession }
  | { ok: false; response: NextResponse };

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isOriginAllowed(req: NextRequest): boolean {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
    return true;
  }

  const origin = req.headers.get('origin');
  if (!origin) {
    // Non-browser or same-origin requests without Origin header are still protected by SameSite cookies
    return true;
  }

  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  const configuredAppUrl = process.env.APP_URL?.trim();

  try {
    const parsedOrigin = new URL(origin);
    if (host && parsedOrigin.host === host) {
      return true;
    }
    if (configuredAppUrl) {
      const parsedConfigured = new URL(configuredAppUrl);
      if (parsedOrigin.origin === parsedConfigured.origin) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Authorizes an incoming Next.js Admin Route Handler strictly for the single active Owner.
 * Fails closed (503) when Supabase server env vars are not configured.
 * Enforces:
 *   1. Same-origin verification on mutating methods
 *   2. Supabase auth.getUser() server-side JWT validation
 *   3. Optional OWNER_USER_ID pin match
 *   4. profiles.role === 'owner' AND profiles.standing === 'active'
 */
export async function requireOwnerSession(req: NextRequest): Promise<OwnerAuthResult> {
  if (!isSupabaseAdminConfigured()) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'BACKEND_NOT_CONNECTED',
          message:
            'Supabase backend environment variables are not configured on this deployment.',
        },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      ),
    };
  }

  if (!isOriginAllowed(req)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'FORBIDDEN_ORIGIN', message: 'Cross-origin mutation rejected.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      ),
    };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'UNAUTHORIZED', message: 'Owner authentication is required.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      ),
    };
  }

  const pinnedOwnerId = process.env.OWNER_USER_ID?.trim();
  if (pinnedOwnerId && user.id !== pinnedOwnerId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'FORBIDDEN', message: 'Account does not match the authorized Owner.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      ),
    };
  }

  const service = createSupabaseServiceClient();
  const { data: profile, error: profileError } = await service
    .from('profiles')
    .select('id, email, display_name, role, standing')
    .eq('id', user.id)
    .maybeSingle();

  if (profileError || !profile || profile.role !== 'owner' || profile.standing !== 'active') {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'FORBIDDEN', message: 'Single Owner authorization check failed.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      ),
    };
  }

  return {
    ok: true,
    owner: {
      userId: profile.id as string,
      email: (profile.email as string) || user.email || '',
      displayName: (profile.display_name as string) || 'Marketplace Owner',
    },
  };
}
