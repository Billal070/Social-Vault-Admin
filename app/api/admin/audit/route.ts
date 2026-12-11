import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const search = req.nextUrl.searchParams.get('search')?.trim().toLowerCase() ?? '';
  const category = req.nextUrl.searchParams.get('category')?.trim() ?? 'all';

  const service = createSupabaseServiceClient();
  let query = service
    .from('audit_logs')
    .select('id, category, action, target_entity, sensitivity, ip_address, created_at')
    .order('created_at', { ascending: false })
    .limit(250);

  if (category && category !== 'all') {
    query = query.eq('category', category);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  let items = (data ?? []).map((row) => ({
    id: row.id as string,
    category: row.category as
      | 'auth'
      | 'vault_access'
      | 'crypto_finance'
      | 'orders'
      | 'catalog'
      | 'settings',
    action: row.action as string,
    targetEntity: row.target_entity as string,
    sensitivity: row.sensitivity as 'standard' | 'elevated' | 'critical',
    ipAddress: (row.ip_address as string | null) ?? null,
    createdAt: row.created_at as string,
  }));

  if (search) {
    items = items.filter(
      (log) =>
        log.action.toLowerCase().includes(search) ||
        log.targetEntity.toLowerCase().includes(search) ||
        (log.ipAddress ?? '').toLowerCase().includes(search)
    );
  }

  return NextResponse.json(
    {
      items,
      totalCount: items.length,
      meta: { backendStatus: 'connected', fetchedAt: new Date().toISOString() },
    },
    { headers: NO_STORE_HEADERS }
  );
}
