import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import {
  encryptVaultPayload,
  loadVaultKeyRingFromEnv,
  type VaultCredentialPayload,
} from '@/lib/server/vault-crypto';
import {
  maskIdentifier,
  VAULT_TEMPLATES,
  validateVaultBatchLines,
} from '@/lib/vault/parser';

const importSchema = z.object({
  productId: z.string().uuid('Select a valid target product.'),
  templateId: z.enum(['fb-standard-4', 'fb-2fa-5', 'fb-full-6']),
  batchCode: z.string().trim().min(2).max(60).optional(),
  rawLines: z.string().min(3, 'Paste at least one credential line to import.'),
});

export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = importSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid batch import payload.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const template = VAULT_TEMPLATES.find((t) => t.id === parsed.data.templateId);
  if (!template) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Unknown credential template.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const summary = validateVaultBatchLines(parsed.data.rawLines, template);
  if (summary.totalNonEmptyLines === 0 || summary.invalidCount > 0) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: `Batch rejected: ${summary.invalidCount} invalid line(s) found. Fix all lines before encrypting.`,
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
        message: err instanceof Error ? err.message : 'Vault encryption key not configured.',
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const batchCode =
    parsed.data.batchCode ||
    `BATCH-${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const nonEmptyLines = parsed.data.rawLines
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const vaultItemRows: Array<Record<string, unknown>> = [];
  const secretRows: Array<Record<string, unknown>> = [];

  for (const line of nonEmptyLines) {
    const parts = line.split(template.delimiter).map((p) => p.trim());
    const colMap: Record<string, string> = {};
    template.columns.forEach((colName, idx) => {
      colMap[colName] = parts[idx] ?? '';
    });

    const vaultItemId = crypto.randomUUID();
    const payload: VaultCredentialPayload = {
      username: colMap.uid_or_username ?? '',
      password: colMap.password ?? '',
      email: colMap.email || null,
      emailPassword: colMap.email_password || null,
      twoFactorSecret: colMap.two_factor_secret || null,
      recoveryInfo: colMap.recovery_info || null,
    };

    const encrypted = encryptVaultPayload(vaultItemId, payload, keyRing);

    vaultItemRows.push({
      id: vaultItemId,
      product_id: parsed.data.productId,
      batch_code: batchCode,
      source_type: 'manual_batch',
      masked_identifier: maskIdentifier(payload.username),
      status: 'available',
      sheet_writeback_status: 'not_applicable',
      created_by: auth.owner.userId,
    });

    secretRows.push({
      vault_item_id: vaultItemId,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      auth_tag: encrypted.authTag,
      key_version: encrypted.keyVersion,
    });
  }

  const service = createSupabaseServiceClient();
  const { error: itemErr } = await service.from('vault_items').insert(vaultItemRows);
  if (itemErr) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: itemErr.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const { error: secretErr } = await service.from('vault_item_secrets').insert(secretRows);
  if (secretErr) {
    const ids = vaultItemRows.map((r) => String(r.id));
    await service.from('vault_items').delete().in('id', ids);
    return NextResponse.json(
      { error: 'DB_ERROR', message: secretErr.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'vault_access',
    action: 'vault.batch_imported',
    targetEntity: `product:${parsed.data.productId}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: {
      batchCode,
      templateId: parsed.data.templateId,
      importedCount: vaultItemRows.length,
      keyVersion: keyRing.activeKeyVersion,
    },
  });

  return NextResponse.json(
    {
      ok: true,
      data: {
        batchCode,
        importedCount: vaultItemRows.length,
      },
    },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
