import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { isSupabaseAdminConfigured } from '@/lib/supabase/config';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { verifyInternalHmacRequest } from '@/lib/server/hmac';
import { runBoundedFulfillmentSweep } from '@/lib/server/fulfillment-engine';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * Scheduled/manual outbox sweep.
 *
 * Two accepted callers:
 *   * Vercel Cron with `Authorization: Bearer $CRON_SECRET`
 *   * HMAC-signed server-to-server requests (timestamp.nonce.rawBody)
 *
 * The durable outbox remains the source of truth; this route only claims due
 * jobs with the existing lease and retry protections.
 */
async function handle(req: NextRequest) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'BACKEND_NOT_CONNECTED', message: 'Supabase server credentials not configured.' },
      { status: 503, headers: NO_STORE }
    );
  }

  const cronSecret = process.env.CRON_SECRET?.trim();
  const authorization = req.headers.get('authorization')?.trim();
  const expectedAuthorization = cronSecret ? `Bearer ${cronSecret}` : '';
  const isCron = Boolean(
    authorization &&
      expectedAuthorization &&
      authorization.length === expectedAuthorization.length &&
      crypto.timingSafeEqual(
        Buffer.from(authorization),
        Buffer.from(expectedAuthorization)
      )
  );

  if (!isCron) {
    const rawBody = await req.text();
    const service = createSupabaseServiceClient();
    const verification = await verifyInternalHmacRequest({
      rawBody,
      headers: {
        timestamp: req.headers.get('x-sv-timestamp'),
        nonce: req.headers.get('x-sv-nonce'),
        signature: req.headers.get('x-sv-signature'),
      },
      secret: process.env.INTERNAL_FULFILLMENT_SECRET,
      consumeNonce: async (nonce) => {
        const { data, error } = await service.rpc('consume_internal_request_nonce', {
          p_nonce: nonce,
          p_ttl_seconds: 600,
        });
        if (error) throw new Error(`Nonce check failed: ${error.message}`);
        return Boolean(data);
      },
    });

    if (!verification.ok) {
      return NextResponse.json(
        { error: verification.code, message: verification.message },
        { status: verification.status, headers: NO_STORE }
      );
    }
  }

  try {
    const sweep = await runBoundedFulfillmentSweep({ workerId: 'scheduled-sweep' });
    return NextResponse.json({ ok: true, data: sweep }, { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json(
      {
        error: 'SWEEP_FAILED',
        message: error instanceof Error ? error.message : 'Fulfillment sweep failed.',
      },
      { status: 500, headers: NO_STORE }
    );
  }
}

// Vercel Cron issues GET; server-to-server dispatch uses POST.
export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
