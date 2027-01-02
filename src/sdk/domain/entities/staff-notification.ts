import { WaldeStaffNotificationError } from '@/sdk/domain/errors';

/** What a task tells Walde's staff. It names no recipient, and Walde itself says which customer, site and task it comes from. */
export interface WaldeStaffNotificationParams {
  /** One line of at most 120 characters. */
  readonly title: string;
  /** Plain text of at most 4,000 characters. Markup is shown as it was typed, and web addresses do not become links. */
  readonly body: string;
  /** A case of the site. Left out, it is the case of the running step, and none outside a workflow. */
  readonly case?: { readonly id: string };
}

/** The platform has the same limits (`packages/api/src/domain/entities/staff-notifications/staff-notification-text.ts`). */
export const MAX_STAFF_NOTIFICATION_TITLE_LENGTH = 120;
export const MAX_STAFF_NOTIFICATION_BODY_LENGTH = 4_000;

/**
 * Checks what the types cannot say. The platform checks it again.
 *
 * @throws WaldeStaffNotificationError
 */
export function checkStaffNotification({ title, body, case: about }: WaldeStaffNotificationParams): void {
  checkText('title', title, MAX_STAFF_NOTIFICATION_TITLE_LENGTH);
  checkText('body', body, MAX_STAFF_NOTIFICATION_BODY_LENGTH);
  if (about !== undefined && (typeof about?.id !== 'string' || about.id.trim() === '')) {
    throw invalid('the case needs its id, such as { id: caseId }');
  }
}

function checkText(member: 'title' | 'body', text: unknown, longest: number): void {
  if (typeof text !== 'string') {
    throw invalid(`the ${member} must be a string`);
  }
  if (text.trim() === '') {
    throw invalid(`the ${member} is empty`);
  }
  // By the signs that a person reads, not by the units of UTF-16.
  if ([...text].length > longest) {
    throw invalid(`the ${member} has more than ${longest} characters`);
  }
}

function invalid(problem: string): WaldeStaffNotificationError {
  return new WaldeStaffNotificationError('invalid-notification', `waldeStaff().notify(): ${problem}.`);
}
