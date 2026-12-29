import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import type { CleanupPreview } from '@/lib/types/clear-data';

const categorySchema = z.enum([
  'buyer_accounts',
  'products',
  'orders',
  'wallet',
  'deposits',
  'support',
  'notifications',
  'fulfillment',
  'coupons',
  'audit_logs',
]);

const bodySchema = z.object({
  categories: z.array(categorySchema).min(1),
});

/**
 * Read-only Dry Run. Runs real database count/manifest queries; performs no
 * mutations and removes no Storage or Auth records.
 */
export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const json = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Select at least one cleanup category.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data, error } = await service.rpc('owner_data_cleanup_preview', {
    p_categories: parsed.data.categories,
  });

  if (error || !data) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error?.message ?? 'Dry Run failed.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    { ok: true, data: data as CleanupPreview },
    { headers: NO_STORE_HEADERS }
  );
}
