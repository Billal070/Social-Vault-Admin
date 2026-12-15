import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { loadProductImages, loadProductSpecs } from '@/lib/server/product-media';

const uuidSchema = z.string().uuid();

/** Owner-only media content for one product (images + specifications). */
export async function GET(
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
  const { data: product } = await service
    .from('products')
    .select('id')
    .eq('id', id)
    .maybeSingle();

  if (!product) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Product listing not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const [images, specs] = await Promise.all([
    loadProductImages(service, id),
    loadProductSpecs(service, id),
  ]);

  return NextResponse.json({ images, specs }, { headers: NO_STORE_HEADERS });
}
