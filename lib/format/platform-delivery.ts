/**
 * Pure planning helpers for platform child-order delivery.
 *
 * No I/O, no credentials: safe to unit test with synthetic fixtures and safe to
 * import from both server code and tests.
 */

export type PlatformKey = 'facebook' | 'instagram' | 'twitter' | 'gmail';

export const TRACKING_COLUMNS = [
  'DELIVERY STATUS',
  'ORDER ID',
  'BUYER EMAIL',
  'DELIVERED AT',
] as const;

export type TrackingColumn = (typeof TRACKING_COLUMNS)[number];

export interface AllocationFixture {
  vaultItemId: string;
  sourceRecordId: string;
  sourceRowFingerprint: string;
  productTitle: string;
  childOrderId: string | null;
  childReference: string | null;
  childPlatform: PlatformKey | null;
  deliveryTypeId: string | null;
  deliveryTypeLabel: string | null;
}

export interface GroupedDeliveryType {
  deliveryTypeId: string;
  label: string;
  allocations: AllocationFixture[];
}

export interface GroupedPlatformDelivery {
  childOrderId: string;
  childReference: string;
  platform: PlatformKey;
  deliveryTypes: GroupedDeliveryType[];
}

/**
 * Groups durable allocation records by platform child order, then by Delivery
 * Type. Non-delivery allocations (no child order / no Delivery Type) are
 * excluded and keep their legacy behavior.
 */
export function groupAllocationsByChildAndType(
  allocations: AllocationFixture[]
): GroupedPlatformDelivery[] {
  const children = new Map<string, GroupedPlatformDelivery>();
  const types = new Map<string, GroupedDeliveryType>();

  for (const allocation of allocations) {
    if (
      !allocation.childOrderId ||
      !allocation.childReference ||
      !allocation.childPlatform ||
      !allocation.deliveryTypeId
    ) {
      continue;
    }

    let child = children.get(allocation.childOrderId);
    if (!child) {
      child = {
        childOrderId: allocation.childOrderId,
        childReference: allocation.childReference,
        platform: allocation.childPlatform,
        deliveryTypes: [],
      };
      children.set(allocation.childOrderId, child);
    }

    const typeKey = `${allocation.childOrderId}:${allocation.deliveryTypeId}`;
    let type = types.get(typeKey);
    if (!type) {
      type = {
        deliveryTypeId: allocation.deliveryTypeId,
        label: allocation.deliveryTypeLabel ?? allocation.productTitle,
        allocations: [],
      };
      types.set(typeKey, type);
      child.deliveryTypes.push(type);
    }
    type.allocations.push(allocation);
  }

  return [...children.values()].sort((a, b) =>
    a.childReference.localeCompare(b.childReference)
  );
}

export function sanitizeFileSegment(value: string, fallback = 'delivery'): string {
  const cleaned = value
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return cleaned || fallback;
}

/**
 * Deterministic Storage path per parent order, delivery version, child order
 * and Delivery Type. Retries overwrite the same object (upsert) instead of
 * creating duplicates.
 */
export function buildPlatformDeliveryPath(input: {
  orderId: string;
  deliveryVersion: number;
  childReference: string;
  deliveryTypeId: string;
  label: string;
}): { storagePath: string; fileName: string } {
  const version = Math.max(1, Math.floor(input.deliveryVersion));
  const child = sanitizeFileSegment(input.childReference, 'child');
  const type = sanitizeFileSegment(input.deliveryTypeId, 'type');
  const label = sanitizeFileSegment(input.label, 'delivery');
  return {
    storagePath: `orders/${input.orderId}/v${version}/${child}/${type}.xlsx`,
    fileName: `${child}-${label}.xlsx`,
  };
}

export interface SheetRow {
  rowNumber: number;
  values: string[];
}

export interface TrackingDelivery {
  sourceRecordId: string;
  childReference: string;
  buyerEmail: string;
  deliveredAt: string;
}

export interface TrackingValueUpdate {
  rowNumber: number;
  columnIndex: number;
  value: string;
}

export interface TrackingFill {
  rowNumber: number;
  tone: 'delivered' | 'latest';
}

export interface TrackingPlan {
  /** Tracking headers appended to the rightmost end, in order. */
  missingHeaders: Array<{ columnIndex: number; header: TrackingColumn }>;
  values: TrackingValueUpdate[];
  fills: TrackingFill[];
  /** Record IDs that could not be matched to exactly one sheet row. */
  unresolved: Array<{ sourceRecordId: string; reason: string }>;
  /** Row that receives the darker "latest delivered" fill, if any. */
  latestRowNumber: number | null;
}

function normalize(value: string | null | undefined): string {
  return String(value ?? '').trim().toUpperCase();
}

