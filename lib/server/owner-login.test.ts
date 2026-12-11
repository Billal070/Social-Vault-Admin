import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { handleOwnerLogin, type OwnerLoginDeps } from './owner-login';
import type { WriteAuditLogInput } from './audit';
import { NO_STORE_HEADERS, type OwnerProfileRecord } from './auth-helpers';

const VERIFIED_OWNER_ID = '5266b8cb-d6e9-4398-bb3f-2347234ff2f9';
const VERIFIED_OWNER_EMAIL = 'socialvault.support@gmail.com';

function createLoginRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('https://admin.socialvault.io/api/auth/login', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://admin.socialvault.io',
      host: 'admin.socialvault.io',
    },
    body: JSON.stringify(body),
  });
}

function buildDeps(overrides: {
  pinnedOwnerId?: string | null;
  authUser?: { id: string; email?: string | null } | null;
  authError?: { message?: string } | null;
  serviceProfile?: OwnerProfileRecord | null;
  serviceError?: { code?: string | null; message?: string | null } | null;
  ownProfile?: OwnerProfileRecord | null;
  ownError?: { code?: string | null; message?: string | null } | null;
}) {
  let signOutCalled = 0;
  const auditLogs: WriteAuditLogInput[] = [];

  const deps: OwnerLoginDeps = {
    isOriginAllowed: () => true,
    isSupabaseAdminConfigured: () => true,
    getPinnedOwnerUserId: () => overrides.pinnedOwnerId ?? null,
    async signInWithPassword() {
      return {
        user:
          overrides.authUser === undefined
            ? { id: VERIFIED_OWNER_ID, email: VERIFIED_OWNER_EMAIL }
            : overrides.authUser,
        error: overrides.authError ?? null,
        async signOut() {
          signOutCalled += 1;
        },
        async lookupOwnProfile() {
          return {
            data: overrides.ownProfile ?? null,
            error: overrides.ownError ?? null,
          };
        },
      };
    },
    async lookupProfileByService() {
      return {
        data: overrides.serviceProfile ?? null,
        error: overrides.serviceError ?? null,
      };
    },
    async writeAuditLog(input) {
      auditLogs.push(input);
      return 'audit-test-id';
    },
    extractRequestIp: () => '203.0.113.10',
  };

  return {
    deps,
    getSignOutCount: () => signOutCalled,
    auditLogs,
  };
}

test('successful Owner login passes with exact OWNER_USER_ID, uppercase OWNER_USER_ID, or unset pin', async () => {
  const ownerProfile: OwnerProfileRecord = {
    id: VERIFIED_OWNER_ID,
    email: VERIFIED_OWNER_EMAIL,
    display_name: 'Social Vault Owner',
    role: 'owner',
    standing: 'active',
  };

  for (const pinnedOwnerId of [VERIFIED_OWNER_ID, VERIFIED_OWNER_ID.toUpperCase(), null]) {
    const { deps, getSignOutCount, auditLogs } = buildDeps({
      pinnedOwnerId,
      serviceProfile: ownerProfile,
    });

    const response = await handleOwnerLogin(
      createLoginRequest({ email: VERIFIED_OWNER_EMAIL, password: 'secret-password' }),
      deps
    );
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), NO_STORE_HEADERS['Cache-Control']);
    assert.equal(payload.ok, true);
    assert.deepEqual(payload.owner, {
      userId: VERIFIED_OWNER_ID,
      email: VERIFIED_OWNER_EMAIL,
      displayName: 'Social Vault Owner',
    });
    assert.equal(getSignOutCount(), 0);
    assert.equal(auditLogs.length, 1);
    assert.equal(auditLogs[0].action, 'owner.signed_in');
    assert.equal(auditLogs[0].actorUserId, VERIFIED_OWNER_ID);
  }
});

test('unauthorized buyer login is rejected with 403 and immediately signed out', async () => {
  const buyerId = '99999999-aaaa-4bbb-8ccc-111111111111';
  for (const pinnedOwnerId of [VERIFIED_OWNER_ID, null]) {
    const { deps, getSignOutCount, auditLogs } = buildDeps({
      pinnedOwnerId,
      authUser: { id: buyerId, email: 'buyer@example.com' },
      serviceProfile: {
        id: buyerId,
        email: 'buyer@example.com',
        display_name: 'Regular Buyer',
        role: 'buyer',
        standing: 'active',
      },
    });

    const response = await handleOwnerLogin(
      createLoginRequest({ email: 'buyer@example.com', password: 'buyer-password' }),
      deps
    );
    const payload = await response.json();

    assert.equal(response.status, 403);
    assert.equal(payload.error, 'FORBIDDEN');
    assert.equal(payload.message, 'This account is not authorized as the Social Vault Owner.');
    assert.equal(getSignOutCount(), 1);
    assert.equal(auditLogs.length, 0);
  }
});

