import type { NextRequest } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import type { AuditEventCategory, AuditSensitivity } from '@/lib/types/admin';

const SENSITIVE_KEY_PATTERN =
  /(password|secret|token|ciphertext|auth_tag|iv|recovery|two_factor|private_key|authorization|cookie|credential)/i;

/**
 * Recursively strips any accidental secret keys from audit metadata before persisting.
 */
export function scrubAuditMetadata(input: unknown, depth = 0): unknown {
  if (depth > 5 || input === null || input === undefined) {
    return input ?? null;
  }
  if (Array.isArray(input)) {
    return input.slice(0, 50).map((item) => scrubAuditMetadata(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = scrubAuditMetadata(value, depth + 1);
      }
    }
    return out;
  }
  if (typeof input === 'string' && input.length > 500) {
    return `${input.slice(0, 500)}…`;
  }
  return input;
}

export function extractRequestIp(req?: NextRequest | Request): string | null {
  if (!req) return null;
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0]?.trim() || null;
  }
  return req.headers.get('x-real-ip')?.trim() || null;
}

export interface WriteAuditLogInput {
  actorUserId: string | null;
  category: AuditEventCategory;
  action: string;
  targetEntity: string;
  sensitivity?: AuditSensitivity;
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Inserts an immutable record into public.audit_logs using the service-role client.
 * Returns the generated audit log UUID so callers (such as Vault Reveal) can link it.
 */
export async function writeAuditLog(input: WriteAuditLogInput): Promise<string> {
  const service = createSupabaseServiceClient();
  const scrubbed = scrubAuditMetadata(input.metadata ?? {}) as Record<string, unknown>;

  const { data, error } = await service
    .from('audit_logs')
    .insert({
      actor_user_id: input.actorUserId,
      category: input.category,
      action: input.action,
      target_entity: input.targetEntity,
      sensitivity: input.sensitivity ?? 'standard',
      ip_address: input.ipAddress ?? null,
      metadata: scrubbed,
    })
    .select('id')
    .single();

  if (error || !data?.id) {
    throw new Error(`Failed to write mandatory audit log: ${error?.message ?? 'unknown error'}`);
  }

  return data.id as string;
}
