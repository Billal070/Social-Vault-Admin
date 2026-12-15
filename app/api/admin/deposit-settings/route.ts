import { NextRequest, NextResponse } from 'next/server';
import { depositSettingsSchema } from '@/lib/schemas/admin';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

function mapSettingsRow(row: Record<string, unknown>) {
  return {
    rateUsdtUsd: Number(row.usdt_usd_rate ?? 1),
    quoteDurationSeconds: Number(row.quote_duration_seconds ?? 600),
    liveRateMaxStalenessSeconds: Number(row.live_rate_max_staleness_seconds ?? 900),
    updatedAt: (row.updated_at as string | null) ?? null,
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('deposit_settings')
    .select('usdt_usd_rate, quote_duration_seconds, live_rate_max_staleness_seconds, updated_at')
    .eq('id', 1)
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: error?.message ?? 'Deposit settings row missing.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    { settings: mapSettingsRow(data) },
    { headers: NO_STORE_HEADERS }
  );
}

export async function PATCH(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = depositSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid deposit settings.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const v = parsed.data;
  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('deposit_settings')
    .update({
      usdt_usd_rate: v.rateUsdtUsd,
      quote_duration_seconds: v.quoteDurationSeconds,
      live_rate_max_staleness_seconds: v.liveRateMaxStalenessSeconds,
      updated_by: auth.owner.userId,
    })
    .eq('id', 1)
    .select('usdt_usd_rate, quote_duration_seconds, live_rate_max_staleness_seconds, updated_at')
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error?.message ?? 'Failed to save deposit settings.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'crypto_finance',
    action: 'deposit_settings.updated',
    targetEntity: 'deposit_settings:1',
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: {
      rateUsdtUsd: v.rateUsdtUsd,
      quoteDurationSeconds: v.quoteDurationSeconds,
      liveRateMaxStalenessSeconds: v.liveRateMaxStalenessSeconds,
    },
  });

  return NextResponse.json(
    { ok: true, data: mapSettingsRow(data) },
    { headers: NO_STORE_HEADERS }
  );
}
