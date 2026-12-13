import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NO_STORE_HEADERS, requireOwnerSession } from '@/lib/server/auth';
import { listSpreadsheetSheets } from '@/lib/server/delivery-template';

const querySchema = z.object({
  spreadsheetId: z
    .string()
    .trim()
    .min(10, 'Enter a valid Google Spreadsheet ID.')
    .max(120)
    .regex(/^[A-Za-z0-9_-]+$/, 'Invalid Google Spreadsheet ID.'),
});

/**
 * Owner-only live tab listing for a spreadsheet. Used by the Delivery Type
 * editor to pick a tab by title and store its stable numeric GID.
 */
export async function GET(req: NextRequest) {
  const auth = await requireOwnerSession(req);
  if (!auth.ok) return auth.response;

  const parsed = querySchema.safeParse({
    spreadsheetId: req.nextUrl.searchParams.get('spreadsheetId') ?? '',
  });
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid spreadsheet ID.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const tabs = await listSpreadsheetSheets(parsed.data.spreadsheetId);
    const items = [...tabs].sort((a, b) => a.index - b.index);
    return NextResponse.json(
      { items, totalCount: items.length },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Google Sheets metadata failed.';
    const notConfigured = /not configured/i.test(message);
    return NextResponse.json(
      {
        error: notConfigured ? 'GOOGLE_NOT_CONFIGURED' : 'SHEETS_METADATA_FAILED',
        message: notConfigured
          ? 'Google Service Account credentials are not configured on this deployment.'
          : message,
      },
      { status: notConfigured ? 503 : 502, headers: NO_STORE_HEADERS }
    );
  }
}
