import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import {
  PRODUCT_IMAGE_BUCKET,
  PRODUCT_IMAGE_EXTENSIONS,
  loadProductImages,
  validateProductImage,
} from '@/lib/server/product-media';

const uuidSchema = z.string().uuid();

async function requireProduct(id: string, service: ReturnType<typeof createSupabaseServiceClient>) {
  const { data } = await service.from('products').select('id').eq('id', id).maybeSingle();
  return Boolean(data);
}

/** Owner-only upload of one product image (multipart `file`, optional `alt`). */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid product ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  if (!(await requireProduct(id, service))) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Product listing not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  const altText = String(form?.get('alt') ?? '').trim().slice(0, 200);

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

  const [{ data: lastRow }, { data: primaryRow }] = await Promise.all([
    service
      .from('product_images')
      .select('sort_order')
      .eq('product_id', id)
      .order('sort_order', { ascending: false })
      .limit(1)
      .maybeSingle(),
    service
      .from('product_images')
      .select('id')
      .eq('product_id', id)
      .eq('is_primary', true)
      .maybeSingle(),
  ]);

  const { data, error } = await service
    .from('product_images')
    .insert({
      product_id: id,
      storage_path: objectPath,
      alt_text: altText,
      sort_order: lastRow ? Number(lastRow.sort_order) + 1 : 0,
      is_primary: !primaryRow,
    })
    .select('*')
    .single();

  if (error || !data) {
    await service.storage.from(PRODUCT_IMAGE_BUCKET).remove([objectPath]);
    return NextResponse.json(
      { error: 'DB_ERROR', message: error?.message ?? 'Failed to save the image.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { data: signed } = await service.storage
    .from(PRODUCT_IMAGE_BUCKET)
    .createSignedUrl(objectPath, 3600);

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'product.image_uploaded',
    targetEntity: `product:${id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: { imageId: data.id, isPrimary: Boolean(data.is_primary) },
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
    { status: 201, headers: NO_STORE_HEADERS }
  );
}

const orderSchema = z.object({
  orderedIds: z.array(z.string().uuid()).min(1).max(20),
  primaryId: z.string().uuid(),
});

/** Owner-only reorder + cover selection for one product's gallery. */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid product ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = orderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid gallery ordering.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  if (!(await requireProduct(id, service))) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Product listing not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const { orderedIds, primaryId } = parsed.data;
  if (new Set(orderedIds).size !== orderedIds.length || !orderedIds.includes(primaryId)) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid gallery ordering.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { data: ownedRows } = await service
    .from('product_images')
    .select('id')
    .eq('product_id', id);
  const ownedIds = new Set((ownedRows ?? []).map((row) => row.id as string));

  if (
    ownedIds.size !== orderedIds.length ||
    orderedIds.some((imageId) => !ownedIds.has(imageId))
  ) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'The gallery changed. Reopen the product and try again.' },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  // Clear the current cover first so the partial unique index never conflicts.
  await service.from('product_images').update({ is_primary: false }).eq('product_id', id);

  for (const [index, imageId] of orderedIds.entries()) {
    await service
      .from('product_images')
      .update({ sort_order: index })
      .eq('id', imageId)
      .eq('product_id', id);
  }

  await service
    .from('product_images')
    .update({ is_primary: true })
    .eq('id', primaryId)
    .eq('product_id', id);

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'product.gallery_reordered',
    targetEntity: `product:${id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: { primaryId, count: orderedIds.length },
  });

  return NextResponse.json(
    { ok: true, data: await loadProductImages(service, id) },
    { headers: NO_STORE_HEADERS }
  );
}
