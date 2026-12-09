import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { decryptVaultPayload, loadVaultKeyRingFromEnv } from '@/lib/server/vault-crypto';

const revealBodySchema = z.object({
  reason: z.string().trim().min(5, 'Provide an audit reason (min 5 characters).').max(240),
});

/**
 * Protected Single-Item Credential Reveal Endpoint:
 * - Strictly Owner-only
 * - Writes an immutable CRITICAL audit log BEFORE decrypting ciphertext
 * - Decrypts with AES-256-GCM + row-bound AAD = vault_item_id
 * - Forces Cache-Control: no-store, max-age=0.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid vault item ID.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = revealBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Provide a valid audit reason.',
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const service = createSupabaseServiceClient();
  const { data: secretRow, error: fetchErr } = await service
    .from('vault_item_secrets')
    .select('vault_item_id, ciphertext, iv, auth_tag, key_version')
    .eq('vault_item_id', id)
    .maybeSingle();

  if (fetchErr || !secretRow) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Encrypted credential record not found.' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // Write mandatory CRITICAL audit log BEFORE decrypting
  const auditLogId = await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'vault_access',
    action: 'vault.credential_revealed',
    targetEntity: `vault_item:${id}`,
    sensitivity: 'critical',
    ipAddress: extractRequestIp(req),
    metadata: {
      reason: parsed.data.reason,
      keyVersion: secretRow.key_version,
    },
  });

  try {
    const keyRing = loadVaultKeyRingFromEnv();
    const decrypted = decryptVaultPayload(
      id,
      {
        ciphertext: secretRow.ciphertext as string,
        iv: secretRow.iv as string,
        authTag: secretRow.auth_tag as string,
        keyVersion: Number(secretRow.key_version),
      },
      keyRing
    );

    const revealedAt = new Date().toISOString();
    await service
      .from('vault_items')
      .update({ last_audited_at: revealedAt })
      .eq('id', id);

    return NextResponse.json(
      {
        ok: true,
        data: {
          vaultItemId: id,
          username: decrypted.username,
          password: decrypted.password,
          email: decrypted.email,
          emailPassword: decrypted.emailPassword,
          twoFactorSecret: decrypted.twoFactorSecret,
          recoveryInfo: decrypted.recoveryInfo,
          revealedAt,
          auditLogId,
        },
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
        },
      }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: 'DECRYPT_FAILED',
        message: err instanceof Error ? err.message : 'Unable to decrypt vault secret.',
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
