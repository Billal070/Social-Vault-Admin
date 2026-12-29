import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import type { CleanupOperation } from '@/lib/types/clear-data';

/** Owner-only cleanup operation history (protected from testing resets). */
export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const service = createSupabaseServiceClient();
  const { data, error } = await service.rpc('owner_data_cleanup_list', { p_limit: 25 });

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message || 'Unable to load cleanup history.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    { ok: true, data: (data ?? []) as CleanupOperation[] },
    { headers: NO_STORE_HEADERS }
  );
}
