import { NextResponse } from 'next/server';
import { isSupabaseAdminConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient, createSupabaseServiceClient } from '@/lib/supabase/server';

export async function GET() {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { configured: false, authenticated: false, owner: null },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { configured: true, authenticated: false, owner: null },
      { headers: { 'Cache-Control': 'no-store' } }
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
      { headers: { 'Cache-Control': 'no-store' } }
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
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
