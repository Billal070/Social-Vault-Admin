import type { SupabaseClient } from '@supabase/supabase-js';
import {
  detectSupportedMime,
  sanitizeAttachmentFilename,
  SUPPORT_ATTACHMENT_LIMITS,
  validateAttachmentBatch,
} from '@/lib/support-attachments';

export const SUPPORT_ATTACHMENT_BUCKET = 'support-attachments';

export interface PreparedAttachment {
  file: File;
  bytes: Uint8Array;
  mime: string;
  safeName: string;
}

export interface UploadedAttachment {
  path: string;
  name: string;
  size: number;
  mime: string;
}

function randomSegment(): string {
  return globalThis.crypto.randomUUID();
}

/**
 * Validates extension, size and actual bytes before anything is uploaded.
 * Never trusts the browser-provided MIME type.
 */
export async function prepareAttachments(
  files: File[]
): Promise<{ ok: true; items: PreparedAttachment[] } | { ok: false; message: string }> {
  const candidates = files.map((file) => ({
    name: file.name,
    size: file.size,
    type: file.type,
  }));

  const batchError = validateAttachmentBatch(candidates);
  if (batchError) return { ok: false, message: batchError };

  const items: PreparedAttachment[] = [];

  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const detected = detectSupportedMime(bytes, file.name);
    if ('error' in detected) {
      return { ok: false, message: `${file.name}: ${detected.error}` };
    }
    items.push({
      file,
      bytes,
      mime: detected.mime,
      safeName: sanitizeAttachmentFilename(file.name),
    });
  }

  if (items.length > SUPPORT_ATTACHMENT_LIMITS.maxFilesPerMessage) {
    return { ok: false, message: 'Too many attachments.' };
  }

  return { ok: true, items };
}

/** Uploads under the Buyer's own prefix using the cookie-bound client (RLS). */
export async function uploadAttachments(
  supabase: SupabaseClient,
  userId: string,
  items: PreparedAttachment[]
): Promise<{ ok: true; uploaded: UploadedAttachment[] } | { ok: false; message: string }> {
  const uploaded: UploadedAttachment[] = [];

  for (const item of items) {
    const path = `${userId}/${randomSegment()}/${item.safeName}`;
    const { error } = await supabase.storage
      .from(SUPPORT_ATTACHMENT_BUCKET)
      .upload(path, item.bytes, { contentType: item.mime, upsert: false });

    if (error) {
      if (uploaded.length > 0) {
        await supabase.storage
          .from(SUPPORT_ATTACHMENT_BUCKET)
          .remove(uploaded.map((file) => file.path));
      }
      return { ok: false, message: `Upload failed for ${item.safeName}: ${error.message}` };
    }

    uploaded.push({
      path,
      name: item.safeName,
      size: item.bytes.length,
      mime: item.mime,
    });
  }

  return { ok: true, uploaded };
}

export async function removeUploadedAttachments(
  supabase: SupabaseClient,
  paths: string[]
): Promise<void> {
  if (paths.length === 0) return;
  await supabase.storage.from(SUPPORT_ATTACHMENT_BUCKET).remove(paths);
}
