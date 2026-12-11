import { NextRequest, NextResponse } from 'next/server';
import { announcementFormSchema } from '@/lib/schemas/admin';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('announcements')
    .select('*')
    .order('updated_at', { ascending: false });

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const items = (data ?? []).map((row) => ({
    id: row.id as string,
    title: row.title as string,
    message: row.message as string,
    tone: row.tone as 'info' | 'notice' | 'maintenance',
    isPublished: Boolean(row.is_published),
    updatedAt: row.updated_at as string,
  }));

  return NextResponse.json(
    {
      items,
      totalCount: items.length,
      meta: { backendStatus: 'connected', fetchedAt: new Date().toISOString() },
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = announcementFormSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid announcement values.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const v = parsed.data;
  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('announcements')
    .insert({
      title: v.title,
      message: v.message,
      tone: v.tone,
      is_published: v.isPublished,
      created_by: auth.owner.userId,
    })
    .select('*')
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error?.message ?? 'Failed to publish announcement.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'settings',
    action: 'announcement.created',
    targetEntity: `announcement:${data.id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: { isPublished: data.is_published, tone: data.tone },
  });

  return NextResponse.json(
    {
      ok: true,
      data: {
        id: data.id,
        title: data.title,
        message: data.message,
        tone: data.tone,
        isPublished: Boolean(data.is_published),
        updatedAt: data.updated_at,
      },
    },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
