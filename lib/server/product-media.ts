import type { createSupabaseServiceClient } from '@/lib/supabase/server';
import type { ProductImage, ProductSpec } from '@/lib/types/admin';

/**
 * Product media (images + specifications) is display content only. Nothing in
 * this module touches stock, delivery mappings or order snapshots.
 */

export const PRODUCT_IMAGE_BUCKET = 'product-images';
export const MAX_PRODUCT_IMAGE_BYTES = 2 * 1024 * 1024;
export const ALLOWED_PRODUCT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_PRODUCT_SPECS = 40;

export const PRODUCT_IMAGE_EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
} as const;

function detectImageType(
  bytes: Uint8Array
): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (
    bytes.length > 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length > 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

/** Validates size, declared MIME type AND the real file signature. */
export function validateProductImage(
  file: File,
  bytes: Uint8Array
): { ok: true; contentType: 'image/png' | 'image/jpeg' | 'image/webp' } | { ok: false; message: string } {
  if (file.size === 0) {
    return { ok: false, message: 'Select a non-empty image file.' };
  }
  if (file.size > MAX_PRODUCT_IMAGE_BYTES) {
    return { ok: false, message: 'Each image must be 2 MB or smaller.' };
  }
  if (!ALLOWED_PRODUCT_IMAGE_TYPES.includes(file.type)) {
    return { ok: false, message: 'Use a PNG, JPG or WebP image.' };
  }
  const detected = detectImageType(bytes);
  if (!detected || detected !== file.type) {
    return { ok: false, message: 'That file is not a valid PNG, JPG or WebP image.' };
  }
  return { ok: true, contentType: detected };
}

type Service = ReturnType<typeof createSupabaseServiceClient>;

export async function loadProductImages(
  service: Service,
  productId: string
): Promise<ProductImage[]> {
  const { data, error } = await service
    .from('product_images')
    .select('id, product_id, storage_path, alt_text, sort_order, is_primary, created_at')
    .eq('product_id', productId)
    .order('is_primary', { ascending: false })
    .order('sort_order', { ascending: true });

  if (error || !data) return [];

  const rows = data as Array<Record<string, unknown>>;
  const urls = new Map<string, string | null>();
  await Promise.all(
    rows.map(async (row) => {
      const path = row.storage_path as string;
      const { data: signed } = await service.storage
        .from(PRODUCT_IMAGE_BUCKET)
        .createSignedUrl(path, 3600);
      urls.set(path, signed?.signedUrl ?? null);
    })
  );

  return rows.map((row) => ({
    id: row.id as string,
    productId: row.product_id as string,
    storagePath: row.storage_path as string,
    altText: (row.alt_text as string) ?? '',
    sortOrder: Number(row.sort_order),
    isPrimary: Boolean(row.is_primary),
    url: urls.get(row.storage_path as string) ?? null,
    createdAt: row.created_at as string,
  }));
}

export async function loadProductSpecs(
  service: Service,
  productId: string
): Promise<ProductSpec[]> {
  const { data, error } = await service
    .from('product_specs')
    .select('id, product_id, label, value, sort_order')
    .eq('product_id', productId)
    .order('sort_order', { ascending: true });

  if (error || !data) return [];
  return (data as Array<Record<string, unknown>>).map((row) => ({
    id: row.id as string,
    productId: row.product_id as string,
    label: row.label as string,
    value: row.value as string,
    sortOrder: Number(row.sort_order),
  }));
}
