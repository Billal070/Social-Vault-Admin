import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { decryptVaultPayload, loadVaultKeyRingFromEnv } from '@/lib/server/vault-crypto';

const exportSchema = z.object({
  vaultItemIds: z
    .array(z.string().uuid())
    .min(1, 'Select at least one vault item to export.')
    .max(50, 'Maximum 50 vault items per audited export.'),
  reason: z.string().trim().min(6, 'Provide an audit reason (min 6 characters).').max(240),
});

/**
 * Scoped, audited Owner-only credential export (max 50 items,
 * critical audit log written BEFORE decryption, Cache-Control: no-store).
 */
export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = exportSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid export request.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  let keyRing;
  try {
    keyRing = loadVaultKeyRingFromEnv();
  } catch (err) {
    return NextResponse.json(
      {
        error: 'ENCRYPTION_NOT_CONFIGURED',
        message: err instanceof Error ? err.message : 'Vault encryption key ring not configured.',
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data: secretRows, error } = await service
    .from('vault_item_secrets')
    .select('vault_item_id, ciphertext, iv, auth_tag, key_version')
    .in('vault_item_id', parsed.data.vaultItemIds);

  if (error || !secretRows || secretRows.length === 0) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'No matching encrypted records found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  // Write mandatory CRITICAL audit log BEFORE decrypting any secret
  const auditLogId = await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'vault_access',
    action: 'vault.scoped_export',
    targetEntity: `vault_export:${secretRows.length}_items`,
    sensitivity: 'critical',
    ipAddress: extractRequestIp(req),
    metadata: {
      reason: parsed.data.reason,
      itemCount: secretRows.length,
      vaultItemIds: secretRows.map((r) => r.vault_item_id),
    },
  });

  try {
    const lines = secretRows.map((row) => {
      const dec = decryptVaultPayload(
        row.vault_item_id as string,
        {
          ciphertext: row.ciphertext as string,
          iv: row.iv as string,
          authTag: row.auth_tag as string,
          keyVersion: Number(row.key_version),
        },
        keyRing
      );
      return [
        dec.username,
        dec.password,
        dec.twoFactorSecret ?? '',
        dec.email ?? '',
        dec.emailPassword ?? '',
        dec.recoveryInfo ?? '',
      ].join('|');
    });

    return NextResponse.json(
      {
        ok: true,
        data: {
          auditLogId,
          exportedCount: lines.length,
          content: lines.join('\n'),
        },
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: 'DECRYPT_FAILED',
        message: err instanceof Error ? err.message : 'Unable to decrypt one or more vault secrets.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
