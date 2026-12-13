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

// ============================================================================
// Direct Google Sheets FIFO (fingerprint-based, no record-ID column)
// ============================================================================

const TRACKING_SET = new Set<string>(TRACKING_COLUMNS.map((column) => column.toUpperCase()));

export function trackingIndexes(
  headers: string[]
): Partial<Record<TrackingColumn, number>> {
  const normalized = headers.map((header) => String(header ?? '').trim().toUpperCase());
  const indexes: Partial<Record<TrackingColumn, number>> = {};
  for (const column of TRACKING_COLUMNS) {
    const index = normalized.indexOf(column);
    if (index >= 0) indexes[column] = index;
  }
  return indexes;
}

/**
 * Drops the four mutable tracking columns so fingerprints and Buyer XLSX
 * output never depend on delivery state.
 */
export function accountHeadersAndValues(
  headers: string[],
  values: string[]
): { headers: string[]; values: string[] } {
  const keptHeaders: string[] = [];
  const keptValues: string[] = [];
  headers.forEach((header, index) => {
    if (TRACKING_SET.has(String(header ?? '').trim().toUpperCase())) return;
    keptHeaders.push(header);
    keptValues.push(String(values[index] ?? ''));
  });
  return { headers: keptHeaders, values: keptValues };
}

export interface FingerprintedRow {
  rowNumber: number;
  values: string[];
  fingerprint: string;
}

export interface FifoSelection {
  selected: FingerprintedRow[];
  insufficient: boolean;
  available: number;
  required: number;
  skippedUnknownStatus: number;
}

/**
 * Top-to-bottom FIFO selection. Blank DELIVERY STATUS is available;
 * PROCESSING and DELIVERED are skipped; any other non-blank status is skipped
 * safely and reported.
 */
export function selectFifoRows(input: {
  headers: string[];
  rows: FingerprintedRow[];
  quantity: number;
}): FifoSelection {
  const statusIndex = trackingIndexes(input.headers)['DELIVERY STATUS'];
  const required = Math.max(0, Math.trunc(input.quantity));
  const availableRows: FingerprintedRow[] = [];
  let skippedUnknownStatus = 0;

  for (const row of input.rows) {
    const status =
      statusIndex === undefined
        ? ''
        : String(row.values[statusIndex] ?? '').trim().toUpperCase();

    if (!status) {
      availableRows.push(row);
      continue;
    }
    if (status === 'PROCESSING' || status === 'DELIVERED') continue;
    skippedUnknownStatus += 1;
  }

  return {
    selected: availableRows.slice(0, required),
    insufficient: availableRows.length < required,
    available: availableRows.length,
    required,
    skippedUnknownStatus,
  };
}

/**
 * Claims selected rows through a callback (the DB unique reservation).
 * A lost race moves on to the next candidate, so two workers never reserve the
 * same source row.
 */
export async function claimFifoRows(input: {
  candidates: FingerprintedRow[];
  quantity: number;
  claim: (row: FingerprintedRow) => Promise<boolean>;
}): Promise<{ claimed: FingerprintedRow[]; insufficient: boolean }> {
  const claimed: FingerprintedRow[] = [];
  for (const row of input.candidates) {
    if (claimed.length >= input.quantity) break;
    if (await input.claim(row)) claimed.push(row);
  }
  return { claimed, insufficient: claimed.length < input.quantity };
}

export interface ReservationWrite {
  fingerprint: string;
  childReference: string;
  buyerEmail: string;
}

export interface DeliveryWrite {
  fingerprint: string;
  deliveredAt: string;
}

export interface TrackingWritePlan {
  missingHeaders: Array<{ columnIndex: number; header: TrackingColumn }>;
  values: TrackingValueUpdate[];
  unresolved: Array<{ fingerprint: string; reason: string }>;
}

function trackingHeaderPlan(headers: string[]): {
  headers: string[];
  missingHeaders: TrackingWritePlan['missingHeaders'];
  indexes: Partial<Record<TrackingColumn, number>>;
} {
  const nextHeaders = [...headers];
  const normalized = nextHeaders.map((header) => String(header ?? '').trim().toUpperCase());
  const missingHeaders: TrackingWritePlan['missingHeaders'] = [];
  const indexes: Partial<Record<TrackingColumn, number>> = {};

  for (const column of TRACKING_COLUMNS) {
    let index = normalized.indexOf(column);
    if (index < 0) {
      index = nextHeaders.length;
      nextHeaders.push(column);
      normalized.push(column);
      missingHeaders.push({ columnIndex: index, header: column });
    }
    indexes[column] = index;
  }
  return { headers: nextHeaders, missingHeaders, indexes };
}

