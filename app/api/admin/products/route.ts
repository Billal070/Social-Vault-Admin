import { NextRequest, NextResponse } from 'next/server';
import { productFormSchema } from '@/lib/schemas/admin';
import { parseUsdToCents, toSlug } from '@/lib/format/currency';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { validateProductDeliveryConfig } from '@/lib/server/delivery-types';
import type { Product } from '@/lib/types/admin';

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const search = req.nextUrl.searchParams.get('search')?.trim().toLowerCase() ?? '';
  const status = req.nextUrl.searchParams.get('status')?.trim() ?? 'all';

  const service = createSupabaseServiceClient();
  let query = service
    .from('products')
    .select(
      'id, title, slug, category_id, platform_name, price_usd_cents, fulfillment_mode, warranty_hours, status, buyer_summary, stock_quantity, low_stock_threshold, updated_at, delivery_enabled, delivery_type_id, categories!inner(name), product_internal_configs(internal_fulfillment_note), delivery_types(id, platform, label, source_sheet_gid, source_sheet_title, template_sheet_gid, template_sheet_title, is_enabled)'
    )
    .order('updated_at', { ascending: false });

  if (status && status !== 'all') {
    query = query.eq('status', status);
  }

  const productsRes = await query;

  if (productsRes.error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: productsRes.error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  let items = (productsRes.data ?? []).map((row) => {
    const cat = Array.isArray(row.categories) ? row.categories[0] : row.categories;
    const cfg = Array.isArray(row.product_internal_configs)
      ? row.product_internal_configs[0]
      : row.product_internal_configs;
    const dt = Array.isArray(row.delivery_types) ? row.delivery_types[0] : row.delivery_types;
    const deliveryType = dt as {
      id?: string;
      platform?: string;
      label?: string;
      source_sheet_gid?: number | string;
      source_sheet_title?: string | null;
      template_sheet_gid?: number | string;
      template_sheet_title?: string | null;
      is_enabled?: boolean;
    } | null;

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
      availableStockCount: Number(row.stock_quantity ?? 0),
      stockQuantity: Number(row.stock_quantity ?? 0),
      lowStockThreshold: Number(row.low_stock_threshold ?? 10),
      status: row.status as 'active' | 'draft' | 'out_of_stock' | 'archived',
      buyerSummary: row.buyer_summary as string,
      internalFulfillmentNote:
        (cfg as { internal_fulfillment_note?: string } | null)?.internal_fulfillment_note ?? '',
      updatedAt: row.updated_at as string,
      deliveryEnabled: Boolean(row.delivery_enabled),
      deliveryTypeId: (row.delivery_type_id as string | null) ?? null,
      deliveryTypeLabel: deliveryType?.label ?? null,
      deliveryPlatform: (deliveryType?.platform as Product['deliveryPlatform']) ?? null,
      deliveryTypeEnabled: deliveryType?.is_enabled ?? null,
      deliverySourceSheetGid:
        deliveryType?.source_sheet_gid != null ? Number(deliveryType.source_sheet_gid) : null,
      deliverySourceSheetTitle: deliveryType?.source_sheet_title ?? null,
      deliveryTemplateSheetGid:
        deliveryType?.template_sheet_gid != null ? Number(deliveryType.template_sheet_gid) : null,
      deliveryTemplateSheetTitle: deliveryType?.template_sheet_title ?? null,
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

  const deliveryEnabled = v.deliveryEnabled ?? false;
  const deliveryTypeId = v.deliveryTypeId?.trim() ? v.deliveryTypeId.trim() : null;
  const deliveryCheck = await validateProductDeliveryConfig(service, {
    deliveryEnabled,
    deliveryTypeId,
  });
  if (!deliveryCheck.ok) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: deliveryCheck.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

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

  const initialStock = Math.max(0, Math.trunc(v.stockQuantity ?? 0));
  const effectiveStatus =
    v.status === 'active' && initialStock === 0 ? 'out_of_stock' : v.status;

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
      status: effectiveStatus,
      buyer_summary: v.buyerSummary,
      stock_quantity: initialStock,
      low_stock_threshold: v.lowStockThreshold,
      delivery_enabled: deliveryEnabled,
      delivery_type_id: deliveryTypeId,
    })
    .select('*')
    .single();

  if (prodErr || !product) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: prodErr?.message ?? 'Failed to create product.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (initialStock > 0) {
    const { error: stockErr } = await service.from('product_stock_adjustments').insert({
      product_id: product.id,
      delta: initialStock,
      quantity_before: 0,
      quantity_after: initialStock,
      reason: 'Initial stock entered on product creation',
      source: 'initial',
      actor_user_id: auth.owner.userId,
    });
    if (stockErr) {
      return NextResponse.json(
        { error: 'DB_ERROR', message: stockErr.message },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }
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
        availableStockCount: Number(product.stock_quantity),
        stockQuantity: Number(product.stock_quantity),
        lowStockThreshold: Number(product.low_stock_threshold),
        status: product.status,
        buyerSummary: product.buyer_summary,
        internalFulfillmentNote: v.internalFulfillmentNote ?? '',
        updatedAt: product.updated_at,
        deliveryEnabled,
        deliveryTypeId,
      },
    },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
