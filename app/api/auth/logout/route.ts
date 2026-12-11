import { NextRequest, NextResponse } from 'next/server';
import { isSupabaseAdminConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { isOriginAllowed, NO_STORE_HEADERS } from '@/lib/server/auth';

export async function POST(req: NextRequest) {
  if (!isOriginAllowed(req)) {
    return NextResponse.json(
      { error: 'FORBIDDEN_ORIGIN', message: 'Cross-origin logout request rejected.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { ok: true, configured: false },
      { headers: NO_STORE_HEADERS }
    );
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  await supabase.auth.signOut();

  if (user) {
    try {
      await writeAuditLog({
        actorUserId: user.id,
        category: 'auth',
        action: 'owner.signed_out',
        targetEntity: `profile:${user.id}`,
        sensitivity: 'standard',
        ipAddress: extractRequestIp(req),
      });
    } catch {
      // Do not block sign-out on audit failure
    }
  }

  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
