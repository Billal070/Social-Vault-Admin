import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { CATEGORY_IMAGE_BUCKET } from '@/lib/server/category-media';
import {
  PRODUCT_IMAGE_EXTENSIONS,
  validateProductImage,
} from '@/lib/server/product-media';

const uuidSchema = z.string().uuid();

/** Owner-only upload/replace of a category image (multipart `file`). */
export async function POST(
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

  const service = createSupabaseServiceClient();
  const { data: existing } = await service
    .from('categories')
    .select('id, image_path')
    .eq('id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Category not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Select an image to upload.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  // Shared PNG/JPG/WebP validation: size, declared MIME and real file signature.
  const check = validateProductImage(file, bytes);
  if (!check.ok) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: check.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const objectPath = `${id}/${crypto.randomUUID()}.${PRODUCT_IMAGE_EXTENSIONS[check.contentType]}`;
  const { error: uploadError } = await service.storage
    .from(CATEGORY_IMAGE_BUCKET)
    .upload(objectPath, bytes, { contentType: check.contentType, upsert: false });

  if (uploadError) {
    return NextResponse.json(
      { error: 'STORAGE_ERROR', message: 'Could not store the image. Please try again.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const { data, error } = await service
    .from('categories')
    .update({ image_path: objectPath })
    .eq('id', id)
    .select('id, image_path')
    .single();

  if (error || !data) {
    await service.storage.from(CATEGORY_IMAGE_BUCKET).remove([objectPath]);
    return NextResponse.json(
      { error: 'DB_ERROR', message: error?.message ?? 'Failed to save the image.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (existing.image_path && existing.image_path !== objectPath) {
    await service.storage.from(CATEGORY_IMAGE_BUCKET).remove([existing.image_path]);
  }

  const { data: signed } = await service.storage
    .from(CATEGORY_IMAGE_BUCKET)
    .createSignedUrl(objectPath, 3600);

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'category.image_updated',
    targetEntity: `category:${id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: { replaced: Boolean(existing.image_path) },
  });

  return NextResponse.json(
    {
      ok: true,
      data: { imagePath: objectPath, imageUrl: signed?.signedUrl ?? null },
    },
    { headers: NO_STORE_HEADERS }
  );
}

/** Owner-only removal of the custom category image (icon remains). */
export async function DELETE(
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

  const service = createSupabaseServiceClient();
  const { data: existing } = await service
    .from('categories')
    .select('id, image_path')
    .eq('id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Category not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const { error } = await service
    .from('categories')
    .update({ image_path: null })
    .eq('id', id);

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (existing.image_path) {
    await service.storage.from(CATEGORY_IMAGE_BUCKET).remove([existing.image_path]);
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'category.image_removed',
    targetEntity: `category:${id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: { hadImage: Boolean(existing.image_path) },
  });

  return NextResponse.json(
    { ok: true, data: { imagePath: null, imageUrl: null } },
    { headers: NO_STORE_HEADERS }
  );
}
