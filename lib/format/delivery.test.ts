import test from 'node:test';
import assert from 'node:assert/strict';
import {
  columnMappingToEntries,
  entriesToColumnMapping,
  evaluateStoredTab,
  MAX_COLUMN_MAPPING_ENTRIES,
  validateColumnMapping,
} from './delivery';

test('column mapping round-trips and trims blank rows', () => {
  const mapping = { 'Account ID': 'uid', Password: 'pass', Empty: '   ' };
  const entries = columnMappingToEntries(mapping);
  assert.deepEqual(entries, [
    { templateColumn: 'Account ID', sourceColumn: 'uid' },
    { templateColumn: 'Password', sourceColumn: 'pass' },
    { templateColumn: 'Empty', sourceColumn: '   ' },
  ]);

  assert.deepEqual(entriesToColumnMapping(entries), {
    'Account ID': 'uid',
    Password: 'pass',
  });
  assert.deepEqual(entriesToColumnMapping([{ templateColumn: ' ', sourceColumn: 'x' }]), {});
});

test('evaluateStoredTab matches by numeric gid, survives renames, and never guesses by title', () => {
  const tabs = [
    { sheetId: 0, title: 'Renamed Older Tab' },
    { sheetId: 1381960373, title: 'ID + BM' },
  ];

  assert.deepEqual(evaluateStoredTab(1381960373, tabs), {
    status: 'found',
    title: 'ID + BM',
  });
  assert.deepEqual(evaluateStoredTab(0, tabs), {
    status: 'found',
    title: 'Renamed Older Tab',
  });
  assert.deepEqual(evaluateStoredTab(999, tabs), { status: 'missing', title: null });
  // Without live metadata the status is unknown, never a title-based guess.
  assert.deepEqual(evaluateStoredTab(1381960373, null), { status: 'unknown', title: null });
});

test('validateColumnMapping accepts empty and well-formed mappings', () => {
  assert.equal(validateColumnMapping({}), null);
  assert.equal(validateColumnMapping(null), null);
  assert.equal(validateColumnMapping({ 'Account ID': 'uid', Password: 'pass' }), null);
});

test('validateColumnMapping rejects incomplete, duplicate, oversized and overlong mappings', () => {
  assert.match(validateColumnMapping({ 'Account ID': '' }) ?? '', /both a template column/);
  assert.match(validateColumnMapping({ ' ': 'uid' }) ?? '', /both a template column/);
  assert.match(
    validateColumnMapping({ 'Account ID': 'uid', 'account id': 'other' }) ?? '',
    /Duplicate template column/
  );
  assert.match(
    validateColumnMapping({ ['x'.repeat(61)]: 'uid' }) ?? '',
    /60 characters or fewer/
  );

  const tooMany: Record<string, string> = {};
  for (let i = 0; i <= MAX_COLUMN_MAPPING_ENTRIES; i += 1) tooMany[`col-${i}`] = `src-${i}`;
  assert.match(validateColumnMapping(tooMany) ?? '', /at most 60 rows/);
});
