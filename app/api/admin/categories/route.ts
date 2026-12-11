import { NextRequest, NextResponse } from 'next/server';
import { categoryFormSchema } from '@/lib/schemas/admin';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const search = req.nextUrl.searchParams.get('search')?.trim().toLowerCase() ?? '';
  const platform = req.nextUrl.searchParams.get('platform')?.trim() ?? '';

  const service = createSupabaseServiceClient();
  let query = service
    .from('categories')
    .select(
      'id, name, slug, platform_name, description, default_credential_template, sort_order, is_visible, created_at, products(id)'
    )
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });

  if (platform && platform !== 'all') {
    query = query.ilike('platform_name', platform);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  let items = (data ?? []).map((row) => ({
    id: row.id as string,
    name: row.name as string,
    slug: row.slug as string,
    platformName: row.platform_name as string,
    description: row.description as string,
    defaultCredentialTemplate: row.default_credential_template as string,
    sortOrder: Number(row.sort_order),
    isVisible: Boolean(row.is_visible),
    productCount: Array.isArray(row.products) ? row.products.length : 0,
    createdAt: row.created_at as string,
  }));

  if (search) {
    items = items.filter(
      (c) =>
        c.name.toLowerCase().includes(search) ||
        c.slug.toLowerCase().includes(search) ||
        c.platformName.toLowerCase().includes(search)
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
  const parsed = categoryFormSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid category data.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const v = parsed.data;
  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('categories')
    .insert({
      name: v.name,
      slug: v.slug,
      platform_name: v.platformName,
      description: v.description,
      default_credential_template: v.defaultCredentialTemplate,
      sort_order: v.sortOrder,
      is_visible: v.isVisible,
    })
    .select('*')
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error?.message ?? 'Failed to create category.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'catalog',
    action: 'category.created',
    targetEntity: `category:${data.id}`,
    sensitivity: 'standard',
    ipAddress: extractRequestIp(req),
    metadata: { slug: data.slug, platformName: data.platform_name },
  });

  return NextResponse.json(
    {
      ok: true,
      data: {
        id: data.id,
        name: data.name,
        slug: data.slug,
        platformName: data.platform_name,
        description: data.description,
        defaultCredentialTemplate: data.default_credential_template,
        sortOrder: Number(data.sort_order),
        isVisible: Boolean(data.is_visible),
        productCount: 0,
        createdAt: data.created_at,
      },
    },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
