import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { announcementUpdateSchema } from '@/lib/schemas/admin';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

const uuidSchema = z.string().uuid();

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid announcement ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = announcementUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid announcement update.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('announcements')
    .update({ is_published: parsed.data.isPublished })
    .eq('id', id)
    .select('*')
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!data) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Announcement not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'settings',
    action: 'announcement.publication_updated',
    targetEntity: `announcement:${data.id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: { title: data.title, isPublished: Boolean(data.is_published) },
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
    { headers: NO_STORE_HEADERS }
  );
}
