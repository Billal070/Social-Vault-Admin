import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import {
  completeCleanupOperation,
  listNonOwnerAuthUserIds,
} from '@/lib/server/data-cleanup';
import type { CleanupOperation } from '@/lib/types/clear-data';

const categorySchema = z.enum([
  'buyer_accounts',
  'products',
  'orders',
  'wallet',
  'deposits',
  'support',
  'notifications',
  'fulfillment',
  'coupons',
  'audit_logs',
]);

const bodySchema = z.object({
  mode: z.enum(['selective', 'full_reset']),
  categories: z.array(categorySchema),
  confirmation: z.string(),
});

/**
 * Owner-only transactional cleanup. The database RPC deletes rows atomically
 * in FK-safe order and creates a durable operation manifest. Storage objects
 * and non-Owner Auth users are removed only AFTER the DB transaction commits.
 */
export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const json = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid cleanup request.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { mode, categories, confirmation } = parsed.data;
  const expectedPhrase = mode === 'full_reset' ? 'FULL TESTING RESET' : 'DELETE SELECTED DATA';
  if (confirmation !== expectedPhrase) {
    return NextResponse.json(
      {
        error: 'CONFIRMATION_MISMATCH',
        message: `Type ${expectedPhrase} to confirm this cleanup.`,
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  if (mode === 'selective' && categories.length === 0) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Select at least one cleanup category.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const wantsBuyerAccounts =
    mode === 'full_reset' || categories.includes('buyer_accounts');

  let nonOwnerAuthUserIds: string[] = [];
  if (wantsBuyerAccounts) {
    try {
      nonOwnerAuthUserIds = await listNonOwnerAuthUserIds(service, auth.owner.userId);
    } catch (err) {
      return NextResponse.json(
        {
          error: 'AUTH_LIST_FAILED',
          message:
            err instanceof Error
              ? err.message
              : 'Unable to list non-Owner Auth users before cleanup.',
        },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }
  }

  const { data, error } = await service.rpc('owner_data_cleanup_execute', {
    p_actor_user_id: auth.owner.userId,
    p_mode: mode,
    p_categories: mode === 'full_reset' ? [] : categories,
    p_confirmation: confirmation,
    p_auth_user_ids: nonOwnerAuthUserIds,
  });

  if (error || !data) {
    return NextResponse.json(
      { error: 'CLEANUP_FAILED', message: error?.message ?? 'Cleanup could not be started.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const operation = data as CleanupOperation;
  if (operation.status === 'failed') {
    return NextResponse.json(
      {
        error: 'CLEANUP_FAILED',
        message: operation.error_message ?? 'Cleanup failed and was rolled back.',
        data: operation,
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (operation.status !== 'db_completed') {
    return NextResponse.json(
      { ok: true, data: operation },
      { headers: NO_STORE_HEADERS }
    );
  }

  try {
    const finished = await completeCleanupOperation({
      service,
      ownerUserId: auth.owner.userId,
      operation,
    });
    return NextResponse.json(
      { ok: true, data: finished },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: 'COMPLETION_RECORD_FAILED',
        message:
          err instanceof Error
            ? err.message
            : 'Database cleanup completed, but remote step status could not be recorded.',
        data: operation,
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
