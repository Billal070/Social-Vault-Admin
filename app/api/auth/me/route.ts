import { NextResponse } from 'next/server';
import {
  evaluateOwnerAuthorization,
  NO_STORE_HEADERS,
  type OwnerProfileRecord,
} from '@/lib/server/auth-helpers';
import { getPinnedOwnerUserId, isSupabaseAdminConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient, createSupabaseServiceClient } from '@/lib/supabase/server';

export async function GET() {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { configured: false, authenticated: false, owner: null },
      { headers: NO_STORE_HEADERS }
    );
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { configured: true, authenticated: false, owner: null },
      { headers: NO_STORE_HEADERS }
    );
  }

  const pinnedOwnerId = getPinnedOwnerUserId();
  const service = createSupabaseServiceClient();
  const { data: profile, error: profileError } = await service
    .from('profiles')
    .select('id, email, display_name, role, standing')
    .eq('id', user.id)
    .maybeSingle();

  if (profileError) {
    console.error('[auth/me] Service profile lookup failed', {
      code: profileError.code ?? null,
      message: profileError.message ?? 'unknown',
    });
    return NextResponse.json(
      { configured: true, authenticated: false, owner: null },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const decision = evaluateOwnerAuthorization({
    userId: user.id,
    profile: (profile as OwnerProfileRecord | null) ?? null,
    pinnedOwnerId,
  });

  if (!decision.authorized) {
    return NextResponse.json(
      { configured: true, authenticated: false, owner: null },
      { headers: NO_STORE_HEADERS }
    );
  }

  const verifiedProfile = profile as OwnerProfileRecord;

  return NextResponse.json(
    {
      configured: true,
      authenticated: true,
      owner: {
        userId: verifiedProfile.id,
        email: verifiedProfile.email || user.email || '',
        displayName: verifiedProfile.display_name || 'Marketplace Owner',
      },
    },
    { headers: NO_STORE_HEADERS }
  );
}
