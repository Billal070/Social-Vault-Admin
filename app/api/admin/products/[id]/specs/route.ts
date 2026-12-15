import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import {
  MAX_PRODUCT_SPECS,
  loadProductSpecs,
} from '@/lib/server/product-media';

const uuidSchema = z.string().uuid();

const specSchema = z.object({
  label: z
    .string()
    .trim()
    .min(1, 'Enter a specification label.')
    .max(60, 'Specification labels are limited to 60 characters.'),
  value: z
    .string()
    .trim()
    .min(1, 'Enter a specification value.')
    .max(500, 'Specification values are limited to 500 characters.'),
});

const specsPayloadSchema = z.object({
  specs: z.array(specSchema).max(MAX_PRODUCT_SPECS),
});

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

  return NextResponse.json(
    { specs: await loadProductSpecs(service, id) },
    { headers: NO_STORE_HEADERS }
  );
}

/**
 * Owner-only replacement of a product's specifications. Existing rows whose
 * label is unchanged are updated in place; only removed labels are deleted.
 */
export async function PUT(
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
  const parsed = specsPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid specifications.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const seen = new Set<string>();
  for (const spec of parsed.data.specs) {
    const key = spec.label.toLowerCase();
    if (seen.has(key)) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', message: `Duplicate specification label: ${spec.label}.` },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    seen.add(key);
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

  const existing = await loadProductSpecs(service, id);
  const incomingLabels = new Set(parsed.data.specs.map((spec) => spec.label));
  const removedIds = existing
    .filter((row) => !incomingLabels.has(row.label))
    .map((row) => row.id);

  // Delete first so the per-product limit can never be hit by a temporary spike.
  if (removedIds.length > 0) {
    const { error } = await service.from('product_specs').delete().in('id', removedIds);
    if (error) {
      return NextResponse.json(
        { error: 'DB_ERROR', message: error.message },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
  }

  if (parsed.data.specs.length > 0) {
    const rows = parsed.data.specs.map((spec, index) => ({
      product_id: id,
      label: spec.label,
      value: spec.value,
      sort_order: index,
    }));
    const { error } = await service
      .from('product_specs')
      .upsert(rows, { onConflict: 'product_id,label' });
    if (error) {
      return NextResponse.json(
        { error: 'DB_ERROR', message: error.message },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'product.specs_updated',
    targetEntity: `product:${id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: { count: parsed.data.specs.length, removed: removedIds.length },
  });

  return NextResponse.json(
    { ok: true, specs: await loadProductSpecs(service, id) },
    { headers: NO_STORE_HEADERS }
  );
}
