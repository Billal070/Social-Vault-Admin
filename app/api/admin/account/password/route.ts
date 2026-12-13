import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { extractRequestIp, writeAuditLog } from '@/lib/server/audit';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password.'),
    newPassword: z
      .string()
      .min(8, 'New password must be at least 8 characters.')
      .max(72, 'New password must be 72 characters or fewer.'),
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'New passwords do not match.',
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ['newPassword'],
    message: 'Choose a password different from the current one.',
  });

export async function POST(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = passwordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid password payload.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const supabase = await createSupabaseServerClient();

  // Verify the current password before allowing the change.
  const { error: verifyError } = await supabase.auth.signInWithPassword({
    email: auth.owner.email,
    password: parsed.data.currentPassword,
  });
  if (verifyError) {
    return NextResponse.json(
      { error: 'INVALID_CURRENT_PASSWORD', message: 'Current password is incorrect.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { error: updateError } = await supabase.auth.updateUser({
    password: parsed.data.newPassword,
  });
  if (updateError) {
    return NextResponse.json(
      { error: 'UPDATE_FAILED', message: updateError.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  await writeAuditLog({
    actorUserId: auth.owner.userId,
    category: 'auth',
    action: 'owner.password_changed',
    targetEntity: `profile:${auth.owner.userId}`,
    sensitivity: 'elevated',
    ipAddress: extractRequestIp(req),
  });

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
