import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';

const STATUSES = ['pending', 'processing', 'completed', 'failed'] as const;
type JobStatus = (typeof STATUSES)[number];

/**
 * Owner-only fulfillment outbox visibility. Lease tokens and worker ids are
 * never returned; error reasons are truncated and contain no credentials.
 */
export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const service = createSupabaseServiceClient();

  const counts: Record<JobStatus, number> = {
    pending: 0,
    processing: 0,
    completed: 0,
    failed: 0,
  };

  await Promise.all(
    STATUSES.map(async (status) => {
      const { count } = await service
        .from('fulfillment_jobs')
        .select('id', { count: 'exact', head: true })
        .eq('status', status);
      counts[status] = count ?? 0;
    })
  );

  const { data, error } = await service
    .from('fulfillment_jobs')
    .select(
      'id, order_id, job_type, status, attempts, max_attempts, next_retry_at, last_error, created_at, updated_at, orders!inner(reference)'
    )
    .order('updated_at', { ascending: false })
    .limit(25);

  if (error) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const items = (data ?? []).map((row) => {
    const order = Array.isArray(row.orders) ? row.orders[0] : row.orders;
    return {
      id: row.id as string,
      orderId: row.order_id as string,
      orderReference: (order as { reference?: string } | null)?.reference ?? 'Order',
      jobType: row.job_type as string,
      status: row.status as JobStatus,
      attempts: Number(row.attempts ?? 0),
      maxAttempts: Number(row.max_attempts ?? 0),
      nextRetryAt: (row.next_retry_at as string | null) ?? null,
      lastError: row.last_error ? String(row.last_error).slice(0, 240) : null,
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    };
  });

  return NextResponse.json(
    { counts, items, fetchedAt: new Date().toISOString() },
    { headers: NO_STORE_HEADERS }
  );
}
