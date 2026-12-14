import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/server';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const RETENTION_DAYS = 180;

function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  const authorization = req.headers.get('authorization')?.trim();
  if (!secret) return false;
  const expected = `Bearer ${secret}`;
  return (
    authorization !== undefined &&
    authorization.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(authorization), Buffer.from(expected))
  );
}

/**
 * Daily 180-day retention cleanup for ticket attachments of CLOSED tickets.
 * Storage objects are removed first; metadata is then marked expired.
 * `?dryRun=1` only reports eligibility and never deletes.
 */
export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json(
      { error: 'UNAUTHORIZED', message: 'Cron authorization required.' },
      { status: 401, headers: NO_STORE }
    );
  }

  const service = createSupabaseServiceClient();
  const dryRun = req.nextUrl.searchParams.get('dryRun') === '1';

  if (dryRun) {
    const { data, error } = await service.rpc('report_expired_ticket_attachments', {
      p_retention_days: RETENTION_DAYS,
    });
    if (error) {
      return NextResponse.json(
        { error: 'DB_ERROR', message: error.message },
        { status: 500, headers: NO_STORE }
      );
    }
    return NextResponse.json({ ok: true, dryRun: true, data }, { headers: NO_STORE });
  }

  // Recover claims left behind by a crashed run.
  await service
    .from('ticket_attachments')
    .update({ cleanup_claimed_at: null })
    .is('deleted_at', null)
    .lt('cleanup_claimed_at', new Date(Date.now() - 60 * 60 * 1000).toISOString());

  const { data: claimed, error: claimError } = await service.rpc(
    'claim_expired_ticket_attachments',
    { p_limit: 200, p_retention_days: RETENTION_DAYS }
  );

  if (claimError) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: claimError.message },
      { status: 500, headers: NO_STORE }
    );
  }

  const rows = (claimed ?? []) as Array<{ attachment_id: string; storage_path: string }>;
  const deleted: string[] = [];
  const failed: string[] = [];

  for (const row of rows) {
    const { error } = await service.storage
      .from('support-attachments')
      .remove([row.storage_path]);
    if (error) failed.push(row.attachment_id);
    else deleted.push(row.attachment_id);
  }

  const { data: eventCount, error: completeError } = await service.rpc(
    'complete_attachment_cleanup',
    { p_deleted_ids: deleted, p_failed_ids: failed }
  );

  if (completeError) {
    return NextResponse.json(
      {
        error: 'DB_ERROR',
        message: completeError.message,
        claimed: rows.length,
        objectsRemoved: deleted.length,
      },
      { status: 500, headers: NO_STORE }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      dryRun: false,
      claimed: rows.length,
      deleted: deleted.length,
      failed: failed.length,
      expiredEvents: eventCount ?? 0,
    },
    { headers: NO_STORE }
  );
}
