export interface VaultTemplateOption {
  id: string;
  label: string;
  delimiter: string;
  columns: readonly string[];
  description: string;
}

export const VAULT_TEMPLATES: readonly VaultTemplateOption[] = [
  {
    id: 'fb-standard-4',
    label: 'Facebook Standard (4 columns)',
    delimiter: ':',
    columns: ['uid_or_username', 'password', 'email', 'email_password'],
    description: 'Core login + paired email credentials.',
  },
  {
    id: 'fb-2fa-5',
    label: 'Facebook + 2FA Key (5 columns)',
    delimiter: '|',
    columns: ['uid_or_username', 'password', 'two_factor_secret', 'email', 'email_password'],
    description: 'Pipe-delimited bundle including TOTP 2FA secret.',
  },
  {
    id: 'fb-full-6',
    label: 'Facebook Full Recovery (6 columns)',
    delimiter: '|',
    columns: [
      'uid_or_username',
      'password',
      'two_factor_secret',
      'email',
      'email_password',
      'recovery_info',
    ],
    description: 'Full credential bundle with recovery notes.',
  },
] as const;

export interface ParsedLineDiagnostic {
  lineNumber: number;
  valid: boolean;
  columnCount: number;
  expectedColumns: number;
  maskedPrimaryIdentifier: string;
  issues: string[];
}

export interface VaultBatchValidationSummary {
  totalNonEmptyLines: number;
  validCount: number;
  invalidCount: number;
  duplicatePrimaryCount: number;
  diagnostics: ParsedLineDiagnostic[];
}

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Masks an identifier so raw usernames, UIDs, or secrets are never echoed in logs or summary diagnostics.
 */
export function maskSensitiveValue(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '—';
  if (trimmed.length <= 3) return '***';
  if (trimmed.length <= 6) {
    return `${trimmed.slice(0, 1)}***${trimmed.slice(-1)}`;
  }
  return `${trimmed.slice(0, 2)}${'*'.repeat(Math.min(6, trimmed.length - 4))}${trimmed.slice(-2)}`;
}

export const maskIdentifier = maskSensitiveValue;

/**
 * Validates delimited credential lines strictly in memory.
 * Returns only masked identifiers and structural diagnostics—never echoes raw passwords or 2FA secrets.
 */
export function validateVaultBatchLines(
  rawInput: string,
  template: Pick<VaultTemplateOption, 'delimiter' | 'columns'>
): VaultBatchValidationSummary {
  const lines = rawInput.split(/\r?\n/);
  const seenPrimary = new Set<string>();
  const diagnostics: ParsedLineDiagnostic[] = [];
  let validCount = 0;
  let invalidCount = 0;
  let duplicatePrimaryCount = 0;

  lines.forEach((rawLine, index) => {
    const lineNumber = index + 1;
    const trimmed = rawLine.trim();
    if (!trimmed) {
      return;
    }

    const parts = trimmed.split(template.delimiter).map((part) => part.trim());
    const issues: string[] = [];

    if (parts.length !== template.columns.length) {
      issues.push(
        `Expected ${template.columns.length} columns separated by "${template.delimiter}", found ${parts.length}.`
      );
    }

    template.columns.forEach((colName, colIdx) => {
      const value = parts[colIdx] ?? '';
      if (!value) {
        issues.push(`Missing required value for "${colName}".`);
        return;
      }
      if (colName === 'email' && !SIMPLE_EMAIL_REGEX.test(value)) {
        issues.push('Column "email" does not match a valid email format.');
      }
    });

    const primaryValue = parts[0] ?? '';
    const primaryKey = primaryValue.toLowerCase();
    if (primaryKey) {
      if (seenPrimary.has(primaryKey)) {
        duplicatePrimaryCount += 1;
        issues.push('Duplicate primary identifier detected within this batch.');
      } else {
        seenPrimary.add(primaryKey);
      }
    }

    const valid = issues.length === 0;
    if (valid) {
      validCount += 1;
    } else {
      invalidCount += 1;
    }

    diagnostics.push({
      lineNumber,
      valid,
      columnCount: parts.length,
      expectedColumns: template.columns.length,
      maskedPrimaryIdentifier: maskSensitiveValue(primaryValue),
      issues,
    });
  });

  return {
    totalNonEmptyLines: diagnostics.length,
    validCount,
    invalidCount,
    duplicatePrimaryCount,
    diagnostics,
  };
}
