import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { isSupabaseAdminConfigured } from '@/lib/supabase/config';
import { runBoundedFulfillmentSweep } from '@/lib/server/fulfillment-engine';

export const maxDuration = 60;

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Bounded Vercel Cron Fulfillment Safety Net (Correction #5).
 * Authenticated strictly via Authorization: Bearer ${CRON_SECRET}.
 */
export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) {
    return NextResponse.json(
      { error: 'CRON_SECRET_NOT_CONFIGURED', message: 'CRON_SECRET is not configured.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const authHeader = req.headers.get('authorization') ?? '';
  const expectedHeader = `Bearer ${cronSecret}`;
  if (!timingSafeStringEqual(authHeader, expectedHeader)) {
    return NextResponse.json(
      { error: 'UNAUTHORIZED', message: 'Invalid Cron authorization header.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'BACKEND_NOT_CONNECTED', message: 'Supabase server credentials not configured.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const summary = await runBoundedFulfillmentSweep({
    workerId: 'vercel-cron',
    // 70% of Vercel serverless budget (capped cleanly at 8s for Hobby safety / configurable up to 40s)
    timeBudgetMs: 8_000,
  });

  return NextResponse.json(
    { ok: true, ...summary },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
