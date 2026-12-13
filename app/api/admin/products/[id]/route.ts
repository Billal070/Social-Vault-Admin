import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { productFormSchema } from '@/lib/schemas/admin';
import { parseUsdToCents, toSlug } from '@/lib/format/currency';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { validateProductDeliveryConfig } from '@/lib/server/delivery-types';

const uuidSchema = z.string().uuid();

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

  const { data: existing, error: existingErr } = await service
    .from('products')
    .select('stock_quantity')
    .eq('id', id)
    .maybeSingle();

  if (existingErr) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: existingErr.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!existing) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Product listing not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const currentStock = Number(existing.stock_quantity ?? 0);
  const effectiveStatus =
    v.status === 'active' && currentStock === 0 ? 'out_of_stock' : v.status;

  const { data: product, error: prodErr } = await service
    .from('products')
    .update({
      category_id: categoryId,
      title: v.title,
      slug: v.slug,
      platform_name: v.platformName,
      price_usd_cents: priceUsdCents,
      fulfillment_mode: v.fulfillmentMode,
      warranty_hours: v.warrantyHours,
      status: effectiveStatus,
      buyer_summary: v.buyerSummary,
      low_stock_threshold: v.lowStockThreshold,
      delivery_enabled: deliveryEnabled,
      delivery_type_id: deliveryTypeId,
    })
    .eq('id', id)
    .select('*')
    .maybeSingle();

  if (prodErr) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: prodErr.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!product) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Product listing not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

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

  const stockCount = Number(product.stock_quantity ?? 0);

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'product.updated',
    targetEntity: `product:${product.id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: {
      slug: product.slug,
      priceUsdCents,
      status: product.status,
      platformName: product.platform_name,
    },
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
        availableStockCount: stockCount,
        stockQuantity: stockCount,
        lowStockThreshold: Number(product.low_stock_threshold),
        status: product.status,
        buyerSummary: product.buyer_summary,
        internalFulfillmentNote: v.internalFulfillmentNote ?? '',
        updatedAt: product.updated_at,
        deliveryEnabled,
        deliveryTypeId,
      },
    },
    { headers: NO_STORE_HEADERS }
  );
}
