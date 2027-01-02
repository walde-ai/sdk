import { WaldeUsageError } from '@/sdk/domain/errors';

/** The refusal of a call on WhatsApp by code that no task of a site runs, such as a test or a script. */
export function whatsAppNotAvailable(): WaldeUsageError {
  return new WaldeUsageError('WhatsApp is not available here. Run this task with walde dev, or push it and call it on the site.');
}
