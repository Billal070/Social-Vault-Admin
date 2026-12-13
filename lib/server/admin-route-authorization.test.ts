import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Authorization regression guard: every Owner Admin API handler must call
 * requireOwnerSession before touching data. Buyers and anonymous callers are
 * denied by that server-side check (401/403), never by client-side hiding.
 */
test('every /api/admin route handler enforces requireOwnerSession', () => {
  const root = path.join(process.cwd(), 'app', 'api', 'admin');
  const routeFiles = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
    (file) => file.endsWith('route.ts')
  );

  assert.ok(routeFiles.length > 0, 'No admin route files found');

  for (const file of routeFiles) {
    const content = readFileSync(path.join(root, file), 'utf8');
    const handlers = [
      ...content.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\b/g),
    ].map((match) => match[1]);
    const calls = (content.match(/requireOwnerSession\(/g) ?? []).length;

    assert.ok(handlers.length > 0, `${file} exports no HTTP handlers`);
    assert.ok(
      calls >= handlers.length,
      `${file}: ${handlers.length} handler(s) but only ${calls} requireOwnerSession call(s)`
    );
  }
});
