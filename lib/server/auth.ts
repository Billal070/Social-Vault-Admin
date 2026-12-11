import { NextResponse, type NextRequest } from 'next/server';
import { getPinnedOwnerUserId, isSupabaseAdminConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient, createSupabaseServiceClient } from '@/lib/supabase/server';
import {
  evaluateOwnerAuthorization,
  isOriginAllowed,
  NO_STORE_HEADERS,
  type OwnerProfileRecord,
} from '@/lib/server/auth-helpers';

export { isOriginAllowed, NO_STORE_HEADERS };

export interface VerifiedOwnerSession {
  userId: string;
  email: string;
  displayName: string;
}

export type OwnerAuthResult =
  | { ok: true; owner: VerifiedOwnerSession }
  | { ok: false; response: NextResponse };

/**
 * Authorizes an incoming Next.js Admin Route Handler strictly for the single active Owner.
 * Fails closed (503) when Supabase server env vars are not configured.
 * Enforces:
 *   1. Same-origin verification on mutating methods
 *   2. Supabase auth.getUser() server-side JWT validation
 *   3. Optional OWNER_USER_ID pin match (normalized, case-insensitive)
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
        { status: 503, headers: NO_STORE_HEADERS }
      ),
    };
  }

  if (!isOriginAllowed(req)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'FORBIDDEN_ORIGIN', message: 'Cross-origin mutation rejected.' },
        { status: 403, headers: NO_STORE_HEADERS }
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
        { status: 401, headers: NO_STORE_HEADERS }
      ),
    };
  }

  const pinnedOwnerId = getPinnedOwnerUserId();
  if (pinnedOwnerId && user.id.trim().toLowerCase() !== pinnedOwnerId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'FORBIDDEN', message: 'Account does not match the authorized Owner.' },
        { status: 403, headers: NO_STORE_HEADERS }
      ),
    };
  }

  const service = createSupabaseServiceClient();
  const { data: profile, error: profileError } = await service
    .from('profiles')
    .select('id, email, display_name, role, standing')
    .eq('id', user.id)
    .maybeSingle();

  if (profileError) {
    console.error('[auth/session] Service profile lookup failed', {
      code: profileError.code ?? null,
      message: profileError.message ?? 'unknown',
    });
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'PROFILE_LOOKUP_FAILED',
          message: 'Unable to verify Owner profile due to a server database error.',
        },
        { status: 500, headers: NO_STORE_HEADERS }
      ),
    };
  }

  const decision = evaluateOwnerAuthorization({
    userId: user.id,
    profile: (profile as OwnerProfileRecord | null) ?? null,
    pinnedOwnerId,
  });

  if (!decision.authorized) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'FORBIDDEN', message: 'Single Owner authorization check failed.' },
        { status: 403, headers: NO_STORE_HEADERS }
      ),
    };
  }

  const verifiedProfile = profile as OwnerProfileRecord;

  return {
    ok: true,
    owner: {
      userId: verifiedProfile.id,
      email: verifiedProfile.email || user.email || '',
      displayName: verifiedProfile.display_name || 'Marketplace Owner',
    },
  };
}
