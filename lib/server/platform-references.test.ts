import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlatformReference, platformPrefix } from './platform-references';

describe('generatePlatformReference', () => {
  it('uses the platform prefix', () => {
    assert.equal(platformPrefix('facebook'), 'FB');
    assert.equal(platformPrefix('instagram'), 'IG');
    assert.equal(platformPrefix('twitter'), 'TW');
    assert.equal(platformPrefix('gmail'), 'GM');
    assert.match(generatePlatformReference('instagram'), /^IG-/);
  });

  it('uses exactly 6 uppercase alphanumeric characters', () => {
    for (const platform of ['facebook', 'instagram', 'twitter', 'gmail'] as const) {
      assert.match(generatePlatformReference(platform), /^[A-Z]{2}-[A-Z0-9]{6}$/);
    }
  });

  it('generates distinct references across a large sample', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 5000; i++) seen.add(generatePlatformReference('facebook'));
    assert.equal(seen.size, 5000);
  });
});
