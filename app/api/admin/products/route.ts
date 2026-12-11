import { NextRequest, NextResponse } from 'next/server';
import { productFormSchema } from '@/lib/schemas/admin';
import { parseUsdToCents, toSlug } from '@/lib/format/currency';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const search = req.nextUrl.searchParams.get('search')?.trim().toLowerCase() ?? '';
  const status = req.nextUrl.searchParams.get('status')?.trim() ?? 'all';

  const service = createSupabaseServiceClient();
  let query = service
    .from('products')
    .select(
      'id, title, slug, category_id, platform_name, price_usd_cents, fulfillment_mode, warranty_hours, status, buyer_summary, updated_at, categories!inner(name), product_internal_configs(internal_fulfillment_note)'
    )
    .order('updated_at', { ascending: false });

  if (status && status !== 'all') {
    query = query.eq('status', status);
  }

  const [productsRes, stockRes] = await Promise.all([
    query,
    service.from('vault_items').select('product_id').eq('status', 'available'),
  ]);

  if (productsRes.error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: productsRes.error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const stockCounts = new Map<string, number>();
  for (const row of stockRes.data ?? []) {
    const pid = String(row.product_id);
    stockCounts.set(pid, (stockCounts.get(pid) ?? 0) + 1);
  }

  let items = (productsRes.data ?? []).map((row) => {
    const cat = Array.isArray(row.categories) ? row.categories[0] : row.categories;
    const cfg = Array.isArray(row.product_internal_configs)
      ? row.product_internal_configs[0]
      : row.product_internal_configs;

    return {
      id: row.id as string,
      title: row.title as string,
      slug: row.slug as string,
      categoryId: row.category_id as string,
      categoryName: (cat as { name?: string } | null)?.name ?? 'Uncategorized',
      platformName: row.platform_name as string,
      priceUsdCents: Number(row.price_usd_cents),
      fulfillmentMode: row.fulfillment_mode as 'credential_vault' | 'private_file' | 'combined',
      warrantyHours: Number(row.warranty_hours),
      availableStockCount: stockCounts.get(String(row.id)) ?? 0,
      status: row.status as 'active' | 'draft' | 'out_of_stock' | 'archived',
      buyerSummary: row.buyer_summary as string,
      internalFulfillmentNote:
        (cfg as { internal_fulfillment_note?: string } | null)?.internal_fulfillment_note ?? '',
      updatedAt: row.updated_at as string,
    };
  });

  if (search) {
    items = items.filter(
      (p) =>
        p.title.toLowerCase().includes(search) ||
        p.slug.toLowerCase().includes(search) ||
        p.categoryName.toLowerCase().includes(search) ||
        p.platformName.toLowerCase().includes(search)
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

export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = productFormSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid product data.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const v = parsed.data;
  const priceUsdCents = parseUsdToCents(v.priceUsd);
  if (!priceUsdCents || priceUsdCents <= 0) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Product price must be greater than $0.00 USD.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();

  // Resolve existing category using strictly parameterized filters (never interpolating into .or())
  const catSlug = toSlug(v.categoryName);
  let categoryId: string | null = null;

  if (catSlug) {
    const { data: bySlug } = await service
      .from('categories')
      .select('id')
      .eq('slug', catSlug)
      .maybeSingle();
    if (bySlug?.id) {
      categoryId = bySlug.id as string;
    }
  }

  if (!categoryId) {
    const { data: byName } = await service
      .from('categories')
      .select('id')
      .ilike('name', v.categoryName)
      .limit(1)
      .maybeSingle();
    if (byName?.id) {
      categoryId = byName.id as string;
    }
  }

  if (!categoryId) {
    const { data: createdCat, error: catErr } = await service
      .from('categories')
      .insert({
        name: v.categoryName,
        slug: catSlug || `cat-${Date.now()}`,
        platform_name: v.platformName,
        description: `${v.platformName} digital inventory category`,
        default_credential_template: 'fb-standard-4',
        is_visible: true,
      })
      .select('id')
      .single();

    if (catErr || !createdCat?.id) {
      return NextResponse.json(
        { error: 'DB_ERROR', message: catErr?.message ?? 'Failed to resolve category.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    categoryId = createdCat.id as string;
  }

  const { data: product, error: prodErr } = await service
    .from('products')
    .insert({
      category_id: categoryId,
      title: v.title,
      slug: v.slug,
      platform_name: v.platformName,
      price_usd_cents: priceUsdCents,
      fulfillment_mode: v.fulfillmentMode,
      warranty_hours: v.warrantyHours,
      status: v.status,
      buyer_summary: v.buyerSummary,
    })
    .select('*')
    .single();

  if (prodErr || !product) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: prodErr?.message ?? 'Failed to create product.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  // Keep internal fulfillment notes isolated in Owner-only product_internal_configs
  const { error: cfgErr } = await service.from('product_internal_configs').upsert({
    product_id: product.id,
    internal_fulfillment_note: v.internalFulfillmentNote ?? '',
  });
  if (cfgErr) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: cfgErr.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'product.created',
    targetEntity: `product:${product.id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: { slug: product.slug, priceUsdCents, platformName: product.platform_name },
  });

  return NextResponse.json(
    {
      ok: true,
      data: {
        id: product.id,
        title: product.title,
        slug: product.slug,
        categoryId,
        categoryName: v.categoryName,
        platformName: product.platform_name,
        priceUsdCents,
        fulfillmentMode: product.fulfillment_mode,
        warrantyHours: Number(product.warranty_hours),
        availableStockCount: 0,
        status: product.status,
        buyerSummary: product.buyer_summary,
        internalFulfillmentNote: v.internalFulfillmentNote ?? '',
        updatedAt: product.updated_at,
      },
    },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
