import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AdminUnauthorizedError,
  apiGet,
  apiMutate,
  toQueryString,
} from './server-api-adapter';

function mockResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('toQueryString omits empty values and "all" filters', () => {
  assert.equal(toQueryString({ search: '', status: 'all', platform: undefined }), '');
  assert.equal(
    toQueryString({ search: 'facebook', status: 'active', platform: 'all' }),
    '?search=facebook&status=active'
  );
});

test('apiGet handles 200 success, 503 unconfigured fallback, 401/403 auth errors, and 500 server errors', async () => {
  const fallback = { items: [], backendStatus: 'unconfigured' };

  const ok = await apiGet(
    '/api/admin/products',
    fallback,
    async () => mockResponse(200, { items: ['a'], backendStatus: 'connected' })
  );
  assert.deepEqual(ok, { items: ['a'], backendStatus: 'connected' });

  const unconfigured = await apiGet(
    '/api/admin/products',
    fallback,
    async () => mockResponse(503, { error: 'BACKEND_NOT_CONFIGURED' })
  );
  assert.deepEqual(unconfigured, fallback);

  await assert.rejects(
    () =>
      apiGet(
        '/api/admin/products',
        fallback,
        async () => mockResponse(401, { error: 'UNAUTHORIZED' })
      ),
    (err: unknown) => err instanceof AdminUnauthorizedError && err.status === 401
  );

  await assert.rejects(
    () =>
      apiGet(
        '/api/admin/products',
        fallback,
        async () => mockResponse(403, { error: 'FORBIDDEN' })
      ),
    (err: unknown) => err instanceof AdminUnauthorizedError && err.status === 403
  );

  await assert.rejects(
    () =>
      apiGet(
        '/api/admin/products',
        fallback,
        async () => mockResponse(500, { message: 'Database unavailable' })
      ),
    /Database unavailable/
  );
});

test('apiMutate maps HTTP status codes and network errors cleanly', async () => {
  const ok = await apiMutate<{ id: string }>(
    '/api/admin/products',
    'POST',
    { title: 'Test' },
    async () => mockResponse(201, { ok: true, data: { id: 'p-1' } })
  );
  assert.deepEqual(ok, { ok: true, data: { id: 'p-1' } });

  const validationErr = await apiMutate(
    '/api/admin/products',
    'POST',
    {},
    async () => mockResponse(400, { message: 'Slug already exists' })
  );
  assert.equal(validationErr.ok, false);
  if (!validationErr.ok) {
    assert.equal(validationErr.code, 'VALIDATION_ERROR');
    assert.equal(validationErr.message, 'Slug already exists');
  }

  const unauthErr = await apiMutate(
    '/api/admin/products',
    'POST',
    {},
    async () => mockResponse(403, { message: 'Owner role required' })
  );
  assert.equal(unauthErr.ok, false);
  if (!unauthErr.ok) {
    assert.equal(unauthErr.code, 'UNAUTHORIZED');
  }

  const unconfiguredErr = await apiMutate(
    '/api/admin/products',
    'POST',
    {},
    async () => mockResponse(503, { message: 'Supabase not configured' })
  );
  assert.equal(unconfiguredErr.ok, false);
  if (!unconfiguredErr.ok) {
    assert.equal(unconfiguredErr.code, 'BACKEND_NOT_CONNECTED');
  }

  const networkErr = await apiMutate('/api/admin/products', 'POST', {}, async () => {
    throw new Error('ECONNREFUSED');
  });
  assert.equal(networkErr.ok, false);
  if (!networkErr.ok) {
    assert.equal(networkErr.code, 'BACKEND_NOT_CONNECTED');
    assert.equal(networkErr.message, 'ECONNREFUSED');
  }
});
