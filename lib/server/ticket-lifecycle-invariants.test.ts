import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Static invariants for the terminal support-ticket lifecycle. These are not
 * live database tests: they guard the SQL that production enforces.
 */

function migration(name: string): string {
  return readFileSync(path.join(process.cwd(), 'supabase', 'migrations', name), 'utf8');
}

test('resolved and closed tickets are read-only at the database level', () => {
  const sql = migration('046_ticket_terminal_lifecycle_guards.sql');
  assert.match(sql, /trg_block_terminal_ticket_messages/);
  assert.match(sql, /v_status IN \('resolved', 'closed'\)/);
  assert.match(sql, /FOR UPDATE/);
});

test('status transitions cannot leave Resolved or Closed', () => {
  const sql = migration('046_ticket_terminal_lifecycle_guards.sql');
  assert.match(sql, /trg_enforce_ticket_status_transition/);
  assert.match(sql, /Closed tickets are final/);
  assert.match(sql, /Resolved tickets can only be closed/);
  assert.doesNotMatch(sql, /reopen_ticket|reopenSupportTicket|reopen_support_ticket/i);
});

test('buyer RPCs reject terminal tickets and support a related resolved ticket', () => {
  const sql = migration('047_ticket_rpcs_and_auto_close.sql');
  assert.match(sql, /p_related_ticket_id uuid DEFAULT NULL/);
  assert.match(sql, /st\.status IN \('resolved', 'closed'\)/);
  assert.match(sql, /read-only\. Open a new ticket/);
  assert.doesNotMatch(sql, /SET status = 'open'/);
});

test('72-hour auto-close is idempotent, audited and scheduled', () => {
  const sql = migration('047_ticket_rpcs_and_auto_close.sql');
  assert.match(sql, /make_interval\(hours => 72\)/);
  assert.match(sql, /WHERE st\.status = 'resolved'/);
  assert.match(sql, /RETURNING st\.id/);
  assert.match(sql, /INSERT INTO public\.ticket_events/);
  assert.match(sql, /cron\.schedule/);
  assert.match(sql, /ticket-auto-close-every-15-minutes/);
});
