import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { createSupabaseServerClient } from '@/lib/supabase/server';

/**
 * Revokes every Owner session except the current one.
 * The current browser session is intentionally kept signed in.
 */
export async function DELETE(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signOut({ scope: 'others' });
  if (error) {
    return NextResponse.json(
      { error: 'SIGNOUT_FAILED', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'auth',
    action: 'owner.other_sessions_revoked',
    targetEntity: `profile:${auth.owner.userId}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
  });

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
