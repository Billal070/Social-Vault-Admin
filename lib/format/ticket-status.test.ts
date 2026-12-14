import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canOwnerCloseTicket,
  canSendTicketMessage,
  canTransitionTicketStatus,
  isTerminalTicketStatus,
} from './ticket-status';

test('resolved and closed are terminal for messages', () => {
  assert.equal(canSendTicketMessage('resolved'), false);
  assert.equal(canSendTicketMessage('closed'), false);
  assert.equal(canSendTicketMessage('open'), true);
  assert.equal(canSendTicketMessage('in_progress'), true);
  assert.equal(canSendTicketMessage('awaiting_buyer'), true);
  assert.equal(canSendTicketMessage('waiting_for_support'), true);
});

test('no transition reopens resolved or closed tickets', () => {
  for (const target of ['open', 'in_progress', 'awaiting_buyer', 'waiting_for_support']) {
    assert.equal(canTransitionTicketStatus('resolved', target), false);
    assert.equal(canTransitionTicketStatus('closed', target), false);
  }
  assert.equal(canTransitionTicketStatus('resolved', 'closed'), true);
  assert.equal(canTransitionTicketStatus('closed', 'closed'), true);
});

test('active lifecycle transitions are supported', () => {
  assert.equal(canTransitionTicketStatus('open', 'in_progress'), true);
  assert.equal(canTransitionTicketStatus('in_progress', 'awaiting_buyer'), true);
  assert.equal(canTransitionTicketStatus('awaiting_buyer', 'in_progress'), true);
  assert.equal(canTransitionTicketStatus('in_progress', 'waiting_for_support'), true);
  assert.equal(canTransitionTicketStatus('waiting_for_support', 'in_progress'), true);
  assert.equal(canTransitionTicketStatus('in_progress', 'resolved'), true);
  assert.equal(canTransitionTicketStatus('open', 'closed'), false);
});

test('terminal detection and manual close eligibility', () => {
  assert.equal(isTerminalTicketStatus('resolved'), true);
  assert.equal(isTerminalTicketStatus('closed'), true);
  assert.equal(isTerminalTicketStatus('in_progress'), false);
  assert.equal(canOwnerCloseTicket('resolved'), true);
  assert.equal(canOwnerCloseTicket('open'), false);
});
