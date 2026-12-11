import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateOwnerAuthorization,
  isOriginAllowedForRequest,
  sanitizeRedirectPath,
} from './auth-helpers';
import { getPinnedOwnerUserId, normalizeEnvValue } from '../supabase/config';

test('isOriginAllowedForRequest allows safe HTTP methods regardless of Origin', () => {
  assert.equal(
    isOriginAllowedForRequest('GET', 'https://evil.example', 'admin.socialvault.io'),
    true
  );
  assert.equal(
    isOriginAllowedForRequest('HEAD', 'https://evil.example', 'admin.socialvault.io'),
    true
  );
});

test('isOriginAllowedForRequest validates Origin on mutating requests', () => {
  assert.equal(
    isOriginAllowedForRequest('POST', 'https://admin.socialvault.io', 'admin.socialvault.io'),
    true
  );
  assert.equal(
    isOriginAllowedForRequest(
      'PATCH',
      'https://admin.socialvault.io',
      'internal-proxy.vercel.app',
      'https://admin.socialvault.io'
    ),
    true
  );
  assert.equal(
    isOriginAllowedForRequest('POST', 'https://attacker.example', 'admin.socialvault.io'),
    false
  );
  assert.equal(
    isOriginAllowedForRequest('DELETE', 'not-a-valid-url', 'admin.socialvault.io'),
    false
  );
  assert.equal(
    isOriginAllowedForRequest('POST', null, 'admin.socialvault.io'),
    true
  );
});

test('sanitizeRedirectPath accepts safe internal paths and rejects open redirects or loops', () => {
  assert.equal(sanitizeRedirectPath('/orders'), '/orders');
  assert.equal(sanitizeRedirectPath('/vault?tab=pool&status=available'), '/vault?tab=pool&status=available');

  assert.equal(sanitizeRedirectPath(null), '/');
  assert.equal(sanitizeRedirectPath(undefined), '/');
  assert.equal(sanitizeRedirectPath(''), '/');
  assert.equal(sanitizeRedirectPath('https://evil.example/phish'), '/');
  assert.equal(sanitizeRedirectPath('//evil.example/phish'), '/');
  assert.equal(sanitizeRedirectPath('/\\evil.example/phish'), '/');
  assert.equal(sanitizeRedirectPath('/orders\r\nSet-Cookie: a=b'), '/');
  assert.equal(sanitizeRedirectPath('/login'), '/');
  assert.equal(sanitizeRedirectPath('/login?error=forbidden'), '/');
});

test('normalizeEnvValue trims whitespace and strips matching surrounding quotes', () => {
  assert.equal(normalizeEnvValue(undefined), '');
  assert.equal(normalizeEnvValue('   '), '');
  assert.equal(normalizeEnvValue('""'), '');
  assert.equal(normalizeEnvValue("''"), '');
  assert.equal(
    normalizeEnvValue(' "5266b8cb-d6e9-4398-bb3f-2347234ff2f9" '),
    '5266b8cb-d6e9-4398-bb3f-2347234ff2f9'
  );
  assert.equal(
    normalizeEnvValue("'https://example.supabase.co'"),
    'https://example.supabase.co'
  );
  assert.equal(
    normalizeEnvValue('plain-value'),
    'plain-value'
  );
});

test('getPinnedOwnerUserId normalizes quoted or uppercase OWNER_USER_ID and treats empty quotes as unset', () => {
  const original = process.env.OWNER_USER_ID;
  try {
    delete process.env.OWNER_USER_ID;
    assert.equal(getPinnedOwnerUserId(), null);

    process.env.OWNER_USER_ID = '""';
    assert.equal(getPinnedOwnerUserId(), null);

    process.env.OWNER_USER_ID = ' "5266B8CB-D6E9-4398-BB3F-2347234FF2F9" ';
    assert.equal(getPinnedOwnerUserId(), '5266b8cb-d6e9-4398-bb3f-2347234ff2f9');
  } finally {
    if (original === undefined) {
      delete process.env.OWNER_USER_ID;
    } else {
      process.env.OWNER_USER_ID = original;
    }
  }
});

test('evaluateOwnerAuthorization approves verified active Owner and returns explicit denial reasons', () => {
  const ownerId = '5266b8cb-d6e9-4398-bb3f-2347234ff2f9';

  assert.deepEqual(
    evaluateOwnerAuthorization({
      userId: ownerId,
      profile: { id: ownerId, role: 'owner', standing: 'active' },
      pinnedOwnerId: ownerId.toUpperCase(),
    }),
    { authorized: true }
  );

  assert.deepEqual(
    evaluateOwnerAuthorization({
      userId: ownerId,
      profile: null,
      pinnedOwnerId: ownerId,
    }),
    { authorized: false, reason: 'profile_not_found' }
  );

  assert.deepEqual(
    evaluateOwnerAuthorization({
      userId: ownerId,
      profile: { id: ownerId, role: 'buyer', standing: 'active' },
      pinnedOwnerId: null,
    }),
    { authorized: false, reason: 'role_not_owner' }
  );

  assert.deepEqual(
    evaluateOwnerAuthorization({
      userId: ownerId,
      profile: { id: ownerId, role: 'owner', standing: 'suspended' },
      pinnedOwnerId: null,
    }),
    { authorized: false, reason: 'standing_not_active' }
  );

  assert.deepEqual(
    evaluateOwnerAuthorization({
      userId: ownerId,
      profile: { id: ownerId, role: 'owner', standing: 'active' },
      pinnedOwnerId: '11111111-2222-3333-4444-555555555555',
    }),
    { authorized: false, reason: 'owner_id_mismatch' }
  );
});
