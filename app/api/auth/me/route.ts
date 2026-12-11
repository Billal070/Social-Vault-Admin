import { NextResponse } from 'next/server';
import { NO_STORE_HEADERS } from '@/lib/server/auth-helpers';
import { isSupabaseAdminConfigured } from '@/lib/supabase/config';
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

  const pinnedOwnerId = process.env.OWNER_USER_ID?.trim();
  const service = createSupabaseServiceClient();
  const { data: profile } = await service
    .from('profiles')
    .select('id, email, display_name, role, standing')
    .eq('id', user.id)
    .maybeSingle();

  if (
    !profile ||
    profile.role !== 'owner' ||
    profile.standing !== 'active' ||
    (pinnedOwnerId && profile.id !== pinnedOwnerId)
  ) {
    return NextResponse.json(
      { configured: true, authenticated: false, owner: null },
      { headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    {
      configured: true,
      authenticated: true,
      owner: {
        userId: profile.id,
        email: profile.email,
        displayName: profile.display_name,
      },
    },
    { headers: NO_STORE_HEADERS }
  );
}
