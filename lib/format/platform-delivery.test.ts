import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPlatformDeliveryPath,
  claimFifoRows,
  groupAllocationsByChildAndType,
  planDeliveryWrites,
  planHighlightFills,
  planReservationWrites,
  planTrackingWrites,
  sanitizeFileSegment,
  selectFifoRows,
  type AllocationFixture,
} from './platform-delivery';

function allocation(overrides: Partial<AllocationFixture>): AllocationFixture {
  return {
    vaultItemId: 'vault-1',
    sourceRecordId: 'ROW-1',
    sourceRowFingerprint: 'fp-1',
    productTitle: 'Product',
    childOrderId: 'child-fb',
    childReference: 'FB-A7K92P',
    childPlatform: 'facebook',
    deliveryTypeId: 'type-1',
    deliveryTypeLabel: 'ID + BM',
    ...overrides,
  };
}

test('groupAllocationsByChildAndType groups by child then Delivery Type and excludes non-delivery', () => {
  const groups = groupAllocationsByChildAndType([
    allocation({ vaultItemId: 'v1', deliveryTypeId: 'type-bm', deliveryTypeLabel: 'BM' }),
    allocation({ vaultItemId: 'v2', deliveryTypeId: 'type-bm', deliveryTypeLabel: 'BM', sourceRecordId: 'ROW-2' }),
    allocation({ vaultItemId: 'v3', deliveryTypeId: 'type-id', deliveryTypeLabel: 'ID + BM', sourceRecordId: 'ROW-3' }),
    allocation({ vaultItemId: 'v4', deliveryTypeId: 'type-wa', deliveryTypeLabel: 'WhatsApp Page BM', sourceRecordId: 'ROW-4' }),
    allocation({
      vaultItemId: 'v5',
      childOrderId: 'child-ig',
      childReference: 'IG-B4M82Q',
      childPlatform: 'instagram',
      deliveryTypeId: 'type-ig',
      deliveryTypeLabel: 'Instagram',
      sourceRecordId: 'ROW-5',
    }),
    allocation({
      vaultItemId: 'v6',
      childOrderId: null,
      childReference: null,
      childPlatform: null,
      deliveryTypeId: null,
      deliveryTypeLabel: null,
      sourceRecordId: 'ROW-6',
    }),
  ]);

  assert.equal(groups.length, 2);
  const fb = groups.find((group) => group.childReference === 'FB-A7K92P');
  assert.ok(fb);
  assert.equal(fb.platform, 'facebook');
  assert.deepEqual(
    fb.deliveryTypes.map((type) => [type.label, type.allocations.length]),
    [
      ['BM', 2],
      ['ID + BM', 1],
      ['WhatsApp Page BM', 1],
    ]
  );

  const ig = groups.find((group) => group.childReference === 'IG-B4M82Q');
  assert.equal(ig?.deliveryTypes.length, 1);
  assert.equal(ig?.deliveryTypes[0].allocations.length, 1);
});

test('buildPlatformDeliveryPath is deterministic, sanitized and version-bounded', () => {
  const input = {
    orderId: 'order-1',
    deliveryVersion: 2,
    childReference: 'FB-A7K92P',
    deliveryTypeId: '11111111-1111-4111-8111-111111111111',
    label: 'ID + BM',
  };
  const a = buildPlatformDeliveryPath(input);
  const b = buildPlatformDeliveryPath({ ...input, deliveryVersion: 2 });
  assert.deepEqual(a, b);
  assert.equal(a.storagePath, 'orders/order-1/v2/FB-A7K92P/11111111-1111-4111-8111-111111111111.xlsx');
  assert.equal(a.fileName, 'FB-A7K92P-ID-BM.xlsx');
  assert.equal(
    buildPlatformDeliveryPath({ ...input, deliveryVersion: 0 }).storagePath,
    'orders/order-1/v1/FB-A7K92P/11111111-1111-4111-8111-111111111111.xlsx'
  );
  assert.equal(sanitizeFileSegment('  ?? ', 'fallback'), 'fallback');
});

