import { WaldeUserError } from './walde-user-error';

/**
 * An operation on WhatsApp that no grant of the task covers. The SDK answers
 * it before any request, and the platform does when the last push of the
 * task had no grant. The details are `handler` and `operation`.
 *
 * @example
 * ```typescript
 * throw new WaldeWhatsAppAccessError(
 *   'The handler AnswerCustomer does not grant send on WhatsApp. Add WaldeWhatsApp.grant().send() to its readonly permissions.',
 *   { handler: 'AnswerCustomer', operation: 'whatsapp().to().text' },
 * );
 * ```
 */
export class WaldeWhatsAppAccessError extends WaldeUserError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, details);
    this.name = 'WaldeWhatsAppAccessError';
  }
}
