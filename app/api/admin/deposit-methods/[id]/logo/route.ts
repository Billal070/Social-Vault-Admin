import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import {
  ALLOWED_LOGO_TYPES,
  DEPOSIT_IMAGE_EXTENSIONS,
  DEPOSIT_LOGO_BUCKET,
  MAX_LOGO_BYTES,
  detectDepositImageType,
  toDepositMethodDtoWithQr,
} from '@/lib/server/deposit-methods';

const uuidSchema = z.string().uuid();

/** Owner-only upload/replace of the token logo for one payment method. */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid payment method ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data: existing } = await service
    .from('deposit_payment_methods')
    .select('id, logo_image_path')
    .eq('id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Payment method not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Select a logo image to upload.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  if (file.size > MAX_LOGO_BYTES) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Logo image must be 1 MB or smaller.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  if (!ALLOWED_LOGO_TYPES.includes(file.type)) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Use a PNG, JPG or WebP image.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const detectedType = detectDepositImageType(bytes);
  if (!detectedType || detectedType !== file.type) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'That file is not a valid PNG, JPG or WebP image.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const objectPath = `${id}/${crypto.randomUUID()}.${DEPOSIT_IMAGE_EXTENSIONS[detectedType]}`;
  const { error: uploadError } = await service.storage
    .from(DEPOSIT_LOGO_BUCKET)
    .upload(objectPath, bytes, { contentType: detectedType, upsert: false });

  if (uploadError) {
    return NextResponse.json(
      { error: 'STORAGE_ERROR', message: 'Could not store the logo image. Please try again.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const { data, error } = await service
    .from('deposit_payment_methods')
    .update({ logo_image_path: objectPath, logo_updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*')
    .single();

  if (error || !data) {
    await service.storage.from(DEPOSIT_LOGO_BUCKET).remove([objectPath]);
    return NextResponse.json(
      { error: 'DB_ERROR', message: error?.message ?? 'Failed to save the logo image.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (existing.logo_image_path && existing.logo_image_path !== objectPath) {
    await service.storage.from(DEPOSIT_LOGO_BUCKET).remove([existing.logo_image_path]);
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'crypto_finance',
    action: 'deposit_method.logo_updated',
    targetEntity: `deposit_payment_method:${id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: { replaced: Boolean(existing.logo_image_path) },
  });

  return NextResponse.json(await toDepositMethodDtoWithQr(service, data), {
    headers: NO_STORE_HEADERS,
  });
}

/** Owner-only removal of the custom token logo. */
export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Invalid payment method ID.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const service = createSupabaseServiceClient();
  const { data: existing } = await service
    .from('deposit_payment_methods')
    .select('id, logo_image_path')
    .eq('id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      { error: 'NOT_FOUND', message: 'Payment method not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const { data, error } = await service
    .from('deposit_payment_methods')
    .update({ logo_image_path: null, logo_updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*')
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: 'DB_ERROR', message: error?.message ?? 'Failed to remove the logo image.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (existing.logo_image_path) {
    await service.storage.from(DEPOSIT_LOGO_BUCKET).remove([existing.logo_image_path]);
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'crypto_finance',
    action: 'deposit_method.logo_removed',
    targetEntity: `deposit_payment_method:${id}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
    metadata: { hadLogo: Boolean(existing.logo_image_path) },
  });

  return NextResponse.json(await toDepositMethodDtoWithQr(service, data), {
    headers: NO_STORE_HEADERS,
  });
}