test('suspended Owner account is rejected with 403 and signed out', async () => {
  const { deps, getSignOutCount, auditLogs } = buildDeps({
    pinnedOwnerId: VERIFIED_OWNER_ID,
    serviceProfile: {
      id: VERIFIED_OWNER_ID,
      email: VERIFIED_OWNER_EMAIL,
      display_name: 'Social Vault Owner',
      role: 'owner',
      standing: 'suspended',
    },
  });

  const response = await handleOwnerLogin(
    createLoginRequest({ email: VERIFIED_OWNER_EMAIL, password: 'secret-password' }),
    deps
  );
  const payload = await response.json();

  assert.equal(response.status, 403);
  assert.equal(payload.error, 'FORBIDDEN');
  assert.equal(getSignOutCount(), 1);
  assert.equal(auditLogs.length, 0);
});

test('Owner login with mismatched OWNER_USER_ID pin is rejected with 403', async () => {
  const { deps, getSignOutCount, auditLogs } = buildDeps({
    pinnedOwnerId: '11111111-2222-3333-4444-555555555555',
    serviceProfile: {
      id: VERIFIED_OWNER_ID,
      email: VERIFIED_OWNER_EMAIL,
      display_name: 'Social Vault Owner',
      role: 'owner',
      standing: 'active',
    },
  });

  const response = await handleOwnerLogin(
    createLoginRequest({ email: VERIFIED_OWNER_EMAIL, password: 'secret-password' }),
    deps
  );
  const payload = await response.json();

  assert.equal(response.status, 403);
  assert.equal(payload.error, 'FORBIDDEN');
  assert.equal(getSignOutCount(), 1);
  assert.equal(auditLogs.length, 0);
});

test('service-role profile lookup error returns 500 PROFILE_LOOKUP_FAILED instead of misleading 403', async () => {
  const { deps, getSignOutCount, auditLogs } = buildDeps({
    pinnedOwnerId: VERIFIED_OWNER_ID,
    serviceProfile: null,
    serviceError: { code: '401', message: 'Invalid API key' },
  });

  const response = await handleOwnerLogin(
    createLoginRequest({ email: VERIFIED_OWNER_EMAIL, password: 'secret-password' }),
    deps
  );
  const payload = await response.json();

  assert.equal(response.status, 500);
  assert.equal(payload.error, 'PROFILE_LOOKUP_FAILED');
  assert.equal(getSignOutCount(), 1);
  assert.equal(auditLogs.length, 0);
});

test('non-privileged SUPABASE_SERVICE_ROLE_KEY returns 500 SERVER_CONFIG_ERROR when own-profile read succeeds', async () => {
  const { deps, getSignOutCount, auditLogs } = buildDeps({
    pinnedOwnerId: VERIFIED_OWNER_ID,
    serviceProfile: null,
    serviceError: null,
    ownProfile: {
      id: VERIFIED_OWNER_ID,
      email: VERIFIED_OWNER_EMAIL,
      display_name: 'Social Vault Owner',
      role: 'owner',
      standing: 'active',
    },
  });

  const response = await handleOwnerLogin(
    createLoginRequest({ email: VERIFIED_OWNER_EMAIL, password: 'secret-password' }),
    deps
  );
  const payload = await response.json();

  assert.equal(response.status, 500);
  assert.equal(payload.error, 'SERVER_CONFIG_ERROR');
  assert.equal(getSignOutCount(), 1);
  assert.equal(auditLogs.length, 0);
});

test('invalid email or password returns 401 UNAUTHORIZED', async () => {
  const { deps, getSignOutCount, auditLogs } = buildDeps({
    authUser: null,
    authError: { message: 'Invalid login credentials' },
  });

  const response = await handleOwnerLogin(
    createLoginRequest({ email: VERIFIED_OWNER_EMAIL, password: 'wrong-password' }),
    deps
  );
  const payload = await response.json();

  assert.equal(response.status, 401);
  assert.equal(payload.error, 'UNAUTHORIZED');
  assert.equal(getSignOutCount(), 0);
  assert.equal(auditLogs.length, 0);
});
