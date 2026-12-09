import test from 'node:test';
import assert from 'node:assert/strict';
import {
  maskSensitiveValue,
  validateVaultBatchLines,
  VAULT_TEMPLATES,
} from './parser';

test('maskSensitiveValue redacts sensitive identifiers safely', () => {
  assert.equal(maskSensitiveValue(''), '—');
  assert.equal(maskSensitiveValue('abc'), '***');
  assert.equal(maskSensitiveValue('fb_uid_99210'), 'fb******10');
});

test('validateVaultBatchLines validates 4-column Facebook standard lines and masks identifiers', () => {
  const template = VAULT_TEMPLATES[0]; // delimiter ":" with 4 columns
  const raw = [
    'uid_alpha_1:pass_one:alpha@example.com:mailpass_one',
    '',
    'uid_bad_cols:only_two',
    'uid_bad_email:pass_two:not-an-email:mailpass_two',
    'uid_alpha_1:pass_dup:dup@example.com:mailpass_dup',
  ].join('\n');

  const result = validateVaultBatchLines(raw, template);

  assert.equal(result.totalNonEmptyLines, 4);
  assert.equal(result.validCount, 1);
  assert.equal(result.invalidCount, 3);
  assert.equal(result.duplicatePrimaryCount, 1);

  assert.equal(result.diagnostics[0].valid, true);
  assert.equal(result.diagnostics[0].lineNumber, 1);
  assert.equal(result.diagnostics[0].maskedPrimaryIdentifier, 'ui******_1');
  assert.equal(JSON.stringify(result).includes('pass_one'), false);
  assert.equal(JSON.stringify(result).includes('mailpass_one'), false);

  assert.equal(result.diagnostics[1].valid, false);
  assert.equal(result.diagnostics[1].lineNumber, 3);
  assert.equal(result.diagnostics[2].valid, false);
  assert.equal(result.diagnostics[2].lineNumber, 4);
  assert.equal(result.diagnostics[3].valid, false);
  assert.equal(result.diagnostics[3].lineNumber, 5);
});

test('validateVaultBatchLines supports pipe-delimited 5-column 2FA template', () => {
  const template = VAULT_TEMPLATES[1]; // delimiter "|" with 5 columns
  const raw = '1000891234|strongPass|JBSWY3DPEHPK3PXP|acct@example.com|emailPass';
  const result = validateVaultBatchLines(raw, template);

  assert.equal(result.totalNonEmptyLines, 1);
  assert.equal(result.validCount, 1);
  assert.equal(result.invalidCount, 0);
  assert.equal(JSON.stringify(result).includes('JBSWY3DPEHPK3PXP'), false);
});
