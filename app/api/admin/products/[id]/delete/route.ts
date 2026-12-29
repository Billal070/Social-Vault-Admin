import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { PRODUCT_IMAGE_BUCKET } from '@/lib/server/product-media';
import type { ProductDeleteEligibility } from '@/lib/types/admin';

const uuidSchema = z.string().uuid();

function mapRpcError(error: { message?: string } | null): { status: number; message: string } {
  const message = error?.message ?? 'Product deletion failed.';
  if (message.includes('Product not found')) {
    return { status: 404, message: 'Product listing not found.' };
  }
  if (message.includes('Deletion blocked') || message.includes('fulfillment job')) {
    return { status: 409, message };
  }
  if (message.includes('does not match')) {
    return { status: 400, message };
  }
  return { status: 400, message };
}

/** Owner-only eligibility report for the delete confirmation dialog. */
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
  const { data, error } = await service.rpc('owner_get_product_delete_eligibility', {
    p_product_id: id,
  });

  if (error || !data) {
    const mapped = mapRpcError(error);
    return NextResponse.json(
      { error: 'DB_ERROR', message: mapped.message },
      { status: mapped.status, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    { ok: true, data: data as ProductDeleteEligibility },
    { headers: NO_STORE_HEADERS }
  );
}

/**
 * Owner-only permanent delete. The database RPC re-verifies every protected
 * dependency inside a locked transaction (order_items, vault_items,
 * inventory_sync_sources, active fulfillment jobs) and writes the audit row
 * atomically with the delete. Storage files are removed only AFTER the
 * database deletion has succeeded, and a cleanup failure never fails the
 * request (the rows are already gone; leftover files are harmless orphans).
 */
export async function DELETE(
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

  const body = (await req.json().catch(() => null)) as { confirmTitle?: unknown } | null;
  const confirmTitle =
    typeof body?.confirmTitle === 'string' ? body.confirmTitle.trim() : '';
  if (!confirmTitle) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: 'Type the exact product name to confirm permanent deletion.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();

  // Fast pre-check for a clean 400 before touching the RPC. The RPC re-checks
  // the title under the row lock, so this cannot bypass anything.
  const { data: product } = await service
    .from('products')
    .select('title')
    .eq('id', id)
    .maybeSingle();

  if (!product) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Product listing not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  if (product.title !== confirmTitle) {
    return NextResponse.json(
      {
        error: 'CONFIRMATION_MISMATCH',
        message: 'The typed product name does not match. Permanent deletion was not performed.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { data: deleted, error: deleteError } = await service.rpc('owner_delete_product', {
    p_product_id: id,
    p_actor_user_id: auth.owner.userId,
    p_expected_title: confirmTitle,
  });

  if (deleteError || !deleted) {
    const mapped = mapRpcError(deleteError);
    return NextResponse.json(
      { error: mapped.status === 409 ? 'DELETION_BLOCKED' : 'DB_ERROR', message: mapped.message },
      { status: mapped.status, headers: NO_STORE_HEADERS }
    );
  }

  const removedImagePaths = Array.isArray(deleted.removedImagePaths)
    ? (deleted.removedImagePaths as string[])
    : [];

  if (removedImagePaths.length > 0) {
    try {
      await service.storage.from(PRODUCT_IMAGE_BUCKET).remove(removedImagePaths);
    } catch (storageError) {
      // Rows and audit are already committed. Never fail the response for a
      // best-effort file cleanup; report it so the Owner knows.
      console.error('[products:delete] storage cleanup failed', {
        productId: id,
        count: removedImagePaths.length,
        message: storageError instanceof Error ? storageError.message : 'unknown',
      });
    }
  }

  return NextResponse.json(
    { ok: true, data: { removedImagePaths } },
    { headers: NO_STORE_HEADERS }
  );
}
