import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';

/**
 * Safe masked-only Credential Vault list endpoint.
 * Intentionally NEVER joins or reads public.vault_item_secrets.
 */
export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const search = req.nextUrl.searchParams.get('search')?.trim().toLowerCase() ?? '';
  const status = req.nextUrl.searchParams.get('status')?.trim() ?? 'all';
  const sourceType = req.nextUrl.searchParams.get('sourceType')?.trim() ?? 'all';

  const service = createSupabaseServiceClient();
  let query = service
    .from('vault_items')
    .select(
      'id, product_id, batch_code, source_type, status, masked_identifier, last_audited_at, created_at, products!inner(title)'
    )
    .order('created_at', { ascending: false })
    .limit(200);

  if (status && status !== 'all') {
    query = query.eq('status', status);
  }
  if (sourceType && sourceType !== 'all') {
    query = query.eq('source_type', sourceType);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  let items = (data ?? []).map((row) => {
    const prod = Array.isArray(row.products) ? row.products[0] : row.products;
    return {
      id: row.id as string,
      productId: row.product_id as string,
      productTitle: (prod as { title?: string } | null)?.title ?? 'Unknown Product',
      batchCode: row.batch_code as string,
      sourceType: row.source_type as 'manual_batch' | 'google_sheets',
      hasPrivateDeliveryFile: row.status === 'delivered',
      status: row.status as 'available' | 'reserved' | 'delivered' | 'quarantined',
      maskedIdentifier: row.masked_identifier as string,
      lastAuditedAt: (row.last_audited_at as string | null) ?? null,
      createdAt: row.created_at as string,
    };
  });

  if (search) {
    items = items.filter(
      (item) =>
        item.productTitle.toLowerCase().includes(search) ||
        item.batchCode.toLowerCase().includes(search) ||
        item.maskedIdentifier.toLowerCase().includes(search)
    );
  }

  return NextResponse.json(
    {
      items,
      totalCount: items.length,
      meta: { backendStatus: 'connected', fetchedAt: new Date().toISOString() },
    },
    { headers: NO_STORE_HEADERS }
  );
}
