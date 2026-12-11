import { NextRequest, NextResponse } from 'next/server';
import { ownerSignInPreviewSchema } from '@/lib/schemas/admin';
import { isSupabaseAdminConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient, createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { isOriginAllowed, NO_STORE_HEADERS } from '@/lib/server/auth';

export async function POST(req: NextRequest) {
  if (!isOriginAllowed(req)) {
    return NextResponse.json(
      { error: 'FORBIDDEN_ORIGIN', message: 'Cross-origin authentication request rejected.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (!isSupabaseAdminConfigured()) {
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
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error || !data.user) {
    return NextResponse.json(
      { error: 'UNAUTHORIZED', message: 'Invalid Owner email or password.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const pinnedOwnerId = process.env.OWNER_USER_ID?.trim();
  const service = createSupabaseServiceClient();
  const { data: profile } = await service
    .from('profiles')
    .select('id, email, display_name, role, standing')
    .eq('id', data.user.id)
    .maybeSingle();

  const isValidOwner =
    profile &&
    profile.role === 'owner' &&
    profile.standing === 'active' &&
    (!pinnedOwnerId || profile.id === pinnedOwnerId);

  if (!isValidOwner) {
    await supabase.auth.signOut();
    return NextResponse.json(
      {
        error: 'FORBIDDEN',
        message: 'This account is not authorized as the Social Vault Owner.',
      },
      { status: 403, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  await writeAuditLog({
    actorUserId: profile.id as string,
    category: 'auth',
    action: 'owner.signed_in',
    targetEntity: `profile:${profile.id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
  });

  return NextResponse.json(
    {
      ok: true,
      owner: {
        userId: profile.id,
        email: profile.email,
        displayName: profile.display_name,
      },
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
