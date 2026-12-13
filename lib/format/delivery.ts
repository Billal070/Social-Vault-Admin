/**
 * Shared, framework-neutral helpers for Delivery Type column mappings.
 *
 * A mapping row maps a Buyer-template column header (key) to an Inventory
 * source column header (value). The mapping is configuration metadata; gid
 * routing remains the only identifier used to locate a spreadsheet tab.
 */

export const MAX_COLUMN_MAPPING_ENTRIES = 60;
export const MAX_COLUMN_NAME_LENGTH = 60;

export interface SheetTabLike {
  sheetId: number;
  title: string;
}

export type StoredTabStatus = 'unknown' | 'found' | 'missing';

/**
 * Compares a stored numeric GID against live spreadsheet metadata.
 * `unknown` means no live metadata was loaded yet; never guesses by title.
 */
export function evaluateStoredTab(
  gid: number,
  tabs: SheetTabLike[] | null | undefined
): { status: StoredTabStatus; title: string | null } {
  if (!tabs) return { status: 'unknown', title: null };
  const match = tabs.find((tab) => Number(tab.sheetId) === Number(gid));
  return match
    ? { status: 'found', title: match.title }
    : { status: 'missing', title: null };
}

export interface ColumnMappingEntry {
  templateColumn: string;
  sourceColumn: string;
}

export function columnMappingToEntries(
  mapping: Record<string, string> | null | undefined
): ColumnMappingEntry[] {
  return Object.entries(mapping ?? {}).map(([templateColumn, sourceColumn]) => ({
    templateColumn,
    sourceColumn,
  }));
}

export function entriesToColumnMapping(
  entries: ColumnMappingEntry[]
): Record<string, string> {
  const mapping: Record<string, string> = {};
  for (const entry of entries) {
    const key = entry.templateColumn.trim();
    const value = entry.sourceColumn.trim();
    if (key && value) mapping[key] = value;
  }
  return mapping;
}

/**
 * Returns a human-readable error, or null when the mapping is valid.
 * Keys are template headers and must be unique case-insensitively.
 */
export function validateColumnMapping(
  mapping: Record<string, string> | null | undefined
): string | null {
  const entries = Object.entries(mapping ?? {});
  if (entries.length > MAX_COLUMN_MAPPING_ENTRIES) {
    return `Column mapping supports at most ${MAX_COLUMN_MAPPING_ENTRIES} rows.`;
  }

  const seen = new Set<string>();
  for (const [rawKey, rawValue] of entries) {
    const key = rawKey.trim();
    const value = String(rawValue ?? '').trim();
    if (!key || !value) {
      return 'Each column mapping row needs both a template column and a source column.';
    }
    if (key.length > MAX_COLUMN_NAME_LENGTH || value.length > MAX_COLUMN_NAME_LENGTH) {
      return `Column names must be ${MAX_COLUMN_NAME_LENGTH} characters or fewer.`;
    }
    const normalized = key.toLowerCase();
    if (seen.has(normalized)) {
      return `Duplicate template column "${key}".`;
    }
    seen.add(normalized);
  }

  return null;
}
