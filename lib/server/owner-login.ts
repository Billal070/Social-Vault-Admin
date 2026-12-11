import { NextRequest, NextResponse } from 'next/server';
import { ownerSignInPreviewSchema } from '@/lib/schemas/admin';
import { getPinnedOwnerUserId, isSupabaseAdminConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient, createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog, type WriteAuditLogInput } from '@/lib/server/audit';
import {
  evaluateOwnerAuthorization,
  isOriginAllowed,
  NO_STORE_HEADERS,
  type OwnerProfileRecord,
} from '@/lib/server/auth-helpers';

export interface ProfileLookupResult {
  data: OwnerProfileRecord | null;
  error: { code?: string | null; message?: string | null } | null;
}

export interface OwnerLoginDeps {
  isOriginAllowed: (req: NextRequest) => boolean;
  isSupabaseAdminConfigured: () => boolean;
  getPinnedOwnerUserId: () => string | null;
  signInWithPassword: (email: string, password: string) => Promise<{
    user: { id: string; email?: string | null } | null;
    error: { message?: string } | null;
    signOut: () => Promise<void>;
    lookupOwnProfile: (userId: string) => Promise<ProfileLookupResult>;
  }>;
  lookupProfileByService: (userId: string) => Promise<ProfileLookupResult>;
  writeAuditLog: (input: WriteAuditLogInput) => Promise<string>;
  extractRequestIp: (req: NextRequest) => string | null;
}

const defaultOwnerLoginDeps: OwnerLoginDeps = {
  isOriginAllowed,
  isSupabaseAdminConfigured,
  getPinnedOwnerUserId,
  async signInWithPassword(email: string, password: string) {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    return {
      user: data.user ? { id: data.user.id, email: data.user.email } : null,
      error: error ? { message: error.message } : null,
      async signOut() {
        await supabase.auth.signOut();
      },
      async lookupOwnProfile(userId: string): Promise<ProfileLookupResult> {
        const { data: ownProfile, error: ownError } = await supabase
          .from('profiles')
          .select('id, email, display_name, role, standing')
          .eq('id', userId)
          .maybeSingle();
        return {
          data: (ownProfile as OwnerProfileRecord | null) ?? null,
          error: ownError ? { code: ownError.code, message: ownError.message } : null,
        };
      },
    };
  },
  async lookupProfileByService(userId: string): Promise<ProfileLookupResult> {
    const service = createSupabaseServiceClient();
    const { data, error } = await service
      .from('profiles')
      .select('id, email, display_name, role, standing')
      .eq('id', userId)
      .maybeSingle();
    return {
      data: (data as OwnerProfileRecord | null) ?? null,
      error: error ? { code: error.code, message: error.message } : null,
    };
  },
  writeAuditLog,
  extractRequestIp,
};

export async function handleOwnerLogin(
  req: NextRequest,
  deps: OwnerLoginDeps = defaultOwnerLoginDeps
): Promise<NextResponse> {
  if (!deps.isOriginAllowed(req)) {
    return NextResponse.json(
      { error: 'FORBIDDEN_ORIGIN', message: 'Cross-origin authentication request rejected.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (!deps.isSupabaseAdminConfigured()) {
    return NextResponse.json(
      {
        error: 'BACKEND_NOT_CONNECTED',
        message: 'Supabase authentication is not configured yet on this deployment.',
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = ownerSignInPreviewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid credentials format.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const authAttempt = await deps.signInWithPassword(parsed.data.email, parsed.data.password);

  if (authAttempt.error || !authAttempt.user) {
    return NextResponse.json(
      { error: 'UNAUTHORIZED', message: 'Invalid Owner email or password.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const serviceLookup = await deps.lookupProfileByService(authAttempt.user.id);

  if (serviceLookup.error) {
    console.error('[auth/login] Service profile lookup failed', {
      code: serviceLookup.error.code ?? null,
      message: serviceLookup.error.message ?? 'unknown',
    });
    await authAttempt.signOut();
    return NextResponse.json(
      {
        error: 'PROFILE_LOOKUP_FAILED',
        message:
          'Unable to verify Owner profile due to a server Supabase configuration or database error.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  let profile = serviceLookup.data;

  // Detect a misconfigured non-privileged SUPABASE_SERVICE_ROLE_KEY (e.g. anon/publishable key):
  // RLS on public.profiles allows `authenticated` to read its own row, whereas `anon` gets 0 rows with no error.
  if (!profile) {
    const ownLookup = await authAttempt.lookupOwnProfile(authAttempt.user.id);
    if (ownLookup.data) {
      console.error(
        '[auth/login] SUPABASE_SERVICE_ROLE_KEY returned no profile row while authenticated session read succeeded — verify SUPABASE_SERVICE_ROLE_KEY is the project service_role/secret key.'
      );
      await authAttempt.signOut();
      return NextResponse.json(
        {
          error: 'SERVER_CONFIG_ERROR',
          message:
            'Server configuration error: SUPABASE_SERVICE_ROLE_KEY lacks permission to read Owner profiles.',
        },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }
    profile = null;
  }

  const pinnedOwnerId = deps.getPinnedOwnerUserId();
  const decision = evaluateOwnerAuthorization({
    userId: authAttempt.user.id,
    profile,
    pinnedOwnerId,
  });

  if (!decision.authorized) {
    console.warn('[auth/login] Owner authorization denied', {
      reason: decision.reason,
      userId: authAttempt.user.id,
      profileRole: profile?.role ?? null,
      profileStanding: profile?.standing ?? null,
      hasPinnedOwnerId: Boolean(pinnedOwnerId),
    });
    await authAttempt.signOut();
    return NextResponse.json(
      {
        error: 'FORBIDDEN',
        message: 'This account is not authorized as the Social Vault Owner.',
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const verifiedProfile = profile!;

  await deps.writeAuditLog({
    actorUserId: verifiedProfile.id,
    category: 'auth',
    action: 'owner.signed_in',
    targetEntity: `profile:${verifiedProfile.id}`,
    sensitivity: 'elevated',
    ipAddress: deps.extractRequestIp(req),
  });

  return NextResponse.json(
    {
      ok: true,
      owner: {
        userId: verifiedProfile.id,
        email: verifiedProfile.email ?? authAttempt.user.email ?? '',
        displayName: verifiedProfile.display_name ?? 'Marketplace Owner',
      },
    },
    { headers: NO_STORE_HEADERS }
  );
}
