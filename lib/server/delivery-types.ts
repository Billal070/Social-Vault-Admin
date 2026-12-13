import type { SupabaseClient } from '@supabase/supabase-js';
import type { DeliveryPlatform, DeliveryType } from '@/lib/types/admin';

/**
 * Owner-only Delivery Type helpers. A Delivery Type is a first-class mapping
 * (platform + source tab gid + template tab gid + column mapping). Many
 * products may reference the same Delivery Type.
 */

export interface DeliveryTypeRow {
  id: string;
  platform: string;
  label: string;
  source_spreadsheet_id: string;
  source_sheet_gid: number | string;
  source_sheet_title?: string | null;
  template_spreadsheet_id: string;
  template_sheet_gid: number | string;
  template_sheet_title?: string | null;
  column_mapping?: Record<string, string> | null;
  is_enabled: boolean;
  created_at?: string;
  updated_at?: string;
}

export function toDeliveryTypeDto(row: DeliveryTypeRow, productCount = 0): DeliveryType {
  return {
    id: row.id,
    platform: row.platform as DeliveryPlatform,
    label: row.label,
    sourceSpreadsheetId: row.source_spreadsheet_id,
    sourceSheetGid: Number(row.source_sheet_gid),
    sourceSheetTitle: row.source_sheet_title ?? null,
    templateSpreadsheetId: row.template_spreadsheet_id ?? null,
    templateSheetGid: row.template_sheet_gid == null ? null : Number(row.template_sheet_gid),
    templateSheetTitle: row.template_sheet_title ?? null,
    columnMapping: (row.column_mapping ?? {}) as Record<string, string>,
    isEnabled: Boolean(row.is_enabled),
    productCount,
    createdAt: row.created_at ?? '',
    updatedAt: row.updated_at ?? '',
  };
}

export function isUniqueViolation(error: { code?: string } | null | undefined): boolean {
  return error?.code === '23505';
}

export const DELIVERY_TYPE_CONFLICT_MESSAGE =
  'Another Delivery Type already uses that source or template tab GID. Each tab can map to only one Delivery Type.';

/**
 * Server-side validation for a product's automated delivery configuration.
 * Fails closed on a missing/unknown/deactivated Delivery Type.
 */
export async function validateProductDeliveryConfig(
  service: SupabaseClient,
  input: { deliveryEnabled: boolean; deliveryTypeId: string | null }
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (input.deliveryEnabled && !input.deliveryTypeId) {
    return {
      ok: false,
      message: 'Choose a Delivery Type or turn off automated delivery.',
    };
  }
  if (!input.deliveryTypeId) return { ok: true };

  const { data, error } = await service
    .from('delivery_types')
    .select('id, is_enabled')
    .eq('id', input.deliveryTypeId)
    .maybeSingle();

  if (error) {
    return { ok: false, message: 'Unable to verify the selected Delivery Type.' };
  }
  if (!data) {
    return { ok: false, message: 'Selected Delivery Type does not exist.' };
  }
  if (input.deliveryEnabled && !data.is_enabled) {
    return {
      ok: false,
      message:
        'Selected Delivery Type is deactivated. Choose an active type or turn off automated delivery.',
    };
  }
  return { ok: true };
}
