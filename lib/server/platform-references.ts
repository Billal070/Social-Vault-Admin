import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Platform child-order references.
 *
 * ONE CHECKOUT = ONE PARENT ORDER (public.orders). Each distinct platform in
 * that checkout gets one child order whose reference is `<PREFIX>-XXXXXX`.
 * WhatsApp Page BM belongs to Facebook, but that assignment is EXPLICIT
 * configuration on the Delivery Type - never inferred from product names.
 */

export type DeliveryPlatform = 'facebook' | 'instagram' | 'twitter' | 'gmail';

export const DELIVERY_PLATFORMS: DeliveryPlatform[] = [
  'facebook',
  'instagram',
  'twitter',
  'gmail',
];

const PREFIX: Record<DeliveryPlatform, string> = {
  facebook: 'FB',
  instagram: 'IG',
  twitter: 'TW',
  gmail: 'GM',
};

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const SUFFIX_LENGTH = 6;

export function platformPrefix(platform: DeliveryPlatform): string {
  return PREFIX[platform];
}

/** Generates one candidate reference. Uniqueness is guaranteed by the DB. */
export function generatePlatformReference(platform: DeliveryPlatform): string {
  let suffix = '';
  for (let i = 0; i < SUFFIX_LENGTH; i++) {
    suffix += ALPHABET[crypto.randomInt(ALPHABET.length)];
  }
  return `${PREFIX[platform]}-${suffix}`;
}

export interface PlatformChildOrder {
  id: string;
  reference: string;
  platform: DeliveryPlatform;
  deliveryStatus: string;
}

type ChildRow = {
  id: string;
  reference: string;
  platform: string;
  delivery_status: string;
};

function mapChild(row: ChildRow): PlatformChildOrder {
  return {
    id: row.id,
    reference: row.reference,
    platform: row.platform as DeliveryPlatform,
    deliveryStatus: row.delivery_status,
  };
}

/**
 * Idempotently returns (or creates) the single child order for a platform.
 * Collision-safe: a reference clash retries, a concurrent insert for the same
 * parent+platform re-reads the existing durable row.
 */
export async function ensurePlatformChildOrder(
  service: SupabaseClient,
  parentOrderId: string,
  platform: DeliveryPlatform
): Promise<PlatformChildOrder> {
  const readExisting = async (): Promise<PlatformChildOrder | null> => {
    const { data } = await service
      .from('platform_child_orders')
      .select('id, reference, platform, delivery_status')
      .eq('parent_order_id', parentOrderId)
      .eq('platform', platform)
      .maybeSingle();
    return data ? mapChild(data as ChildRow) : null;
  };

  const existing = await readExisting();
  if (existing) return existing;

  for (let attempt = 0; attempt < 10; attempt++) {
    const reference = generatePlatformReference(platform);
    const { data, error } = await service
      .from('platform_child_orders')
      .insert({ parent_order_id: parentOrderId, platform, reference })
      .select('id, reference, platform, delivery_status')
      .single();

    if (!error && data) return mapChild(data as ChildRow);

    if (error?.code === '23505') {
      const raced = await readExisting();
      if (raced) return raced;
      continue; // reference collision only - try another reference
    }
    throw new Error(error?.message ?? 'Failed to create platform child order.');
  }

  throw new Error('Unable to allocate a unique platform reference.');
}