test('planTrackingWrites appends tracking headers at the rightmost end without duplicates', () => {
  const plan = planTrackingWrites({
    headers: ['ID', 'User', 'DELIVERY STATUS'],
    rows: [{ rowNumber: 2, values: ['R1', 'alice'] }],
    deliveries: [
      {
        sourceRecordId: 'R1',
        childReference: 'FB-ABC123',
        buyerEmail: 'buyer@example.com',
        deliveredAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  });

  // DELIVERY STATUS already exists at index 2; the other three are appended.
  assert.deepEqual(plan.missingHeaders, [
    { columnIndex: 3, header: 'ORDER ID' },
    { columnIndex: 4, header: 'BUYER EMAIL' },
    { columnIndex: 5, header: 'DELIVERED AT' },
  ]);
  assert.deepEqual(plan.values, [
    { rowNumber: 2, columnIndex: 2, value: 'DELIVERED' },
    { rowNumber: 2, columnIndex: 3, value: 'FB-ABC123' },
    { rowNumber: 2, columnIndex: 4, value: 'buyer@example.com' },
    { rowNumber: 2, columnIndex: 5, value: '2026-01-01T00:00:00.000Z' },
  ]);
  assert.deepEqual(plan.fills, [{ rowNumber: 2, tone: 'latest' }]);
  assert.equal(plan.latestRowNumber, 2);
});

test('planTrackingWrites marks exactly the newest delivery dark and older ones light', () => {
  const plan = planTrackingWrites({
    headers: ['ID', 'User', 'DELIVERY STATUS', 'ORDER ID', 'BUYER EMAIL', 'DELIVERED AT'],
    rows: [
      { rowNumber: 2, values: ['R1', 'alice', '', '', '', ''] },
      { rowNumber: 3, values: ['R2', 'bob', '', '', '', ''] },
      { rowNumber: 4, values: ['R3', 'carol', '', '', '', ''] },
    ],
    deliveries: [
      {
        sourceRecordId: 'R1',
        childReference: 'FB-OLD111',
        buyerEmail: 'b@example.com',
        deliveredAt: '2026-01-01T00:00:00.000Z',
      },
      {
        sourceRecordId: 'R2',
        childReference: 'FB-NEW222',
        buyerEmail: 'b@example.com',
        deliveredAt: '2026-02-01T00:00:00.000Z',
      },
    ],
  });

  assert.deepEqual(plan.fills, [
    { rowNumber: 2, tone: 'delivered' },
    { rowNumber: 3, tone: 'latest' },
  ]);
  assert.equal(plan.latestRowNumber, 3);
});

test('an old retry never re-darkens an older row when the sheet already holds a newer delivery', () => {
  const plan = planTrackingWrites({
    headers: ['ID', 'DELIVERY STATUS', 'ORDER ID', 'BUYER EMAIL', 'DELIVERED AT'],
    rows: [
      { rowNumber: 2, values: ['R1', 'DELIVERED', 'FB-OLD111', 'b@example.com', '2026-01-01T00:00:00.000Z'] },
      { rowNumber: 3, values: ['R2', 'DELIVERED', 'FB-NEW222', 'b@example.com', '2026-02-01T00:00:00.000Z'] },
    ],
    deliveries: [
      {
        sourceRecordId: 'R1',
        childReference: 'FB-OLD111',
        buyerEmail: 'b@example.com',
        deliveredAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  });

  // Only the retried row is touched; it is lighter than the newer durable row.
  assert.deepEqual(plan.fills, [{ rowNumber: 2, tone: 'delivered' }]);
  assert.equal(plan.latestRowNumber, null);
});

test('an explicit record-ID column survives row reordering', () => {
  const plan = planTrackingWrites({
    headers: ['ID', 'User', 'DELIVERY STATUS', 'ORDER ID', 'BUYER EMAIL', 'DELIVERED AT'],
    rows: [
      { rowNumber: 2, values: ['R2', 'bob', '', '', '', ''] },
      { rowNumber: 3, values: ['R1', 'alice', '', '', '', ''] },
    ],
    deliveries: [
      {
        sourceRecordId: 'R1',
        childReference: 'FB-ABC123',
        buyerEmail: 'buyer@example.com',
        deliveredAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    recordIdColumn: 'ID',
  });

  assert.deepEqual(plan.unresolved, []);
  assert.ok(plan.values.every((value) => value.rowNumber === 3));
});

test('an explicit record-ID column refuses duplicates or a missing column', () => {
  const duplicate = planTrackingWrites({
    headers: ['ID', 'User'],
    rows: [
      { rowNumber: 2, values: ['R1', 'a'] },
      { rowNumber: 3, values: ['R1', 'b'] },
    ],
    deliveries: [
      {
        sourceRecordId: 'R1',
        childReference: 'FB-ABC123',
        buyerEmail: 'buyer@example.com',
        deliveredAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    recordIdColumn: 'ID',
  });
  assert.equal(duplicate.values.length, 0);
  assert.match(duplicate.unresolved[0].reason, /appears in 2 rows/);

  const missingColumn = planTrackingWrites({
    headers: ['Account', 'User'],
    rows: [{ rowNumber: 2, values: ['R1', 'a'] }],
    deliveries: [
      {
        sourceRecordId: 'R1',
        childReference: 'FB-ABC123',
        buyerEmail: 'buyer@example.com',
        deliveredAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    recordIdColumn: 'ID',
  });
  assert.equal(missingColumn.values.length, 0);
  assert.match(missingColumn.unresolved[0].reason, /was not found/);
});

test('planTrackingWrites refuses ambiguous or missing source record IDs', () => {
  const plan = planTrackingWrites({
    headers: ['ID', 'User'],
    rows: [
      { rowNumber: 2, values: ['DUP', 'a'] },
      { rowNumber: 3, values: ['DUP', 'b'] },
      { rowNumber: 4, values: ['ONLY', 'c'] },
    ],
    deliveries: [
      { sourceRecordId: 'DUP', childReference: 'FB-1', buyerEmail: 'b@e.com', deliveredAt: '2026-01-01T00:00:00.000Z' },
      { sourceRecordId: 'MISSING', childReference: 'FB-2', buyerEmail: 'b@e.com', deliveredAt: '2026-01-01T00:00:00.000Z' },
    ],
  });

  assert.equal(plan.values.length, 0);
  assert.equal(plan.fills.length, 0);
  assert.deepEqual(
    plan.unresolved.map((item) => item.sourceRecordId),
    ['DUP', 'MISSING']
  );
});

// ---------------------------------------------------------------------------
// Direct Google Sheets FIFO
// ---------------------------------------------------------------------------

function fpRow(rowNumber: number, values: string[], fingerprint: string) {
  return { rowNumber, values, fingerprint };
}

test('selectFifoRows takes the first available rows and skips PROCESSING/DELIVERED', () => {
  const headers = ['UID', 'PASSWORD', 'DELIVERY STATUS'];
  const rows = [
    fpRow(2, ['u1', 'p1', ''], 'fp1'),
    fpRow(3, ['u2', 'p2', 'PROCESSING'], 'fp2'),
    fpRow(4, ['u3', 'p3', 'DELIVERED'], 'fp3'),
    fpRow(5, ['u4', 'p4', ''], 'fp4'),
    fpRow(6, ['u5', 'p5', 'WEIRD'], 'fp5'),
    fpRow(7, ['u6', 'p6', ''], 'fp6'),
  ];

  const selection = selectFifoRows({ headers, rows, quantity: 2 });
  assert.deepEqual(selection.selected.map((row) => row.fingerprint), ['fp1', 'fp4']);
  assert.equal(selection.insufficient, false);
  assert.equal(selection.available, 3);
  assert.equal(selection.skippedUnknownStatus, 1);
});

test('selectFifoRows reports insufficient inventory without a partial selection being used', () => {
  const selection = selectFifoRows({
    headers: ['UID', 'DELIVERY STATUS'],
    rows: [fpRow(2, ['u1', ''], 'fp1'), fpRow(3, ['u2', 'PROCESSING'], 'fp2')],
    quantity: 3,
  });
  assert.equal(selection.selected.length, 1);
  assert.equal(selection.insufficient, true);
  assert.equal(selection.available, 1);
  assert.equal(selection.required, 3);
});

test('claimFifoRows never lets two concurrent workers claim the same row', async () => {
  const claimed = new Set<string>();
  const claim = async (row: { fingerprint: string }) => {
    if (claimed.has(row.fingerprint)) return false;
    claimed.add(row.fingerprint);
    return true;
  };
  const candidates = [fpRow(2, ['u1'], 'fp1'), fpRow(3, ['u2'], 'fp2')];

  const [workerA, workerB] = await Promise.all([
    claimFifoRows({ candidates, quantity: 1, claim }),
    claimFifoRows({ candidates, quantity: 1, claim }),
  ]);

  assert.equal(workerA.claimed[0].fingerprint, 'fp1');
  assert.equal(workerB.claimed[0].fingerprint, 'fp2');
  assert.equal(workerA.insufficient, false);
  assert.equal(workerB.insufficient, false);
  assert.equal(claimed.size, 2);
});

test('claimFifoRows reports insufficient when every candidate is already claimed', async () => {
  const result = await claimFifoRows({
    candidates: [fpRow(2, ['u1'], 'fp1')],
    quantity: 2,
    claim: async () => true,
  });
  assert.equal(result.claimed.length, 1);
  assert.equal(result.insufficient, true);
});

test('planReservationWrites sets PROCESSING, child reference and Buyer email', () => {
  const plan = planReservationWrites({
    headers: ['UID', 'PASSWORD'],
    rows: [fpRow(2, ['u1', 'p1'], 'fp1')],
    reservations: [
      { fingerprint: 'fp1', childReference: 'FB-ABC123', buyerEmail: 'buyer@example.com' },
    ],
  });

  assert.deepEqual(plan.missingHeaders.map((h) => h.header), [
    'DELIVERY STATUS',
    'ORDER ID',
    'BUYER EMAIL',
    'DELIVERED AT',
  ]);
  assert.deepEqual(plan.values, [
    { rowNumber: 2, columnIndex: 2, value: 'PROCESSING' },
    { rowNumber: 2, columnIndex: 3, value: 'FB-ABC123' },
    { rowNumber: 2, columnIndex: 4, value: 'buyer@example.com' },
  ]);
});

test('planReservationWrites refuses a moved/edited or ambiguous fingerprint', () => {
  const plan = planReservationWrites({
    headers: ['UID', 'DELIVERY STATUS'],
    rows: [fpRow(2, ['u1', ''], 'fp1'), fpRow(3, ['u1', ''], 'fp1')],
    reservations: [
      { fingerprint: 'fp1', childReference: 'FB-ABC123', buyerEmail: 'b@example.com' },
      { fingerprint: 'missing', childReference: 'FB-DEF456', buyerEmail: 'b@example.com' },
    ],
  });
  assert.equal(plan.values.length, 0);
  assert.deepEqual(plan.unresolved.map((u) => u.fingerprint), ['fp1', 'missing']);
});

test('planDeliveryWrites marks DELIVERED and never lowers an existing timestamp', () => {
  const plan = planDeliveryWrites({
    headers: ['UID', 'DELIVERY STATUS', 'ORDER ID', 'BUYER EMAIL', 'DELIVERED AT'],
    rows: [fpRow(2, ['u1', 'PROCESSING', 'FB-ABC123', 'b@example.com', '2026-05-01T00:00:00.000Z'], 'fp1')],
    deliveries: [{ fingerprint: 'fp1', deliveredAt: '2026-04-01T00:00:00.000Z' }],
  });

  assert.deepEqual(plan.values, [
    { rowNumber: 2, columnIndex: 1, value: 'DELIVERED' },
    { rowNumber: 2, columnIndex: 4, value: '2026-05-01T00:00:00.000Z' },
  ]);
});

test('planHighlightFills promotes only the durable latest row and never an old retry', () => {
  const rows = [fpRow(2, [], 'fp1'), fpRow(3, [], 'fp2'), fpRow(4, [], 'fp3')];

  const full = planHighlightFills({
    rows,
    deliveredFingerprints: ['fp1', 'fp2'],
    latestFingerprint: 'fp2',
  });
  assert.deepEqual(full, [
    { rowNumber: 2, tone: 'delivered' },
    { rowNumber: 3, tone: 'latest' },
  ]);

  // An old retry for fp1 still sees fp2 as the durable latest.
  const retry = planHighlightFills({
    rows,
    deliveredFingerprints: ['fp1', 'fp2'],
    latestFingerprint: 'fp2',
  });
  assert.equal(retry.find((fill) => fill.rowNumber === 2)?.tone, 'delivered');
  assert.equal(retry.find((fill) => fill.rowNumber === 3)?.tone, 'latest');
});
