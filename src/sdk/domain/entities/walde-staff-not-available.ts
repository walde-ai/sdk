import { WaldeUsageError } from '@/sdk/domain/errors';

/** The refusal of a notification to Walde's staff by code that no task of a site runs, such as a test or a script. */
export function waldeStaffNotAvailable(): WaldeUsageError {
  return new WaldeUsageError("Walde's staff cannot be notified from here. Run this task with walde dev, or push it and call it on the site.");
}
