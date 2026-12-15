import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import {
  PRODUCT_IMAGE_BUCKET,
  PRODUCT_IMAGE_EXTENSIONS,
  validateProductImage,
} from '@/lib/server/product-media';

const uuidSchema = z.string().uuid();

/** Owner-only replacement of one image file, keeping its gallery position. */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string; imageId: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id, imageId } = await context.params;
  if (!uuidSchema.safeParse(id).success || !uuidSchema.safeParse(imageId).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid product image.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data: existing } = await service
    .from('product_images')
    .select('id, storage_path, product_id')
    .eq('id', imageId)
    .eq('product_id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Product image not found.' },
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
  const check = validateProductImage(file, bytes);
  if (!check.ok) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: check.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const objectPath = `${id}/${crypto.randomUUID()}.${PRODUCT_IMAGE_EXTENSIONS[check.contentType]}`;
  const { error: uploadError } = await service.storage
    .from(PRODUCT_IMAGE_BUCKET)
    .upload(objectPath, bytes, { contentType: check.contentType, upsert: false });

  if (uploadError) {
    return NextResponse.json(
      { error: 'STORAGE_ERROR', message: 'Could not store the image. Please try again.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const { data, error } = await service
    .from('product_images')
    .update({ storage_path: objectPath })
    .eq('id', imageId)
    .eq('product_id', id)
    .select('*')
    .single();

  if (error || !data) {
    await service.storage.from(PRODUCT_IMAGE_BUCKET).remove([objectPath]);
    return NextResponse.json(
      { error: 'DB_ERROR', message: error?.message ?? 'Failed to replace the image.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  // Only after the row points at the new file.
  await service.storage.from(PRODUCT_IMAGE_BUCKET).remove([existing.storage_path as string]);

  const { data: signed } = await service.storage
    .from(PRODUCT_IMAGE_BUCKET)
    .createSignedUrl(objectPath, 3600);

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'product.image_replaced',
    targetEntity: `product:${id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: { imageId },
  });

  return NextResponse.json(
    {
      ok: true,
      data: {
        id: data.id,
        productId: data.product_id,
        storagePath: data.storage_path,
        altText: data.alt_text,
        sortOrder: Number(data.sort_order),
        isPrimary: Boolean(data.is_primary),
        url: signed?.signedUrl ?? null,
        createdAt: data.created_at,
      },
    },
    { headers: NO_STORE_HEADERS }
  );
}

/** Owner-only removal of one image and its stored file. */
export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string; imageId: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id, imageId } = await context.params;
  if (!uuidSchema.safeParse(id).success || !uuidSchema.safeParse(imageId).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid product image.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data: existing } = await service
    .from('product_images')
    .select('id, storage_path, is_primary')
    .eq('id', imageId)
    .eq('product_id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Product image not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const { error } = await service
    .from('product_images')
    .delete()
    .eq('id', imageId)
    .eq('product_id', id);

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  // Promote the next image so a gallery with images always has a cover.
  if (existing.is_primary) {
    const { data: nextRow } = await service
      .from('product_images')
      .select('id')
      .eq('product_id', id)
      .order('sort_order', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (nextRow) {
      await service
        .from('product_images')
        .update({ is_primary: true })
        .eq('id', nextRow.id)
        .eq('product_id', id);
    }
  }

  await service.storage.from(PRODUCT_IMAGE_BUCKET).remove([existing.storage_path as string]);

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'product.image_removed',
    targetEntity: `product:${id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: { imageId, wasPrimary: Boolean(existing.is_primary) },
  });

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
