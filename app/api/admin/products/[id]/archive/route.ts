import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';

const uuidSchema = z.string().uuid();

/**
 * Owner-only archive: flips the existing product status to 'archived' through
 * the database RPC (which locks the row and writes the audit entry). Nothing
 * historical is deleted; the Buyer catalog and checkout simply stop offering
 * the product because they only accept active/out_of_stock listings.
 */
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
  const { data, error } = await service.rpc('owner_archive_product', {
    p_product_id: id,
    p_actor_user_id: auth.owner.userId,
  });

  if (error || !data) {
    const message = error?.message ?? 'Product archiving failed.';
    return NextResponse.json(
      { error: 'DB_ERROR', message },
      { status: message.includes('Product not found') ? 404 : 400, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    { ok: true, data: { alreadyArchived: Boolean(data.alreadyArchived) } },
    { headers: NO_STORE_HEADERS }
  );
}
