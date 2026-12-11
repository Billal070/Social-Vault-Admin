import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { loadVaultKeyRingFromEnv, rotateVaultSecret } from '@/lib/server/vault-crypto';

/**
 * Zero-Downtime Credential Vault Key Rotation Endpoint (V1 -> V2 -> ...).
 * Re-encrypts up to 100 vault_item_secrets rows per invocation under VAULT_ACTIVE_KEY_VERSION.
 */
export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  let keyRing;
  try {
    keyRing = loadVaultKeyRingFromEnv();
  } catch (err) {
    return NextResponse.json(
      {
        error: 'ENCRYPTION_NOT_CONFIGURED',
        message: err instanceof Error ? err.message : 'Vault encryption key ring invalid.',
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data: candidates, error: queryErr } = await service
    .from('vault_item_secrets')
    .select('vault_item_id, ciphertext, iv, auth_tag, key_version')
    .neq('key_version', keyRing.activeKeyVersion)
    .limit(100);

  if (queryErr) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: queryErr.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  let rotatedCount = 0;
  let failedCount = 0;
  for (const row of candidates ?? []) {
    try {
      const rotated = rotateVaultSecret(
        row.vault_item_id as string,
        {
          ciphertext: row.ciphertext as string,
          iv: row.iv as string,
          authTag: row.auth_tag as string,
          keyVersion: Number(row.key_version),
        },
        keyRing
      );

      const { error: updErr } = await service
        .from('vault_item_secrets')
        .update({
          ciphertext: rotated.ciphertext,
          iv: rotated.iv,
          auth_tag: rotated.authTag,
          key_version: rotated.keyVersion,
        })
        .eq('vault_item_id', row.vault_item_id);

      if (updErr) {
        failedCount += 1;
      } else {
        rotatedCount += 1;
      }
    } catch {
      failedCount += 1;
    }
  }

  const { count: remainingOldVersionCount } = await service
    .from('vault_item_secrets')
    .select('vault_item_id', { count: 'exact', head: true })
    .neq('key_version', keyRing.activeKeyVersion);

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'vault_access',
    action: 'vault.keys_rotated',
    targetEntity: `vault_key_version:v${keyRing.activeKeyVersion}`,
    sensitivity: 'critical',
    ipAddress: extractRequestIp(req),
    metadata: {
      activeKeyVersion: keyRing.activeKeyVersion,
      rotatedCount,
      failedCount,
      remainingOldVersionCount: remainingOldVersionCount ?? 0,
    },
  });

  return NextResponse.json(
    {
      ok: true,
      data: {
        activeKeyVersion: keyRing.activeKeyVersion,
        rotatedCount,
        failedCount,
        remainingOldVersionCount: remainingOldVersionCount ?? 0,
      },
    },
    { headers: NO_STORE_HEADERS }
  );
}
