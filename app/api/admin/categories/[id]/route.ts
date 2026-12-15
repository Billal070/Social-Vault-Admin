import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { categoryFormSchema } from '@/lib/schemas/admin';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { CATEGORY_IMAGE_BUCKET } from '@/lib/server/category-media';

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
      { error: 'VALIDATION_ERROR', message: 'Invalid category ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = categoryFormSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid category data.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const v = parsed.data;
  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('categories')
    .update({
      name: v.name,
      slug: v.slug,
      platform_name: v.platformName,
      description: v.description,
      default_credential_template: v.defaultCredentialTemplate,
      icon: v.icon,
      sort_order: v.sortOrder,
      is_visible: v.isVisible,
    })
    .eq('id', id)
    .select('*, products(id)')
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!data) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Category not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'category.updated',
    targetEntity: `category:${data.id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: {
      slug: data.slug,
      platformName: data.platform_name,
      isVisible: Boolean(data.is_visible),
    },
  });

  let imageUrl: string | null = null;
  if (data.image_path) {
    const { data: signed } = await service.storage
      .from(CATEGORY_IMAGE_BUCKET)
      .createSignedUrl(data.image_path as string, 3600);
    imageUrl = signed?.signedUrl ?? null;
  }

  return NextResponse.json(
    {
      ok: true,
      data: {
        id: data.id,
        name: data.name,
        slug: data.slug,
        platformName: data.platform_name,
        description: data.description,
        defaultCredentialTemplate: data.default_credential_template,
        sortOrder: Number(data.sort_order),
        isVisible: Boolean(data.is_visible),
        productCount: Array.isArray(data.products) ? data.products.length : 0,
        createdAt: data.created_at,
        icon: data.icon ?? null,
        imagePath: data.image_path ?? null,
        imageUrl,
      },
    },
    { headers: NO_STORE_HEADERS }
  );
}