function parseDeliveredAt(value: string | null | undefined): number {
  const parsed = Date.parse(String(value ?? '').trim());
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

/**
 * Plans the four tracking columns, their values, and FIFO highlighting.
 *
 * - Existing headers are reused, never duplicated.
 * - Missing headers are appended at the rightmost end.
 * - A source row is matched ONLY by its exact stable record id, and only when
 *   exactly one row matches.
 * - The latest delivered row is derived from timestamps already present in the
 *   sheet plus this batch, so an old retry can never re-darken an older row.
 */
export function planTrackingWrites(input: {
  headers: string[];
  rows: SheetRow[];
  deliveries: TrackingDelivery[];
  /** Explicit stable record-ID column. When set, only that column is matched. */
  recordIdColumn?: string | null;
}): TrackingPlan {
  const headers = [...input.headers];
  const normalizedHeaders = headers.map(normalize);
  const recordIdIndex = input.recordIdColumn
    ? normalizedHeaders.indexOf(normalize(input.recordIdColumn))
    : -1;

  const columnIndexes: Partial<Record<TrackingColumn, number>> = {};
  const missingHeaders: TrackingPlan['missingHeaders'] = [];

  for (const column of TRACKING_COLUMNS) {
    let index = normalizedHeaders.indexOf(column);
    if (index < 0) {
      index = headers.length;
      headers.push(column);
      normalizedHeaders.push(column);
      missingHeaders.push({ columnIndex: index, header: column });
    }
    columnIndexes[column] = index;
  }

  const values: TrackingValueUpdate[] = [];
  const fills: TrackingFill[] = [];
  const unresolved: TrackingPlan['unresolved'] = [];
  const resolvedRows: Array<{ rowNumber: number; deliveredAt: string }> = [];

  // Highest timestamp already present in the sheet (durable delivered history).
  let latestTimestamp = Number.NEGATIVE_INFINITY;
  const deliveredAtIndex = columnIndexes['DELIVERED AT'] as number;
  for (const row of input.rows) {
    const ts = parseDeliveredAt(row.values[deliveredAtIndex]);
    if (ts > latestTimestamp) latestTimestamp = ts;
  }

  const seenRows = new Set<number>();

  for (const delivery of input.deliveries) {
    if (input.recordIdColumn && recordIdIndex < 0) {
      unresolved.push({
        sourceRecordId: delivery.sourceRecordId,
        reason: `Record ID column "${input.recordIdColumn}" was not found in the Inventory tab.`,
      });
      continue;
    }

    const matches = input.rows.filter((row) =>
      recordIdIndex >= 0
        ? String(row.values[recordIdIndex] ?? '').trim() === delivery.sourceRecordId.trim()
        : row.values.some((cell) => String(cell ?? '').trim() === delivery.sourceRecordId.trim())
    );

    if (matches.length !== 1) {
      unresolved.push({
        sourceRecordId: delivery.sourceRecordId,
        reason:
          matches.length === 0
            ? 'Source record ID not found in the Inventory tab.'
            : `Source record ID appears in ${matches.length} rows.`,
      });
      continue;
    }

    const row = matches[0];
    if (seenRows.has(row.rowNumber)) {
      unresolved.push({
        sourceRecordId: delivery.sourceRecordId,
        reason: 'Another delivery already resolved to the same sheet row.',
      });
      continue;
    }
    seenRows.add(row.rowNumber);

    // Never lower a timestamp already written by a successful earlier delivery:
    // retries must not make an older row look newer.
    const existingDeliveredAt = String(row.values[deliveredAtIndex] ?? '').trim();
    const effectiveDeliveredAt =
      parseDeliveredAt(existingDeliveredAt) > parseDeliveredAt(delivery.deliveredAt)
        ? existingDeliveredAt
        : delivery.deliveredAt;

    resolvedRows.push({ rowNumber: row.rowNumber, deliveredAt: effectiveDeliveredAt });

    values.push(
      { rowNumber: row.rowNumber, columnIndex: columnIndexes['DELIVERY STATUS'] as number, value: 'DELIVERED' },
      { rowNumber: row.rowNumber, columnIndex: columnIndexes['ORDER ID'] as number, value: delivery.childReference },
      { rowNumber: row.rowNumber, columnIndex: columnIndexes['BUYER EMAIL'] as number, value: delivery.buyerEmail },
      { rowNumber: row.rowNumber, columnIndex: columnIndexes['DELIVERED AT'] as number, value: effectiveDeliveredAt }
    );

    latestTimestamp = Math.max(latestTimestamp, parseDeliveredAt(effectiveDeliveredAt));
  }

  let latestRowNumber: number | null = null;
  let latestResolvedTimestamp = Number.NEGATIVE_INFINITY;
  for (const resolved of resolvedRows) {
    const ts = parseDeliveredAt(resolved.deliveredAt);
    // `>=` keeps the LAST row on a tie, matching FIFO allocation order.
    if (ts >= latestResolvedTimestamp && ts >= latestTimestamp) {
      latestResolvedTimestamp = ts;
      latestRowNumber = resolved.rowNumber;
    }
  }

  for (const resolved of resolvedRows) {
    fills.push({
      rowNumber: resolved.rowNumber,
      tone: resolved.rowNumber === latestRowNumber ? 'latest' : 'delivered',
    });
  }

  return { missingHeaders, values, fills, unresolved, latestRowNumber };
}
