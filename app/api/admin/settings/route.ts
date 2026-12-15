import { NextRequest, NextResponse } from 'next/server';
import { platformSettingsSchema } from '@/lib/schemas/admin';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';

function mapSettingsRow(row: Record<string, unknown>) {
  return {
    marketplaceName: String(row.marketplace_name ?? 'Social Vault'),
    supportEmail: String(row.support_email ?? ''),
    timezone: String(row.timezone ?? 'UTC'),
    currency: 'USD' as const,
    acceptedCryptoAssets: String(row.accepted_crypto_assets ?? ''),
    minCryptoDepositUsd:
      Number(row.min_crypto_deposit_usd_cents ?? Number(row.min_crypto_deposit_usd ?? 10) * 100) /
      100,
    maxCryptoDepositUsd: Number(row.max_crypto_deposit_usd ?? 5000),
    defaultCredentialDelimiter: String(row.default_credential_delimiter ?? '|'),
    defaultWarrantyHours: Number(row.default_warranty_hours ?? 24),
    privateFileRetentionDays: Number(row.private_file_retention_days ?? 30),
    googleSheetsSyncEnabled: Boolean(row.google_sheets_sync_enabled),
    ownerDisplayName: String(row.owner_display_name ?? 'Marketplace Owner'),
    ownerEmail: String(row.owner_email ?? ''),
    sessionTimeoutMinutes: Number(row.session_timeout_minutes ?? 60),
    optionalTwoFactorEnabled: Boolean(row.optional_two_factor_enabled),
    maintenanceMode: Boolean(row.maintenance_mode),
    maintenanceHeading: String(row.maintenance_heading ?? ''),
    maintenanceMessage: String(row.maintenance_message ?? ''),
    maintenanceReopensAt: row.maintenance_reopens_at
      ? new Date(String(row.maintenance_reopens_at)).toISOString()
      : '',
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('platform_settings')
    .select('*')
    .eq('id', 1)
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: error?.message ?? 'Platform settings row missing.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    { settings: mapSettingsRow(data), backendStatus: 'connected' },
    { headers: NO_STORE_HEADERS }
  );
}

export async function PUT(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = platformSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid settings values.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const v = parsed.data;
  const minCents = Math.round(v.minCryptoDepositUsd * 100);
  if (v.maxCryptoDepositUsd * 100 < minCents) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: 'Maximum crypto deposit USD must be greater than or equal to minimum deposit.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from('platform_settings')
    .update({
      marketplace_name: v.marketplaceName,
      support_email: v.supportEmail,
      timezone: v.timezone,
      accepted_crypto_assets: v.acceptedCryptoAssets,
      min_crypto_deposit_usd: Math.floor(minCents / 100),
      min_crypto_deposit_usd_cents: minCents,
      max_crypto_deposit_usd: v.maxCryptoDepositUsd,
      default_credential_delimiter: v.defaultCredentialDelimiter,
      default_warranty_hours: v.defaultWarrantyHours,
      private_file_retention_days: v.privateFileRetentionDays,
      google_sheets_sync_enabled: v.googleSheetsSyncEnabled,
      owner_display_name: v.ownerDisplayName,
      owner_email: v.ownerEmail,
      session_timeout_minutes: v.sessionTimeoutMinutes,
      optional_two_factor_enabled: v.optionalTwoFactorEnabled,
      maintenance_mode: v.maintenanceMode,
      maintenance_heading: v.maintenanceHeading,
      maintenance_message: v.maintenanceMessage,
      maintenance_reopens_at: v.maintenanceReopensAt
        ? new Date(v.maintenanceReopensAt).toISOString()
        : null,
      updated_by: auth.owner.userId,
    })
    .eq('id', 1)
    .select('*')
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error?.message ?? 'Failed to save platform settings.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'settings',
    action: 'platform_settings.updated',
    targetEntity: 'platform_settings:1',
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: {
      googleSheetsSyncEnabled: v.googleSheetsSyncEnabled,
      optionalTwoFactorEnabled: v.optionalTwoFactorEnabled,
      maintenanceMode: v.maintenanceMode,
    },
  });

  return NextResponse.json(
    { ok: true, data: mapSettingsRow(data) },
    { headers: NO_STORE_HEADERS }
  );
}
