/**
 * Support-ticket lifecycle rules shared by the Admin API and UI.
 * Resolved and Closed are terminal: there is no reopen transition.
 */

export type TicketStatusValue =
  | 'open'
  | 'in_progress'
  | 'awaiting_buyer'
  | 'waiting_for_support'
  | 'resolved'
  | 'closed';

export const ACTIVE_TICKET_STATUSES: TicketStatusValue[] = [
  'open',
  'in_progress',
  'awaiting_buyer',
  'waiting_for_support',
];

export const TICKET_STATUS_LABELS: Record<TicketStatusValue, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  awaiting_buyer: 'Waiting for Buyer',
  waiting_for_support: 'Waiting for Support',
  resolved: 'Resolved',
  closed: 'Closed',
};

export function isTerminalTicketStatus(status: string): boolean {
  return status === 'resolved' || status === 'closed';
}

export function canSendTicketMessage(status: string): boolean {
  return !isTerminalTicketStatus(status);
}

export function canTransitionTicketStatus(from: string, to: string): boolean {
  if (from === to) return true;
  if (from === 'closed') return false;
  if (from === 'resolved') return to === 'closed';
  if (to === 'closed') return false;
  if (to === 'resolved') return true;
  return true; // active -> active
}

/** Owner may close a Resolved ticket early; nothing else moves out of Resolved. */
export function canOwnerCloseTicket(status: string): boolean {
  return status === 'resolved';
}