function matchByFingerprint(
  rows: FingerprintedRow[],
  fingerprint: string
): { row: FingerprintedRow | null; reason?: string } {
  const matches = rows.filter((row) => row.fingerprint === fingerprint);
  if (matches.length === 1) return { row: matches[0] };
  return {
    row: null,
    reason:
      matches.length === 0
        ? 'Source row fingerprint not found (row moved, edited or deleted).'
        : `Source row fingerprint matched ${matches.length} rows.`,
  };
}

/** Reserve: PROCESSING + child reference + Buyer email, DELIVERED AT untouched. */
export function planReservationWrites(input: {
  headers: string[];
  rows: FingerprintedRow[];
  reservations: ReservationWrite[];
}): TrackingWritePlan {
  const { missingHeaders, indexes } = trackingHeaderPlan(input.headers);
  const values: TrackingValueUpdate[] = [];
  const unresolved: TrackingWritePlan['unresolved'] = [];

  for (const reservation of input.reservations) {
    const match = matchByFingerprint(input.rows, reservation.fingerprint);
    if (!match.row) {
      unresolved.push({ fingerprint: reservation.fingerprint, reason: match.reason as string });
      continue;
    }
    values.push(
      { rowNumber: match.row.rowNumber, columnIndex: indexes['DELIVERY STATUS'] as number, value: 'PROCESSING' },
      { rowNumber: match.row.rowNumber, columnIndex: indexes['ORDER ID'] as number, value: reservation.childReference },
      { rowNumber: match.row.rowNumber, columnIndex: indexes['BUYER EMAIL'] as number, value: reservation.buyerEmail }
    );
  }

  return { missingHeaders, values, unresolved };
}

/** Deliver: DELIVERED + timestamp. An existing later timestamp is never lowered. */
export function planDeliveryWrites(input: {
  headers: string[];
  rows: FingerprintedRow[];
  deliveries: DeliveryWrite[];
}): TrackingWritePlan {
  const { missingHeaders, indexes } = trackingHeaderPlan(input.headers);
  const values: TrackingValueUpdate[] = [];
  const unresolved: TrackingWritePlan['unresolved'] = [];
  const deliveredAtIndex = indexes['DELIVERED AT'] as number;

  for (const delivery of input.deliveries) {
    const match = matchByFingerprint(input.rows, delivery.fingerprint);
    if (!match.row) {
      unresolved.push({ fingerprint: delivery.fingerprint, reason: match.reason as string });
      continue;
    }
    const existing = String(match.row.values[deliveredAtIndex] ?? '').trim();
    const effective =
      existing && Date.parse(existing) > Date.parse(delivery.deliveredAt)
        ? existing
        : delivery.deliveredAt;
    values.push(
      { rowNumber: match.row.rowNumber, columnIndex: indexes['DELIVERY STATUS'] as number, value: 'DELIVERED' },
      { rowNumber: match.row.rowNumber, columnIndex: deliveredAtIndex, value: effective }
    );
  }

  return { missingHeaders, values, unresolved };
}

/**
 * Fills every durably delivered row light green and only the durable latest
 * row dark green. An old retry passes the same durable latest fingerprint, so
 * it cannot promote itself.
 */
export function planHighlightFills(input: {
  rows: FingerprintedRow[];
  deliveredFingerprints: string[];
  latestFingerprint: string | null;
}): TrackingFill[] {
  const delivered = new Set(input.deliveredFingerprints);
  const fills: TrackingFill[] = [];
  for (const row of input.rows) {
    if (!delivered.has(row.fingerprint)) continue;
    fills.push({
      rowNumber: row.rowNumber,
      tone: row.fingerprint === input.latestFingerprint ? 'latest' : 'delivered',
    });
  }
  return fills;
}

/** Release: clear the reservation cells, leaving DELIVERED AT untouched. */
export function planReleaseWrites(input: {
  headers: string[];
  rows: FingerprintedRow[];
  fingerprints: string[];
}): TrackingWritePlan {
  const indexes = trackingIndexes(input.headers);
  const values: TrackingValueUpdate[] = [];
  const unresolved: TrackingWritePlan['unresolved'] = [];

  for (const fingerprint of input.fingerprints) {
    const match = matchByFingerprint(input.rows, fingerprint);
    if (!match.row) {
      unresolved.push({ fingerprint, reason: match.reason as string });
      continue;
    }
    (['DELIVERY STATUS', 'ORDER ID', 'BUYER EMAIL'] as TrackingColumn[]).forEach((column) => {
      const columnIndex = indexes[column];
      if (columnIndex === undefined) return;
      values.push({ rowNumber: match.row!.rowNumber, columnIndex, value: '' });
    });
  }

  return { missingHeaders: [], values, unresolved };
}
