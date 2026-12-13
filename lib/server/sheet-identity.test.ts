import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRowFingerprint } from './sheet-identity';

const HEADERS = ['UID', 'PASSWORD', 'MAIL', 'DELIVERY STATUS', 'ORDER ID', 'BUYER EMAIL', 'DELIVERED AT'];

function fp(values: string[], overrides: Partial<{ spreadsheetId: string; sheetGid: number; headers: string[] }> = {}) {
  return computeRowFingerprint({
    spreadsheetId: overrides.spreadsheetId ?? 'sheet-1',
    sheetGid: overrides.sheetGid ?? 100,
    headers: overrides.headers ?? HEADERS,
    values,
  });
}

test('fingerprint ignores the four mutable tracking columns', () => {
  const base = ['user-1', 'pass-1', 'mail@example.test', '', '', '', ''];
  const processing = ['user-1', 'pass-1', 'mail@example.test', 'PROCESSING', 'FB-AAAAAA', 'buyer@example.test', ''];
  const delivered = ['user-1', 'pass-1', 'mail@example.test', 'DELIVERED', 'FB-AAAAAA', 'buyer@example.test', '2026-03-01T00:00:00.000Z'];
  assert.equal(fp(base), fp(processing));
  assert.equal(fp(base), fp(delivered));
});

test('fingerprint is stable regardless of row position and changes with account data', () => {
  const a = ['user-1', 'pass-1', 'mail@example.test', '', '', '', ''];
  // Row position is not an input at all, so a sorted/moved row keeps its hash.
  assert.equal(fp(a), fp([...a]));
  assert.notEqual(fp(a), fp(['user-1', 'pass-2', 'mail@example.test', '', '', '', '']));
  assert.notEqual(fp(a), fp(['user-2', 'pass-1', 'mail@example.test', '', '', '', '']));
});

test('fingerprint is bound to the spreadsheet and numeric GID', () => {
  const a = ['user-1', 'pass-1', '', '', '', '', ''];
  assert.notEqual(fp(a), fp(a, { sheetGid: 101 }));
  assert.notEqual(fp(a), fp(a, { spreadsheetId: 'sheet-2' }));
});

test('fingerprint is deterministic and 64 hex chars', () => {
  const a = ['user-1', 'pass-1', '', '', '', '', ''];
  assert.equal(fp(a), fp(a));
  assert.match(fp(a), /^[0-9a-f]{64}$/);
});
