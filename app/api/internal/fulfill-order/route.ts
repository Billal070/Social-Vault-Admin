import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isSupabaseAdminConfigured } from '@/lib/supabase/config';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { verifyInternalHmacRequest } from '@/lib/server/hmac';
import {
  processClaimedFulfillmentJob,
  type ClaimedFulfillmentJob,
} from '@/lib/server/fulfillment-engine';

const payloadSchema = z
  .object({
    orderId: z.string().uuid('orderId must be a valid UUID.'),
  })
  .strict();

/**
 * Hardened HMAC Fast-Path Fulfillment Endpoint (Corrections #1 & #4):
 *   1. Reads exact raw body bytes.
 *   2. Validates headers, timestamp (<= 300s), and constant-time HMAC-SHA256 BEFORE touching DB.
 *   3. Atomically inserts nonce via consume_internal_request_nonce() ONLY for valid signatures.
 *   4. Accepts strictly { orderId } (ignores/rejects any buyer-provided vault IDs).
 *   5. Independently validates order/payment/allocations from PostgreSQL & claims lease.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.INTERNAL_FULFILLMENT_SECRET;
  if (!secret || !secret.trim()) {
    return NextResponse.json(
      {
        error: 'SECRET_NOT_CONFIGURED',
        message: 'INTERNAL_FULFILLMENT_SECRET is not configured.',
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'BACKEND_NOT_CONNECTED', message: 'Supabase server credentials not configured.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const rawBody = await req.text();
  const service = createSupabaseServiceClient();

  const verification = await verifyInternalHmacRequest({
    rawBody,
    headers: {
      timestamp: req.headers.get('x-sv-timestamp'),
      nonce: req.headers.get('x-sv-nonce'),
      signature: req.headers.get('x-sv-signature'),
    },
    secret,
    consumeNonce: async (nonce) => {
      const { data, error } = await service.rpc('consume_internal_request_nonce', {
        p_nonce: nonce,
        p_ttl_seconds: 600,
      });
      if (error) {
        throw new Error(`Nonce check failed: ${error.message}`);
      }
      return Boolean(data);
    },
  });

  if (!verification.ok) {
    return NextResponse.json(
      { error: verification.code, message: verification.message },
      { status: verification.status, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  let jsonBody: unknown;
  try {
    jsonBody = JSON.parse(rawBody);
  } catch {
    return NextResponse.json(
      { error: 'INVALID_JSON', message: 'Request body must be valid JSON.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const parsed = payloadSchema.safeParse(jsonBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: 'Payload must contain strictly { orderId } UUID.',
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const { orderId } = parsed.data;

  // Independently verify order exists and already has a pending/processing outbox job
  const { data: claimedRows, error: claimErr } = await service.rpc('claim_single_fulfillment_job', {
    p_order_id: orderId,
    p_worker_id: 'hmac-fast-path',
    p_lease_seconds: 90,
  });

  if (claimErr) {
    return NextResponse.json(
      { error: 'CLAIM_FAILED', message: claimErr.message },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (!Array.isArray(claimedRows) || claimedRows.length === 0) {
    // Idempotent: either already completed or actively being processed by another worker
    const { data: existingOrder } = await service
      .from('orders')
      .select('id, fulfillment_status')
      .eq('id', orderId)
      .maybeSingle();

    if (!existingOrder) {
      return NextResponse.json(
        { error: 'NOT_FOUND', message: 'Order not found.' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        idempotent: true,
        orderId,
        fulfillmentStatus: existingOrder.fulfillment_status,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const job = claimedRows[0] as ClaimedFulfillmentJob;
  const outcome = await processClaimedFulfillmentJob(job);

  return NextResponse.json(
    { ok: outcome.status === 'completed' || outcome.status === 'lease_lost', outcome },
    {
      status: outcome.status === 'failed' ? 500 : 200,
      headers: { 'Cache-Control': 'no-store' },
    }
  );
}
