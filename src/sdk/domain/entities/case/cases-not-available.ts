import { WaldeUsageError } from '@/sdk/domain/errors';

/** The refusal of a call on cases by code that no task of a site runs, such as a test, a script, or a `walde dev` without the workflow engine. */
export function casesNotAvailable(): WaldeUsageError {
  return new WaldeUsageError('Cases are not available here. Push this task and call it on the site.');
}
