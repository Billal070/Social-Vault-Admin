import test from 'node:test';
import assert from 'node:assert/strict';
import { isOriginAllowedForRequest, sanitizeRedirectPath } from './auth-helpers';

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
