import { WaldeUsageError } from '@/sdk/domain/errors';

/** The refusal of a call on the linked accounts of a pool user by code that no task of a site runs, such as a test or a script. */
export function siteUserAccountsNotAvailable(): WaldeUsageError {
  return new WaldeUsageError('The linked accounts of a pool user cannot be reached from here. Run this task with walde dev, or push it and call it on the site.');
}
