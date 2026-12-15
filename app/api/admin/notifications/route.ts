import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import type { AdminNotification } from '@/lib/types/admin';

function mapRow(row: Record<string, unknown>): AdminNotification {
  return {
    id: row.id as string,
    eventType: row.event_type as string,
    title: row.title as string,
    message: (row.message as string) ?? '',
    severity: (row.severity as AdminNotification['severity']) ?? 'info',
    recordType: (row.record_type as string | null) ?? null,
    recordId: (row.record_id as string | null) ?? null,
    href: row.href as string,
    readAt: (row.read_at as string | null) ?? null,
    createdAt: row.created_at as string,
  };
}

/** Owner-only persistent Admin notification history. */
export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const limitParam = Number(req.nextUrl.searchParams.get('limit') ?? 20);
  const offsetParam = Number(req.nextUrl.searchParams.get('offset') ?? 0);
  const limit = Number.isFinite(limitParam) ? Math.min(Math.max(Math.trunc(limitParam), 1), 50) : 20;
  const offset = Number.isFinite(offsetParam) ? Math.max(Math.trunc(offsetParam), 0) : 0;

  const service = createSupabaseServiceClient();
  const [listRes, unreadRes] = await Promise.all([
    service
      .from('admin_notifications')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1),
    service
      .from('admin_notifications')
      .select('id', { count: 'exact', head: true })
      .is('read_at', null),
  ]);

  if (listRes.error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: listRes.error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const totalCount = listRes.count ?? 0;
  const nextOffset = offset + limit < totalCount ? offset + limit : null;

  return NextResponse.json(
    {
      items: ((listRes.data ?? []) as Record<string, unknown>[]).map(mapRow),
      unreadCount: unreadRes.count ?? 0,
      totalCount,
      nextOffset,
    },
    { headers: NO_STORE_HEADERS }
  );
}

const readSchema = z.union([
  z.object({ id: z.string().uuid() }),
  z.object({ all: z.literal(true) }),
]);

/** Owner-only mark-as-read (single notification or all). */
export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = readSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid notification request.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const query = service
    .from('admin_notifications')
    .update({ read_at: new Date().toISOString() })
    .is('read_at', null);

  const { error } =
    'all' in parsed.data ? await query : await query.eq('id', parsed.data.id);

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
