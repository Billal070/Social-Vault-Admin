import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { completeCleanupOperation } from '@/lib/server/data-cleanup';
import type { CleanupOperation } from '@/lib/types/clear-data';

const bodySchema = z.object({ operationId: z.string().uuid() });

/** Retry only the recorded pending Storage/Auth steps of an operation. */
export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const json = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid cleanup operation ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data, error } = await service.rpc('owner_data_cleanup_get', {
    p_operation_id: parsed.data.operationId,
  });

  if (error || !data) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: error?.message ?? 'Cleanup operation not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const operation = data as CleanupOperation;
  if (operation.status === 'completed') {
    return NextResponse.json(
      { error: 'ALREADY_COMPLETED', message: 'This cleanup operation is already completed.' },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }
  if (operation.status !== 'db_completed' && operation.status !== 'partial_failure') {
    return NextResponse.json(
      {
        error: 'NOT_RETRYABLE',
        message: 'Only DB-completed or partial-failure operations can be retried.',
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }
  if (operation.failed_steps?.some((s) => s.step === 'db')) {
    return NextResponse.json(
      { error: 'NOT_RETRYABLE', message: 'Database step failures cannot be retried remotely.' },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const finished = await completeCleanupOperation({
      service,
      ownerUserId: auth.owner.userId,
      operation,
    });
    return NextResponse.json({ ok: true, data: finished }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      {
        error: 'RETRY_FAILED',
        message: err instanceof Error ? err.message : 'Cleanup retry failed.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
