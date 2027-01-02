import { WaldeUsageError } from '@/sdk/domain/errors';

/** The refusal of a read of usage by code that no task of a site runs, such as a test or a script. */
export function runUsageNotAvailable(): WaldeUsageError {
  return new WaldeUsageError('The usage of runs cannot be read from here. Run this task with walde dev, or push it and call it on the site. A script reads it with admin.usage().');
}
