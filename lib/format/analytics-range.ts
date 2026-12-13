import type { AnalyticsRangeParams } from '@/lib/types/admin';

export type AnalyticsRangePreset = 'today' | '7d' | '30d' | '90d' | 'custom';

export const ANALYTICS_RANGE_OPTIONS: { label: string; value: AnalyticsRangePreset }[] = [
  { label: 'Today', value: 'today' },
  { label: '7 days', value: '7d' },
  { label: '30 days', value: '30d' },
  { label: '90 days', value: '90d' },
  { label: 'Custom', value: 'custom' },
];

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Parses a yyyy-mm-dd input as a local calendar date (not UTC). */
function parseLocalDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [, y, m, d] = match;
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  return Number.isNaN(date.getTime()) ? null : date;
}

function toInputValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function defaultCustomRange(): { from: string; to: string } {
  const now = new Date();
  return {
    from: toInputValue(new Date(now.getTime() - 29 * DAY_MS)),
    to: toInputValue(now),
  };
}

/**
 * Resolves a preset/custom selection into an absolute UTC range.
 * The browser's timezone is sent along so daily buckets match the Owner's
 * calendar days.
 */
export function resolveAnalyticsRange(
  preset: AnalyticsRangePreset,
  customFrom: string,
  customTo: string,
): AnalyticsRangeParams {
  const now = new Date();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  let from: Date;
  let to: Date;

  switch (preset) {
    case 'today':
      from = startOfLocalDay(now);
      to = now;
      break;
    case '7d':
      from = startOfLocalDay(new Date(now.getTime() - 6 * DAY_MS));
      to = now;
      break;
    case '30d':
      from = startOfLocalDay(new Date(now.getTime() - 29 * DAY_MS));
      to = now;
      break;
    case '90d':
      from = startOfLocalDay(new Date(now.getTime() - 89 * DAY_MS));
      to = now;
      break;
    case 'custom':
    default: {
      const parsedFrom = parseLocalDate(customFrom) ?? new Date(now.getTime() - 29 * DAY_MS);
      const parsedTo = parseLocalDate(customTo) ?? now;
      from = startOfLocalDay(parsedFrom);
      // Include the whole end day.
      to = new Date(startOfLocalDay(parsedTo).getTime() + DAY_MS);
      if (to <= from) {
        to = new Date(from.getTime() + DAY_MS);
      }
      break;
    }
  }

  return { from: from.toISOString(), to: to.toISOString(), timezone };
}
